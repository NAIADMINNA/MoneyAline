import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  applyRemoteOfficerPositions,
  getOfficerPositions,
  normalizePositionList,
} from '../utils/officerPositionConfig';
import { reportClientPresence } from './firestorePresence';

export const OFFICER_POSITIONS_DOC_PATH = 'app_config/officer_positions';
export const MAX_OFFICER_POSITIONS = 100;
export const MAX_OFFICER_POSITION_LENGTH = 150;

export interface OfficerPositionsRemoteUpdate {
  positions: string[];
  added: string[];
  removed: string[];
  updatedAtMillis: number;
  isLocalWriter: boolean;
}

// Tracks the exact timestamp of writes initiated by THIS browser tab so the admin's own
// tab won't show a duplicate "Admin updated positions" banner, while all other tabs & devices do.
let lastLocalFirestoreWriteAt = 0;

// Latest confirmed Firestore officer_positions metadata applied on this client
let latestSyncedPositionsAtMs = 0;
let latestPositionsCount = getOfficerPositions().length;

export function getLatestPositionsSyncMeta(): {
  positionsCount: number;
  syncedPositionsAtMs: number;
} {
  return {
    positionsCount: latestPositionsCount,
    syncedPositionsAtMs: latestSyncedPositionsAtMs,
  };
}

/**
 * Defensive payload sanitization synchronized verbatim with firebase-blueprint.json & firestore.rules:
 * - Max 100 items
 * - Each item 1..150 characters
 * - Deduplicated & trimmed
 */
export function sanitizePositionsForFirestore(positions: string[]): string[] {
  const truncated = positions.map((p) => String(p || '').trim().slice(0, MAX_OFFICER_POSITION_LENGTH));
  return normalizePositionList(truncated).slice(0, MAX_OFFICER_POSITIONS);
}

function extractTimestampMillis(value: unknown): number | null {
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as { toMillis?: unknown }).toMillis === 'function') {
    try {
      return (value as { toMillis: () => number }).toMillis();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Real-time subscription to /app_config/officer_positions on Firebase Firestore.
 * Every device automatically updates its "ตำแหน่ง" dropdown, receives a live notification,
 * and reports its updated sync timestamp back to /client_presence so the Admin monitor
 * can verify how many open devices received the latest update.
 */
export function subscribeOfficerPositionsFromFirestore(
  onPositionsUpdated?: (positions: string[], updatedAtMillis?: number | null) => void,
  onConnectionState?: (state: 'synced' | 'empty' | 'error') => void,
  onRemoteUpdate?: (update: OfficerPositionsRemoteUpdate) => void
): () => void {
  const docRef = doc(db, 'app_config', 'officer_positions');
  let hasInitialized = false;
  let previousPositions: string[] | null = null;
  let lastUpdatedAtMillis: number | null = null;
  let ackTimer: ReturnType<typeof setTimeout> | null = null;

  const schedulePresenceAck = (count: number, tsMs: number) => {
    if (ackTimer) clearTimeout(ackTimer);
    ackTimer = setTimeout(() => {
      reportClientPresence(count, tsMs).catch(() => {});
    }, 800);
  };

  const unsubscribe = onSnapshot(
    docRef,
    (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        if (Array.isArray(data?.positions)) {
          const cleaned = sanitizePositionsForFirestore(data.positions);
          if (cleaned.length > 0) {
            const updatedAtMillis = extractTimestampMillis(data?.updatedAt);

            applyRemoteOfficerPositions(cleaned, true);
            latestPositionsCount = cleaned.length;
            if (updatedAtMillis !== null) {
              latestSyncedPositionsAtMs = updatedAtMillis;
            }
            onPositionsUpdated?.(cleaned, updatedAtMillis);
            onConnectionState?.('synced');

            if (!hasInitialized) {
              hasInitialized = true;
              previousPositions = cleaned;
              lastUpdatedAtMillis = updatedAtMillis;
              if (updatedAtMillis !== null) {
                schedulePresenceAck(cleaned.length, updatedAtMillis);
              }
              return;
            }

            // Skip optimistic local pending write snapshots; wait for confirmed server snapshot
            if (snapshot.metadata.hasPendingWrites) {
              return;
            }

            const prevList = previousPositions ?? [];
            const prevSet = new Set(prevList);
            const nextSet = new Set(cleaned);
            const added = cleaned.filter((item) => !prevSet.has(item));
            const removed = prevList.filter((item) => !nextSet.has(item));
            const listChanged =
              added.length > 0 ||
              removed.length > 0 ||
              cleaned.length !== prevList.length ||
              cleaned.some((item, idx) => item !== prevList[idx]);
            const timestampChanged =
              updatedAtMillis !== null &&
              updatedAtMillis !== lastUpdatedAtMillis;

            previousPositions = cleaned;
            if (updatedAtMillis !== null) {
              lastUpdatedAtMillis = updatedAtMillis;
            }

            if (listChanged || timestampChanged) {
              const effectiveTs = updatedAtMillis ?? Date.now();
              schedulePresenceAck(cleaned.length, effectiveTs);

              const isLocalWriter = Date.now() - lastLocalFirestoreWriteAt < 6000;
              onRemoteUpdate?.({
                positions: cleaned,
                added,
                removed,
                updatedAtMillis: effectiveTs,
                isLocalWriter,
              });
            }
            return;
          }
        }
      }

      if (!hasInitialized) {
        hasInitialized = true;
        previousPositions = getOfficerPositions();
        latestPositionsCount = previousPositions.length;
      }
      onConnectionState?.('empty');
    },
    (error) => {
      onConnectionState?.('error');
      try {
        handleFirestoreError(error, OperationType.GET, OFFICER_POSITIONS_DOC_PATH);
      } catch {
        // Error already logged in structured JSON format by handleFirestoreError;
        // keep app UI running with local fallback instead of crashing the whole page.
      }
    }
  );

  return () => {
    if (ackTimer) clearTimeout(ackTimer);
    unsubscribe();
  };
}

/**
 * One-time read of /app_config/officer_positions from Firebase Firestore including server timestamp.
 */
export async function fetchOfficerPositionsWithMetaFromFirestore(): Promise<{
  positions: string[];
  updatedAtMillis: number | null;
} | null> {
  const docRef = doc(db, 'app_config', 'officer_positions');
  try {
    const snapshot = await getDoc(docRef);
    if (!snapshot.exists()) return null;
    const data = snapshot.data();
    if (!Array.isArray(data?.positions)) return null;
    const cleaned = sanitizePositionsForFirestore(data.positions);
    if (cleaned.length === 0) return null;
    const updatedAtMillis = extractTimestampMillis(data?.updatedAt);
    return { positions: cleaned, updatedAtMillis };
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.GET, OFFICER_POSITIONS_DOC_PATH);
    } catch {
      return null;
    }
  }
}

/**
 * One-time read of /app_config/officer_positions from Firebase Firestore.
 */
export async function fetchOfficerPositionsFromFirestore(): Promise<string[] | null> {
  const result = await fetchOfficerPositionsWithMetaFromFirestore();
  return result ? result.positions : null;
}

/**
 * Admin-only write to /app_config/officer_positions on Firebase Firestore.
 * Enforces verified admin auth, strict payload bounds, and serverTimestamp().
 */
export async function saveOfficerPositionsToFirestore(
  positions: string[]
): Promise<{
  synced: boolean;
  reason?: 'not_signed_in' | 'not_verified' | 'empty_list' | 'permission_denied' | 'error';
  message?: string;
}> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      synced: false,
      reason: 'not_signed_in',
      message: 'กรุณาเข้าสู่ระบบบัญชี Google ของแอดมิน เพื่อบันทึกลงฐานข้อมูลกลาง Firebase Firestore',
    };
  }

  if (!currentUser.emailVerified) {
    return {
      synced: false,
      reason: 'not_verified',
      message: 'บัญชี Google ของคุณยังไม่ได้ยืนยันอีเมล จึงไม่สามารถเขียนลง Firebase Firestore ได้',
    };
  }

  const sanitized = sanitizePositionsForFirestore(positions);
  if (sanitized.length === 0) {
    return {
      synced: false,
      reason: 'empty_list',
      message: 'ต้องมีรายการตำแหน่งอย่างน้อย 1 รายการ',
    };
  }

  const docRef = doc(db, 'app_config', 'officer_positions');
  lastLocalFirestoreWriteAt = Date.now();
  try {
    await setDoc(docRef, {
      positions: sanitized,
      updatedAt: serverTimestamp(),
      updatedBy: currentUser.uid,
    });
    lastLocalFirestoreWriteAt = Date.now();
    return { synced: true };
  } catch (error: any) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    try {
      handleFirestoreError(error, OperationType.WRITE, OFFICER_POSITIONS_DOC_PATH);
    } catch {
      // Structured JSON error logged by handleFirestoreError
    }
    if (rawMsg.toLowerCase().includes('permission') || rawMsg.includes('PERMISSION_DENIED')) {
      return {
        synced: false,
        reason: 'permission_denied',
        message: `บัญชี ${currentUser.email || ''} ไม่มีสิทธิ์แอดมินในการแก้ไขฐานข้อมูลกลาง (กรุณาเข้าสู่ระบบด้วยบัญชีแอดมินหลัก)`,
      };
    }
    return {
      synced: false,
      reason: 'error',
      message: rawMsg || 'ไม่สามารถบันทึกลง Firebase Firestore ได้',
    };
  }
}
