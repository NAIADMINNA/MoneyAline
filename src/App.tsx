import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  FileEdit, 
  BarChart3, 
  Building2, 
  CheckCircle,
  HelpCircle,
  Download,
  Settings2,
  RefreshCw,
  Users,
  Maximize2,
  Minimize2,
  CloudUpload
} from 'lucide-react';
import { DepositRecord } from './types/deposit';
import { INITIAL_RECORDS, normalizeAlienCategory } from './data/initialData';
import { DepositForm } from './components/DepositForm';
import { DepositReceiptModal } from './components/DepositReceiptModal';
import { DepositLedger } from './components/DepositLedger';
import { DepositStats } from './components/DepositStats';
import { GoogleSheetsBar } from './components/GoogleSheetsBar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { WebhookPasswordModal } from './components/WebhookPasswordModal';
import { RobotHelpWidget } from './components/RobotHelpWidget';
import { ThemeGalleryModal } from './components/ThemeGalleryModal';
import {
  UIThemeConfig,
  getSavedUIThemeConfig,
  saveAndApplyUIThemeConfig,
  applyUIThemeToDOM,
} from './utils/themeConfig';
import { initAuth, googleSignIn, logoutGoogle, getSavedAccessToken, getSavedUser } from './services/googleAuth';
import { 
  appendRecordToSheet, 
  getAppsScriptUrl, 
  appendRecordViaAppsScript,
  fetchRecordsFromSheet
} from './services/googleSheets';
import {
  subscribeOfficerPositionsFromFirestore,
  getLatestPositionsSyncMeta,
  OfficerPositionsRemoteUpdate,
} from './services/firestorePositions';
import { startClientPresenceHeartbeat } from './services/firestorePresence';
import { User } from 'firebase/auth';
import { VersionUpdateBanner } from './components/VersionUpdateBanner';
import { PositionUpdateBanner } from './components/PositionUpdateBanner';
import { useVersionAutoUpdate } from './utils/versionCheck';
import {
  recordPageVisit,
  getVisitorCount,
  getExportCount,
  USAGE_STATS_UPDATED_EVENT,
  UsageStatsData,
} from './utils/usageStats';

const STORAGE_KEY = 'doe_foreign_worker_deposits_v2';
const MAX_LOCAL_CACHE_RECORDS = 300;
const AUTO_SYNC_INTERVAL_SEC = 45;
const AUTO_RETRY_INTERVAL_MS = 15000;

function isPendingLocalRecord(record: DepositRecord): boolean {
  return !record.syncedToSheet && !String(record.id || '').startsWith('sheet-rec-');
}

function getReceiptEmployerKey(record: DepositRecord): string {
  const book = (record.receiptBook || '').trim();
  const receipt = (record.receiptNumber || '').trim();
  const employer = (record.employerName || '').trim();
  const office = (record.employmentOffice || '').trim();
  return `${book}||${receipt}||${employer}||${office}`;
}

/**
 * รวมข้อมูลที่ดึงมาจาก Google Sheet เข้ากับรายการในเครื่องที่ยังค้างส่ง (Auto-Retry Queue)
 * รองรับกรณี 1 นายจ้างมีแรงงานหลายคนและหลายเลขคำขอในใบเสร็จเดียวกัน
 * เพื่อรับประกันว่ารายการที่ยังส่งไม่ครบจะไม่มีวันถูกเขียนทับหายไประหว่างการรีเฟรชชีต
 */
function mergePulledWithPendingLocal(
  prev: DepositRecord[],
  pulled: DepositRecord[]
): DepositRecord[] {
  const pendingLocals = prev.filter(isPendingLocalRecord);
  if (pendingLocals.length === 0) {
    return pulled;
  }

  // นับจำนวนแรงงานทั้งหมดที่อยู่บนชีตแล้วสำหรับแต่ละ (เล่มที่ + เลขที่ใบเสร็จ + นายจ้าง + สำนักงาน)
  const pulledWorkersByReceipt = new Map<string, number>();
  const pulledWorkerIdsByReceipt = new Map<string, Set<string>>();
  for (const p of pulled) {
    const rk = getReceiptEmployerKey(p);
    const wCount = p.workers?.length || p.alienCount || 1;
    pulledWorkersByReceipt.set(rk, (pulledWorkersByReceipt.get(rk) || 0) + wCount);
    if (!pulledWorkerIdsByReceipt.has(rk)) pulledWorkerIdsByReceipt.set(rk, new Set());
    const idSet = pulledWorkerIdsByReceipt.get(rk)!;
    (p.workers || []).forEach((w) => {
      const cleanId = String(w.idCardNumber || '').replace(/\D/g, '');
      if (cleanId) idSet.add(cleanId);
    });
  }

  const stillPending = pendingLocals.filter((local) => {
    const rk = getReceiptEmployerKey(local);
    const localWorkers = local.workers?.length || local.alienCount || 1;
    const pulledCount = pulledWorkersByReceipt.get(rk) || 0;
    if (pulledCount < localWorkers) return true;

    // ตรวจสอบว่าเลขประจำตัวแรงงานทุกคนที่อยู่ในเครื่องปรากฏบนชีตแล้วจริงหรือไม่
    const pulledIds = pulledWorkerIdsByReceipt.get(rk);
    const localIds = (local.workers || [])
      .map((w) => String(w.idCardNumber || '').replace(/\D/g, ''))
      .filter(Boolean);
    if (localIds.length > 0 && pulledIds) {
      return localIds.some((id) => !pulledIds.has(id));
    }
    return false;
  });

  if (stillPending.length === 0) {
    return pulled;
  }

  const pendingReceiptKeys = new Set(stillPending.map(getReceiptEmployerKey));
  const filteredPulled = pulled.filter((p) => !pendingReceiptKeys.has(getReceiptEmployerKey(p)));
  return [...stillPending, ...filteredPulled];
}

/**
 * บันทึกข้อมูลแคชลง localStorage อย่างปลอดภัย ป้องกันปัญหา QuotaExceededError (5MB limit ของเบราว์เซอร์)
 * โดยเก็บรายการที่ยังไม่ได้ซิงค์ลง Sheet ทั้งหมด และเก็บรายการล่าสุดไม่เกินโควตาของเบราว์เซอร์
 * (ส่วนข้อมูลทั้งหมดจาก Google Sheet จะยังคงอยู่ใน Memory State ครบ 100% สำหรับคำนวณสถิติและส่งออกไฟล์)
 */
function saveRecordsToStorageSafely(records: DepositRecord[]): void {
  try {
    localStorage.removeItem('doe_foreign_worker_deposits_v1');
  } catch {
    // ignore
  }

  // แยกรายการที่ยังไม่ได้ส่งเข้า Sheet (ต้องรักษาไว้เสมอ) และรายการที่ซิงค์แล้ว
  const unsynced = records.filter(r => !r.syncedToSheet && !String(r.id || '').startsWith('sheet-rec-'));
  const synced = records.filter(r => r.syncedToSheet || String(r.id || '').startsWith('sheet-rec-'));

  // ลองบันทึกตามลำดับขนาด เพื่อให้ไม่เกินโควตา ~5MB ของ localStorage
  const candidateLimits = [MAX_LOCAL_CACHE_RECORDS, 150, 50, 0];

  for (const limit of candidateLimits) {
    try {
      const subset = [...unsynced, ...synced.slice(0, limit)];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(subset));
      return;
    } catch {
      // หากยังเกินโควตา ให้ลดจำนวนแคชลงในรอบถัดไป
    }
  }

  // กรณีพื้นที่เต็มจริงๆ ให้ล้างแคชเก่าแล้วเก็บเฉพาะรายการที่ยังไม่ซิงค์แบบย่อ
  try {
    localStorage.removeItem(STORAGE_KEY);
    if (unsynced.length > 0) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(unsynced.slice(0, 30)));
    }
  } catch {
    // ignore quota error
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'form' | 'ledger' | 'stats'>('form');
  const [uiThemeConfig, setUiThemeConfig] = useState<UIThemeConfig>(() => getSavedUIThemeConfig());
  const [showThemeModal, setShowThemeModal] = useState(false);

  useEffect(() => {
    applyUIThemeToDOM(uiThemeConfig);
  }, [uiThemeConfig]);

  const handleUpdateThemeConfig = (newConfig: UIThemeConfig, notifyMsg?: string) => {
    setUiThemeConfig(newConfig);
    saveAndApplyUIThemeConfig(newConfig);
    if (notifyMsg) {
      showToast(notifyMsg);
    }
  };
  const [records, setRecords] = useState<DepositRecord[]>(() => {
    try {
      const sanitizeRecords = (list: DepositRecord[]): DepositRecord[] =>
        list
          .filter(
            r => r.id !== 'rec-001' && r.id !== 'rec-002' && r.id !== 'rec-003' && r.requestNumber !== '69-09-0006'
          )
          .map(r => ({
            ...r,
            alienCategory: normalizeAlienCategory(r.alienCategory),
            workers: (r.workers || []).map(w => ({
              ...w,
              category: normalizeAlienCategory(w.category || r.alienCategory),
            })),
          }));

      // 1. Try modern storage key
      const savedV2 = localStorage.getItem(STORAGE_KEY);
      if (savedV2) {
        const parsed = JSON.parse(savedV2);
        if (Array.isArray(parsed)) {
          const cleaned = sanitizeRecords(parsed);
          saveRecordsToStorageSafely(cleaned);
          return cleaned;
        }
      }

      // 2. Migrate legacy storage key if present, stripping obsolete demo mock items
      const savedV1 = localStorage.getItem('doe_foreign_worker_deposits_v1');
      if (savedV1) {
        const parsed = JSON.parse(savedV1);
        if (Array.isArray(parsed)) {
          const cleaned = sanitizeRecords(parsed);
          saveRecordsToStorageSafely(cleaned);
          return cleaned;
        }
      }
    } catch {
      // ignore corrupted or full storage on init
    }
    return [];
  });

  const [selectedReceipt, setSelectedReceipt] = useState<DepositRecord | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [positionUpdateAlert, setPositionUpdateAlert] = useState<OfficerPositionsRemoteUpdate | null>(null);

  // Google Auth & Sheets Access Token (Persistently locked)
  const [user, setUser] = useState<User | null>(() => getSavedUser());
  const [accessToken, setAccessToken] = useState<string | null>(() => getSavedAccessToken());
  const [isAdminUnlocked, setIsAdminUnlocked] = useState(() => {
    try {
      return sessionStorage.getItem('doe_admin_unlocked') === 'true';
    } catch {
      return false;
    }
  });
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showWebhookModal, setShowWebhookModal] = useState(false);
  const [isFormDirty, setIsFormDirty] = useState(false);
  const [isRetryingQueue, setIsRetryingQueue] = useState<boolean>(false);
  const unsyncedCount = records.filter(isPendingLocalRecord).length;

  // ระบบตรวจสอบและอัปเดตเวอร์ชันอัตโนมัติอย่างปลอดภัยสำหรับทุกเครื่อง
  const isAppBusyForAutoUpdate =
    isFormDirty ||
    unsyncedCount > 0 ||
    isRetryingQueue ||
    selectedReceipt !== null ||
    showWebhookModal ||
    showPasswordModal;

  const {
    hasNewVersion,
    newVersionInfo,
    applyUpdate,
    dismiss: dismissUpdate,
    pauseAutoUpdate,
    resumeAutoUpdate,
    isAutoUpdatePaused,
    isWaitingForIdle,
    autoUpdateSecondsLeft,
    checkNow: checkVersionNow,
    isChecking: isCheckingVersion,
    currentVersion,
  } = useVersionAutoUpdate({ isBusy: isAppBusyForAutoUpdate });

  // มุมมองการแสดงผลเต็มหน้าจอ (Full Width View)
  const [isFullWidth, setIsFullWidth] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('doe_full_width');
      return saved === 'true';
    } catch {
      return false;
    }
  });

  const toggleFullWidth = () => {
    setIsFullWidth(prev => {
      const next = !prev;
      try {
        localStorage.setItem('doe_full_width', String(next));
      } catch {}
      return next;
    });
  };

  const layoutContainerClass = isFullWidth 
    ? 'w-full max-w-[98%] mx-auto transition-all duration-300' 
    : 'w-full max-w-[1600px] 2xl:max-w-[1720px] mx-auto transition-all duration-300';

  // Counter tracking: ผู้เข้าใช้งานสะสม & ผู้กดส่งออกไฟล์สะสม (นับสะสมต่อเนื่องถาวร และเพิ่มขึ้นทันทีทุกครั้งที่เปิดระบบหรือกดส่งออก)
  const [visitorCount, setVisitorCount] = useState<number>(() => recordPageVisit());
  const [exportClickCount, setExportClickCount] = useState<number>(() => getExportCount());

  useEffect(() => {
    // ตรวจสอบการนับผู้เข้าใช้งานและอัปเดตตัวเลขทันทีที่มีการส่งออกไฟล์หรือเปิดแท็บใหม่
    const ensuredVisit = recordPageVisit();
    setVisitorCount(ensuredVisit);
    setExportClickCount(getExportCount());

    const handleStatsEvent = (e: Event) => {
      const customEvent = e as CustomEvent<UsageStatsData>;
      if (customEvent.detail) {
        setVisitorCount(customEvent.detail.visitorCount);
        setExportClickCount(customEvent.detail.exportCount);
      } else {
        setVisitorCount(getVisitorCount());
        setExportClickCount(getExportCount());
      }
    };

    const handleStorageChange = () => {
      setVisitorCount(getVisitorCount());
      setExportClickCount(getExportCount());
    };

    window.addEventListener(USAGE_STATS_UPDATED_EVENT, handleStatsEvent);
    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener(USAGE_STATS_UPDATED_EVENT, handleStatsEvent);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  const handleExportSuccess = () => {
    setExportClickCount(getExportCount());
  };

  const handlePasswordSuccess = () => {
    try {
      sessionStorage.setItem('doe_admin_unlocked', 'true');
    } catch {}
    setIsAdminUnlocked(true);
    setShowPasswordModal(false);
    setShowWebhookModal(true);
    showToast('รหัสผ่านถูกต้อง ปลดล็อกเมนูผู้พัฒนาระบบและแสดงหัวข้อที่ซ่อนเรียบร้อยแล้ว');
  };

  useEffect(() => {
    const unsubscribe = initAuth(
      (currentUser, token) => {
        setUser(currentUser);
        setAccessToken(token);
      },
      () => {
        if (!getSavedAccessToken()) {
          setUser(null);
          setAccessToken(null);
        }
      }
    );
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Real-time Firebase Firestore sync for shared Officer Positions list across all devices
  // + lightweight non-PII presence heartbeat for Admin live active-devices & sync monitor
  useEffect(() => {
    const unsubscribePositions = subscribeOfficerPositionsFromFirestore(
      undefined,
      undefined,
      (remoteUpdate) => {
        if (!remoteUpdate.isLocalWriter) {
          setPositionUpdateAlert(remoteUpdate);
        }
      }
    );
    const stopHeartbeat = startClientPresenceHeartbeat(getLatestPositionsSyncMeta);
    return () => {
      unsubscribePositions();
      stopHeartbeat();
    };
  }, []);

  const handleGoogleLogin = async (forceConsent = false) => {
    try {
      const result = await googleSignIn(forceConsent);
      if (result) {
        setUser(result.user);
        setAccessToken(result.accessToken);
        showToast(`ล็อคการเชื่อมต่อ Google สำเร็จ (${result.user.displayName || result.user.email}) ระบบจะจำการเชื่อมต่อนี้ไว้ตลอด`);
      }
    } catch (err: any) {
      const errorCode = err?.code || '';
      const errorMsg = err?.message || '';
      if (
        errorCode === 'auth/popup-closed-by-user' ||
        errorCode === 'auth/cancelled-popup-request' ||
        errorMsg.includes('popup-closed-by-user') ||
        errorMsg.includes('cancelled-popup-request')
      ) {
        return;
      }
      console.error('Google Sign in error:', err);
      showToast(`เข้าสู่ระบบไม่สำเร็จ: ${err.message || 'โปรดลองใหม่อีกครั้ง'}`);
    }
  };

  const handleGoogleLogout = async () => {
    try {
      await logoutGoogle();
      setUser(null);
      setAccessToken(null);
      showToast('ตัดการเชื่อมต่อ Google เรียบร้อยแล้ว');
    } catch (err) {
      console.error(err);
    }
  };

  // Sync with localStorage safely without exceeding browser storage quota
  useEffect(() => {
    saveRecordsToStorageSafely(records);
  }, [records]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  const recordsRef = useRef<DepositRecord[]>(records);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  const isRetryingQueueRef = useRef<boolean>(false);
  const inFlightRecordIdsRef = useRef<Set<string>>(new Set());

  const handleSaveRecord = async (record: DepositRecord, printImmediately: boolean) => {
    const initialRecord: DepositRecord = { ...record, syncedToSheet: false };

    // บันทึกลง State และ localStorage ทันทีแบบปลอดภัยก่อนส่งขึ้น Google Sheet
    // หากเกิดปัญหาเน็ตหลุดหรือ Google Sheet คิวเต็ม ข้อมูลจะไม่สูญหายและเข้าคิวส่งซ้ำอัตโนมัติทันที
    setRecords(prev => [initialRecord, ...prev]);
    if (printImmediately) {
      setSelectedReceipt(initialRecord);
    }

    const webhookUrl = getAppsScriptUrl();
    const workerCount = initialRecord.workers?.length || initialRecord.alienCount || 1;

    if (webhookUrl) {
      inFlightRecordIdsRef.current.add(initialRecord.id);
      showToast(`บันทึกคำขอเลขที่ ${initialRecord.requestNumber} แล้ว กำลังส่งลง Google Sheet (${workerCount} คน)...`);
      try {
        await appendRecordViaAppsScript(webhookUrl, initialRecord);
        setRecords(prev => prev.map(r => r.id === initialRecord.id ? { ...r, syncedToSheet: true } : r));
        setSelectedReceipt(prev => prev && prev.id === initialRecord.id ? { ...prev, syncedToSheet: true } : prev);
        setLastSyncTime(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        showToast(`บันทึกและยืนยันการส่งแรงงาน ${workerCount} คนลง Google Sheet ครบถ้วนแล้ว`);
      } catch (err: any) {
        console.error('Webhook append error (queued for auto-retry):', err);
        showToast(`บันทึกในเครื่องแล้ว (รอส่งเข้า Sheet) ระบบจะส่งซ้ำให้อัตโนมัติทุก 15 วินาที`);
      } finally {
        inFlightRecordIdsRef.current.delete(initialRecord.id);
      }
    } else if (accessToken) {
      inFlightRecordIdsRef.current.add(initialRecord.id);
      showToast(`บันทึกคำขอเลขที่ ${initialRecord.requestNumber} แล้ว กำลังส่งลง Google Sheet (${workerCount} คน)...`);
      try {
        const result = await appendRecordToSheet(accessToken, initialRecord);
        setRecords(prev =>
          prev.map(r =>
            r.id === initialRecord.id
              ? { ...r, syncedToSheet: true, sheetRow: result.sequenceNumber }
              : r
          )
        );
        setSelectedReceipt(prev =>
          prev && prev.id === initialRecord.id
            ? { ...prev, syncedToSheet: true, sheetRow: result.sequenceNumber }
            : prev
        );
        setLastSyncTime(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        showToast(`บันทึกและส่งข้อมูลแรงงาน ${workerCount} คนลง Google Sheet เรียบร้อยแล้ว (ลำดับที่ ${result.sequenceNumber})`);
      } catch (err: any) {
        console.error('Sheet append error:', err);
        const errMsg = err.message || '';
        if (errMsg.includes('สิทธิ์การเข้าถึง') || errMsg.toLowerCase().includes('insufficient')) {
          setAccessToken(null);
          showToast('สิทธิ์การเข้าถึงไม่เพียงพอ กรุณากด "เชื่อมต่อ Google Sheets" ด้านบนเพื่ออนุญาตสิทธิ์');
        } else {
          showToast(`บันทึกในเครื่องแล้ว (รอส่งเข้า Sheet) ระบบจะส่งซ้ำให้อัตโนมัติ`);
        }
      } finally {
        inFlightRecordIdsRef.current.delete(initialRecord.id);
      }
    } else {
      showToast(`บันทึกในเครื่องเรียบร้อย (ยังไม่ได้ตั้งค่าเชื่อมต่อ Google Sheet)`);
    }
  };

  const handleSyncSingleRecord = async (record: DepositRecord) => {
    if (inFlightRecordIdsRef.current.has(record.id)) {
      showToast(`กำลังส่งคำขอเลขที่ ${record.requestNumber} ลง Google Sheet อยู่แล้ว กรุณารอสักครู่`);
      return;
    }

    const webhookUrl = getAppsScriptUrl();
    if (webhookUrl) {
      inFlightRecordIdsRef.current.add(record.id);
      showToast(`กำลังส่งคำขอเลขที่ ${record.requestNumber} ลง Google Sheet...`);
      try {
        await appendRecordViaAppsScript(webhookUrl, record);
        setRecords(prev => prev.map(r => r.id === record.id ? { ...r, syncedToSheet: true } : r));
        showToast(`ส่งคำขอเลขที่ ${record.requestNumber} ลง Google Sheet ครบถ้วนแล้ว`);
      } catch (err: any) {
        showToast(`ส่งเข้า Sheet ไม่สำเร็จ: ${err.message || 'ระบบจะลองส่งซ้ำให้อัตโนมัติ'}`);
      } finally {
        inFlightRecordIdsRef.current.delete(record.id);
      }
      return;
    }

    if (!accessToken) {
      showToast('กรุณากดปุ่มเชื่อมต่อ Google Sheets ด้านบนก่อนส่งข้อมูล');
      await handleGoogleLogin();
      return;
    }

    inFlightRecordIdsRef.current.add(record.id);
    showToast(`กำลังส่งคำขอเลขที่ ${record.requestNumber} ลง Google Sheet...`);
    try {
      const result = await appendRecordToSheet(accessToken, record);
      setRecords(prev => prev.map(r => r.id === record.id ? { ...r, syncedToSheet: true, sheetRow: result.sequenceNumber } : r));
      showToast(`ส่งคำขอเลขที่ ${record.requestNumber} ลง Google Sheet สำเร็จ (ลำดับที่ ${result.sequenceNumber})`);
    } catch (err: any) {
      showToast(`ส่งเข้า Sheet ไม่สำเร็จ: ${err.message || 'โปรดลองใหม่'}`);
    } finally {
      inFlightRecordIdsRef.current.delete(record.id);
    }
  };

  const retryPendingQueue = useCallback(async (showFeedbackToast = false) => {
    if (isRetryingQueueRef.current) return;

    const pending = recordsRef.current.filter(
      (r) => isPendingLocalRecord(r) && !inFlightRecordIdsRef.current.has(r.id)
    );
    if (pending.length === 0) {
      if (showFeedbackToast) {
        const hasActiveUpload = recordsRef.current.some(
          (r) => isPendingLocalRecord(r) && inFlightRecordIdsRef.current.has(r.id)
        );
        showToast(
          hasActiveUpload
            ? 'ระบบกำลังทยอยส่งข้อมูลแรงงานลง Google Sheet อยู่ กรุณารอสักครู่'
            : 'ข้อมูลทั้งหมดถูกส่งลง Google Sheet เรียบร้อยแล้ว'
        );
      }
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (showFeedbackToast) {
        showToast('ขณะนี้ออฟไลน์ ระบบจะส่งข้อมูลค้างส่งให้อัตโนมัติทันทีที่เชื่อมต่ออินเทอร์เน็ต');
      }
      return;
    }

    const webhookUrl = getAppsScriptUrl();
    if (!webhookUrl && !accessToken) {
      if (showFeedbackToast) {
        showToast('กรุณากดเชื่อมต่อ Google Sheets ด้านบนก่อนส่งข้อมูล');
        await handleGoogleLogin();
      }
      return;
    }

    isRetryingQueueRef.current = true;
    setIsRetryingQueue(true);

    if (showFeedbackToast) {
      showToast(`กำลังส่งข้อมูลค้างส่ง ${pending.length} รายการลง Google Sheet...`);
    }

    let succeededCount = 0;
    let failedCount = 0;
    // ส่งเรียงจากรายการเก่าสุดไปใหม่สุดเพื่อรักษาลำดับใน Google Sheet
    const orderedPending = [...pending].reverse();

    try {
      for (let i = 0; i < orderedPending.length; i++) {
        const rec = orderedPending[i];
        if (inFlightRecordIdsRef.current.has(rec.id)) {
          continue;
        }
        inFlightRecordIdsRef.current.add(rec.id);
        try {
          if (webhookUrl) {
            await appendRecordViaAppsScript(webhookUrl, rec);
            setRecords(prev => prev.map(r => r.id === rec.id ? { ...r, syncedToSheet: true } : r));
          } else if (accessToken) {
            const result = await appendRecordToSheet(accessToken, rec);
            setRecords(prev =>
              prev.map(r =>
                r.id === rec.id
                  ? { ...r, syncedToSheet: true, sheetRow: result.sequenceNumber }
                  : r
              )
            );
          }
          succeededCount++;
        } catch (err) {
          console.warn(`Auto-retry failed for ${rec.requestNumber || rec.id}:`, err);
          failedCount++;
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            break;
          }
        } finally {
          inFlightRecordIdsRef.current.delete(rec.id);
        }

        if (i < orderedPending.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 350));
        }
      }

      if (succeededCount > 0) {
        setLastSyncTime(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        if (failedCount === 0) {
          showToast(`ส่งข้อมูลค้างส่ง ${succeededCount} รายการเข้า Google Sheet ครบถ้วนแล้ว`);
        } else if (showFeedbackToast) {
          showToast(`ส่งสำเร็จ ${succeededCount} รายการ (ยังค้างส่งอีก ${failedCount} รายการ ระบบจะส่งซ้ำอัตโนมัติ)`);
        }
      } else if (showFeedbackToast && failedCount > 0) {
        showToast(`ยังไม่สามารถส่งเข้า Google Sheet ได้ (${failedCount} รายการ) ระบบจะส่งซ้ำอัตโนมัติทุก 15 วินาที`);
      }
    } finally {
      isRetryingQueueRef.current = false;
      setIsRetryingQueue(false);
    }
  }, [accessToken]);

  const handleSyncAllUnsyncedRecords = async () => {
    await retryPendingQueue(true);
  };

  // PERSISTENT AUTO-RETRY QUEUE: ส่งซ้ำอัตโนมัติเฉพาะเมื่อมีรายการค้างส่ง (ทุก 15 วินาที + ทันทีเมื่อเน็ตกลับมา)
  useEffect(() => {
    if (unsyncedCount === 0) return;

    const timer = setInterval(() => {
      retryPendingQueue(false);
    }, AUTO_RETRY_INTERVAL_MS);

    const handleOnline = () => {
      retryPendingQueue(false);
    };

    window.addEventListener('online', handleOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', handleOnline);
    };
  }, [unsyncedCount, retryPendingQueue]);

  const [isRefreshingSheet, setIsRefreshingSheet] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<string>(() => 
    new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [syncCountdown, setSyncCountdown] = useState<number>(AUTO_SYNC_INTERVAL_SEC);
  const [isAutoSyncing, setIsAutoSyncing] = useState<boolean>(false);

  // QUOTA-SAFE AUTO SYNC: ปิดการดึงข้อมูลซ้ำในหน้าแบบฟอร์ม (ลดโหลดและโควตา Google Apps Script >90%)
  // ดึงอัตโนมัติเฉพาะเมื่อเปิดหน้าสถิติหรือทะเบียน ทุก 45 วินาที เฉพาะตอนเปิดหน้าจออยู่
  useEffect(() => {
    if (activeTab === 'form') {
      setIsAutoSyncing(false);
      setSyncCountdown(AUTO_SYNC_INTERVAL_SEC);
      return;
    }

    let isMounted = true;

    const performSync = async (isBackground = false) => {
      if (isBackground && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (isMounted) {
        if (isBackground) setIsAutoSyncing(true);
        else setIsRefreshingSheet(true);
      }
      try {
        const pulled = await fetchRecordsFromSheet(accessToken);
        if (isMounted && Array.isArray(pulled)) {
          if (pulled.length > 0 || accessToken) {
            setRecords(prev => mergePulledWithPendingLocal(prev, pulled));
          }
          setLastSyncTime(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        }
      } catch {
        // Fallback gracefully
      } finally {
        if (isMounted) {
          setIsAutoSyncing(false);
          setIsRefreshingSheet(false);
          setSyncCountdown(AUTO_SYNC_INTERVAL_SEC);
        }
      }
    };

    // 1. ดึงทันทีเมื่อเปิดหน้าสถิติ/ทะเบียน
    performSync(false);

    // 2. นับถอยหลังดึงอัตโนมัติทุก 45 วินาที (หยุดนับเมื่อพับแท็บเบราว์เซอร์)
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      setSyncCountdown((prev) => {
        if (prev <= 1) {
          performSync(true);
          return AUTO_SYNC_INTERVAL_SEC;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, [accessToken, activeTab]);

  const handleRefreshSheet = async (silent = false): Promise<DepositRecord[]> => {
    setIsRefreshingSheet(true);
    try {
      // Step 1: Try fetching directly (OAuth / Direct Lossless CSV Export / GVIZ / Apps Script fallback)
      let pulled = await fetchRecordsFromSheet(accessToken);

      // Step 2: If no data returned and not logged in, prompt Google Login (only on manual refresh)
      if (pulled.length === 0 && !accessToken && !silent) {
        try {
          const result = await googleSignIn(false);
          if (result) {
            setUser(result.user);
            setAccessToken(result.accessToken);
            pulled = await fetchRecordsFromSheet(result.accessToken);
          }
        } catch {
          // user cancelled popup or closed
        }
      }

      const merged = mergePulledWithPendingLocal(recordsRef.current, pulled);
      setRecords(merged);
      setLastSyncTime(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      if (!silent) {
        if (pulled.length > 0) {
          const totalWorkersPulled = merged.reduce((sum, r) => sum + (r.workers?.length || r.alienCount || 1), 0);
          showToast(`ดึงข้อมูลจาก Google Sheet สำเร็จ: ครบ ${totalWorkersPulled.toLocaleString('th-TH')} คน (${merged.length.toLocaleString('th-TH')} คำขอ)`);
        } else {
          showToast('ซิงค์กับ Google Sheet สำเร็จ: ขณะนี้ไม่มีข้อมูลในสเปรดชีต (0 รายการ) ตัวเลขสถิติจึงถูกรีเซ็ตเป็น 0');
        }
      }
      return merged;
    } catch (err: any) {
      if (!silent) {
        showToast(`ดึงข้อมูลไม่สำเร็จ: ${err.message || 'โปรดลองใหม่'}`);
      }
      return recordsRef.current;
    } finally {
      setIsRefreshingSheet(false);
    }
  };

  const handleClearAllRecords = () => {
    if (window.confirm('คุณต้องการรีเซ็ตข้อมูลสถิติในระบบให้เป็น 0 หรือไม่?\n\n(ระบบจะล้างข้อมูลที่ค้างอยู่ในเบราว์เซอร์เพื่อให้ตัวเลขสถิติเป็น 0 ทันที โดยไม่กระทบต่อไฟล์บน Google Sheet)')) {
      setRecords([]);
      showToast('รีเซ็ตข้อมูลในระบบเรียบร้อยแล้ว (ตัวเลขสถิติเป็น 0)');
    }
  };

  // Auto-sync when user returns to this browser tab on stats/ledger views
  useEffect(() => {
    if (activeTab === 'form') return;
    const handleWindowFocus = () => {
      fetchRecordsFromSheet(accessToken)
        .then((pulled) => {
          if (Array.isArray(pulled) && (pulled.length > 0 || accessToken)) {
            setRecords(prev => mergePulledWithPendingLocal(prev, pulled));
            setLastSyncTime(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
          }
        })
        .catch(() => {});
    };

    window.addEventListener('focus', handleWindowFocus);
    return () => {
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [accessToken, activeTab]);

  const handleDeleteRecord = (id: string) => {
    setRecords(prev => prev.filter(r => r.id !== id));
    showToast('ลบรายการบันทึกเรียบร้อยแล้ว');
  };

  const handlePullFromSheet = (sheetRecords: DepositRecord[]) => {
    const safeRecords = sheetRecords || [];
    setRecords(prev => mergePulledWithPendingLocal(prev, safeRecords));
    if (safeRecords.length > 0) {
      showToast(`ดึงข้อมูลจาก Google Sheet สำเร็จ: ปรับปรุงตรงกับฐานข้อมูล (${safeRecords.length} รายการ) เรียบร้อยแล้ว`);
    } else {
      showToast('ซิงค์กับ Google Sheet สำเร็จ: ขณะนี้ไม่มีข้อมูลในสเปรดชีต (0 รายการ) ตัวเลขสถิติจึงถูกรีเซ็ตเป็น 0');
    }
  };

  return (
    <div className="min-h-screen bg-transparent text-black flex flex-col font-sans relative selection:bg-[#FFE500] selection:text-black">
      
      {/* Top Bar Contract (Single row, 3 zones) with Neo-Brutalist Aesthetics */}
      <header className="bg-white border-b-3 border-black sticky top-0 z-30 shadow-[0px_4px_0px_0px_#000000]">
        <div className={`${layoutContainerClass} px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between gap-4`}>
          
          {/* Zone 1: Wordmark / Brand with Emblem */}
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-lg bg-[#FFE500] text-black flex items-center justify-center font-black border-2 border-black shadow-[3px_3px_0px_0px_#000000] shrink-0">
              <Building2 className="w-6 h-6 text-black stroke-[2.5]" />
            </div>
            <div>
              <a 
                href="#" 
                onClick={(e) => { e.preventDefault(); setActiveTab('form'); }} 
                className="text-base sm:text-lg font-extrabold tracking-tight text-black hover:underline decoration-2 transition block leading-tight"
              >
                ระบบบันทึกเงินหลักประกันคนต่างด้าว
              </a>
              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-bold text-neutral-700">
                <span className="w-2 h-2 bg-[#22C55E] border border-black" />
                <span>กรมการจัดหางาน กระทรวงแรงงาน</span>
                <span className="hidden md:inline text-black font-black">|</span>
                <span className="hidden md:inline bg-[#BFDBFE] text-black px-1.5 py-0.2 border border-black font-extrabold">ระบบงานวางหลักประกัน</span>
              </div>
            </div>
          </div>

          {/* Zone 2: Navigation Links / Tabs with Neo-Brutalist Segmented Look */}
          <nav className="flex items-center gap-2 p-1.5 bg-[#F3F4F6] rounded-xl border-2 border-black shadow-[3px_3px_0px_0px_#000000]">
            <button
              onClick={() => setActiveTab('form')}
              className={`flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-extrabold rounded-lg border-2 transition-all duration-150 cursor-pointer ${
                activeTab === 'form'
                  ? 'bg-[#FFE500] text-black border-black shadow-[2px_2px_0px_0px_#000000] -translate-x-0.5 -translate-y-0.5'
                  : 'bg-white text-neutral-800 border-transparent hover:border-black hover:bg-neutral-100 active:translate-x-[1px] active:translate-y-[1px]'
              }`}
            >
              <FileEdit className="w-4 h-4 text-black stroke-[2.5]" />
              <span>แบบฟอร์มบันทึก</span>
            </button>

            <button
              onClick={() => setActiveTab('stats')}
              className={`flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-extrabold rounded-lg border-2 transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'stats'
                  ? 'bg-[#6EE7B7] text-black border-black shadow-[2px_2px_0px_0px_#000000] -translate-x-0.5 -translate-y-0.5'
                  : 'bg-white text-neutral-800 border-transparent hover:border-black hover:bg-neutral-100 active:translate-x-[1px] active:translate-y-[1px]'
              }`}
            >
              <BarChart3 className="w-4 h-4 text-black stroke-[2.5]" />
              <span>สถิติ & รายงาน</span>
            </button>
          </nav>

          {/* Zone 3: Live Status & Manage Webhook Button */}
          <div className="flex items-center gap-2.5">
            {/* Toggle Full Width Screen Button */}
            <button
              type="button"
              onClick={toggleFullWidth}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black text-xs font-extrabold transition-all duration-150 cursor-pointer shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0px_0px_#000000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none ${
                isFullWidth
                  ? 'bg-[#60A5FA] text-black'
                  : 'bg-white hover:bg-[#FEF08A] text-black'
              }`}
              title={isFullWidth ? 'คลิกเพื่อสลับกลับเป็นมุมมองขนาดมาตรฐาน' : 'คลิกเพื่อขยายหน้าจอแสดงผลเต็มพื้นที่ 100%'}
            >
              {isFullWidth ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span className="hidden sm:inline">ย่อขนาด</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-black stroke-[2.5]" />
                  <span className="hidden sm:inline">ขยายเต็มจอ</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (isAdminUnlocked) {
                  setShowWebhookModal(true);
                } else {
                  setShowPasswordModal(true);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#E9D5FF] hover:bg-[#D8B4FE] text-black text-xs font-extrabold transition-all duration-150 shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0px_0px_#000000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none cursor-pointer"
              title="เปิดหน้าต่างตั้งค่า ผู้พัฒนาระบบ (ต้องใช้รหัสผ่าน)"
            >
              <Settings2 className="w-3.5 h-3.5 text-black stroke-[2.5]" />
              <span>ผู้พัฒนาระบบ</span>
            </button>

            <div className="hidden sm:flex items-center gap-2 text-xs bg-[#FDE68A] border-2 border-black px-3.5 py-1.5 rounded-lg shadow-[3px_3px_0px_0px_#000000]">
              <span className="w-2.5 h-2.5 bg-[#22C55E] border border-black" />
              <span className="font-extrabold text-black">ปีงบประมาณ พ.ศ. ๒๕๖๙</span>
            </div>
          </div>

        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 py-6 px-4 sm:px-6">
        <div className={layoutContainerClass}>
        {/* Google Sheets Connection & Sync Bar (Hidden by default, unlocked with password) */}
        <GoogleSheetsBar
          user={user}
          accessToken={accessToken}
          records={records}
          onLogin={() => handleGoogleLogin(false)}
          onLogout={handleGoogleLogout}
          onNotify={showToast}
          onPullFromSheet={handlePullFromSheet}
          showWebhookModal={showWebhookModal}
          onCloseWebhookModal={() => setShowWebhookModal(false)}
          onOpenWebhookModal={() => {
            if (isAdminUnlocked) {
              setShowWebhookModal(true);
            } else {
              setShowPasswordModal(true);
            }
          }}
          isAdminUnlocked={isAdminUnlocked}
          onLockAdmin={() => {
            try {
              sessionStorage.removeItem('doe_admin_unlocked');
            } catch {}
            setIsAdminUnlocked(false);
            setShowWebhookModal(false);
            showToast('ซ่อนหัวข้อการเชื่อมต่อเรียบร้อยแล้ว');
          }}
          lastSyncTime={lastSyncTime}
          syncCountdown={syncCountdown}
          isAutoSyncing={isAutoSyncing}
          onClearAllRecords={handleClearAllRecords}
          uiThemeConfig={uiThemeConfig}
          onSelectThemeConfig={handleUpdateThemeConfig}
          onOpenThemeGallery={() => setShowThemeModal(true)}
        />

        {activeTab === 'form' && (
          <div className="animate-in fade-in duration-200">
            <DepositForm
              onSave={handleSaveRecord}
              onDirtyChange={setIsFormDirty}
              isGoogleConnected={!!accessToken}
              onConnectGoogle={() => handleGoogleLogin(false)}
              hasWebhook={!!getAppsScriptUrl()}
              onOpenAdminRequestConfig={() => {
                if (isAdminUnlocked) {
                  setShowWebhookModal(true);
                } else {
                  setShowPasswordModal(true);
                }
              }}
            />
          </div>
        )}

        {activeTab === 'ledger' && (
          <div className="animate-in fade-in duration-200">
            <div className="w-full mb-4 flex items-center justify-between bg-[#FFE500] border-2 border-black p-4 rounded-xl shadow-[4px_4px_0px_0px_#000000]">
              <div>
                <h2 className="text-xl font-black text-black">
                  ทะเบียนประวัติการวางหลักประกัน
                </h2>
                <p className="text-xs font-bold text-neutral-800 mt-0.5">
                  รายการคำขอและใบเสร็จรับเงินค่าวางหลักประกันทั้งหมดในระบบ
                </p>
              </div>
            </div>
            <DepositLedger
              records={records}
              onViewReceipt={(rec) => setSelectedReceipt(rec)}
              onDeleteRecord={handleDeleteRecord}
              onSyncSingleRecord={handleSyncSingleRecord}
              onSyncAllRecords={handleSyncAllUnsyncedRecords}
            />
          </div>
        )}

        {activeTab === 'stats' && (
          <div className="animate-in fade-in duration-200">
            <div className="w-full mb-5 flex items-center justify-between bg-[#FFE500] border-3 border-black p-4 sm:p-5 rounded-xl shadow-[5px_5px_0px_0px_#000000]">
              <div>
                <h2 className="text-xl sm:text-2xl font-black text-black">
                  รายงานสรุปและสถิติภาพรวม
                </h2>
                <p className="text-xs font-bold text-neutral-800 mt-0.5">
                  ภาพรวมการจัดเก็บเงินหลักประกันคนต่างด้าวตามพระราชกำหนด
                </p>
              </div>
            </div>
            <DepositStats 
              records={records} 
              onNotify={showToast} 
              accessToken={accessToken}
              onRefreshFromSheet={handleRefreshSheet}
              isRefreshing={isRefreshingSheet}
              onClearAllRecords={handleClearAllRecords}
              lastSyncTime={lastSyncTime}
              syncCountdown={syncCountdown}
              isAutoSyncing={isAutoSyncing}
              onExportSuccess={handleExportSuccess}
            />
          </div>
        )}
        </div>
      </main>

      {/* UI Design Themes Gallery Modal */}
      <ThemeGalleryModal
        isOpen={showThemeModal}
        onClose={() => setShowThemeModal(false)}
        currentConfig={uiThemeConfig}
        onSelectConfig={handleUpdateThemeConfig}
      />

      {/* Official Receipt Modal */}
      {selectedReceipt && (
        <DepositReceiptModal
          record={selectedReceipt}
          onClose={() => setSelectedReceipt(null)}
        />
      )}

      {/* Pending Sync Queue Banner (แสดงเฉพาะเมื่อมีรายการรอส่งเข้า Google Sheet) */}
      {unsyncedCount > 0 && (
        <div className="fixed bottom-20 left-4 sm:bottom-6 sm:left-6 z-40 max-w-sm bg-[#FEF3C7] text-black px-4 py-3 rounded-xl border-3 border-black shadow-[4px_4px_0px_0px_#000000] flex items-center gap-3 print:hidden">
          <div className="w-9 h-9 rounded-lg bg-[#F59E0B] border-2 border-black flex items-center justify-center shrink-0">
            <CloudUpload className={`w-5 h-5 text-black stroke-[2.5] ${isRetryingQueue ? 'animate-bounce' : ''}`} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-black text-black leading-tight">
              รอส่งเข้า Google Sheet ({unsyncedCount} รายการ)
            </div>
            <div className="text-[11px] font-bold text-neutral-800 mt-0.5 leading-snug">
              {isRetryingQueue
                ? 'กำลังส่งข้อมูลเข้าคิว Google Sheet...'
                : 'บันทึกในเครื่องปลอดภัยแล้ว กำลังส่งซ้ำอัตโนมัติ'}
            </div>
          </div>
          <button
            type="button"
            disabled={isRetryingQueue}
            onClick={() => retryPendingQueue(true)}
            className="px-3 py-1.5 rounded-lg border-2 border-black bg-[#FFE500] hover:bg-[#FDE047] disabled:opacity-60 text-black text-xs font-black shrink-0 shadow-[2px_2px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none cursor-pointer flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 stroke-[2.5] ${isRetryingQueue ? 'animate-spin' : ''}`} />
            <span>ส่งซ้ำทันที</span>
          </button>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-[#FFE500] text-black px-4 py-3 rounded-xl border-3 border-black shadow-[5px_5px_0px_0px_#000000] flex items-center gap-2.5 text-xs sm:text-sm font-extrabold animate-in slide-in-from-bottom duration-200 print:hidden">
          <CheckCircle className="w-5 h-5 text-black shrink-0 stroke-[2.5]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Version Update Notification Banner */}
      <VersionUpdateBanner
        hasNewVersion={hasNewVersion}
        newVersionInfo={newVersionInfo}
        autoUpdateSecondsLeft={autoUpdateSecondsLeft}
        isWaitingForIdle={isWaitingForIdle}
        isAutoUpdatePaused={isAutoUpdatePaused}
        onUpdate={applyUpdate}
        onPauseAutoUpdate={pauseAutoUpdate}
        onResumeAutoUpdate={resumeAutoUpdate}
        onDismiss={dismissUpdate}
      />

      {/* Real-time Officer Position Update Notification Banner (for all open devices) */}
      <PositionUpdateBanner
        update={positionUpdateAlert}
        onDismiss={() => setPositionUpdateAlert(null)}
      />

      {/* Offline Indicator */}
      <OfflineIndicator />

      {/* Robot Notification Mascot */}
      <RobotHelpWidget onNotify={showToast} accessToken={accessToken} />

      {/* Webhook Admin Password Modal */}
      <WebhookPasswordModal
        isOpen={showPasswordModal}
        onClose={() => setShowPasswordModal(false)}
        onSuccess={handlePasswordSuccess}
      />

    </div>
  );
}
