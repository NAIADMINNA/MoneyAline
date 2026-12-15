import React, { useState, useEffect, useRef } from 'react';
import { 
  FileSpreadsheet, 
  ExternalLink, 
  RefreshCw, 
  CheckCircle2, 
  AlertCircle, 
  LogOut, 
  UserCheck,
  ShieldCheck,
  ArrowRight,
  Download,
  Settings2,
  Copy,
  Check,
  X,
  Globe,
  EyeOff,
  RotateCcw,
  Hash,
  Sparkles,
  Palette,
  Briefcase,
  Plus,
  Trash2,
  BellRing,
  Save,
  Monitor,
  Clock,
  Search,
  PlayCircle,
  FileImage
} from 'lucide-react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase';
import { firebaseAdminSignIn } from '../services/googleAuth';
import { CURRENT_APP_VERSION, broadcastAppUpdate } from '../utils/versionCheck';
import { 
  SPREADSHEET_ID, 
  batchAppendRecordsToSheet, 
  fetchRecordsFromSheet,
  getAppsScriptUrl,
  setAppsScriptUrl,
  batchAppendViaAppsScript,
  forceUpdateSheetHeaders,
  restructureSheetDataToSingleWorkerRows,
  restructureViaAppsScript,
  appendRecordViaAppsScript,
  syncOfficerPositionsToSheet,
  checkAppsScriptHealth,
  AppsScriptHealthResult
} from '../services/googleSheets';
import {
  saveOfficerPositionsToFirestore,
  fetchOfficerPositionsFromFirestore,
  fetchOfficerPositionsWithMetaFromFirestore,
  MAX_OFFICER_POSITIONS,
  MAX_OFFICER_POSITION_LENGTH,
} from '../services/firestorePositions';
import {
  ActiveClientRecord,
  getLocalClientId,
  ONLINE_WINDOW_MS,
  subscribeActiveClientsForAdmin,
} from '../services/firestorePresence';
import { DepositRecord } from '../types/deposit';
import { 
  getRequestNumberConfig, 
  saveRequestNumberConfig, 
  generateSampleRequestNumber, 
  formatRequestConfigSummary,
  parseAllowedPrefixes,
  RequestNumberConfig, 
  DEFAULT_REQUEST_CONFIG 
} from '../utils/requestNumberConfig';
import { exportDatabaseToCSV } from '../utils/csvDatabaseExport';
import {
  UI_THEME_PRESETS,
  UIThemeConfig,
  getUIThemePreset,
} from '../utils/themeConfig';
import {
  DEFAULT_OFFICER_POSITIONS,
  getOfficerPositions,
  saveOfficerPositions,
  applyRemoteOfficerPositions,
  sortOfficerPositionsAlphabetically,
  OFFICER_POSITIONS_EVENT,
} from '../utils/officerPositionConfig';
import { AdminCorrectionInbox } from './AdminCorrectionInbox';
import { VideoTutorialModal } from './VideoTutorialModal';
import { InfographicManualModal } from './InfographicManualModal';

interface GoogleSheetsBarProps {
  user: User | null;
  accessToken: string | null;
  records: DepositRecord[];
  onLogin: () => void;
  onLogout: () => void;
  onNotify: (msg: string) => void;
  onPullFromSheet?: (records: DepositRecord[]) => void;
  onWebhookChange?: (url: string | null) => void;
  showWebhookModal?: boolean;
  onCloseWebhookModal?: () => void;
  onOpenWebhookModal?: () => void;
  isAdminUnlocked?: boolean;
  onLockAdmin?: () => void;
  lastSyncTime?: string;
  syncCountdown?: number;
  isAutoSyncing?: boolean;
  onClearAllRecords?: () => void;
  uiThemeConfig?: UIThemeConfig;
  onSelectThemeConfig?: (newConfig: UIThemeConfig, notifyMsg?: string) => void;
  onOpenThemeGallery?: () => void;
}

export const GoogleSheetsBar: React.FC<GoogleSheetsBarProps> = ({
  user,
  accessToken,
  records,
  onLogin,
  onLogout,
  onNotify,
  onPullFromSheet,
  onWebhookChange,
  showWebhookModal: showWebhookModalProp,
  onCloseWebhookModal,
  onOpenWebhookModal,
  isAdminUnlocked = false,
  onLockAdmin,
  lastSyncTime,
  syncCountdown = 20,
  isAutoSyncing = false,
  onClearAllRecords,
  uiThemeConfig,
  onSelectThemeConfig,
  onOpenThemeGallery,
}) => {
  const [isSyncing, setIsSyncing] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [showConfirmSync, setShowConfirmSync] = useState(false);
  const [syncResult, setSyncResult] = useState<{ count: number; sheetTitle: string } | null>(null);

  // Webhook state (Default false until password unlocked)
  const [internalShowWebhookModal, setInternalShowWebhookModal] = useState(false);
  const showWebhookModal = showWebhookModalProp !== undefined ? showWebhookModalProp : internalShowWebhookModal;
  const setShowWebhookModal = (open: boolean) => {
    if (!open && onCloseWebhookModal) onCloseWebhookModal();
    if (open && onOpenWebhookModal) onOpenWebhookModal();
    setInternalShowWebhookModal(open);
  };

  const [showVideoTutorial, setShowVideoTutorial] = useState(false);
  const [showInfographicManual, setShowInfographicManual] = useState(false);

  const [inputUrl, setInputUrl] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [webhookUrl, setWebhookState] = useState<string | null>(() => getAppsScriptUrl());
  const [isCheckingWebhook, setIsCheckingWebhook] = useState(false);
  const [webhookHealth, setWebhookHealth] = useState<AppsScriptHealthResult | null>(null);

  // Request number configuration state
  const [reqConfig, setReqConfig] = useState<RequestNumberConfig>(() => getRequestNumberConfig());
  const [inputPrefix, setInputPrefix] = useState(reqConfig.prefix);
  const [inputLength, setInputLength] = useState<number | string>(reqConfig.length);
  const [inputEnabled, setInputEnabled] = useState(reqConfig.enabled);
  const [inputAllowAlphanumeric, setInputAllowAlphanumeric] = useState<boolean>(Boolean(reqConfig.allowAlphanumeric));

  // Officer positions list state (Admin customizable & synced in real time via Firebase Firestore)
  const [officerPositions, setOfficerPositions] = useState<string[]>(() => getOfficerPositions());
  const [newPositionInput, setNewPositionInput] = useState('');
  const [positionFilterQuery, setPositionFilterQuery] = useState('');
  const [isSyncingPositions, setIsSyncingPositions] = useState(false);
  const [isSigningInAdmin, setIsSigningInAdmin] = useState(false);
  const [positionSyncError, setPositionSyncError] = useState<string | null>(null);
  const [hasUnsavedPositionChanges, setHasUnsavedPositionChanges] = useState(false);
  const hasUnsavedPositionChangesRef = useRef(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [firestoreLastSaved, setFirestoreLastSaved] = useState<string | null>(null);
  const [latestCloudPositionsAtMs, setLatestCloudPositionsAtMs] = useState<number>(0);
  const [activeClients, setActiveClients] = useState<ActiveClientRecord[]>([]);
  const [presenceError, setPresenceError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const localClientId = getLocalClientId();

  useEffect(() => {
    hasUnsavedPositionChangesRef.current = hasUnsavedPositionChanges;
  }, [hasUnsavedPositionChanges]);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser) {
        setPositionSyncError(null);
      }
    });
    const handlePositionsEvent = () => {
      if (!hasUnsavedPositionChangesRef.current) {
        setOfficerPositions(getOfficerPositions());
      }
    };
    window.addEventListener(OFFICER_POSITIONS_EVENT, handlePositionsEvent);
    return () => {
      unsubAuth();
      window.removeEventListener(OFFICER_POSITIONS_EVENT, handlePositionsEvent);
    };
  }, []);

  useEffect(() => {
    if (showWebhookModal) {
      const current = getRequestNumberConfig();
      setReqConfig(current);
      setInputPrefix(current.prefix);
      setInputLength(current.length);
      setInputEnabled(current.enabled);
      setInputAllowAlphanumeric(Boolean(current.allowAlphanumeric));
      setOfficerPositions(getOfficerPositions());
      setNewPositionInput('');
      setPositionFilterQuery('');
      setHasUnsavedPositionChanges(false);
      setPositionSyncError(null);
      setNowTick(Date.now());

      // ดึงรายการตำแหน่งล่าสุด + เวลาอัปเดตล่าสุดจากฐานข้อมูลกลาง Firebase Firestore เมื่อเปิดหน้าต่าง
      fetchOfficerPositionsWithMetaFromFirestore()
        .then((remoteMeta) => {
          if (remoteMeta) {
            if (remoteMeta.updatedAtMillis) {
              setLatestCloudPositionsAtMs(remoteMeta.updatedAtMillis);
              setFirestoreLastSaved(
                new Date(remoteMeta.updatedAtMillis).toLocaleTimeString('th-TH', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })
              );
            }
            if (remoteMeta.positions.length > 0 && !hasUnsavedPositionChangesRef.current) {
              const changed = applyRemoteOfficerPositions(remoteMeta.positions, true);
              if (changed) {
                setOfficerPositions(remoteMeta.positions);
              }
            }
          }
        })
        .catch(() => {});
    }
  }, [showWebhookModal]);

  // Admin-only live subscription to online clients & their latest position sync acknowledgements
  // Attached ONLY while the Admin modal is open and Firebase Admin is signed in (quota-efficient).
  useEffect(() => {
    if (!showWebhookModal || !firebaseUser) {
      setActiveClients([]);
      setPresenceError(null);
      return;
    }

    setPresenceError(null);
    const unsubPresence = subscribeActiveClientsForAdmin(
      (clients) => {
        setActiveClients(clients);
        setPresenceError(null);
        setNowTick(Date.now());
      },
      (errMsg) => {
        setPresenceError(errMsg);
      }
    );

    const tickTimer = setInterval(() => {
      setNowTick(Date.now());
    }, 15000);

    return () => {
      unsubPresence();
      clearInterval(tickTimer);
    };
  }, [showWebhookModal, firebaseUser]);

  const handleFirebaseAdminSignIn = async (): Promise<User | null> => {
    setIsSigningInAdmin(true);
    setPositionSyncError(null);
    try {
      const signedInUser = await firebaseAdminSignIn();
      if (signedInUser) {
        setFirebaseUser(signedInUser);
        onNotify(`เข้าสู่ระบบแอดมิน Firebase สำเร็จ (${signedInUser.email})`);
        return signedInUser;
      }
      return null;
    } catch (err: any) {
      const msg = err?.message || 'เข้าสู่ระบบแอดมินไม่สำเร็จ โปรดลองใหม่อีกครั้ง';
      setPositionSyncError(msg);
      onNotify(msg);
      return null;
    } finally {
      setIsSigningInAdmin(false);
    }
  };

  const parseDraftPositionCandidates = (rawInput: string, baseList: string[]) => {
    const existingSet = new Set(baseList);
    const candidates = rawInput
      .split(/[,\n]+/)
      .map((s) => s.trim().slice(0, MAX_OFFICER_POSITION_LENGTH))
      .filter(Boolean);

    const addedItems: string[] = [];
    const duplicateItems: string[] = [];
    for (const candidate of candidates) {
      if (existingSet.has(candidate)) {
        duplicateItems.push(candidate);
      } else {
        existingSet.add(candidate);
        addedItems.push(candidate);
      }
    }
    const nextList = sortOfficerPositionsAlphabetically([...baseList, ...addedItems]).slice(0, MAX_OFFICER_POSITIONS);
    return { nextList, addedItems, duplicateItems };
  };

  const pushPositionsToCloud = async (list: string[], successMessage: string): Promise<boolean> => {
    setIsSyncingPositions(true);
    setPositionSyncError(null);
    try {
      // หากยังไม่ได้เข้าสู่ระบบแอดมิน Firebase Auth ให้เปิดหน้าต่างล็อกอิน Google แอดมินให้อัตโนมัติทันที
      if (!auth.currentUser) {
        const signedIn = await handleFirebaseAdminSignIn();
        if (!signedIn) {
          const msg = 'ยังไม่ได้เข้าสู่ระบบ Google แอดมิน (adjeabna@gmail.com) จึงยังไม่สามารถบันทึกลง Firebase Firestore และแจ้งเตือนเครื่องอื่นได้';
          setPositionSyncError(msg);
          onNotify(msg);
          return false;
        }
      }

      const savedLocal = saveOfficerPositions(list.slice(0, MAX_OFFICER_POSITIONS), true);
      setOfficerPositions(savedLocal);

      // 1. บันทึกลงฐานข้อมูลกลาง Firebase Firestore (ซิงค์เรียลไทม์ + แจ้งเตือนทุกเครื่องที่เปิดใช้งานทันที)
      const fbResult = await saveOfficerPositionsToFirestore(savedLocal);

      // 2. ซิงค์สำรองลง Google Sheet แท็บ Positions ด้วย (แบบไม่บล็อก)
      syncOfficerPositionsToSheet(savedLocal, accessToken).catch(() => {});

      if (fbResult.synced) {
        const nowStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setFirestoreLastSaved(nowStr);
        setHasUnsavedPositionChanges(false);
        setPositionSyncError(null);
        // อ่านเวลาอัปเดตจริงจากเซิร์ฟเวอร์เพื่อให้ตารางสถานะเครื่องออนไลน์เทียบเวอร์ชันล่าสุดได้แม่นยำ 100%
        fetchOfficerPositionsWithMetaFromFirestore()
          .then((meta) => {
            if (meta?.updatedAtMillis) {
              setLatestCloudPositionsAtMs(meta.updatedAtMillis);
            }
          })
          .catch(() => {});
        onNotify(`${successMessage} และส่งแจ้งเตือนไปยังทุกเครื่องที่เปิดใช้งานเรียบร้อยแล้ว!`);
        return true;
      } else {
        const errMsg = fbResult.message || 'ไม่สามารถบันทึกลง Firebase Firestore ได้';
        setPositionSyncError(errMsg);
        onNotify(errMsg);
        return false;
      }
    } catch (err: any) {
      const errMsg = err?.message || 'เกิดข้อผิดพลาดในการบันทึกลง Firebase Firestore โปรดลองใหม่อีกครั้ง';
      setPositionSyncError(errMsg);
      onNotify(errMsg);
      return false;
    } finally {
      setIsSyncingPositions(false);
    }
  };

  const handleAddOfficerPosition = () => {
    const trimmed = newPositionInput.trim();
    if (!trimmed) {
      onNotify('กรุณากรอกชื่อตำแหน่งที่ต้องการเพิ่ม');
      return;
    }
    if (officerPositions.length >= MAX_OFFICER_POSITIONS) {
      onNotify(`สามารถเพิ่มได้สูงสุด ${MAX_OFFICER_POSITIONS} ตำแหน่ง`);
      return;
    }

    const { nextList, addedItems, duplicateItems } = parseDraftPositionCandidates(trimmed, officerPositions);
    setNewPositionInput('');

    if (addedItems.length > 0) {
      setOfficerPositions(nextList);
      setHasUnsavedPositionChanges(true);
      const label =
        addedItems.length === 1
          ? `เพิ่มตำแหน่ง "${addedItems[0]}" ในรายการแก้ไขแล้ว`
          : `เพิ่มตำแหน่งใหม่ ${addedItems.length} รายการแล้ว`;
      const dupNote = duplicateItems.length > 0 ? ` (ข้ามซ้ำ ${duplicateItems.length})` : '';
      onNotify(`${label}${dupNote} — กด "บันทึกตำแหน่ง & แจ้งเตือนทุกเครื่อง" เพื่อยืนยัน`);
    } else {
      onNotify(`ตำแหน่ง "${duplicateItems[0] || trimmed}" มีอยู่ในรายการแล้ว`);
    }
  };

  const handleRemoveOfficerPosition = (pos: string) => {
    if (officerPositions.length <= 1) {
      onNotify('ต้องมีรายการตำแหน่งอย่างน้อย 1 รายการในระบบ');
      return;
    }
    const updated = officerPositions.filter((item) => item !== pos);
    setOfficerPositions(updated);
    setHasUnsavedPositionChanges(true);
    onNotify(`ลบตำแหน่ง "${pos}" ออกจากรายการแก้ไขแล้ว — กด "บันทึกตำแหน่ง & แจ้งเตือนทุกเครื่อง" เพื่อยืนยัน`);
  };

  const handleResetOfficerPositions = () => {
    const restored = sortOfficerPositionsAlphabetically(DEFAULT_OFFICER_POSITIONS);
    setOfficerPositions(restored);
    setHasUnsavedPositionChanges(true);
    onNotify(`เตรียมคืนค่ารายการตำแหน่งเริ่มต้น (${restored.length} ตำแหน่ง) — กด "บันทึกตำแหน่ง & แจ้งเตือนทุกเครื่อง" เพื่อยืนยัน`);
  };

  const handlePullPositionsFromFirestore = async () => {
    setIsSyncingPositions(true);
    try {
      const remotePos = await fetchOfficerPositionsFromFirestore();
      if (remotePos && remotePos.length > 0) {
        applyRemoteOfficerPositions(remotePos, true);
        setOfficerPositions(remotePos);
        setHasUnsavedPositionChanges(false);
        onNotify(`ดึงรายการตำแหน่งจาก Firebase Firestore สำเร็จ (${remotePos.length} ตำแหน่ง)`);
      } else {
        onNotify('ยังไม่มีข้อมูลรายการตำแหน่งบน Firebase Firestore กรุณากด "บันทึกตำแหน่ง & แจ้งเตือนทุกเครื่อง" เพื่ออัปโหลดรายการเริ่มต้นขึ้นฐานข้อมูลกลางครับ');
      }
    } catch {
      onNotify('ไม่สามารถดึงรายการตำแหน่งจาก Firebase Firestore ได้ โปรดลองใหม่อีกครั้ง');
    } finally {
      setIsSyncingPositions(false);
    }
  };

  const handleSaveAndBroadcastPositions = async () => {
    let finalList = [...officerPositions];
    if (newPositionInput.trim()) {
      const { nextList } = parseDraftPositionCandidates(newPositionInput.trim(), finalList);
      finalList = nextList;
      setNewPositionInput('');
    }
    await pushPositionsToCloud(finalList, `บันทึกรายการตำแหน่งทั้งหมด ${finalList.length} รายการ`);
  };

  const handleResetReqConfig = () => {
    setInputPrefix(DEFAULT_REQUEST_CONFIG.prefix);
    setInputLength(DEFAULT_REQUEST_CONFIG.length);
    setInputEnabled(DEFAULT_REQUEST_CONFIG.enabled);
    setInputAllowAlphanumeric(Boolean(DEFAULT_REQUEST_CONFIG.allowAlphanumeric));
  };

  useEffect(() => {
    setInputUrl(webhookUrl || '');
  }, [webhookUrl]);

  const sheetUrl = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit`;

  const appsScriptSnippet = `// === DOE Deposit System Webhook v2.2 (Batch + Dedup + Correction Tab & Status Sync) ===
function getPositionsList_(ss) {
  var posSheet = ss.getSheetByName('Positions');
  if (!posSheet || posSheet.getLastRow() <= 1) return null;
  var vals = posSheet.getRange(2, 1, posSheet.getLastRow() - 1, 1).getDisplayValues();
  var list = [];
  for (var i = 0; i < vals.length; i++) {
    var name = String(vals[i][0] || '').trim();
    if (name) list.push(name);
  }
  return list;
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : '';
    if (action === 'ping') {
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        version: "v2.2-batch",
        supportsCorrections: true
      })).setMimeType(ContentService.MimeType.JSON);
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var positions = getPositionsList_(ss);

    if (action === 'get_positions') {
      return ContentService.createTextOutput(JSON.stringify({ status: "success", positions: positions, version: "v2.2-batch" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var sheet = ss.getSheets()[0];
    var data = sheet.getDataRange().getDisplayValues();
    // ตัดแถวหัวตารางออก
    var rows = data.length > 1 ? data.slice(1) : [];
    return ContentService.createTextOutput(JSON.stringify({ status: "success", values: rows, positions: positions, version: "v2.2-batch" }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  // รอคิวสูงสุด 30 วินาที ป้องกันหลายเครื่องเขียนทับแถวกัน
  var locked = lock.tryLock(30000);
  if (!locked) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Server busy, lock timeout" }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');

    // กรณีแอดมินเพิ่ม/ลบรายการตำแหน่งเจ้าหน้าที่ -> เก็บในแท็บ "Positions"
    if (data.action === 'save_positions' && Array.isArray(data.positions)) {
      var posSheet = ss.getSheetByName('Positions');
      if (!posSheet) {
        posSheet = ss.insertSheet('Positions');
      }
      posSheet.clearContents();
      var posRows = [['ตำแหน่งเจ้าหน้าที่ (Position List)']];
      for (var p = 0; p < data.positions.length; p++) {
        var pName = String(data.positions[p] || '').trim();
        if (pName) posRows.push([pName]);
      }
      posSheet.getRange(1, 1, posRows.length, 1).setValues(posRows);
      SpreadsheetApp.flush();
      return ContentService.createTextOutput(JSON.stringify({ status: "success", count: posRows.length - 1 }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // กรณีเจ้าหน้าที่แจ้งแก้ไขข้อมูลที่บันทึกผิดผ่านหุ่นยนต์ JEABNAKUB -> บันทึกลงแท็บ "แจ้งแก้ไขข้อมูล"
    if (data.action === 'submit_correction_request') {
      var corrSheet = ss.getSheetByName('แจ้งแก้ไขข้อมูล');
      if (!corrSheet) {
        corrSheet = ss.insertSheet('แจ้งแก้ไขข้อมูล');
      }
      var corrHeaders = [
        'ลำดับ', 'วัน-เวลาที่แจ้ง', 'รหัสเรื่อง', 'สำนักงานจัดหางาน', 'ภูมิภาค',
        'เลขประจำตัวแรงงาน (13 หลัก)', 'รายละเอียดที่ต้องการแก้ไข',
        'ชื่อผู้แจ้ง', 'เบอร์โทรศัพท์ผู้แจ้ง', 'สถานะ', 'หมายเหตุแอดมิน', 'วัน-เวลาที่อัปเดตสถานะ'
      ];
      if (corrSheet.getLastRow() === 0) {
        corrSheet.getRange(1, 1, 1, corrHeaders.length).setValues([corrHeaders]);
      }

      // ป้องกันการบันทึกซ้ำตามรหัสเรื่องในคอลัมน์ C
      var incomingReqId = String(data.requestId || '').trim();
      if (incomingReqId && corrSheet.getLastRow() > 1) {
        var existingIds = corrSheet.getRange(2, 3, corrSheet.getLastRow() - 1, 1).getDisplayValues();
        for (var ex = 0; ex < existingIds.length; ex++) {
          if (String(existingIds[ex][0] || '').trim() === incomingReqId) {
            return ContentService.createTextOutput(JSON.stringify({
              status: "success",
              correctionSaved: true,
              duplicateSkipped: true,
              row: ex + 2,
              version: "v2.2-batch"
            })).setMimeType(ContentService.MimeType.JSON);
          }
        }
      }

      var nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss');
      var nextRow = corrSheet.getLastRow() + 1;
      var workerIdText = String(data.workerId13 || '').replace(/\\D/g, '').slice(0, 13);
      var phoneText = String(data.reporterPhone || '').trim();
      var initStatusLabel = data.status === 'resolved' ? 'แก้ไขแล้ว' : 'รอดำเนินการ';
      var corrRow = [
        nextRow - 1,
        nowStr,
        incomingReqId,
        String(data.employmentOffice || ''),
        String(data.region || ''),
        "'" + workerIdText,
        String(data.details || ''),
        String(data.reporterName || ''),
        "'" + phoneText,
        initStatusLabel,
        String(data.adminNote || ''),
        data.status === 'resolved' ? nowStr : ''
      ];
      corrSheet.getRange(nextRow, 1, 1, corrRow.length).setValues([corrRow]);
      SpreadsheetApp.flush();

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        correctionSaved: true,
        row: nextRow,
        version: "v2.2-batch"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // กรณีแอดมินกด "แก้ไขแล้ว" / เปลี่ยนสถานะ -> อัปเดตคอลัมน์สถานะและหมายเหตุในแท็บ "แจ้งแก้ไขข้อมูล" ให้อัตโนมัติ
    if (data.action === 'update_correction_status') {
      var corrSheetUpd = ss.getSheetByName('แจ้งแก้ไขข้อมูล');
      if (!corrSheetUpd || corrSheetUpd.getLastRow() <= 1) {
        return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Correction sheet not found" }))
          .setMimeType(ContentService.MimeType.JSON);
      }

      var targetId = String(data.requestId || '').trim();
      var idColValues = corrSheetUpd.getRange(2, 3, corrSheetUpd.getLastRow() - 1, 1).getDisplayValues();
      var foundRow = -1;
      for (var k = 0; k < idColValues.length; k++) {
        if (String(idColValues[k][0] || '').trim() === targetId) {
          foundRow = k + 2;
          break;
        }
      }

      if (foundRow === -1) {
        return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Request ID not found in sheet" }))
          .setMimeType(ContentService.MimeType.JSON);
      }

      // เติมหัวคอลัมน์ K-L หากเป็นชีตเก่าที่สร้างไว้ 10 คอลัมน์
      if (corrSheetUpd.getLastColumn() < 12) {
        corrSheetUpd.getRange(1, 11, 1, 2).setValues([['หมายเหตุแอดมิน', 'วัน-เวลาที่อัปเดตสถานะ']]);
      }

      var statusLabel = data.status === 'resolved' ? 'แก้ไขแล้ว' : 'รอดำเนินการ';
      var updTimeStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss');
      corrSheetUpd.getRange(foundRow, 10, 1, 3).setValues([[
        statusLabel,
        String(data.adminNote || '').trim(),
        updTimeStr
      ]]);
      SpreadsheetApp.flush();

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        statusUpdated: true,
        row: foundRow,
        version: "v2.2-batch"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ป้องกันการบันทึกซ้ำ (Idempotency) เมื่อระบบส่งซ้ำอัตโนมัติด้วย batchId เดิม
    var cache = CacheService.getScriptCache();
    var batchId = data.batchId ? String(data.batchId).trim() : '';
    var cacheKey = batchId ? ('batch_' + batchId.slice(0, 120)) : '';
    if (cacheKey) {
      var existingCount = cache.get(cacheKey);
      if (existingCount) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          count: Number(existingCount) || 1,
          duplicateSkipped: true,
          version: "v2-batch"
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    var sheet = ss.getSheets()[0];
    var headers = [
      'ลำดับที่', 'วันที่ชำระเงิน', 'เลขที่คำขอ', 'เล่มที่ใบเสร็จ', 'เลขที่ใบเสร็จ',
      'ประเภทนายจ้าง', 'เลขประจำตัวผู้เสียภาษี/บัตรประชาชน',
      'ชื่อนายจ้าง/สถานประกอบการ', 'เบอร์โทรศัพท์',
      'ประเภทคนต่างด้าว', 'จำนวนแรงงาน (คน)', 'อัตราต่อคน (บาท)', 'จำนวนเงินรวม (บาท)',
      'จำนวนเงินตัวอักษร', 'เลขประจำตัวคนต่างด้าว (13 หลัก)', 'ชื่อ-นามสกุลคนต่างด้าว', 'สัญชาติ',
      'สำนักงานจัดหางานที่รับคำขอ', 'เจ้าหน้าที่ผู้รับเงิน', 'ตำแหน่งเจ้าหน้าที่', 'หมายเหตุ', 'Timestamp'
    ];

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }

    // รองรับทั้งแบบกลุ่มแรงงานหลายแถว (rows) และแถวเดียว (row)
    var rawRows = Array.isArray(data.rows) ? data.rows : (Array.isArray(data.row) ? [data.row] : []);
    var numCols = headers.length;
    for (var c = 0; c < rawRows.length; c++) {
      if (Array.isArray(rawRows[c]) && rawRows[c].length > numCols) {
        numCols = rawRows[c].length;
      }
    }

    var startRow = sheet.getLastRow() + 1;
    var cleanRows = [];
    for (var i = 0; i < rawRows.length; i++) {
      var r = rawRows[i];
      if (!Array.isArray(r) || r.length === 0) continue;
      var normalized = [];
      for (var col = 0; col < numCols; col++) {
        normalized.push(col < r.length && r[col] !== undefined && r[col] !== null ? r[col] : '');
      }
      normalized[0] = (startRow - 1) + cleanRows.length; // ลำดับที่ต่อเนื่องแม่นยำตามแถวจริง
      cleanRows.push(normalized);
    }

    if (cleanRows.length === 0) {
      return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "No rows provided" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // เขียนข้อมูลทุกแถวพร้อมกันในคำสั่งเดียว (เร็วกว่า appendRow 5-10 เท่า และลดเวลาถือ Lock)
    sheet.getRange(startRow, 1, cleanRows.length, numCols).setValues(cleanRows);
    SpreadsheetApp.flush();

    if (cacheKey) {
      cache.put(cacheKey, String(cleanRows.length), 21600); // จำรหัสชุดงาน 6 ชม. กันซ้ำเมื่อ Retry
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      count: cleanRows.length,
      startRow: startRow,
      version: "v2-batch"
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}`;

  const [isUpdatingHeaders, setIsUpdatingHeaders] = useState(false);

  const handleUpdateHeaders = async () => {
    if (!accessToken) {
      onLogin();
      return;
    }
    setIsUpdatingHeaders(true);
    try {
      await forceUpdateSheetHeaders(accessToken, SPREADSHEET_ID);
      onNotify('อัปเดตหัวตารางใน Google Sheet เป็น 22 คอลัมน์ (มี "ประเภทนายจ้าง" และลบ "ช่องทางการชำระเงิน" / "ที่ตั้งสถานที่ทำงาน" ออกแล้ว) เรียบร้อยครับ!');
    } catch (err: any) {
      onNotify('เกิดข้อผิดพลาดในการอัปเดตหัวตาราง: ' + (err.message || 'โปรดลองใหม่อีกครั้ง'));
    } finally {
      setIsUpdatingHeaders(false);
    }
  };

  const handleCopyCode = () => {
    navigator.clipboard.writeText(appsScriptSnippet);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2500);
    onNotify('คัดลอกโค้ด Google Apps Script แล้ว นำไปวางในสเปรดชีตได้เลย');
  };

  const buildFinalRequestConfig = (): RequestNumberConfig => {
    const parsedLength = Number(inputLength);
    const validLength = isNaN(parsedLength) || parsedLength <= 0 ? DEFAULT_REQUEST_CONFIG.length : parsedLength;
    const cleanPrefix = (inputPrefix || '').trim();
    const prefixes = parseAllowedPrefixes(cleanPrefix);
    const maxPrefixLen = prefixes.length > 0 ? Math.max(...prefixes.map(p => p.length)) : 1;
    return {
      prefix: cleanPrefix,
      length: Math.max(maxPrefixLen, validLength),
      enabled: inputEnabled,
      allowAlphanumeric: inputAllowAlphanumeric,
    };
  };

  const handleSaveRequestConfigOnly = () => {
    const finalConfig = buildFinalRequestConfig();
    saveRequestNumberConfig(finalConfig);
    setReqConfig(finalConfig);
    onNotify(`บันทึกเงื่อนไขเลขที่คำขอเรียบร้อยแล้ว (${formatRequestConfigSummary(finalConfig)})`);
  };

  const handleSaveWebhook = async () => {
    const trimmed = inputUrl.trim();
    setAppsScriptUrl(trimmed || null);
    setWebhookState(trimmed || null);
    if (onWebhookChange) onWebhookChange(trimmed || null);

    // บันทึกการกำหนดเงื่อนไขเลขที่คำขอ (Request Number Format Configuration)
    const finalConfig = buildFinalRequestConfig();
    saveRequestNumberConfig(finalConfig);
    setReqConfig(finalConfig);

    // หากแอดมินมีการปรับแก้รายการตำแหน่ง หรือพิมพ์ชื่อตำแหน่งค้างไว้ -> บันทึกขึ้น Firebase Firestore และแจ้งเตือนทุกเครื่องทันที
    const shouldSavePositions = hasUnsavedPositionChanges || Boolean(newPositionInput.trim());
    if (shouldSavePositions) {
      let finalList = [...officerPositions];
      if (newPositionInput.trim()) {
        const { nextList } = parseDraftPositionCandidates(newPositionInput.trim(), finalList);
        finalList = nextList;
        setNewPositionInput('');
      }
      const synced = await pushPositionsToCloud(
        finalList,
        `บันทึกการตั้งค่าและรายการตำแหน่ง (${finalList.length} ตำแหน่ง)`
      );
      if (synced) {
        setShowWebhookModal(false);
      }
      return;
    }

    setShowWebhookModal(false);
    if (trimmed) {
      onNotify(`บันทึกการตั้งค่า Webhook และกำหนดเลขที่คำขอ (${formatRequestConfigSummary(finalConfig)}) เรียบร้อยแล้ว!`);
    } else {
      onNotify(`บันทึกการกำหนดเลขที่คำขอ (${formatRequestConfigSummary(finalConfig)}) เรียบร้อยแล้ว`);
    }
  };

  const [isTestingWebhook, setIsTestingWebhook] = useState(false);

  const handleCheckWebhookHealth = async () => {
    const targetUrl = (inputUrl || '').trim() || webhookUrl || '';
    setIsCheckingWebhook(true);
    setWebhookHealth(null);
    try {
      const result = await checkAppsScriptHealth(targetUrl);
      setWebhookHealth(result);
      onNotify(result.message);
    } finally {
      setIsCheckingWebhook(false);
    }
  };

  const handleTestTwoWorkersWebhook = async () => {
    const targetUrl = (inputUrl || '').trim() || webhookUrl;
    if (!targetUrl) {
      onNotify('กรุณาระบุ Webhook URL ก่อนกดทดสอบ');
      return;
    }

    setIsTestingWebhook(true);
    try {
      const testReqNum = '691' + String(Date.now()).slice(-11);
      const testRecord: DepositRecord = {
        id: 'test-multi-' + Date.now(),
        requestNumber: testReqNum,
        receiptBook: 'TEST',
        receiptNumber: '999999',
        paymentDate: new Date().toISOString().split('T')[0],
        paymentChannel: 'โอนเงิน / ทดสอบระบบ',
        employerType: 'company',
        employerName: 'บริษัท ทดสอบระบบ จำกัด (TEST)',
        idCardNumber: '0-1055-99999-99-9',
        phoneNumber: '081-999-9999',
        alienCategory: 'MOU (2 ปีแรก)',
        alienCount: 2,
        ratePerPerson: 1000,
        totalAmount: 2000,
        thaiBahtText: 'สองพันบาทถ้วน',
        employmentOffice: 'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 1',
        officerName: 'เจ้าหน้าที่ทดสอบ',
        officerPosition: 'นักวิชาการแรงงาน',
        notes: 'รายการทดสอบยืนยันการบันทึกแรงงาน 2 คน',
        createdAt: new Date().toISOString(),
        workers: [
          {
            id: 'w-test-1',
            idCardNumber: '0-1111-22222-33-4',
            name: 'TEST AUNG SAN',
            nationality: 'เมียนมา (Myanmar)',
            category: 'MOU (2 ปีแรก)',
          },
          {
            id: 'w-test-2',
            idCardNumber: '0-5555-66666-77-8',
            name: 'TEST KYAW ZIN',
            nationality: 'เมียนมา (Myanmar)',
            category: 'MOU (2 ปีแรก)',
          },
        ],
      };

      await appendRecordViaAppsScript(targetUrl, testRecord);
      onNotify(`✅ ส่งข้อมูลทดสอบแรงงาน 2 คน (คำขอเลขที่ ${testReqNum}) ลง Google Sheet สำเร็จแล้ว! สามารถเปิดชีตตรวจสอบได้ทันที`);
    } catch (err: any) {
      onNotify('เกิดข้อผิดพลาดในการทดสอบ: ' + (err.message || 'โปรดตรวจสอบสิทธิ์ของ Webhook'));
    } finally {
      setIsTestingWebhook(false);
    }
  };

  const [isRestructuring, setIsRestructuring] = useState(false);

  const handleRestructureSheet = async () => {
    if (!window.confirm('คุณต้องการจัดระเบียบข้อมูลที่มีอยู่เดิมใน Google Sheet ให้แยกแถวเป็น 1 แถวต่อแรงงาน 1 คน ใช่หรือไม่?\n\n(ระบบจะอ่านข้อมูลเดิมทั้งหมดและแปลงแถวที่มีแรงงานซ้อนกันอยู่ออกมาเป็นแถวละ 1 คนอย่างเป็นระเบียบ)')) {
      return;
    }

    setIsRestructuring(true);
    try {
      if (accessToken) {
        const result = await restructureSheetDataToSingleWorkerRows(accessToken);
        onNotify(`จัดระเบียบข้อมูลเดิมใน Google Sheet เรียบร้อยแล้ว (แปลงข้อมูลเป็น ${result.newRowsCount} แถว)`);
        if (onPullFromSheet) {
          const fresh = await fetchRecordsFromSheet(accessToken);
          onPullFromSheet(fresh);
        }
      } else if (webhookUrl) {
        await restructureViaAppsScript(webhookUrl);
        onNotify('ส่งคำสั่งจัดระเบียบข้อมูลเดิมไปยัง Google Apps Script เรียบร้อยแล้ว');
      } else {
        onNotify('กรุณาเชื่อมต่อ Google Sheets หรือระบุ URL Webhook ก่อนจัดระเบียบข้อมูล');
      }
    } catch (err: any) {
      console.error(err);
      onNotify(`ไม่สามารถจัดระเบียบข้อมูลได้: ${err.message || 'โปรดลองใหม่'}`);
    } finally {
      setIsRestructuring(false);
    }
  };

  const handlePullRecords = async () => {
    if (!accessToken) {
      onLogin();
      return;
    }
    setIsPulling(true);
    try {
      const sheetRecords = await fetchRecordsFromSheet(accessToken, SPREADSHEET_ID);
      if (sheetRecords.length > 0 && onPullFromSheet) {
        onPullFromSheet(sheetRecords);
        onNotify(`ดึงข้อมูลจาก Google Sheet สำเร็จ (${sheetRecords.length} รายการ)`);
      } else {
        onNotify('ไม่พบรายการข้อมูลใน Google Sheet หรือตารางว่าง');
      }
    } catch (err: any) {
      onNotify(`ดึงข้อมูลไม่สำเร็จ: ${err.message || 'โปรดลองใหม่'}`);
    } finally {
      setIsPulling(false);
    }
  };

  const handleSyncAll = async () => {
    if (records.length === 0) {
      onNotify('ไม่มีรายการข้อมูลที่จะส่งลง Google Sheet');
      return;
    }

    setShowConfirmSync(false);
    setIsSyncing(true);
    try {
      if (webhookUrl) {
        const count = await batchAppendViaAppsScript(webhookUrl, records);
        onNotify(`ส่งข้อมูลทั้งหมด ${count} รายการลง Google Sheet ผ่าน Webhook เรียบร้อยแล้ว`);
      } else if (accessToken) {
        const result = await batchAppendRecordsToSheet(accessToken, records, SPREADSHEET_ID);
        setSyncResult(result);
        onNotify(`ส่งข้อมูลทั้งหมด ${result.count} รายการลง Google Sheet เรียบร้อยแล้ว`);
        setTimeout(() => setSyncResult(null), 5000);
      } else {
        onLogin();
      }
    } catch (err: any) {
      console.error('Sync failed:', err);
      const errMsg = err.message || '';
      if (errMsg.includes('สิทธิ์การเข้าถึง') || errMsg.toLowerCase().includes('insufficient')) {
        onNotify('สิทธิ์การเข้าถึง Google Sheets ไม่เพียงพอ กรุณากดปุ่มเชื่อมต่อ Google Sheets ใหม่อีกครั้งเพื่ออนุญาตสิทธิ์');
        onLogout();
      } else {
        onNotify(`เกิดข้อผิดพลาดในการเชื่อมต่อ Google Sheet: ${errMsg || 'โปรดลองใหม่'}`);
      }
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="w-full max-w-[1600px] 2xl:max-w-[1720px] mx-auto px-4 sm:px-6 transition-all duration-300">
      {isAdminUnlocked && (
        <div className="bg-white rounded-xl border-2 border-black shadow-[6px_6px_0px_0px_#000000] p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-3.5 mb-6 animate-in fade-in slide-in-from-top-2 duration-200">
        
        {/* Left: Google Sheets connection info */}
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-lg bg-[#6EE7B7] text-black border-2 border-black flex items-center justify-center shrink-0 shadow-[3px_3px_0px_0px_#000000]">
            <FileSpreadsheet className="w-5 h-5 text-black" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-black text-black flex items-center gap-1.5">
                Google Sheets Integration
              </h3>
              {webhookUrl ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-black bg-[#6EE7B7] text-black border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-black" />
                  เชื่อมต่อสเปรดชีตถาวร (บันทึกอัตโนมัติ ไม่ต้องกดเชื่อมต่อ)
                </span>
              ) : accessToken ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-black bg-[#6EE7B7] text-black border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-black" />
                  ล็อคการเชื่อมต่อถาวร (Auto-Sync ตลอดเวลา)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-black bg-[#FFE500] text-black border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                  <AlertCircle className="w-3 h-3 text-black" />
                  รอการเชื่อมต่อ (กด 1 ครั้งเพื่อล็อคถาวร)
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-800 font-bold mt-1 flex-wrap">
              <span>ID: <code className="font-mono text-[11px] bg-[#FFE500] px-1.5 py-0.5 rounded border border-black text-black font-black">{SPREADSHEET_ID.substring(0, 14)}...</code></span>
              <span>•</span>
              <span className="text-slate-700">คอลัมน์แรก = ลำดับที่ (รันอัตโนมัติ)</span>
              <span>•</span>
              <span className="text-slate-700">คอลัมน์สุดท้าย = Timestamp</span>
              <span>•</span>
              <a
                href={sheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#BFDBFE] border border-black text-black font-black hover:bg-[#93C5FD] transition"
              >
                เปิดดูสเปรดชีต
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>

        {/* Right: Actions */}
        <div className="flex items-center gap-2 w-full md:w-auto justify-end flex-wrap">
          {/* Sync all records button (Available whenever connected via Webhook or OAuth) */}
          {(webhookUrl || accessToken) && (
            <button
              type="button"
              onClick={() => setShowConfirmSync(true)}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6EE7B7] hover:bg-[#34D399] border-2 border-black text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all disabled:opacity-50 cursor-pointer"
              title="ส่งข้อมูลคำขอทั้งหมดที่มีในระบบลง Google Sheet"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'กำลังบันทึกลง Sheet...' : `ซิงค์ทั้งหมดลง Sheet (${records.length})`}</span>
            </button>
          )}

          {/* Settings button to configure Webhook */}
          <button
            type="button"
            onClick={() => setShowWebhookModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#E9D5FF] hover:bg-[#D8B4FE] text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer"
            title="ตั้งค่าให้ผู้ใช้งานทุกคนบันทึกเข้า Google Sheet ได้ทันทีโดยไม่ต้องกดเชื่อมต่อ Google"
          >
            <Settings2 className="w-3.5 h-3.5 text-black" />
            <span>{webhookUrl ? 'ผู้พัฒนาระบบ' : 'ให้ทุกคนบันทึกได้ไม่ต้องล็อกอิน'}</span>
          </button>

          {/* ปุ่มเปลี่ยนธีม / คลังธีมดีไซน์ (แสดงเมื่อปลดล็อกแอดมินแล้ว) */}
          {onOpenThemeGallery && (
            <button
              type="button"
              onClick={onOpenThemeGallery}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#FFE500] hover:bg-[#FDE047] text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer"
              title="เปิดคลังธีมดีไซน์ (UI Design Themes Gallery)"
            >
              <Palette className="w-3.5 h-3.5 text-black" />
              <span>เปลี่ยนธีม</span>
            </button>
          )}

          {accessToken ? (
            <>
              {/* Force Update headers in sheet */}
              <button
                type="button"
                onClick={handleUpdateHeaders}
                disabled={isUpdatingHeaders}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#BFDBFE] hover:bg-[#93C5FD] text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all disabled:opacity-50 cursor-pointer"
                title="รีเซ็ต/อัปเดตหัวตารางแถวที่ 1 ใน Google Sheet ให้มี 'ประเภทนายจ้าง' และลบ 'ช่องทางการชำระเงิน' / 'ที่ตั้งสถานที่ทำงาน' ออกทันที"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-black ${isUpdatingHeaders ? 'animate-spin' : ''}`} />
                <span>{isUpdatingHeaders ? 'กำลังอัปเดตหัวตาราง...' : 'อัปเดตหัวตาราง Sheet'}</span>
              </button>

              {/* Pull records from Sheet button */}
              <button
                type="button"
                onClick={handlePullRecords}
                disabled={isPulling}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-white hover:bg-[#FFE500] text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all disabled:opacity-50 cursor-pointer"
                title="ดึงข้อมูลคำขอที่ผู้อื่นบันทึกไว้ใน Google Sheet มาแสดงบนเครื่องนี้"
              >
                <Download className={`w-3.5 h-3.5 text-black ${isPulling ? 'animate-bounce' : ''}`} />
                <span>{isPulling ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูลจาก Sheet'}</span>
              </button>

              {/* User display badge */}
              <div className="hidden lg:flex items-center gap-1.5 bg-[#FFFDF7] border-2 border-black text-black px-2.5 py-1.5 rounded-lg text-xs font-black shadow-[2px_2px_0px_0px_#000000]">
                {user?.photoURL ? (
                  <img src={user.photoURL} alt="" className="w-4 h-4 rounded-full border border-black" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5 text-black" />
                )}
                <span className="max-w-[120px] truncate">{user?.displayName || user?.email || 'บัญชี Google'}</span>
              </div>

              {/* Logout button */}
              <button
                type="button"
                onClick={onLogout}
                className="p-1.5 rounded-lg border-2 border-black bg-white text-black hover:bg-[#FECACA] shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer"
                title="ตัดการเชื่อมต่อ Google"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              {/* Pull button available even before login (will prompt login & pull) */}
              <button
                type="button"
                onClick={async () => {
                  await onLogin();
                }}
                disabled={isPulling}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#BFDBFE] hover:bg-[#93C5FD] text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer"
                title="ดึงข้อมูลคำขอจาก Google Sheet มาอัปเดตบนเครื่องนี้"
              >
                <Download className="w-3.5 h-3.5 text-black" />
                <span>ดึงข้อมูลจาก Sheet</span>
              </button>

              {/* Official Google Sign-in button style */}
              <button
                type="button"
                onClick={onLogin}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border-2 border-black hover:bg-[#FFE500] text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer"
              >
                <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 48 48">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
                <span>เชื่อมต่อ Google Sheets</span>
              </button>
            </div>
          )}

          {/* Lock / Hide button */}
          {onLockAdmin && (
            <button
              type="button"
              onClick={onLockAdmin}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border-2 border-black bg-[#FFFDF7] hover:bg-[#FECACA] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer"
              title="ซ่อนหัวข้อการเชื่อมต่อนี้ (ต้องระบุรหัสผ่านใหม่อีกครั้งเมื่อต้องการเปิด)"
            >
              <EyeOff className="w-3.5 h-3.5 text-black" />
              <span>ซ่อนหัวข้อนี้</span>
            </button>
          )}
        </div>

      </div>
    )}

      {/* Webhook Configuration Full-Screen Developer Workspace */}
      {showWebhookModal && (
        <div className="fixed inset-0 z-50 bg-[#FFFDF7] flex flex-col animate-in fade-in duration-150">
          {/* Sticky Top Bar */}
          <div className="shrink-0 bg-[#FFFDF7] border-b-3 border-black px-4 sm:px-6 lg:px-8 py-3.5 shadow-[0_4px_0_0_#000000]">
            <div className="max-w-[1440px] mx-auto w-full flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-black font-black text-base sm:text-lg min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#E9D5FF] border-2 border-black flex items-center justify-center shadow-[2px_2px_0px_0px_#000000] shrink-0">
                  <Globe className="w-5 h-5 text-black" />
                </div>
                <div className="min-w-0">
                  <div className="truncate">ผู้พัฒนาระบบ — ตั้งค่าและการจัดการระบบ</div>
                  <div className="text-[11px] font-bold text-slate-700 truncate">
                    ตั้งค่าให้ผู้ใช้ทุกคนบันทึกได้ทันที โดยไม่ต้องล็อกอิน Google · กล่องงานแอดมิน · คู่มือวิดีโอ
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowWebhookModal(false)}
                className="inline-flex items-center gap-1.5 text-black bg-white hover:bg-[#FF6B6B] border-2 border-black px-3 py-1.5 rounded-lg text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
                <span>กลับหน้าหลัก</span>
              </button>
            </div>
          </div>

          {/* Full-Screen Scrollable Content */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
            <div className="max-w-[1440px] mx-auto w-full">

            {/* Auto-Sync Quota-Safe Status inside Webhook Management */}
            <div className="bg-[#D1FAE5] border-2 border-black rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-[4px_4px_0px_0px_#000000]">
              <div className="flex items-center gap-2.5">
                <span className="relative flex h-3 w-3">
                  <span className={`animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75 ${isAutoSyncing ? 'duration-500' : 'duration-1000'}`}></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-700 border border-black"></span>
                </span>
                <div>
                  <div className="text-xs font-black text-black flex items-center gap-1.5 flex-wrap">
                    <span>ระบบซิงค์ประหยัดโควตา (QUOTA-SAFE SYNC)</span>
                    <span className="text-[10px] bg-[#FFE500] text-black border border-black px-2 py-0.5 rounded font-mono font-black">
                      ทุก 45 วินาที (เฉพาะหน้าสถิติ)
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-900 font-bold mt-0.5">
                    หยุดดึงชีตขณะกรอกฟอร์ม + ส่งแรงงานแบบชุดเดียว (Batch) + ส่งซ้ำอัตโนมัติเมื่อคิวเต็ม
                  </div>
                </div>
              </div>
              <div className="text-right text-[11px] font-mono text-black font-bold">
                <div>รอบถัดไปใน: <strong className="text-black font-black bg-white px-1.5 py-0.5 rounded border border-black">{syncCountdown} วิ</strong></div>
                {lastSyncTime && <div className="text-[10px] text-slate-800 font-mono mt-0.5">อัปเดตล่าสุด {lastSyncTime} น.</div>}
              </div>
            </div>

            {/* คู่มือการใช้งานระบบ: แบบ Infographic + วิดีโอ (เฉพาะในส่วนผู้พัฒนาระบบก่อน) */}
            <div className="mt-4 bg-[#FEF9C3] border-2 border-black rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-[4px_4px_0px_0px_#000000]">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <div className="w-9 h-9 rounded-lg bg-[#6EE7B7] border-2 border-black flex items-center justify-center shrink-0 shadow-[2px_2px_0px_0px_#000000]">
                  <FileImage className="w-5 h-5 text-black" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-black flex items-center gap-1.5 flex-wrap">
                    <span>คู่มือการดำเนินการระบบ (รูปแบบ Infographic + วิดีโอ HD)</span>
                    <span className="text-[10px] bg-black text-[#FFE500] px-2 py-0.5 rounded font-black">
                      ผู้พัฒนาระบบเท่านั้น
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-900 font-bold mt-0.5 leading-relaxed">
                    ครบ 3 ส่วนตรงฟอร์มจริง: บันทึกเงินหลักประกัน 4 ขั้นตอน · แจ้งแก้ไขและติดตามผ่าน JEABNAKUB · แอดมินตอบกลับและปิดงาน พร้อมปุ่มดาวน์โหลดภาพ PNG (HD) และพิมพ์ PDF
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={() => setShowInfographicManual(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6EE7B7] hover:bg-[#34D399] border-2 border-black text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer whitespace-nowrap"
                >
                  <FileImage className="w-4 h-4" />
                  <span>คู่มือแบบ Infographic</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowVideoTutorial(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#FFE500] hover:bg-[#facc15] border-2 border-black text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer whitespace-nowrap"
                >
                  <PlayCircle className="w-4 h-4" />
                  <span>คู่มือวิดีโอการใช้งาน</span>
                </button>
              </div>
            </div>

            {/* กล่องรายการแจ้งข้อมูลที่บันทึกผิดแบบ Real-time (JEABNAKUB Admin Inbox) */}
            <div className="mt-4">
              <AdminCorrectionInbox
                isAdminSignedIn={Boolean(firebaseUser)}
                isModalOpen={Boolean(showWebhookModal)}
                accessToken={accessToken}
                onAdminSignIn={async () => {
                  await handleFirebaseAdminSignIn();
                }}
                onNotify={onNotify}
              />
            </div>

            <div className="mt-4 space-y-4 text-xs text-slate-900">
              <p className="text-slate-900 font-medium leading-relaxed">
                ตามระบบมาตรฐานของ Google หากใช้ Google OAuth แต่ละคนจะต้องล็อกอินบัญชี Google ของตนเอง <strong className="bg-[#FFE500] px-1 border border-black text-black font-black">แต่ถ้าต้องการให้เป็น Web App สาธารณะที่เจ้าหน้าที่ทุกคนเปิดเข้ามาแล้วกรอกข้อมูลส่งเข้า Google Sheet ได้ทันที 100% โดยไม่ต้องล็อกอิน</strong> สามารถเปิดใช้งานผ่าน <strong>Google Apps Script Webhook v2 (High-Concurrency Batch)</strong> ตาม 4 ขั้นตอนนี้ครับ:
              </p>

              <div className="bg-white p-4 rounded-xl border-2 border-black shadow-[4px_4px_0px_0px_#000000] space-y-3.5">
                <div className="flex items-start gap-2.5">
                  <span className="w-6 h-6 rounded-md bg-[#E9D5FF] border-2 border-black text-black font-black flex items-center justify-center text-[11px] shrink-0 mt-0.5 shadow-[1px_1px_0px_0px_#000000]">1</span>
                  <div>
                    <span className="font-black text-black">เปิด Google Sheet:</span> ไปที่เมนู <span className="font-black underline">ส่วนขยาย (Extensions)</span> &gt; <span className="font-black underline">Apps Script</span>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <span className="w-6 h-6 rounded-md bg-[#E9D5FF] border-2 border-black text-black font-black flex items-center justify-center text-[11px] shrink-0 mt-0.5 shadow-[1px_1px_0px_0px_#000000]">2</span>
                  <div className="w-full">
                    <div className="flex items-center justify-between mb-1.5 gap-2 flex-wrap">
                      <span className="font-black text-black">
                        ลบโค้ดเดิม แล้วนำโค้ด <span className="bg-[#6EE7B7] px-1.5 py-0.5 rounded border border-black text-[10px]">v2 Batch + กันซ้ำ</span> นี้ไปวาง:
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyCode}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FFE500] hover:bg-[#facc15] border-2 border-black text-black text-[11px] font-black transition cursor-pointer shadow-[2px_2px_0px_0px_#000000]"
                      >
                        {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedCode ? 'คัดลอกแล้ว!' : 'คัดลอกโค้ด v2'}</span>
                      </button>
                    </div>
                    <pre className="bg-slate-900 text-[#FFE500] p-3 rounded-lg text-[11px] overflow-x-auto font-mono max-h-36 border-2 border-black">
                      {appsScriptSnippet}
                    </pre>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <span className="w-6 h-6 rounded-md bg-[#E9D5FF] border-2 border-black text-black font-black flex items-center justify-center text-[11px] shrink-0 mt-0.5 shadow-[1px_1px_0px_0px_#000000]">3</span>
                  <div>
                    <span className="font-black text-black">กด Deploy (ทำให้ใช้งานได้):</span>
                    <div className="mt-1 space-y-2 text-slate-800">
                      <div className="p-2.5 rounded-lg bg-[#F3E8FF] border-2 border-black text-[11px] space-y-1">
                        <strong className="text-black block font-black">กรณีเคยเชื่อมต่อไว้แล้ว (อัปเกรดเป็น v2 เขียนแบบกลุ่มเร็วขึ้น 5–10 เท่า + กันข้อมูลซ้ำ):</strong>
                        <ol className="list-decimal pl-4 space-y-0.5 text-slate-900 font-medium">
                          <li>กดปุ่มสีน้ำเงิน <strong>ทำให้ใช้งานได้ (Deploy)</strong> &gt; <strong>การจัดการการทำให้ใช้งานได้ (Manage deployments)</strong></li>
                          <li>กดที่รูป <strong>ดินสอ (แก้ไข / Edit)</strong> ที่แถบการ Deploy ปัจจุบัน (URL เดิมไม่เปลี่ยน)</li>
                          <li>ในช่อง <strong>เวอร์ชัน (Version)</strong> คลิกเลือก <strong>"เวอร์ชันใหม่" (New version)</strong></li>
                          <li>กดปุ่ม <strong>ทำให้ใช้งานได้ (Deploy)</strong> ด้านล่างขวา</li>
                        </ol>
                        <span className="text-[10px] text-black block font-black mt-1">
                          *(ต้องเลือก "เวอร์ชันใหม่" เพื่อให้ Google รันโค้ด v2 ที่รองรับ setValues แบบชุดเดียวและป้องกันข้อมูลซ้ำด้วย batchId)*
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-800 font-medium">
                        <strong>กรณีสร้าง Webhook ครั้งแรก:</strong> กด Deploy &gt; การทำให้ใช้งานได้ใหม่ (New deployment) &gt; เลือก เว็บแอป (Web app) &gt; ผู้ที่มีสิทธิ์เข้าถึง: <strong>ทุกคน (Anyone)</strong>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <span className="w-6 h-6 rounded-md bg-[#E9D5FF] border-2 border-black text-black font-black flex items-center justify-center text-[11px] shrink-0 mt-0.5 shadow-[1px_1px_0px_0px_#000000]">4</span>
                  <div className="w-full">
                    <span className="font-black text-black">นำ URL เว็บแอป (ที่ลงท้ายด้วย /exec) มาวางที่นี่:</span>
                    <input
                      type="url"
                      value={inputUrl}
                      onChange={(e) => setInputUrl(e.target.value)}
                      placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                      className="mt-1.5 w-full px-3 py-2 bg-white border-2 border-black rounded-lg text-xs font-mono font-bold text-black focus:outline-hidden focus:bg-[#FFFDF7] shadow-[2px_2px_0px_0px_#000000]"
                    />

                    {/* ปุ่มตรวจเวอร์ชัน Webhook v2.2 และปุ่มทดสอบส่งแรงงาน 2 คน */}
                    <div className="mt-2.5 pt-2 border-t-2 border-black space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px] text-slate-800 font-bold">
                          <span className="font-black text-black">ตรวจสอบ &amp; ทดสอบระบบ:</span> เช็กว่า URL นี้ Deploy โค้ด v2.2 สำเร็จแล้วหรือยัง
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleCheckWebhookHealth}
                            disabled={isCheckingWebhook || (!inputUrl.trim() && !webhookUrl)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#6EE7B7] hover:bg-[#34D399] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isCheckingWebhook ? 'animate-spin' : ''}`} />
                            <span>{isCheckingWebhook ? 'กำลังตรวจสอบ...' : 'เช็กเวอร์ชัน Webhook (v2.2)'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleTestTwoWorkersWebhook}
                            disabled={isTestingWebhook || (!inputUrl.trim() && !webhookUrl)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#E9D5FF] hover:bg-[#D8B4FE] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition disabled:opacity-40 cursor-pointer shrink-0"
                            title="ส่งข้อมูลแรงงานทดสอบ 2 คนไปยัง Webhook ทันที เพื่อตรวจดูแถวข้อมูลบน Google Sheet"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isTestingWebhook ? 'animate-spin' : ''}`} />
                            <span>{isTestingWebhook ? 'กำลังส่งข้อมูล...' : 'ทดสอบส่งตัวอย่างแรงงาน 2 คนลง Sheet'}</span>
                          </button>
                        </div>
                      </div>

                      {webhookHealth && (
                        <div
                          className={`rounded-lg border-2 border-black p-2.5 text-[11px] font-bold leading-relaxed ${
                            webhookHealth.supportsCorrections
                              ? 'bg-[#D1FAE5] text-emerald-950'
                              : 'bg-[#FEE2E2] text-red-950'
                          }`}
                        >
                          <strong className="font-black block">
                            {webhookHealth.supportsCorrections
                              ? `✓ พร้อมใช้งาน (${webhookHealth.version})`
                              : `⚠ ยังไม่ได้ Deploy เวอร์ชันใหม่ (${webhookHealth.version})`}
                          </strong>
                          <span>{webhookHealth.message}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* กำหนดสิทธิ์รูปแบบเลขที่คำขอ: ขึ้นต้นแบบไหน และจำนวนกี่หลัก (สำหรับแอดมิน) */}
              <div className="bg-[#FEF3C7] border-3 border-black rounded-xl p-4 space-y-3.5 shadow-[5px_5px_0px_0px_#000000]">
                <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b-2 border-black">
                  <div className="text-xs sm:text-sm font-black text-black flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-[#FFE500] border-2 border-black flex items-center justify-center shadow-[2px_2px_0px_0px_#000000]">
                      <Hash className="w-4 h-4 text-black shrink-0 stroke-[2.5]" />
                    </span>
                    <span>ตั้งค่ารูปแบบเลขที่คำขอ (Request No.) สำหรับแอดมิน</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-black text-black px-2.5 py-0.5 rounded border-2 border-black shadow-[2px_2px_0px_0px_#000000] ${
                      inputEnabled ? 'bg-[#6EE7B7]' : 'bg-white'
                    }`}>
                      {inputEnabled ? '✓ เปิดบังคับตรวจสอบ' : 'ปิดการบังคับตรวจ'}
                    </span>
                  </div>
                </div>

                <div className="text-[11px] text-black font-bold leading-relaxed bg-white p-2.5 rounded-lg border-2 border-black">
                  แอดมินสามารถกำหนดได้ว่าช่อง <strong>"เลขที่คำขอ (Request No.) *"</strong> จะให้ผู้ใช้งานกรอกขึ้นต้นด้วยรหัส/ตัวเลขอะไร (ระบุได้มากกว่า 1 รหัสโดยคั่นด้วยเครื่องหมายจุลภาค <code>,</code> เช่น <code>691, 692, 681</code>) และต้องมีจำนวนกี่หลัก:
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-0.5">
                  {/* ตัวเลขคำขอขึ้นต้น */}
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-black text-black">
                      1. กำหนดรหัส/ตัวเลขที่ต้องขึ้นต้นด้วย (Prefix):
                    </label>
                    <input
                      type="text"
                      value={inputPrefix}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const cleaned = inputAllowAlphanumeric
                          ? raw.toUpperCase().replace(/[^A-Z0-9,\-\s]/g, '')
                          : raw.replace(/[^\d,\s]/g, '');
                        setInputPrefix(cleaned);
                      }}
                      placeholder="เช่น 691 หรือ 691, 692 (เว้นว่าง = ขึ้นต้นด้วยอะไรก็ได้)"
                      className="w-full px-3 py-2 bg-white border-2 border-black rounded-lg text-xs font-mono font-black text-black focus:outline-hidden focus:bg-[#FFFBEB] shadow-[2px_2px_0px_0px_#000000]"
                    />
                    {/* ปุ่มลัดเลือก Prefix ยอดนิยม */}
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      <span className="text-[10px] font-extrabold text-slate-700">เลือกด่วน:</span>
                      {[
                        { label: '691 (ค่าเริ่มต้น)', val: '691' },
                        { label: '691, 692', val: '691, 692' },
                        { label: '681, 691', val: '681, 691' },
                        { label: '69', val: '69' },
                        { label: 'ไม่บังคับตัวขึ้นต้น', val: '' },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setInputPrefix(preset.val)}
                          className={`px-2 py-0.5 rounded border border-black text-[10px] font-black transition cursor-pointer ${
                            inputPrefix.trim() === preset.val
                              ? 'bg-[#FFE500] text-black shadow-[1px_1px_0px_0px_#000000]'
                              : 'bg-white hover:bg-[#FEF08A] text-black'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* จำนวนหลักทั้งหมด */}
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-black text-black">
                      2. จำนวนหลักทั้งหมด (Total Digits):
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={inputLength}
                      onChange={(e) => setInputLength(Number(e.target.value) || '')}
                      placeholder="เช่น 14"
                      className="w-full px-3 py-2 bg-white border-2 border-black rounded-lg text-xs font-mono font-black text-black focus:outline-hidden focus:bg-[#FFFBEB] shadow-[2px_2px_0px_0px_#000000]"
                    />
                    {/* ปุ่มลัดเลือกจำนวนหลัก */}
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      <span className="text-[10px] font-extrabold text-slate-700">จำนวนหลัก:</span>
                      {[10, 12, 13, 14, 15].map((len) => (
                        <button
                          key={len}
                          type="button"
                          onClick={() => setInputLength(len)}
                          className={`px-2 py-0.5 rounded border border-black text-[10px] font-mono font-black transition cursor-pointer ${
                            Number(inputLength) === len
                              ? 'bg-[#FFE500] text-black shadow-[1px_1px_0px_0px_#000000]'
                              : 'bg-white hover:bg-[#FEF08A] text-black'
                          }`}
                        >
                          {len} หลัก
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* รูปแบบอักขระที่อนุญาต */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setInputAllowAlphanumeric(false);
                      setInputPrefix((prev) => prev.replace(/[^\d,\s]/g, ''));
                    }}
                    className={`p-2.5 rounded-lg border-2 border-black text-left transition cursor-pointer flex items-center justify-between ${
                      !inputAllowAlphanumeric
                        ? 'bg-[#6EE7B7] shadow-[2px_2px_0px_0px_#000000]'
                        : 'bg-white hover:bg-neutral-100'
                    }`}
                  >
                    <div>
                      <div className="text-[11px] font-black text-black">เฉพาะตัวเลข 0-9 เท่านั้น</div>
                      <div className="text-[10px] font-bold text-slate-800">เช่น 69144008610001</div>
                    </div>
                    {!inputAllowAlphanumeric && <Check className="w-4 h-4 text-black stroke-[3]" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setInputAllowAlphanumeric(true)}
                    className={`p-2.5 rounded-lg border-2 border-black text-left transition cursor-pointer flex items-center justify-between ${
                      inputAllowAlphanumeric
                        ? 'bg-[#6EE7B7] shadow-[2px_2px_0px_0px_#000000]'
                        : 'bg-white hover:bg-neutral-100'
                    }`}
                  >
                    <div>
                      <div className="text-[11px] font-black text-black">ตัวอักษร + ตัวเลข + ขีด (-)</div>
                      <div className="text-[10px] font-bold text-slate-800">เช่น WP-6910001 หรือ 69-09-0006</div>
                    </div>
                    {inputAllowAlphanumeric && <Check className="w-4 h-4 text-black stroke-[3]" />}
                  </button>
                </div>

                {/* แถบตัวอย่าง Preview & Action */}
                <div className="bg-white border-2 border-black rounded-lg p-3 flex items-center justify-between flex-wrap gap-2 text-xs shadow-[2px_2px_0px_0px_#000000]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] text-black font-black">ตัวอย่างเลขคำขอที่กรอกได้:</span>
                    <span className="font-mono font-black px-2.5 py-0.5 rounded text-[13px] bg-[#FFE500] text-black border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                      {generateSampleRequestNumber({
                        prefix: inputPrefix,
                        length: Number(inputLength) || 14,
                        enabled: inputEnabled,
                        allowAlphanumeric: inputAllowAlphanumeric,
                      })}
                    </span>
                    <span className="text-[11px] text-black font-bold">
                      ({formatRequestConfigSummary({
                        prefix: inputPrefix,
                        length: Number(inputLength) || 14,
                        enabled: inputEnabled,
                        allowAlphanumeric: inputAllowAlphanumeric,
                      })})
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 flex-wrap">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-black font-black cursor-pointer bg-[#F3F4F6] px-2 py-1 rounded border border-black">
                      <input
                        type="checkbox"
                        checked={inputEnabled}
                        onChange={(e) => setInputEnabled(e.target.checked)}
                        className="rounded border-2 border-black text-black focus:ring-0"
                      />
                      <span>บังคับตรวจเงื่อนไขนี้</span>
                    </label>

                    <button
                      type="button"
                      onClick={handleResetReqConfig}
                      className="text-[11px] text-black hover:underline font-black cursor-pointer px-1.5 py-1"
                      title="คืนค่าเป็นขึ้นต้น 691 จำนวน 14 หลัก"
                    >
                      คืนค่าเริ่มต้น (691/14)
                    </button>

                    <button
                      type="button"
                      onClick={handleSaveRequestConfigOnly}
                      className="px-3 py-1 rounded-lg bg-[#60A5FA] hover:bg-[#3B82F6] text-black border-2 border-black text-[11px] font-black shadow-[2px_2px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition cursor-pointer"
                    >
                      ใช้รูปแบบเลขคำขอนี้ทันที
                    </button>
                  </div>
                </div>
              </div>

              {/* จัดการรายการตำแหน่งเจ้าหน้าที่ (Officer Position List) สำหรับแอดมิน - ซิงค์เรียลไทม์ผ่าน Firebase Firestore */}
              <div className="bg-[#DBEAFE] border-3 border-black rounded-xl p-4 space-y-3 shadow-[5px_5px_0px_0px_#000000]">
                <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b-2 border-black">
                  <div className="text-xs sm:text-sm font-black text-black flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-[#60A5FA] border-2 border-black flex items-center justify-center shadow-[2px_2px_0px_0px_#000000]">
                      <Briefcase className="w-4 h-4 text-black shrink-0 stroke-[2.5]" />
                    </span>
                    <span>จัดการรายการตำแหน่งเจ้าหน้าที่ (ซิงค์เรียลไทม์ผ่าน Firebase Firestore)</span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={`text-[10px] font-black text-black px-2 py-0.5 rounded border-2 border-black shadow-[2px_2px_0px_0px_#000000] ${
                      firebaseUser ? 'bg-[#6EE7B7]' : 'bg-[#FDE68A]'
                    }`}>
                      {isSyncingPositions
                        ? 'กำลังซิงค์กับ Firestore...'
                        : firebaseUser
                        ? 'Firebase Firestore พร้อมซิงค์'
                        : 'รอเข้าสู่ระบบ Google แอดมิน'}
                    </span>
                    <span className="text-[10px] font-black text-black bg-[#FFE500] px-2.5 py-0.5 rounded border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                      ทั้งหมด {officerPositions.length}/{MAX_OFFICER_POSITIONS} ตำแหน่ง
                    </span>
                  </div>
                </div>

                {/* แถบสถานะการเชื่อมต่อบัญชีแอดมิน Firebase Auth */}
                {!firebaseUser ? (
                  <div className="bg-[#FEF3C7] border-2 border-black rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-[2px_2px_0px_0px_#000000]">
                    <div className="text-[11px] font-bold text-black leading-snug">
                      <strong className="font-black">ยืนยันตัวตนแอดมินเพื่อซิงค์ทุกเครื่อง:</strong> กดเข้าสู่ระบบด้วยบัญชี Google แอดมิน (<code className="bg-white px-1 rounded border border-black">adjeabna@gmail.com</code>) เพื่อให้การเพิ่ม/ลบตำแหน่งถูกบันทึกขึ้น <strong>Firebase Firestore</strong> และเด้งแจ้งเตือนไปยังทุกเครื่องทันที
                    </div>
                    <button
                      type="button"
                      onClick={handleFirebaseAdminSignIn}
                      disabled={isSigningInAdmin}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FFE500] hover:bg-[#FDE047] border-2 border-black text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      <UserCheck className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>{isSigningInAdmin ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Google แอดมิน'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="text-[11px] text-black font-bold leading-relaxed bg-white p-2.5 rounded-lg border-2 border-black flex flex-wrap items-center justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      เชื่อมต่อบัญชีแอดมิน <strong className="bg-[#6EE7B7] px-1.5 py-0.5 rounded border border-black font-mono">{firebaseUser.email}</strong> แล้ว — เพิ่มหรือลบตำแหน่งได้หลายรายการ แล้วกด <strong>"บันทึกตำแหน่ง &amp; แจ้งเตือนทุกเครื่อง"</strong> เพื่อซิงค์และส่งแจ้งเตือนไปยังทุกเครื่องที่เปิดใช้งานพร้อมกันทันที (เพิ่มหลายตำแหน่งคั่นด้วย <code>,</code>)
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {firestoreLastSaved && (
                        <span className="text-[10px] font-mono font-black bg-[#D1FAE5] px-2 py-0.5 rounded border border-black">
                          ซิงค์ Firestore ล่าสุด {firestoreLastSaved} น.
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={handleFirebaseAdminSignIn}
                        disabled={isSigningInAdmin}
                        className="px-2 py-0.5 rounded bg-[#F3F4F6] hover:bg-[#FFE500] border border-black text-[10px] font-black text-black transition cursor-pointer"
                        title="สลับบัญชี Google แอดมิน"
                      >
                        เปลี่ยนบัญชี
                      </button>
                    </div>
                  </div>
                )}

                {/* แจ้งเตือนข้อผิดพลาดกรณีบันทึกขึ้น Firebase Firestore ไม่สำเร็จ */}
                {positionSyncError && (
                  <div className="bg-[#FECACA] border-2 border-black rounded-lg p-2.5 flex items-start gap-2 text-[11px] font-black text-black shadow-[2px_2px_0px_0px_#000000]">
                    <AlertCircle className="w-4 h-4 text-red-900 shrink-0 mt-0.5 stroke-[2.5]" />
                    <div className="flex-1 leading-snug">
                      <div>ยังไม่สามารถซิงค์ขึ้น Firebase Firestore ได้:</div>
                      <div className="font-bold text-slate-900 mt-0.5">{positionSyncError}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPositionSyncError(null)}
                      className="p-0.5 rounded bg-white border border-black hover:bg-red-100 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* ช่องเพิ่มตำแหน่งใหม่ */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={newPositionInput}
                    onChange={(e) => setNewPositionInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddOfficerPosition();
                      }
                    }}
                    maxLength={MAX_OFFICER_POSITION_LENGTH * 3}
                    placeholder="พิมพ์ชื่อตำแหน่งที่ต้องการเพิ่ม เช่น นักวิชาการแรงงานเชี่ยวชาญ, นิติกรปฏิบัติการ"
                    className="flex-1 px-3 py-2 bg-white border-2 border-black rounded-lg text-xs font-bold text-black focus:outline-hidden focus:bg-[#FFFBEB] shadow-[2px_2px_0px_0px_#000000]"
                  />
                  <button
                    type="button"
                    onClick={handleAddOfficerPosition}
                    disabled={isSyncingPositions}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6EE7B7] hover:bg-[#34D399] text-black border-2 border-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>เพิ่มตำแหน่ง</span>
                  </button>
                </div>

                {/* รายการตำแหน่งที่มีอยู่ในปัจจุบัน */}
                <div className="bg-white border-2 border-black rounded-lg p-2.5 shadow-[2px_2px_0px_0px_#000000]">
                  <div className="flex items-center justify-between flex-wrap gap-2 mb-2 pb-1.5 border-b border-black/20">
                    <span className="text-[11px] font-black text-black flex items-center gap-1.5 flex-wrap">
                      <span>รายการตำแหน่งที่แสดงในแบบฟอร์มปัจจุบัน (เรียง ก-ฮ):</span>
                      {hasUnsavedPositionChanges && (
                        <span className="text-[10px] font-black bg-[#FEF08A] text-black px-2 py-0.5 rounded border border-black animate-pulse">
                          มีการแก้ไขรอการบันทึก
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={handlePullPositionsFromFirestore}
                        disabled={isSyncingPositions}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#BFDBFE] hover:bg-[#93C5FD] border border-black text-[10px] font-black text-black transition cursor-pointer disabled:opacity-50"
                        title="ดึงรายการตำแหน่งล่าสุดจาก Firebase Firestore"
                      >
                        <Download className="w-3 h-3" />
                        <span>ดึงจาก Firestore</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleResetOfficerPositions}
                        disabled={isSyncingPositions}
                        className="inline-flex items-center gap-1 text-[10.5px] font-black text-black hover:underline cursor-pointer disabled:opacity-50"
                        title="คืนค่ารายการตำแหน่งมาตรฐานเริ่มต้นทั้งหมด"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>คืนค่าเริ่มต้น</span>
                      </button>
                    </div>
                  </div>

                  {/* ช่องพิมพ์ค้นหาตำแหน่งภายในรายการแอดมิน */}
                  <div className="relative mb-2">
                    <Search className="w-3.5 h-3.5 text-slate-600 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none stroke-[2.5]" />
                    <input
                      type="text"
                      value={positionFilterQuery}
                      onChange={(e) => setPositionFilterQuery(e.target.value)}
                      placeholder="พิมพ์ค้นหาตำแหน่งในรายการ..."
                      className="w-full pl-8 pr-8 py-1.5 bg-[#F8FAFC] border border-black rounded-lg text-[11px] font-bold text-black focus:outline-hidden focus:bg-[#FFFBEB]"
                    />
                    {positionFilterQuery && (
                      <button
                        type="button"
                        onClick={() => setPositionFilterQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-[#FECACA] text-black cursor-pointer"
                        title="ล้างคำค้นหา"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {(() => {
                    const sortedList = sortOfficerPositionsAlphabetically(officerPositions);
                    const q = positionFilterQuery.trim().toLowerCase();
                    const visibleList = q
                      ? sortedList.filter((p) => p.toLowerCase().includes(q))
                      : sortedList;

                    if (sortedList.length === 0) {
                      return (
                        <div className="text-center py-4 text-xs font-bold text-slate-600">
                          ยังไม่มีรายการตำแหน่ง กรุณาเพิ่มตำแหน่งใหม่ หรือกด "คืนค่าเริ่มต้น"
                        </div>
                      );
                    }

                    if (visibleList.length === 0) {
                      return (
                        <div className="text-center py-4 text-xs font-bold text-slate-600">
                          ไม่พบตำแหน่งที่ตรงกับ "{positionFilterQuery}"
                        </div>
                      );
                    }

                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                        {visibleList.map((pos, idx) => (
                          <div
                            key={pos}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-black/80 text-[11px] font-bold text-black"
                          >
                            <span className="truncate" title={pos}>
                              <span className="font-mono font-black text-slate-600 mr-1.5">{idx + 1}.</span>
                              {pos}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveOfficerPosition(pos)}
                              className="p-1 rounded bg-white hover:bg-[#FECACA] border border-black text-black transition cursor-pointer shrink-0"
                              title={`ลบตำแหน่ง "${pos}"`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  {/* แถบกดบันทึกตำแหน่งและแจ้งเตือนทุกเครื่อง */}
                  <div className={`mt-2.5 pt-2.5 border-t-2 border-black flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-lg p-2 ${
                    hasUnsavedPositionChanges ? 'bg-[#FEF3C7]' : 'bg-[#F8FAFC]'
                  }`}>
                    <div className="flex items-start gap-2 text-[11px] font-bold text-black leading-snug">
                      <BellRing className="w-4 h-4 shrink-0 mt-0.5 text-black stroke-[2.5]" />
                      <span>
                        {hasUnsavedPositionChanges
                          ? 'มีการปรับแก้รายการตำแหน่งแล้ว กดปุ่มบันทึกเพื่ออัปเดตฐานข้อมูลกลางและแจ้งเตือนไปยังทุกเครื่องที่เปิดใช้งานทันที'
                          : 'เมื่อกดบันทึก ระบบจะอัปเดตรายการตำแหน่งและเด้งแจ้งเตือนไปยังทุกเครื่องที่เปิดใช้งานอยู่ทันที'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveAndBroadcastPositions}
                      disabled={isSyncingPositions}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FFE500] hover:bg-[#FDE047] border-2 border-black text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition cursor-pointer shrink-0 disabled:opacity-50"
                      title="บันทึกรายการตำแหน่งทั้งหมดขึ้น Firebase Firestore และแจ้งเตือนทุกเครื่องที่เปิดใช้งานอยู่ทันที"
                    >
                      {isSyncingPositions ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin stroke-[2.5]" />
                      ) : (
                        <Save className="w-3.5 h-3.5 stroke-[2.5]" />
                      )}
                      <span>{isSyncingPositions ? 'กำลังบันทึกและแจ้งเตือน...' : 'บันทึกตำแหน่ง & แจ้งเตือนทุกเครื่อง'}</span>
                    </button>
                  </div>
                </div>

                {/* แผงตรวจสอบจำนวนเครื่องที่กำลังเปิดใช้งานอยู่และสถานะรับอัปเดตล่าสุด (Admin Live Monitor) */}
                {(() => {
                  const onlineClients = activeClients.filter(
                    (c) => c.lastSeenAtMs > 0 && nowTick - c.lastSeenAtMs <= ONLINE_WINDOW_MS
                  );
                  const syncedOnlineCount =
                    latestCloudPositionsAtMs > 0
                      ? onlineClients.filter(
                          (c) => c.syncedPositionsAtMs >= latestCloudPositionsAtMs - 1000
                        ).length
                      : 0;

                  const formatRelativeSeen = (tsMs: number) => {
                    if (!tsMs) return 'กำลังเชื่อมต่อ';
                    const diffSec = Math.max(0, Math.floor((nowTick - tsMs) / 1000));
                    if (diffSec < 30) return 'เมื่อสักครู่';
                    if (diffSec < 60) return `${diffSec} วิ ที่แล้ว`;
                    const diffMin = Math.floor(diffSec / 60);
                    return `${diffMin} นาทีที่แล้ว`;
                  };

                  return (
                    <div className="bg-white border-2 border-black rounded-lg p-3 shadow-[2px_2px_0px_0px_#000000] space-y-2.5">
                      <div className="flex items-center justify-between flex-wrap gap-2 pb-1.5 border-b border-black/20">
                        <div className="text-[11px] font-black text-black flex items-center gap-1.5">
                          <Monitor className="w-3.5 h-3.5 text-black stroke-[2.5]" />
                          <span>สถานะเครื่องที่กำลังเปิดใช้งาน &amp; การรับอัปเดตตำแหน่ง (เรียลไทม์)</span>
                        </div>
                        {firebaseUser && !presenceError && (
                          <span className="inline-flex items-center gap-1.5 text-[10px] font-black bg-[#D1FAE5] text-black px-2 py-0.5 rounded border border-black">
                            <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
                            <span>กำลังออนไลน์ {onlineClients.length} เครื่อง</span>
                          </span>
                        )}
                      </div>

                      {!firebaseUser ? (
                        <div className="text-[11px] font-bold text-slate-700 bg-[#F8FAFC] border border-dashed border-black/40 rounded-lg p-2.5">
                          เข้าสู่ระบบด้วยบัญชี <strong>Google แอดมิน</strong> ด้านบน เพื่อดูจำนวนเครื่องที่กำลังเปิดใช้งานอยู่และตรวจสอบว่าแต่ละเครื่องได้รับอัปเดตตำแหน่งล่าสุดแล้วหรือยัง
                        </div>
                      ) : presenceError ? (
                        <div className="text-[11px] font-bold text-red-900 bg-[#FECACA] border border-black rounded-lg p-2">
                          {presenceError}
                        </div>
                      ) : (
                        <>
                          {/* 3 สรุปตัวเลขสำคัญ */}
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div className="bg-[#ECFDF5] border-2 border-black rounded-lg px-2.5 py-2">
                              <div className="text-[10px] font-extrabold text-slate-700">เครื่องที่เปิดใช้งานอยู่ขณะนี้</div>
                              <div className="text-base font-black text-black mt-0.5 flex items-baseline gap-1">
                                <span>{onlineClients.length}</span>
                                <span className="text-[11px] font-bold">เครื่อง/แท็บ</span>
                              </div>
                            </div>

                            <div className={`border-2 border-black rounded-lg px-2.5 py-2 ${
                              latestCloudPositionsAtMs > 0 && onlineClients.length > 0 && syncedOnlineCount === onlineClients.length
                                ? 'bg-[#D1FAE5]'
                                : 'bg-[#FEF3C7]'
                            }`}>
                              <div className="text-[10px] font-extrabold text-slate-700">รับอัปเดตตำแหน่งล่าสุดแล้ว</div>
                              <div className="text-base font-black text-black mt-0.5 flex items-baseline gap-1">
                                <span>
                                  {latestCloudPositionsAtMs > 0
                                    ? `${syncedOnlineCount}/${onlineClients.length}`
                                    : 'รอการบันทึกแรก'}
                                </span>
                                {latestCloudPositionsAtMs > 0 && (
                                  <span className="text-[11px] font-bold">เครื่อง</span>
                                )}
                              </div>
                            </div>

                            <div className="bg-[#EFF6FF] border-2 border-black rounded-lg px-2.5 py-2">
                              <div className="text-[10px] font-extrabold text-slate-700">อัปเดตบนฐานข้อมูลกลางล่าสุด</div>
                              <div className="text-xs font-mono font-black text-black mt-1 flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {latestCloudPositionsAtMs > 0
                                    ? `${new Date(latestCloudPositionsAtMs).toLocaleTimeString('th-TH', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                        second: '2-digit',
                                      })} น.`
                                    : 'ยังไม่เคยบันทึกขึ้น Firestore'}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* รายการเครื่องที่กำลังออนไลน์ */}
                          {onlineClients.length === 0 ? (
                            <div className="text-center py-2.5 text-[11px] font-bold text-slate-600 bg-[#F8FAFC] rounded-lg border border-black/20">
                              กำลังรอสัญญาณเชื่อมต่อจากเครื่องที่เปิดใช้งาน...
                            </div>
                          ) : (
                            <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                              {onlineClients.map((client, idx) => {
                                const isThisDevice = client.clientId === localClientId;
                                const isSyncedLatest =
                                  latestCloudPositionsAtMs > 0 &&
                                  client.syncedPositionsAtMs >= latestCloudPositionsAtMs - 1000;
                                return (
                                  <div
                                    key={client.clientId}
                                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-black/60 text-[11px]"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="w-2 h-2 rounded-full bg-emerald-500 border border-black shrink-0" />
                                      <span className="font-mono font-black text-slate-500 shrink-0">#{idx + 1}</span>
                                      <span className="font-black text-black truncate">{client.deviceLabel}</span>
                                      {isThisDevice && (
                                        <span className="text-[9.5px] font-black bg-[#E9D5FF] text-black px-1.5 py-0.2 rounded border border-black shrink-0">
                                          เครื่องนี้
                                        </span>
                                      )}
                                      <span className="text-[10px] font-bold text-slate-600 hidden sm:inline shrink-0">
                                        ({client.positionsCount} ตำแหน่ง · {formatRelativeSeen(client.lastSeenAtMs)})
                                      </span>
                                    </div>
                                    <span className={`text-[10px] font-black px-2 py-0.5 rounded border border-black shrink-0 ${
                                      latestCloudPositionsAtMs === 0
                                        ? 'bg-white text-slate-700'
                                        : isSyncedLatest
                                        ? 'bg-[#6EE7B7] text-black'
                                        : 'bg-[#FEF08A] text-black'
                                    }`}>
                                      {latestCloudPositionsAtMs === 0
                                        ? 'เชื่อมต่ออยู่'
                                        : isSyncedLatest
                                        ? '✓ รับอัปเดตแล้ว'
                                        : 'รอรับอัปเดต...'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* รูปแบบการจัดเก็บข้อมูล: 1 แถวต่อแรงงาน 1 คน (เปิดใช้งานถาวร ไม่ต้องเลือก) */}
              <div className="bg-[#E0E7FF] border-2 border-black rounded-xl p-3.5 space-y-2.5 shadow-[4px_4px_0px_0px_#000000]">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-black text-black flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-black shrink-0" />
                    <span>ระบบจัดเก็บข้อมูลแบบ: 1 แถวต่อแรงงาน 1 คน (Row-by-Row)</span>
                  </div>
                  <span className="text-[10px] font-black text-black bg-[#6EE7B7] px-2.5 py-0.5 rounded border-2 border-black">
                    เปิดใช้งานถาวร
                  </span>
                </div>
                <div className="text-[11px] text-slate-900 font-medium leading-relaxed">
                  เมื่อนายจ้าง 1 รายมีแรงงานหลายคน ระบบจะบันทึกและส่งออกแยกเป็นแถวละ 1 คนอัตโนมัติ 100% ข้อมูลไม่ซ้อนกันในเซลล์ เพื่อให้กรอง ค้นหา และคำนวณสูตร SUM ใน Excel/Google Sheet ได้อย่างถูกต้องแม่นยำ
                </div>

                {/* ปุ่มแปลงข้อมูลเดิมใน Google Sheet */}
                <div className="pt-2.5 border-t-2 border-black flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                  <div className="text-[11px] text-black font-bold leading-snug">
                    <strong className="font-black text-black">ข้อมูลเดิมใน Google Sheet:</strong> หากมีแถวเก่าที่ข้อมูลแรงงานยังซ้อนกันอยู่ สามารถกดปุ่มนี้เพื่อแปลงให้แยกเป็น 1 แถวต่อคนได้ทันที
                  </div>
                  <button
                    type="button"
                    onClick={handleRestructureSheet}
                    disabled={isRestructuring}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[#A78BFA] hover:bg-[#8B5CF6] text-black border-2 border-black text-xs font-black rounded-xl shadow-[3px_3px_0px_0px_#000000] transition cursor-pointer shrink-0 disabled:opacity-50"
                    title="อ่านแถวข้อมูลเดิมใน Google Sheet และแปลงแถวที่ซ้อนกันให้แยกออกเป็น 1 แถวต่อแรงงาน 1 คน ทั้งหมด"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-black ${isRestructuring ? 'animate-spin' : ''}`} />
                    <span>{isRestructuring ? 'กำลังจัดระเบียบ...' : 'แปลงข้อมูลเดิมใน Sheet ให้เป็น 1 แถวต่อคน'}</span>
                  </button>
                </div>
              </div>

              {/* การจัดการเวอร์ชันและการอัปเดตระบบให้ผู้ใช้ทุกคนตรงกัน */}
              <div className="bg-[#FEF3C7] border-2 border-black rounded-xl p-3.5 space-y-2.5 shadow-[4px_4px_0px_0px_#000000]">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-black text-black flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-black shrink-0" />
                    <span>การอัปเดตระบบให้ผู้ใช้งานทุกคนตรงกัน (Auto Version Sync)</span>
                  </div>
                  <span className="text-[10px] font-mono font-black text-black bg-[#FFE500] px-2 py-0.5 rounded border-2 border-black">
                    เวอร์ชันปัจจุบัน v{CURRENT_APP_VERSION}
                  </span>
                </div>

                <div className="text-[11px] text-slate-900 font-medium leading-relaxed space-y-1">
                  <p>
                    <strong>กรณีมีผู้ใช้งานเปิดระบบค้างอยู่:</strong> ระบบมีตัวดักจับเวอร์ชันใหม่แบบเบื้องหลัง (Background Polling) ตรวจสอบทุก 60 วินาที และเมื่อผู้ใช้สลับหน้าจอกลับมา เมื่อมีเวอร์ชันใหม่ ป๊อปอัปแจ้งเตือน <em>"ระบบมีเวอร์ชันใหม่พร้อมใช้งาน"</em> จะปรากฏขึ้นที่มุมขวาบนของหน้าจอผู้ใช้ทุกคนทันที
                  </p>
                  <p className="text-[10px] text-slate-800 font-bold">
                    เมื่อผู้ใช้กดปุ่ม <strong>"กดอัปเดตระบบทันที"</strong> ระบบจะล้างไฟล์แคชเก่าและโหลดข้อมูลเวอร์ชันล่าสุดโดยอัตโนมัติ 100% โดยที่ข้อมูลที่กำลังกรอกหรือบันทึกแล้วจะไม่สูญหาย
                  </p>
                </div>

                {/* ปุ่มทดสอบส่งสัญญาณอัปเดตระบบไปยังผู้ใช้ทุกคน */}
                <div className="pt-2 border-t-2 border-black flex items-center justify-between flex-wrap gap-2">
                  <span className="text-[10px] text-black font-black">
                    ต้องการส่งสัญญาณทดสอบให้ทุกแท็บแสดงหน้าต่างอัปเดตทันที:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      broadcastAppUpdate({
                        version: `${CURRENT_APP_VERSION}.1`,
                        buildTime: new Date().toISOString(),
                        description: 'การอัปเดตปรับปรุงระบบจากผู้ดูแลระบบ'
                      });
                      onNotify('ส่งสัญญาณแจ้งเตือนอัปเดตระบบไปยังทุกแท็บเรียบร้อยแล้ว');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FFE500] hover:bg-[#facc15] border-2 border-black text-black text-xs font-black rounded-lg shadow-[3px_3px_0px_0px_#000000] transition cursor-pointer"
                    title="ทดสอบส่งสัญญาณแจ้งเตือนการอัปเดตไปยังหน้าจอของผู้ใช้งานทุกคนทันที"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-black" />
                    <span>ทดสอบส่งสัญญาณอัปเดตให้ทุกหน้าจอ</span>
                  </button>
                </div>
              </div>

              {/* คลังธีมดีไซน์ (UI Design Themes Gallery) & ปุ่มเปลี่ยนธีม ภายในหน้าจัดการ Webhook */}
              {uiThemeConfig && onSelectThemeConfig && (
                <div className="bg-[#F3E8FF] border-3 border-black rounded-xl p-4 space-y-3 shadow-[5px_5px_0px_0px_#000000]">
                  <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b-2 border-black">
                    <div className="text-xs sm:text-sm font-black text-black flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-[#FFE500] border-2 border-black flex items-center justify-center shadow-[2px_2px_0px_0px_#000000]">
                        <Palette className="w-4 h-4 text-black shrink-0 stroke-[2.5]" />
                      </span>
                      <span>คลังธีมดีไซน์ (UI Design Themes Gallery)</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black text-black bg-white px-2.5 py-0.5 rounded border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                        ธีมปัจจุบัน: {getUIThemePreset(uiThemeConfig.themeId).nameTh}
                      </span>
                      {onOpenThemeGallery && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenThemeGallery();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border-2 border-black bg-[#FFE500] hover:bg-[#FDE047] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition cursor-pointer"
                          title="เปิดหน้าต่างคลังธีมดีไซน์แบบเต็ม (ดูตัวอย่างและปรับแต่งเงา/พื้นหลัง)"
                        >
                          <Palette className="w-3.5 h-3.5 text-black stroke-[2.5]" />
                          <span>เปลี่ยนธีม (เปิดคลังธีมดีไซน์)</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-900 font-bold leading-relaxed">
                    สามารถกดเลือกธีมด้านล่างเพื่อเปลี่ยนโทนสีทันที หรือกดปุ่ม <strong>"เปลี่ยนธีม (เปิดคลังธีมดีไซน์)"</strong> เพื่อดูภาพจำลองตัวอย่างและปรับแต่งสไตล์กรอบเงา/พื้นหลังเพิ่มเติม:
                  </div>

                  {/* Quick Theme Selector Grid inside Webhook Modal */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5">
                    {UI_THEME_PRESETS.map((preset) => {
                      const isSelected = uiThemeConfig.themeId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            onSelectThemeConfig(
                              {
                                themeId: preset.id,
                                shadowStyle: preset.defaultShadow,
                                bgPattern: preset.defaultPattern,
                                radiusScale: preset.defaultRadius,
                              },
                              `เปลี่ยนธีมเป็น "${preset.nameTh}" เรียบร้อยแล้ว`
                            )
                          }
                          className={`p-2 rounded-lg border-2 border-black text-left transition cursor-pointer flex flex-col justify-between gap-1.5 ${
                            isSelected
                              ? 'bg-[#FFE500] shadow-[3px_3px_0px_0px_#000000] -translate-x-0.5 -translate-y-0.5'
                              : 'bg-white hover:bg-neutral-100 shadow-[1px_1px_0px_0px_#000000]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-black text-black truncate">
                              {preset.nameTh}
                            </span>
                            {isSelected && <Check className="w-3.5 h-3.5 text-black shrink-0 stroke-[3]" />}
                          </div>
                          <div className="flex items-center gap-1">
                            {[
                              preset.colors.bgCanvas,
                              preset.colors.primary,
                              preset.colors.secondary,
                              preset.colors.info,
                            ].map((hex, i) => (
                              <span
                                key={i}
                                style={{
                                  backgroundColor: hex,
                                  borderColor: preset.colors.borderColor,
                                }}
                                className="w-3.5 h-3.5 rounded-full border inline-block"
                              />
                            ))}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ส่งออกข้อมูลทุกสำนักงานจัดหางาน (ข้อมูลทั้งหมด) เฉพาะผู้ดูแลระบบที่เข้าด้วยรหัสผ่านในหน้าจัดการ Webhook */}
              <div className="bg-[#D1FAE5] border-2 border-black rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[4px_4px_0px_0px_#000000]">
                <div className="flex items-start gap-2.5">
                  <div className="p-1.5 rounded-lg bg-[#6EE7B7] border-2 border-black text-black shrink-0 mt-0.5 shadow-[2px_2px_0px_0px_#000000]">
                    <FileSpreadsheet className="w-4 h-4 text-black" />
                  </div>
                  <div>
                    <div className="text-xs font-black text-black flex items-center gap-1.5 flex-wrap">
                      <span>ส่งออกฐานข้อมูลรวม:</span>
                      <span className="text-[10px] bg-white text-black font-black px-2 py-0.5 rounded border-2 border-black">
                        ทุกสำนักงานจัดหางาน (ข้อมูลทั้งหมด {records.length} รายการ)
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-900 font-bold mt-0.5 leading-relaxed">
                      ดาวน์โหลดไฟล์ CSV ฐานข้อมูลของ <strong>ทุกสำนักงานจัดหางาน (ข้อมูลทั้งหมด)</strong> แบบแยก 1 แถวต่อแรงงาน 1 คน (สงวนสิทธิ์เฉพาะผู้มีรหัสผ่านผู้พัฒนาระบบเท่านั้น)
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const exportedRows = exportDatabaseToCSV(records, 'all');
                    onNotify(
                      exportedRows > 0
                        ? `ส่งออกไฟล์ CSV ทุกสำนักงานจัดหางาน (ข้อมูลทั้งหมด ${exportedRows} แถว) เรียบร้อยแล้ว`
                        : `ส่งออกไฟล์ตารางฐานข้อมูล CSV ทุกสำนักงานจัดหางาน เรียบร้อยแล้ว`
                    );
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[#6EE7B7] hover:bg-[#34D399] border-2 border-black text-black text-xs font-black rounded-xl shadow-[3px_3px_0px_0px_#000000] transition cursor-pointer shrink-0"
                  title="ดาวน์โหลดไฟล์ CSV ข้อมูลของทุกสำนักงานจัดหางานทั้งหมดในระบบ"
                >
                  <Download className="w-3.5 h-3.5 text-black" />
                  <span>ส่งออก CSV ทุกสำนักงาน ({records.length})</span>
                </button>
              </div>

              {/* Reset Statistics to 0 section (Moved here per user request) */}
              {onClearAllRecords && (
                <div className="bg-[#FECACA] border-2 border-black rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[4px_4px_0px_0px_#000000]">
                  <div className="flex items-start gap-2.5">
                    <div className="p-1.5 rounded-lg bg-[#FF6B6B] border-2 border-black text-black shrink-0 mt-0.5 shadow-[2px_2px_0px_0px_#000000]">
                      <RotateCcw className="w-4 h-4 text-black" />
                    </div>
                    <div>
                      <div className="text-xs font-black text-black flex items-center gap-1.5">
                        <span>รีเซ็ตสถิติ:</span>
                        <span className="text-[10px] bg-white text-black font-black px-2 py-0.5 rounded border-2 border-black">
                          รีเซ็ตเป็น 0
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-900 font-bold mt-0.5 leading-relaxed">
                        หากลบข้อมูลใน Google Sheet แล้วต้องการให้ตัวเลขสถิติภาพรวมในระบบเป็น 0 ทันที
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClearAllRecords();
                      setShowWebhookModal(false);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-white hover:bg-[#FF6B6B] text-black border-2 border-black text-xs font-black rounded-xl shadow-[3px_3px_0px_0px_#000000] transition cursor-pointer shrink-0"
                    title="หากลบข้อมูลใน Google Sheet แล้วต้องการให้ตัวเลขสถิติในระบบเป็น 0 ทันที"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-black" />
                    <span>รีเซ็ตเป็น 0</span>
                  </button>
                </div>
              )}
            </div>
            </div>
          </div>

          {/* Sticky Bottom Action Bar */}
          <div className="shrink-0 bg-[#FFFDF7] border-t-3 border-black px-4 sm:px-6 lg:px-8 py-3.5">
            <div className="max-w-[1440px] mx-auto w-full flex items-center justify-between gap-3">
              <div>
                {webhookUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setInputUrl('');
                      setAppsScriptUrl(null);
                      setWebhookState(null);
                      if (onWebhookChange) onWebhookChange(null);
                      setShowWebhookModal(false);
                      onNotify('ยกเลิก Webhook เรียบร้อยแล้ว');
                    }}
                    className="text-red-700 hover:underline text-xs font-black cursor-pointer"
                  >
                    ลบ Webhook นี้
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowWebhookModal(false)}
                  className="px-4 py-2 rounded-lg border-2 border-black bg-white hover:bg-slate-100 text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer"
                >
                  ปิด
                </button>
                <button
                  type="button"
                  onClick={handleSaveWebhook}
                  className="px-5 py-2 rounded-lg bg-[#FFE500] hover:bg-[#facc15] border-2 border-black text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer"
                >
                  บันทึกการตั้งค่า
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal before syncing all records (per skill requirement) */}
      {showConfirmSync && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-[#FFFDF7] rounded-2xl shadow-[8px_8px_0px_0px_#000000] max-w-md w-full p-6 border-3 border-black space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#6EE7B7] border-2 border-black text-black flex items-center justify-center shrink-0 shadow-[3px_3px_0px_0px_#000000]">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-black text-black text-base">ยืนยันการส่งข้อมูลลง Google Sheet?</h3>
                <p className="text-xs text-slate-800 font-bold mt-0.5">
                  จะทำการส่งข้อมูลคำขอจำนวน <strong className="text-black bg-[#FFE500] px-1 border border-black">{records.length} รายการ</strong> ไปยังสเปรดชีต
                </p>
              </div>
            </div>

            <div className="p-3 bg-white rounded-xl text-xs text-slate-900 space-y-1.5 border-2 border-black shadow-[3px_3px_0px_0px_#000000]">
              <div className="flex justify-between">
                <span className="font-bold">Spreadsheet ID:</span>
                <span className="font-mono text-black font-black">{SPREADSHEET_ID}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-bold">คอลัมน์แรก:</span>
                <span className="text-black font-black">ลำดับที่ (รันอัตโนมัติ)</span>
              </div>
              <div className="flex justify-between">
                <span className="font-bold">คอลัมน์สุดท้าย:</span>
                <span className="text-black font-black">Time Stamp</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t-2 border-black">
              <button
                type="button"
                onClick={() => setShowConfirmSync(false)}
                className="px-3.5 py-2 rounded-lg border-2 border-black bg-white text-black hover:bg-slate-100 text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleSyncAll}
                className="px-4 py-2 rounded-lg bg-[#6EE7B7] hover:bg-[#34D399] border-2 border-black text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] transition cursor-pointer inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>ยืนยัน ส่งข้อมูลลง Sheet</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <VideoTutorialModal
        isOpen={showVideoTutorial}
        onClose={() => setShowVideoTutorial(false)}
        onNotify={onNotify}
        onSwitchToInfographic={() => {
          setShowVideoTutorial(false);
          setShowInfographicManual(true);
        }}
      />

      <InfographicManualModal
        isOpen={showInfographicManual}
        onClose={() => setShowInfographicManual(false)}
        onNotify={onNotify}
        onSwitchToVideo={() => {
          setShowInfographicManual(false);
          setShowVideoTutorial(true);
        }}
      />

    </div>
  );
};
