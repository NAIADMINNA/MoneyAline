import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';

export const CLIENT_PRESENCE_COLLECTION = 'client_presence';
export const ONLINE_WINDOW_MS = 4 * 60 * 1000; // 4 minutes (2x 120s heartbeat interval)
const HEARTBEAT_INTERVAL_MS = 120 * 1000;
const PRESENCE_STORAGE_KEY = 'doe_presence_client_id_v1';
const PRESENCE_CREATED_KEY = 'doe_presence_doc_created_v1';
const MAX_DEVICE_LABEL_LENGTH = 60;
const MAX_POSITIONS_COUNT = 100;
const MAX_TIMESTAMP_MS = 9999999999999;

export interface ActiveClientRecord {
  clientId: string;
  deviceLabel: string;
  positionsCount: number;
  syncedPositionsAtMs: number;
  lastSeenAtMs: number;
  createdAtMs: number;
}

function generateClientId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `dev_${randomPart}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
}

let cachedClientId: string | null = null;
let hasCreatedDocInMemory = false;
let lastWriteAtMs = 0;

export function getLocalClientId(): string {
  if (cachedClientId) return cachedClientId;
  try {
    const existing = sessionStorage.getItem(PRESENCE_STORAGE_KEY);
    if (existing && /^dev_[a-zA-Z0-9_-]{8,60}$/.test(existing)) {
      cachedClientId = existing;
      hasCreatedDocInMemory = sessionStorage.getItem(PRESENCE_CREATED_KEY) === existing;
      return existing;
    }
    const created = generateClientId();
    sessionStorage.setItem(PRESENCE_STORAGE_KEY, created);
    cachedClientId = created;
    hasCreatedDocInMemory = false;
    return created;
  } catch {
    cachedClientId = generateClientId();
    hasCreatedDocInMemory = false;
    return cachedClientId;
  }
}

export function getNonPiiDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';

  let os = 'Desktop';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  return `${os} · ${browser}`.slice(0, MAX_DEVICE_LABEL_LENGTH);
}

function clampInt(value: number, min: number, max: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function extractTsMs(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function'
  ) {
    try {
      return (value as { toMillis: () => number }).toMillis();
    } catch {
      return 0;
    }
  }
  return 0;
}

/**
 * Reports anonymous, non-PII presence heartbeat & latest synced officer-positions timestamp
 * to /client_presence/{clientId}. Strictly conforms to firebase-blueprint.json & firestore.rules.
 */
export async function reportClientPresence(
  positionsCount: number,
  syncedPositionsAtMs: number
): Promise<void> {
  const clientId = getLocalClientId();
  const docRef = doc(db, CLIENT_PRESENCE_COLLECTION, clientId);
  const deviceLabel = getNonPiiDeviceLabel();
  const safeCount = clampInt(positionsCount, 0, MAX_POSITIONS_COUNT);
  const safeSyncedAt = clampInt(syncedPositionsAtMs, 0, MAX_TIMESTAMP_MS);

  const markCreated = () => {
    hasCreatedDocInMemory = true;
    lastWriteAtMs = Date.now();
    try {
      sessionStorage.setItem(PRESENCE_CREATED_KEY, clientId);
    } catch {
      // ignore storage errors
    }
  };

  try {
    if (hasCreatedDocInMemory) {
      try {
        await updateDoc(docRef, {
          deviceLabel,
          positionsCount: safeCount,
          syncedPositionsAtMs: safeSyncedAt,
          lastSeenAt: serverTimestamp(),
        });
        lastWriteAtMs = Date.now();
        return;
      } catch (updateErr: any) {
        const code = String(updateErr?.code || '');
        if (!code.includes('not-found')) {
          throw updateErr;
        }
        // Document was removed by admin or never existed — fall through to setDoc
      }
    }

    try {
      await setDoc(docRef, {
        clientId,
        deviceLabel,
        positionsCount: safeCount,
        syncedPositionsAtMs: safeSyncedAt,
        lastSeenAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
      markCreated();
    } catch (createErr: any) {
      const code = String(createErr?.code || '');
      // If doc already existed (e.g. sessionStorage survived without created flag), retry with updateDoc
      if (code.includes('permission-denied')) {
        await updateDoc(docRef, {
          deviceLabel,
          positionsCount: safeCount,
          syncedPositionsAtMs: safeSyncedAt,
          lastSeenAt: serverTimestamp(),
        });
        markCreated();
      } else {
        throw createErr;
      }
    }
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, `${CLIENT_PRESENCE_COLLECTION}/${clientId}`);
    } catch {
      // Keep UI running gracefully on transient offline/network errors
    }
  }
}

/**
 * Starts a quota-friendly visibility-aware heartbeat for the current browser session.
 * Reports every 90 seconds while visible, plus immediately when returning to the tab.
 */
export function startClientPresenceHeartbeat(
  getSyncState: () => { positionsCount: number; syncedPositionsAtMs: number }
): () => void {
  let isUnloading = false;

  const sendNow = () => {
    if (isUnloading) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const { positionsCount, syncedPositionsAtMs } = getSyncState();
    reportClientPresence(positionsCount, syncedPositionsAtMs).catch(() => {});
  };

  // Initial heartbeat after brief delay so initial officer_positions snapshot can populate syncedPositionsAtMs
  const initialTimer = setTimeout(sendNow, 2500);

  const intervalId = setInterval(() => {
    if (!isUnloading && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
      sendNow();
    }
  }, HEARTBEAT_INTERVAL_MS);

  const handleVisibilityChange = () => {
    if (!isUnloading && document.visibilityState === 'visible' && Date.now() - lastWriteAtMs > 30000) {
      sendNow();
    }
  };

  const handlePageHide = () => {
    isUnloading = true;
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
  }

  return () => {
    isUnloading = true;
    clearTimeout(initialTimer);
    clearInterval(intervalId);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    }
  };
}

/**
 * Admin-only real-time listener for active client sessions & their latest sync acknowledgement.
 * Should ONLY be attached when the Admin panel is open and the admin is signed in.
 */
export function subscribeActiveClientsForAdmin(
  onUpdate: (clients: ActiveClientRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  const presenceQuery = query(
    collection(db, CLIENT_PRESENCE_COLLECTION),
    orderBy('lastSeenAt', 'desc'),
    limit(50)
  );

  return onSnapshot(
    presenceQuery,
    (snapshot) => {
      const list: ActiveClientRecord[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          clientId: String(d.clientId || docSnap.id),
          deviceLabel: String(d.deviceLabel || 'Web Browser'),
          positionsCount: typeof d.positionsCount === 'number' ? d.positionsCount : 0,
          syncedPositionsAtMs: typeof d.syncedPositionsAtMs === 'number' ? d.syncedPositionsAtMs : 0,
          lastSeenAtMs: extractTsMs(d.lastSeenAt),
          createdAtMs: extractTsMs(d.createdAt),
        };
      });
      onUpdate(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      onError?.(
        msg.toLowerCase().includes('permission')
          ? 'บัญชีที่เข้าสู่ระบบยังไม่มีสิทธิ์แอดมินในการดูจำนวนเครื่องออนไลน์'
          : msg
      );
      try {
        handleFirestoreError(error, OperationType.LIST, CLIENT_PRESENCE_COLLECTION);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );
}
