import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';

export const CORRECTION_REQUESTS_COLLECTION = 'correction_requests';
export const CORRECTION_STATUS_COLLECTION = 'correction_status';
const TRACKED_CORRECTIONS_STORAGE_KEY = 'jeabnakub_my_corrections_v1';
const MAX_LOCAL_TRACKED_TICKETS = 50;

export type CorrectionStatus = 'pending' | 'resolved';

export interface CorrectionRequestPayload {
  requestId: string;
  employmentOffice: string;
  region: string;
  workerId13: string;
  workerName?: string;
  details: string;
  reporterName: string;
  reporterPhone: string;
  sheetSynced: boolean;
}

export interface CorrectionRequestRecord extends CorrectionRequestPayload {
  status: CorrectionStatus;
  adminNote: string;
  resolvedBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PublicCorrectionStatus {
  requestId: string;
  status: CorrectionStatus;
  adminNote: string;
  createdAtMs: number;
  updatedAtMs: number;
}

/**
 * Local ticket record saved in the reporter's browser so they can see their own
 * submitted tickets and receive real-time resolution alerts without exposing PII to others.
 */
export interface TrackedCorrectionTicket {
  requestId: string;
  employmentOffice: string;
  workerId13: string;
  workerName?: string;
  details: string;
  submittedAtMs: number;
  status: CorrectionStatus;
  adminNote: string;
  updatedAtMs: number;
  /** True when admin resolved this ticket and the user hasn't opened the status tab yet */
  hasUnreadResolution?: boolean;
}

const REQUEST_ID_REGEX = /^corr_[a-zA-Z0-9_-]{7,59}$/;
const WORKER_ID_13_REGEX = /^[0-9]{13}$/;
const PHONE_REGEX = /^[0-9\-+() ]{9,25}$/;

export function isValidCorrectionRequestId(id: string): boolean {
  return REQUEST_ID_REGEX.test(String(id || '').trim());
}

export function generateCorrectionRequestId(): string {
  const ts = Date.now().toString(36);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `corr_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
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
 * Validates and sanitizes outgoing correction request payload against firebase-blueprint.json
 * verbatim bounds before writing to Firestore.
 */
export function sanitizeCorrectionPayload(
  input: Omit<CorrectionRequestPayload, 'requestId'> & { requestId?: string }
): CorrectionRequestPayload {
  const requestId =
    input.requestId && REQUEST_ID_REGEX.test(input.requestId)
      ? input.requestId
      : generateCorrectionRequestId();
  const employmentOffice = String(input.employmentOffice || '').trim().slice(0, 160);
  const region = String(input.region || 'กทม. / ส่วนกลาง').trim().slice(0, 60);
  const workerId13 = String(input.workerId13 || '').replace(/\D/g, '').slice(0, 13);
  const workerName = String(input.workerName || '').trim().slice(0, 150);
  const details = String(input.details || '').trim().slice(0, 1500);
  const reporterName = String(input.reporterName || '').trim().slice(0, 120);
  const reporterPhone = String(input.reporterPhone || '')
    .trim()
    .replace(/[^0-9\-+() ]/g, '')
    .slice(0, 25);

  if (employmentOffice.length < 2) {
    throw new Error('กรุณาเลือกสำนักงานจัดหางาน');
  }
  if (!WORKER_ID_13_REGEX.test(workerId13)) {
    throw new Error('เลขประจำตัวแรงงานต้องเป็นตัวเลขครบ 13 หลัก');
  }
  if (details.length < 5) {
    throw new Error('กรุณาระบุรายละเอียดข้อมูลที่ต้องการแก้ไขอย่างน้อย 5 ตัวอักษร');
  }
  if (reporterName.length < 2) {
    throw new Error('กรุณากรอกชื่อ-นามสกุลผู้แจ้ง');
  }
  if (!PHONE_REGEX.test(reporterPhone) || reporterPhone.replace(/\D/g, '').length < 9) {
    throw new Error('กรุณากรอกเบอร์โทรศัพท์ที่ติดต่อได้ (อย่างน้อย 9 หลัก)');
  }

  return {
    requestId,
    employmentOffice,
    region: region.length >= 2 ? region : 'กทม. / ส่วนกลาง',
    workerId13,
    workerName,
    details,
    reporterName,
    reporterPhone,
    sheetSynced: Boolean(input.sheetSynced),
  };
}

/**
 * Atomically submits both:
 * 1) /correction_requests/{requestId} (full ticket with PII, Admin-only reads)
 * 2) /correction_status/{requestId} (zero-PII status mirror for exact-ID reporter tracking)
 */
export async function submitCorrectionToFirestore(
  payload: CorrectionRequestPayload
): Promise<void> {
  const safe = sanitizeCorrectionPayload(payload);
  const reqDocPath = `${CORRECTION_REQUESTS_COLLECTION}/${safe.requestId}`;
  const reqDocRef = doc(db, CORRECTION_REQUESTS_COLLECTION, safe.requestId);
  const statusDocRef = doc(db, CORRECTION_STATUS_COLLECTION, safe.requestId);

  try {
    const batch = writeBatch(db);
    batch.set(reqDocRef, {
      requestId: safe.requestId,
      employmentOffice: safe.employmentOffice,
      region: safe.region,
      workerId13: safe.workerId13,
      workerName: safe.workerName || '',
      details: safe.details,
      reporterName: safe.reporterName,
      reporterPhone: safe.reporterPhone,
      status: 'pending',
      adminNote: '',
      resolvedBy: '',
      sheetSynced: safe.sheetSynced,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(statusDocRef, {
      requestId: safe.requestId,
      status: 'pending',
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, reqDocPath);
  }
}

/**
 * Exact-ID single-document status lookup on /correction_status/{requestId} (zero PII).
 */
export async function fetchCorrectionStatusById(
  requestId: string
): Promise<PublicCorrectionStatus | null> {
  const cleanId = String(requestId || '').trim();
  if (!isValidCorrectionRequestId(cleanId)) {
    throw new Error('รูปแบบรหัสเรื่องไม่ถูกต้อง (ต้องขึ้นต้นด้วย corr_...)');
  }
  const path = `${CORRECTION_STATUS_COLLECTION}/${cleanId}`;
  try {
    const snap = await getDoc(doc(db, CORRECTION_STATUS_COLLECTION, cleanId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      requestId: String(d.requestId || snap.id),
      status: d.status === 'resolved' ? 'resolved' : 'pending',
      adminNote: String(d.adminNote || ''),
      createdAtMs: extractTsMs(d.createdAt),
      updatedAtMs: extractTsMs(d.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Subscribes to a single zero-PII status document at /correction_status/{requestId}.
 * Used for real-time resolution alerts on the reporter's pending tickets.
 */
export function subscribeTrackedCorrectionStatus(
  requestId: string,
  onUpdate: (status: PublicCorrectionStatus) => void
): () => void {
  const cleanId = String(requestId || '').trim();
  if (!isValidCorrectionRequestId(cleanId)) {
    return () => {};
  }
  const path = `${CORRECTION_STATUS_COLLECTION}/${cleanId}`;
  return onSnapshot(
    doc(db, CORRECTION_STATUS_COLLECTION, cleanId),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      onUpdate({
        requestId: String(d.requestId || snap.id),
        status: d.status === 'resolved' ? 'resolved' : 'pending',
        adminNote: String(d.adminNote || ''),
        createdAtMs: extractTsMs(d.createdAt),
        updatedAtMs: extractTsMs(d.updatedAt),
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch {
        // Silently ignore transient listener errors on background status watchers
      }
    }
  );
}

/**
 * Admin-only real-time listener for incoming correction requests (newest first, capped at 60).
 */
export function subscribeCorrectionRequestsForAdmin(
  onUpdate: (items: CorrectionRequestRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  const q = query(
    collection(db, CORRECTION_REQUESTS_COLLECTION),
    orderBy('createdAt', 'desc'),
    limit(60)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: CorrectionRequestRecord[] = snapshot.docs.map((snap) => {
        const d = snap.data();
        return {
          requestId: String(d.requestId || snap.id),
          employmentOffice: String(d.employmentOffice || ''),
          region: String(d.region || ''),
          workerId13: String(d.workerId13 || ''),
          workerName: String(d.workerName || ''),
          details: String(d.details || ''),
          reporterName: String(d.reporterName || ''),
          reporterPhone: String(d.reporterPhone || ''),
          status: d.status === 'resolved' ? 'resolved' : 'pending',
          adminNote: String(d.adminNote || ''),
          resolvedBy: String(d.resolvedBy || ''),
          sheetSynced: Boolean(d.sheetSynced),
          createdAtMs: extractTsMs(d.createdAt),
          updatedAtMs: extractTsMs(d.updatedAt),
        };
      });
      onUpdate(items);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      onError?.(
        msg.toLowerCase().includes('permission')
          ? 'บัญชีนี้ยังไม่มีสิทธิ์แอดมินในการดูรายการแจ้งแก้ไขข้อมูล'
          : msg
      );
      try {
        handleFirestoreError(error, OperationType.LIST, CORRECTION_REQUESTS_COLLECTION);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );
}

/**
 * Admin-only status update (pending <-> resolved) with optional adminNote.
 * Updates BOTH /correction_requests/{id} and zero-PII /correction_status/{id}
 * so the reporter receives an instant real-time notification.
 */
export async function updateCorrectionRequestStatus(
  requestId: string,
  status: CorrectionStatus,
  adminNote = ''
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('กรุณาเข้าสู่ระบบบัญชีแอดมินก่อนอัปเดตสถานะ');
  }
  const safeNote = String(adminNote || '').trim().slice(0, 500);
  const reqDocPath = `${CORRECTION_REQUESTS_COLLECTION}/${requestId}`;
  const reqDocRef = doc(db, CORRECTION_REQUESTS_COLLECTION, requestId);
  const statusDocRef = doc(db, CORRECTION_STATUS_COLLECTION, requestId);

  try {
    await updateDoc(reqDocRef, {
      status,
      adminNote: safeNote,
      resolvedBy: status === 'resolved' ? uid : '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, reqDocPath);
  }

  // Mirror status to zero-PII /correction_status/{requestId} (handles both existing & legacy tickets)
  try {
    const existingStatus = await getDoc(statusDocRef);
    if (existingStatus.exists()) {
      await updateDoc(statusDocRef, {
        status,
        adminNote: safeNote,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(statusDocRef, {
        requestId,
        status,
        adminNote: safeNote,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${CORRECTION_STATUS_COLLECTION}/${requestId}`);
  }
}

/**
 * Admin-only delete for both /correction_requests/{id} and /correction_status/{id}.
 */
export async function deleteCorrectionRequest(requestId: string): Promise<void> {
  const docPath = `${CORRECTION_REQUESTS_COLLECTION}/${requestId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, CORRECTION_REQUESTS_COLLECTION, requestId));
    batch.delete(doc(db, CORRECTION_STATUS_COLLECTION, requestId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// Local Reporter Ticket History Helpers (stored only on the reporter's device)
// ============================================================================

export function getMyTrackedCorrections(): TrackedCorrectionTicket[] {
  try {
    const raw = localStorage.getItem(TRACKED_CORRECTIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.requestId === 'string' && isValidCorrectionRequestId(item.requestId))
      .slice(0, MAX_LOCAL_TRACKED_TICKETS)
      .map((item) => ({
        requestId: String(item.requestId),
        employmentOffice: String(item.employmentOffice || ''),
        workerId13: String(item.workerId13 || ''),
        workerName: String(item.workerName || ''),
        details: String(item.details || ''),
        submittedAtMs: Number(item.submittedAtMs || 0),
        status: item.status === 'resolved' ? 'resolved' : 'pending',
        adminNote: String(item.adminNote || ''),
        updatedAtMs: Number(item.updatedAtMs || 0),
        hasUnreadResolution: Boolean(item.hasUnreadResolution),
      }));
  } catch {
    return [];
  }
}

export function saveMyTrackedCorrections(list: TrackedCorrectionTicket[]): void {
  try {
    const sanitized = list.slice(0, MAX_LOCAL_TRACKED_TICKETS).map((item) => ({
      requestId: item.requestId,
      employmentOffice: item.employmentOffice,
      workerId13: item.workerId13,
      workerName: item.workerName || '',
      details: item.details,
      submittedAtMs: item.submittedAtMs,
      status: item.status,
      adminNote: item.adminNote,
      updatedAtMs: item.updatedAtMs,
      hasUnreadResolution: Boolean(item.hasUnreadResolution),
    }));
    localStorage.setItem(TRACKED_CORRECTIONS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore storage quota errors
  }
}
