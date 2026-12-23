import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  MessageSquareWarning,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Search,
  MapPin,
  Globe,
  Send,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ChevronDown,
  Phone,
  User as UserIcon,
  CreditCard,
  FileText,
  Clock,
  ClipboardList,
  Copy,
  Check,
  Bell,
  Trash2,
} from 'lucide-react';
import {
  ALL_88_EMPLOYMENT_OFFICES,
  OFFICE_REGIONS,
  OfficeRegionId,
  getSavedCurrentOffice,
  saveCurrentOffice,
  getOfficeRegionLabel,
  formatWorkerId13Display,
  formatThaiPhoneInput,
} from '../data/employmentOffices';
import {
  TrackedCorrectionTicket,
  fetchCorrectionStatusById,
  generateCorrectionRequestId,
  getMyTrackedCorrections,
  isValidCorrectionRequestId,
  sanitizeCorrectionPayload,
  saveMyTrackedCorrections,
  submitCorrectionToFirestore,
  subscribeTrackedCorrectionStatus,
} from '../services/firestoreCorrections';
import {
  appendCorrectionToSheetViaOAuth,
  getAppsScriptUrl,
  submitCorrectionViaAppsScript,
} from '../services/googleSheets';

interface RobotHelpWidgetProps {
  onNotify?: (message: string) => void;
  accessToken?: string | null;
}

interface SubmittedReceipt {
  requestId: string;
  sheetSaved: boolean;
  sheetError?: string;
}

const POSITION_STORAGE_KEY = 'jeabnakub_robot_side';
const MAX_LIVE_STATUS_WATCHERS = 15;

function formatShortThaiDateTime(ms: number): string {
  if (!ms) return '-';
  return new Date(ms).toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const RobotHelpWidget: React.FC<RobotHelpWidgetProps> = ({ onNotify, accessToken }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'form' | 'status'>('form');
  const [isActive, setIsActive] = useState(false);
  const [side, setSide] = useState<'right' | 'left'>(() => {
    try {
      const saved = localStorage.getItem(POSITION_STORAGE_KEY);
      return saved === 'left' ? 'left' : 'right';
    } catch {
      return 'right';
    }
  });
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffsetX, setDragOffsetX] = useState(0);

  // Tracked Tickets State (persisted locally for the reporter + real-time synced via /correction_status/{id})
  const [trackedTickets, setTrackedTickets] = useState<TrackedCorrectionTicket[]>(() =>
    getMyTrackedCorrections()
  );
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'resolved'>('all');
  const [ticketSearch, setTicketSearch] = useState('');
  const [lookupInput, setLookupInput] = useState('');
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Correction Form State
  const [selectedOffice, setSelectedOffice] = useState<string>(() => getSavedCurrentOffice());
  const [isOfficePickerOpen, setIsOfficePickerOpen] = useState(false);
  const [officeSearch, setOfficeSearch] = useState('');
  const [selectedRegion, setSelectedRegion] = useState<OfficeRegionId>('all');

  const [workerIdDigits, setWorkerIdDigits] = useState('');
  const [workerName, setWorkerName] = useState('');
  const [details, setDetails] = useState('');
  const [reporterName, setReporterName] = useState('');
  const [reporterPhone, setReporterPhone] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedReceipt, setSubmittedReceipt] = useState<SubmittedReceipt | null>(null);
  const [formResetKey, setFormResetKey] = useState(0);

  const dragStartXRef = useRef<number | null>(null);
  const didMoveRef = useRef(false);
  const isViewingStatusTabRef = useRef(false);
  const onNotifyRef = useRef(onNotify);

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  useEffect(() => {
    isViewingStatusTabRef.current = isOpen && activeTab === 'status';
  }, [isOpen, activeTab]);

  // Persist mascot side preference
  useEffect(() => {
    try {
      localStorage.setItem(POSITION_STORAGE_KEY, side);
    } catch {
      // ignore storage errors
    }
  }, [side]);

  // Persist local tracked tickets whenever updated
  useEffect(() => {
    saveMyTrackedCorrections(trackedTickets);
  }, [trackedTickets]);

  // Real-time zero-PII status watchers for reporter's tracked tickets (prioritizing pending, capped at 15)
  const watchedIdsKey = useMemo(() => {
    const pendingFirst = [
      ...trackedTickets.filter((t) => t.status === 'pending'),
      ...trackedTickets.filter((t) => t.status === 'resolved'),
    ].slice(0, MAX_LIVE_STATUS_WATCHERS);
    return pendingFirst.map((t) => t.requestId).join(',');
  }, [trackedTickets]);

  useEffect(() => {
    if (!watchedIdsKey) return;
    const ids = watchedIdsKey.split(',').filter(Boolean);

    const unsubscribers = ids.map((reqId) =>
      subscribeTrackedCorrectionStatus(reqId, (remoteStatus) => {
        setTrackedTickets((prev) => {
          let changed = false;
          let newlyResolvedNote = '';
          let newlyResolvedId = '';
          let newAdminMessageNote = '';
          let newAdminMessageId = '';

          const next = prev.map((ticket) => {
            if (ticket.requestId !== remoteStatus.requestId) return ticket;
            const statusChanged = ticket.status !== remoteStatus.status;
            const noteChanged = ticket.adminNote !== remoteStatus.adminNote;
            const tsChanged =
              remoteStatus.updatedAtMs > 0 && ticket.updatedAtMs !== remoteStatus.updatedAtMs;

            if (!statusChanged && !noteChanged && !tsChanged) {
              return ticket;
            }

            changed = true;
            const becameResolved = ticket.status !== 'resolved' && remoteStatus.status === 'resolved';
            const receivedNewPendingNote =
              remoteStatus.status === 'pending' &&
              noteChanged &&
              remoteStatus.adminNote.trim().length > 0;

            if (becameResolved) {
              newlyResolvedId = ticket.requestId;
              newlyResolvedNote = remoteStatus.adminNote;
            } else if (receivedNewPendingNote) {
              newAdminMessageId = ticket.requestId;
              newAdminMessageNote = remoteStatus.adminNote;
            }

            const shouldFlagUnread = becameResolved || receivedNewPendingNote;

            return {
              ...ticket,
              status: remoteStatus.status,
              adminNote: remoteStatus.adminNote,
              updatedAtMs: remoteStatus.updatedAtMs || ticket.updatedAtMs,
              hasUnreadResolution: shouldFlagUnread
                ? !isViewingStatusTabRef.current
                : ticket.hasUnreadResolution,
            };
          });

          if (newlyResolvedId) {
            onNotifyRef.current?.(
              `แอดมินแก้ไขข้อมูลเรื่อง ${newlyResolvedId} เรียบร้อยแล้ว${
                newlyResolvedNote ? ` (${newlyResolvedNote})` : ''
              }`
            );
          } else if (newAdminMessageId) {
            onNotifyRef.current?.(
              `แอดมินส่งข้อความถึงเรื่อง ${newAdminMessageId}: "${newAdminMessageNote}"`
            );
          }

          return changed ? next : prev;
        });
      })
    );

    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [watchedIdsKey]);

  // Clear unread resolution badge when user views the status tab
  useEffect(() => {
    if (isOpen && activeTab === 'status') {
      setTrackedTickets((prev) => {
        if (!prev.some((t) => t.hasUnreadResolution)) return prev;
        return prev.map((t) => (t.hasUnreadResolution ? { ...t, hasUnreadResolution: false } : t));
      });
    }
  }, [isOpen, activeTab]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setIsActive(false);
        setIsOfficePickerOpen(false);
        setSubmittedReceipt(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const filteredOffices = useMemo(() => {
    const q = officeSearch.trim().toLowerCase();
    return ALL_88_EMPLOYMENT_OFFICES.filter((office) => {
      if (selectedRegion !== 'all' && office.region !== selectedRegion) {
        return false;
      }
      if (!q) return true;
      return office.searchText.includes(q);
    });
  }, [officeSearch, selectedRegion]);

  const ticketCounts = useMemo(() => {
    let pending = 0;
    let resolved = 0;
    let unreadResolved = 0;
    for (const t of trackedTickets) {
      if (t.status === 'resolved') resolved++;
      else pending++;
      if (t.hasUnreadResolution) unreadResolved++;
    }
    return { all: trackedTickets.length, pending, resolved, unreadResolved };
  }, [trackedTickets]);

  const filteredTrackedTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    const digitsQ = q.replace(/\D/g, '');
    return trackedTickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.requestId.toLowerCase().includes(q) ||
        t.employmentOffice.toLowerCase().includes(q) ||
        (t.workerName || '').toLowerCase().includes(q) ||
        t.details.toLowerCase().includes(q) ||
        t.adminNote.toLowerCase().includes(q) ||
        (digitsQ.length >= 3 && t.workerId13.includes(digitsQ))
      );
    });
  }, [trackedTickets, statusFilter, ticketSearch]);

  const handleSelectOffice = (officeName: string) => {
    setSelectedOffice(officeName);
    saveCurrentOffice(officeName);
    setIsOfficePickerOpen(false);
    setOfficeSearch('');
    setFormError(null);
  };

  const handleCopyTicketId = async (reqId: string) => {
    try {
      await navigator.clipboard.writeText(reqId);
      setCopiedId(reqId);
      onNotify?.(`คัดลอกรหัสเรื่อง ${reqId} เรียบร้อยแล้ว`);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onNotify?.(`รหัสเรื่อง: ${reqId}`);
    }
  };

  const toggleSide = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = side === 'right' ? 'left' : 'right';
    setIsActive(true);
    setSide(next);
    onNotify?.(`ย้ายหุ่นยนต์ JEABNAKUB ไปด้าน${next === 'left' ? 'ซ้าย' : 'ขวา'}ของหน้าจอแล้ว`);
  };

  // Pointer drag support so user can drag JEABNAKUB left or right across the screen
  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    dragStartXRef.current = e.clientX;
    didMoveRef.current = false;
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isDragging || dragStartXRef.current === null) return;
    const deltaX = e.clientX - dragStartXRef.current;
    if (Math.abs(deltaX) > 8) {
      didMoveRef.current = true;
      setDragOffsetX(deltaX);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isDragging) return;
    setIsDragging(false);
    e.currentTarget.releasePointerCapture(e.pointerId);

    if (didMoveRef.current) {
      const viewportHalf = window.innerWidth / 2;
      const targetSide = e.clientX < viewportHalf ? 'left' : 'right';
      setSide(targetSide);
      setIsActive(true);
    }
    setDragOffsetX(0);
    dragStartXRef.current = null;
  };

  const handleRobotClick = () => {
    if (didMoveRef.current) {
      didMoveRef.current = false;
      return;
    }
    setIsActive(true);
    setSubmittedReceipt(null);
    // หากมีเรื่องที่แอดมินเพิ่งแก้ไขเสร็จ ให้เปิดตรงไปที่แท็บติดตามสถานะทันที
    if (ticketCounts.unreadResolved > 0) {
      setActiveTab('status');
    } else {
      setActiveTab('form');
    }
    setIsOpen(true);
    setFormError(null);
  };

  const handleCloseModal = () => {
    setIsOpen(false);
    setIsActive(false);
    setIsOfficePickerOpen(false);
    setSubmittedReceipt(null);
  };

  const handleResetForNewReport = () => {
    setWorkerIdDigits('');
    setWorkerName('');
    setDetails('');
    setReporterName('');
    setReporterPhone('');
    setOfficeSearch('');
    setFormError(null);
    setSubmittedReceipt(null);
    setFormResetKey((k) => k + 1);
    setActiveTab('form');
  };

  const handleLookupById = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    const cleanId = lookupInput.trim();
    if (!isValidCorrectionRequestId(cleanId)) {
      setLookupError('กรุณากรอกรหัสเรื่องที่ถูกต้อง (ขึ้นต้นด้วย corr_...)');
      return;
    }

    setIsLookingUp(true);
    try {
      const remote = await fetchCorrectionStatusById(cleanId);
      if (!remote) {
        setLookupError(`ไม่พบรหัสเรื่อง "${cleanId}" ในระบบ กรุณาตรวจสอบรหัสอีกครั้ง`);
        return;
      }

      setTrackedTickets((prev) => {
        const exists = prev.find((t) => t.requestId === remote.requestId);
        if (exists) {
          return prev.map((t) =>
            t.requestId === remote.requestId
              ? {
                  ...t,
                  status: remote.status,
                  adminNote: remote.adminNote,
                  updatedAtMs: remote.updatedAtMs || t.updatedAtMs,
                  hasUnreadResolution: false,
                }
              : t
          );
        }
        const added: TrackedCorrectionTicket = {
          requestId: remote.requestId,
          employmentOffice: 'ติดตามจากรหัสเรื่อง (แจ้งจากเครื่องอื่น)',
          workerId13: '',
          details: 'ดึงสถานะผ่านรหัสอ้างอิง (ซ่อนข้อมูลส่วนตัวเพื่อความปลอดภัย)',
          submittedAtMs: remote.createdAtMs || Date.now(),
          status: remote.status,
          adminNote: remote.adminNote,
          updatedAtMs: remote.updatedAtMs || Date.now(),
          hasUnreadResolution: false,
        };
        return [added, ...prev];
      });

      setLookupInput('');
      setStatusFilter('all');
      onNotify?.(
        remote.status === 'resolved'
          ? `รหัส ${remote.requestId}: แอดมินแก้ไขเรียบร้อยแล้ว`
          : `รหัส ${remote.requestId}: อยู่ระหว่างรอดำเนินการ (เพิ่มเข้าคิวติดตามแล้ว)`
      );
    } catch (err: any) {
      setLookupError(err?.message || 'ไม่สามารถตรวจสอบสถานะได้ในขณะนี้');
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleRemoveLocalTicket = (reqId: string) => {
    setTrackedTickets((prev) => prev.filter((t) => t.requestId !== reqId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanDigits = workerIdDigits.replace(/\D/g, '');
    if (!selectedOffice) {
      setFormError('กรุณาเลือกสำนักงานจัดหางาน');
      return;
    }
    if (cleanDigits.length !== 13) {
      setFormError(`กรุณากรอกเลขประจำตัวแรงงานให้ครบ 13 หลัก (ปัจจุบันกรอกแล้ว ${cleanDigits.length}/13 หลัก)`);
      return;
    }
    if (workerName.trim().length < 2) {
      setFormError('กรุณากรอกชื่อ-นามสกุลแรงงานต่างด้าวให้ครบถ้วน');
      return;
    }
    if (details.trim().length < 5) {
      setFormError('กรุณาระบุรายละเอียดข้อมูลที่ผิด และข้อมูลที่ต้องการแก้ไขให้ชัดเจน (อย่างน้อย 5 ตัวอักษร)');
      return;
    }
    if (reporterName.trim().length < 2) {
      setFormError('กรุณากรอกชื่อ-นามสกุลผู้แจ้งให้ครบถ้วน');
      return;
    }
    const phoneDigits = reporterPhone.replace(/\D/g, '');
    if (phoneDigits.length < 9 || phoneDigits.length > 12) {
      setFormError('กรุณากรอกเบอร์โทรศัพท์ที่ติดต่อได้ให้ถูกต้อง (9–10 หลัก เช่น 081-234-5678)');
      return;
    }

    setIsSubmitting(true);
    const requestId = generateCorrectionRequestId();
    const regionLabel = getOfficeRegionLabel(selectedOffice);

    try {
      const sanitized = sanitizeCorrectionPayload({
        requestId,
        employmentOffice: selectedOffice,
        region: regionLabel,
        workerId13: cleanDigits,
        workerName: workerName.trim(),
        details: details.trim(),
        reporterName: reporterName.trim(),
        reporterPhone: reporterPhone.trim(),
        sheetSynced: false,
      });

      // Channel 1: Google Sheet แท็บ "แจ้งแก้ไขข้อมูล" (ลองผ่าน Apps Script Webhook v2.2 ก่อน และสำรองด้วย OAuth หากเชื่อมต่อไว้)
      const webhookUrl = getAppsScriptUrl();
      let scriptRes = webhookUrl
        ? await submitCorrectionViaAppsScript(webhookUrl, sanitized)
        : { ok: false, sheetSaved: false, message: 'ยังไม่ได้ตั้งค่า Webhook URL' };

      if (!scriptRes.sheetSaved && accessToken) {
        const oauthRes = await appendCorrectionToSheetViaOAuth(accessToken, sanitized);
        if (oauthRes.sheetSaved) {
          scriptRes = oauthRes;
        }
      }

      // Channel 2: Firebase Firestore -> กล่องข้อความแอดมินแบบ Real-time + Zero-PII Status Mirror
      let firestoreSaved = false;
      try {
        await submitCorrectionToFirestore({
          ...sanitized,
          sheetSynced: scriptRes.sheetSaved,
        });
        firestoreSaved = true;
      } catch (fsErr) {
        console.error('Firestore correction submit error:', fsErr);
      }

      if (!firestoreSaved && !scriptRes.sheetSaved) {
        setFormError('ไม่สามารถส่งข้อมูลได้ในขณะนี้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่อีกครั้ง');
        return;
      }

      saveCurrentOffice(selectedOffice);

      // เก็บเฉพาะข้อมูลที่จำเป็นในหน้าติดตามสถานะ (ไม่เก็บและไม่แสดงชื่อ-เบอร์โทรผู้แจ้งเพื่อความเป็นส่วนตัว)
      const nowMs = Date.now();
      const localTracked: TrackedCorrectionTicket = {
        requestId: sanitized.requestId,
        employmentOffice: sanitized.employmentOffice,
        workerId13: sanitized.workerId13,
        workerName: sanitized.workerName || '',
        details: sanitized.details,
        submittedAtMs: nowMs,
        status: 'pending',
        adminNote: '',
        updatedAtMs: nowMs,
        hasUnreadResolution: false,
      };
      setTrackedTickets((prev) => [localTracked, ...prev.filter((t) => t.requestId !== sanitized.requestId)]);

      // ล้างช่องกรอกเดิมและรีเซ็ต DOM ฟอร์มทั้งหมดทันทีหลังส่งสำเร็จ (ล้างประวัติการพิมพ์/Undo ในเบราว์เซอร์)
      setWorkerIdDigits('');
      setWorkerName('');
      setDetails('');
      setReporterName('');
      setReporterPhone('');
      setOfficeSearch('');
      setIsOfficePickerOpen(false);
      setFormResetKey((k) => k + 1);

      setSubmittedReceipt({
        requestId: sanitized.requestId,
        sheetSaved: scriptRes.sheetSaved,
        sheetError: scriptRes.sheetSaved ? undefined : scriptRes.message,
      });

      onNotify?.(`ส่งเรื่องแจ้งแก้ไขข้อมูลเรียบร้อยแล้ว (รหัส ${sanitized.requestId})`);
    } catch (err: any) {
      setFormError(err?.message || 'เกิดข้อผิดพลาด กรุณาตรวจสอบข้อมูลและลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isClear = isActive || isOpen || isDragging || ticketCounts.unreadResolved > 0;
  const workerIdComplete = workerIdDigits.length === 13;

  return (
    <>
      {/* Floating Mascot Trigger */}
      <div
        onClick={() => {
          if (!isActive) setIsActive(true);
        }}
        style={dragOffsetX !== 0 ? { transform: `translateX(${dragOffsetX}px)` } : undefined}
        className={`fixed bottom-5 ${
          side === 'right' ? 'right-5 items-end' : 'left-5 items-start'
        } z-40 flex flex-col gap-2.5 print:hidden select-none transition-opacity duration-200 ${
          isClear ? 'opacity-100' : 'opacity-40 hover:opacity-100'
        }`}
      >
        <div className={`flex items-center gap-2 ${side === 'left' ? 'flex-row-reverse' : 'flex-row'}`}>
          {/* Quick Side Switch Button */}
          <button
            type="button"
            onClick={toggleSide}
            title={side === 'right' ? 'ย้ายหุ่นยนต์ JEABNAKUB ไปด้านซ้ายจอ' : 'ย้ายหุ่นยนต์ JEABNAKUB ไปด้านขวาจอ'}
            className="w-9 h-9 rounded-xl bg-[#FFE500] hover:bg-[#6EE7B7] text-black border-2 border-black shadow-[3px_3px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_0px_#000000] flex items-center justify-center transition-all cursor-pointer"
          >
            {side === 'right' ? (
              <ChevronLeft className="w-5 h-5 stroke-[2.8]" />
            ) : (
              <ChevronRight className="w-5 h-5 stroke-[2.8]" />
            )}
          </button>

          {/* Floating Neo-Brutalist Robot Mascot Button */}
          <button
            type="button"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onClick={handleRobotClick}
            title="คลิกเพื่อแจ้งข้อมูลที่บันทึกผิด หรือติดตามสถานะการแก้ไข"
            className={`group relative flex items-center gap-2.5 ${
              ticketCounts.unreadResolved > 0
                ? 'bg-[#6EE7B7] hover:bg-[#FFE500]'
                : 'bg-[#60A5FA] hover:bg-[#FFE500]'
            } text-black px-3 py-2 rounded-2xl border-3 border-black shadow-[4px_4px_0px_0px_#000000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0px_0px_#000000] transition-all cursor-pointer touch-none`}
          >
            {!isOpen && (
              <span
                className={`absolute -top-2.5 ${
                  side === 'right' ? '-left-2' : '-right-2'
                } ${
                  ticketCounts.unreadResolved > 0 ? 'bg-[#FFE500]' : 'bg-[#FF6B6B]'
                } text-black text-[10px] font-black px-2 py-0.5 rounded-md border-2 border-black shadow-[2px_2px_0px_0px_#000000] whitespace-nowrap inline-flex items-center gap-1`}
              >
                {ticketCounts.unreadResolved > 0 ? (
                  <>
                    <Bell className="w-3 h-3 stroke-[2.5]" />
                    <span>แอดมินตอบกลับ {ticketCounts.unreadResolved} เรื่อง!</span>
                  </>
                ) : (
                  <span>แจ้งแก้ไขข้อมูล</span>
                )}
              </span>
            )}

            <div className="relative w-11 h-11 bg-white rounded-xl border-2 border-black shadow-[2px_2px_0px_0px_#000000] flex items-center justify-center overflow-visible shrink-0">
              <svg viewBox="0 0 64 64" className="w-10 h-10" fill="none" xmlns="http://www.w3.org/2000/svg">
                <line x1="32" y1="6" x2="32" y2="15" stroke="#000000" strokeWidth="3.5" strokeLinecap="round" />
                <circle cx="32" cy="6" r="4.5" fill="#FF6B6B" stroke="#000000" strokeWidth="3" />
                <rect x="6" y="25" width="6" height="12" rx="2" fill="#FFE500" stroke="#000000" strokeWidth="3" />
                <rect x="52" y="25" width="6" height="12" rx="2" fill="#FFE500" stroke="#000000" strokeWidth="3" />
                <rect x="12" y="15" width="40" height="32" rx="8" fill="#6EE7B7" stroke="#000000" strokeWidth="3.5" />
                <rect x="17" y="20" width="30" height="16" rx="4" fill="#000000" />
                <circle cx="25" cy="28" r="3.5" fill="#FFE500" />
                <circle cx="39" cy="28" r="3.5" fill="#FFE500" />
                <circle cx="26" cy="27" r="1.2" fill="#FFFFFF" />
                <circle cx="40" cy="27" r="1.2" fill="#FFFFFF" />
                <rect x="24" y="39" width="16" height="4" rx="2" fill="#FFFFFF" stroke="#000000" strokeWidth="2.5" />
                <path
                  d="M20 47H44L47 56H17L20 47Z"
                  fill="#E9D5FF"
                  stroke="#000000"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            <div className="text-left pr-1">
              <div className="text-xs font-black tracking-wider text-black leading-tight">
                JEABNAKUB
              </div>
              <div className="text-[11px] font-bold text-black/80 leading-tight whitespace-nowrap tabular-nums">
                {ticketCounts.unreadResolved > 0
                  ? 'คลิกดูข้อความ/ผลการแก้ไข'
                  : ticketCounts.pending > 0
                  ? `รอดำเนินการ ${ticketCounts.pending} เรื่อง`
                  : 'แจ้งข้อมูลที่บันทึกผิด'}
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* Correction Request & Status Tracking Modal */}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150 print:hidden"
          onClick={handleCloseModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="jeabnakub-correction-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-[#FFFDF7] border-3 border-black rounded-2xl shadow-[8px_8px_0px_0px_#000000] overflow-hidden flex flex-col max-h-[92vh]"
          >
            {/* Modal Header */}
            <div className="bg-[#FFE500] border-b-3 border-black px-4 py-3 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-black text-[#FFE500] flex items-center justify-center shrink-0">
                  <MessageSquareWarning className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="jeabnakub-correction-title"
                    className="text-sm sm:text-base font-black text-black leading-tight truncate"
                  >
                    แจ้งข้อมูลที่บันทึกผิด &amp; ติดตามสถานะ
                  </h2>
                  <p className="text-[11px] font-bold text-black/80 truncate">
                    JEABNAKUB · แจ้งข้อมูลที่บันทึกผิดและติดตามสถานะ
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={toggleSide}
                  title={side === 'right' ? 'ย้ายหุ่นยนต์ไปด้านซ้ายจอ' : 'ย้ายหุ่นยนต์ไปด้านขวาจอ'}
                  className="hidden sm:inline-flex items-center gap-1 px-2.5 h-8 rounded-lg bg-[#6EE7B7] hover:bg-[#34D399] border-2 border-black text-[11px] font-black text-black shadow-[2px_2px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>{side === 'right' ? 'ย้ายไปซ้าย' : 'ย้ายไปขวา'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCloseModal}
                  aria-label="ปิดหน้าต่าง"
                  className="w-8 h-8 rounded-lg bg-white hover:bg-[#FF6B6B] border-2 border-black flex items-center justify-center text-black shadow-[2px_2px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none cursor-pointer"
                >
                  <X className="w-4 h-4 stroke-[2.5]" />
                </button>
              </div>
            </div>

            {/* Mode Switcher Tabs: ส่งเรื่องแจ้งแก้ไข | ติดตามสถานะ */}
            <div className="bg-[#FFFDF7] border-b-2 border-black px-4 py-2 flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleResetForNewReport}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border-2 text-xs font-black transition cursor-pointer whitespace-nowrap ${
                  activeTab === 'form'
                    ? 'bg-[#FFE500] text-black border-black shadow-[2px_2px_0px_0px_#000000]'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-black hover:text-black'
                }`}
              >
                <MessageSquareWarning className="w-3.5 h-3.5" />
                <span>{submittedReceipt ? 'แจ้งปัญหาใหม่' : 'ส่งเรื่องแจ้งแก้ไข'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSubmittedReceipt(null);
                  setActiveTab('status');
                }}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border-2 text-xs font-black transition cursor-pointer whitespace-nowrap tabular-nums ${
                  activeTab === 'status'
                    ? 'bg-[#6EE7B7] text-black border-black shadow-[2px_2px_0px_0px_#000000]'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-black hover:text-black'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                <span>ติดตามสถานะ ({ticketCounts.all})</span>
                {ticketCounts.unreadResolved > 0 && (
                  <span className="bg-[#FF6B6B] text-black text-[10px] font-black px-1.5 py-0.2 rounded border border-black">
                    ใหม่ {ticketCounts.unreadResolved}
                  </span>
                )}
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="overflow-y-auto p-4 sm:p-5 space-y-4 bg-white">
              {activeTab === 'status' ? (
                /* =================== TAB 2: STATUS TRACKING =================== */
                <div className="space-y-4">
                  {/* Manual Lookup by Request ID */}
                  <form onSubmit={handleLookupById} className="space-y-1.5">
                    <label htmlFor="corr-lookup-id" className="text-xs font-black text-black block">
                      ตรวจสอบสถานะด้วยรหัสเรื่อง (กรณีแจ้งจากเครื่องอื่น)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="corr-lookup-id"
                        type="text"
                        value={lookupInput}
                        onChange={(e) => {
                          setLookupInput(e.target.value);
                          setLookupError(null);
                        }}
                        placeholder="วางรหัสเรื่อง เช่น corr_m8x9..."
                        className="flex-1 px-3 py-2 text-xs font-mono font-bold text-black bg-[#FFFDF7] border-2 border-black rounded-xl focus:outline-hidden focus:bg-white"
                      />
                      <button
                        type="submit"
                        disabled={isLookingUp || !lookupInput.trim()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border-2 border-black bg-[#FFE500] hover:bg-[#FDE047] disabled:opacity-50 text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer whitespace-nowrap"
                      >
                        {isLookingUp ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        <span>ตรวจสอบ</span>
                      </button>
                    </div>
                    {lookupError && (
                      <div className="text-[11px] font-black text-red-700 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{lookupError}</span>
                      </div>
                    )}
                  </form>

                  {/* Filter & Search over Tracked Tickets */}
                  {trackedTickets.length > 0 && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-2 border-t border-slate-200">
                      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-black rounded-lg">
                        {(
                          [
                            { id: 'all', label: `ทั้งหมด (${ticketCounts.all})` },
                            { id: 'pending', label: `รอดำเนินการ (${ticketCounts.pending})` },
                            { id: 'resolved', label: `แก้ไขแล้ว (${ticketCounts.resolved})` },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setStatusFilter(tab.id)}
                            className={`px-2 py-1 rounded-md text-[11px] font-black transition cursor-pointer whitespace-nowrap tabular-nums ${
                              statusFilter === tab.id
                                ? 'bg-[#FFE500] text-black border border-black'
                                : 'text-slate-700 hover:text-black'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>

                      <div className="relative flex-1 sm:max-w-[200px]">
                        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={ticketSearch}
                          onChange={(e) => setTicketSearch(e.target.value)}
                          placeholder="ค้นหาเลข 13 หลัก / รหัส..."
                          className="w-full pl-8 pr-7 py-1.5 text-xs font-bold text-black bg-white border border-black rounded-lg focus:outline-hidden"
                        />
                        {ticketSearch && (
                          <button
                            type="button"
                            onClick={() => setTicketSearch('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-black cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Tracked Tickets List */}
                  {trackedTickets.length === 0 ? (
                    <div className="border-2 border-black rounded-xl p-6 text-center bg-[#FFFDF7] space-y-2">
                      <div className="text-sm font-black text-black">
                        ยังไม่มีประวัติการแจ้งแก้ไขในเครื่องนี้
                      </div>
                      <p className="text-xs font-bold text-slate-600 leading-relaxed">
                        เมื่อคุณส่งเรื่องแจ้งแก้ไข ระบบจะติดตามสถานะให้อัตโนมัติแบบ Real-time
                        และแจ้งเตือนทันทีที่แอดมินกดแก้ไขเสร็จแล้ว
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('form')}
                        className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border-2 border-black bg-[#FFE500] hover:bg-[#FDE047] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer"
                      >
                        <span>ไปหน้าส่งเรื่องแจ้งแก้ไข</span>
                      </button>
                    </div>
                  ) : filteredTrackedTickets.length === 0 ? (
                    <div className="border border-slate-300 rounded-xl p-5 text-center text-xs font-bold text-slate-500">
                      ไม่พบรายการที่ตรงกับตัวกรองหรือคำค้นหา
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {filteredTrackedTickets.map((ticket) => {
                        const isResolved = ticket.status === 'resolved';
                        return (
                          <div
                            key={ticket.requestId}
                            className={`rounded-xl border-2 border-black p-3 space-y-2 ${
                              isResolved ? 'bg-[#F0FDF4]' : 'bg-[#FFFDF7]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2 flex-wrap">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono text-xs font-black text-black tabular-nums">
                                    {ticket.requestId}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyTicketId(ticket.requestId)}
                                    title="คัดลอกรหัสเรื่อง"
                                    className="p-0.5 text-slate-600 hover:text-black cursor-pointer"
                                  >
                                    {copiedId === ticket.requestId ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                                <div className="text-[11px] font-bold text-slate-600 mt-0.5 tabular-nums">
                                  แจ้งเมื่อ {formatShortThaiDateTime(ticket.submittedAtMs)} · {ticket.employmentOffice}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`inline-flex items-center gap-1 text-[11px] font-black px-2 py-0.5 rounded-md border border-black ${
                                    isResolved
                                      ? 'bg-[#6EE7B7] text-black'
                                      : 'bg-[#FDE68A] text-black'
                                  }`}
                                >
                                  {isResolved ? (
                                    <>
                                      <CheckCircle2 className="w-3 h-3" />
                                      <span>แก้ไขแล้ว</span>
                                    </>
                                  ) : (
                                    <>
                                      <Clock className="w-3 h-3" />
                                      <span>รอดำเนินการ</span>
                                    </>
                                  )}
                                </span>

                                <button
                                  type="button"
                                  onClick={() => handleRemoveLocalTicket(ticket.requestId)}
                                  title="ลบออกจากประวัติบนเครื่องนี้"
                                  className="p-1 rounded-md border border-slate-300 hover:border-black hover:bg-[#FECACA] text-slate-600 hover:text-black cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {(ticket.workerId13 || ticket.workerName) && (
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-800">
                                {ticket.workerId13 && (
                                  <div className="flex items-center gap-1.5">
                                    <CreditCard className="w-3.5 h-3.5 text-black shrink-0" />
                                    <span>เลข 13 หลัก:</span>
                                    <span className="font-mono font-black text-black tabular-nums">
                                      {formatWorkerId13Display(ticket.workerId13)}
                                    </span>
                                  </div>
                                )}
                                {ticket.workerName && (
                                  <div className="flex items-center gap-1.5">
                                    <UserIcon className="w-3.5 h-3.5 text-black shrink-0" />
                                    <span>ชื่อแรงงาน:</span>
                                    <span className="font-black text-black">{ticket.workerName}</span>
                                  </div>
                                )}
                              </div>
                            )}

                            <p className="text-xs font-bold text-slate-900 whitespace-pre-wrap leading-relaxed bg-white border border-black/15 rounded-lg p-2">
                              {ticket.details}
                            </p>

                            {(isResolved || Boolean(ticket.adminNote.trim())) && (
                              <div
                                className={`border border-black rounded-lg p-2.5 text-xs space-y-0.5 ${
                                  isResolved ? 'bg-[#D1FAE5]' : 'bg-[#FEF3C7]'
                                }`}
                              >
                                <div
                                  className={`font-black flex items-center justify-between gap-2 flex-wrap ${
                                    isResolved ? 'text-emerald-950' : 'text-amber-950'
                                  }`}
                                >
                                  <span>
                                    {isResolved
                                      ? 'ผลการดำเนินการจากแอดมิน'
                                      : 'ข้อความ / หมายเหตุจากแอดมิน'}
                                  </span>
                                  {ticket.updatedAtMs > 0 && (
                                    <span
                                      className={`text-[10px] font-mono font-bold tabular-nums ${
                                        isResolved ? 'text-emerald-900' : 'text-amber-900'
                                      }`}
                                    >
                                      อัปเดต {formatShortThaiDateTime(ticket.updatedAtMs)}
                                    </span>
                                  )}
                                </div>
                                <div className="font-bold text-black whitespace-pre-wrap">
                                  {ticket.adminNote.trim()
                                    ? ticket.adminNote
                                    : 'แอดมินดำเนินการแก้ไขข้อมูลให้เรียบร้อยแล้ว'}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : submittedReceipt ? (
                /* =================== SUCCESS CONFIRMATION =================== */
                <div className="space-y-4 py-2">
                  <div className="bg-[#D1FAE5] border-2 border-black rounded-xl p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2.5">
                        <CheckCircle2 className="w-6 h-6 text-emerald-800 shrink-0 stroke-[2.5]" />
                        <div>
                          <h3 className="text-sm sm:text-base font-black text-black">
                            ส่งเรื่องแจ้งแก้ไขข้อมูลสำเร็จแล้ว
                          </h3>
                          <p className="text-xs font-bold text-slate-800 font-mono tabular-nums">
                            รหัสอ้างอิง: {submittedReceipt.requestId}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyTicketId(submittedReceipt.requestId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border-2 border-black bg-white hover:bg-[#FFE500] text-black text-[11px] font-black cursor-pointer whitespace-nowrap"
                      >
                        {copiedId === submittedReceipt.requestId ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>คัดลอกรหัสแล้ว</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>คัดลอกรหัสเรื่อง</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="pt-2 border-t border-black/20 text-xs font-bold text-emerald-950 space-y-1">
                      <div>
                        เมื่อแอดมินดำเนินการแก้ไขเสร็จ หุ่นยนต์ JEABNAKUB จะแจ้งเตือนให้ทราบทันทีครับ
                      </div>
                      {!submittedReceipt.sheetSaved && (
                        <div className="text-amber-900">
                          หมายเหตุ: {submittedReceipt.sheetError || 'ยังไม่ได้เชื่อม Google Sheet เวอร์ชันล่าสุด'}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Primary Action Bar — แจ้งปัญหาใหม่ได้ทันที */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleResetForNewReport}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border-2 border-black bg-[#FFE500] hover:bg-[#FDE047] text-black text-xs font-black shadow-[3px_3px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none cursor-pointer whitespace-nowrap"
                    >
                      <MessageSquareWarning className="w-4 h-4 stroke-[2.5]" />
                      <span>แจ้งปัญหาใหม่ / แจ้งเรื่องเพิ่มเติม</span>
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSubmittedReceipt(null);
                          setActiveTab('status');
                        }}
                        className="px-3.5 py-2.5 rounded-xl border-2 border-black bg-[#6EE7B7] hover:bg-[#34D399] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer whitespace-nowrap"
                      >
                        ดูติดตามสถานะ
                      </button>
                      <button
                        type="button"
                        onClick={handleCloseModal}
                        className="px-3.5 py-2.5 rounded-xl border-2 border-black bg-white hover:bg-slate-100 text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer whitespace-nowrap"
                      >
                        ปิด
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* =================== TAB 1: CORRECTION FORM =================== */
                <form
                  key={formResetKey}
                  onSubmit={handleSubmit}
                  autoComplete="off"
                  className="space-y-4"
                >
                  {formError && (
                    <div className="bg-[#FEE2E2] border-2 border-black rounded-xl p-3 flex items-start gap-2 text-xs font-black text-red-900">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                      <span>{formError}</span>
                    </div>
                  )}

                  {/* 1. สำนักงานจัดหางาน (88 แห่ง) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-black text-black flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-black" />
                        <span>สำนักงานจัดหางาน *</span>
                      </label>
                      <span className="text-[11px] font-bold text-slate-600 tabular-nums">
                        ทั้งหมด {ALL_88_EMPLOYMENT_OFFICES.length} แห่ง · {getOfficeRegionLabel(selectedOffice)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsOfficePickerOpen((prev) => !prev)}
                      className="w-full px-3 py-2.5 rounded-xl border-2 border-black bg-[#FFFDF7] hover:bg-[#FEF9C3] text-left flex items-center justify-between gap-2 shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold text-slate-600">
                          สำนักงานปัจจุบัน (คลิกเพื่อเปลี่ยนหรือค้นหา)
                        </div>
                        <div className="text-xs sm:text-sm font-black text-black truncate">
                          {selectedOffice}
                        </div>
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 text-black shrink-0 transition-transform duration-150 ${
                          isOfficePickerOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isOfficePickerOpen && (
                      <div className="border-2 border-black rounded-xl bg-white p-3 space-y-2.5 shadow-[3px_3px_0px_0px_#000000]">
                        <div className="relative">
                          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            autoComplete="off"
                            value={officeSearch}
                            onChange={(e) => setOfficeSearch(e.target.value)}
                            placeholder="ค้นหาสำนักงาน (เช่น ชลบุรี, กทม 1, สจก 6, เชียงใหม่)..."
                            autoFocus
                            className="w-full pl-9 pr-8 py-2 text-xs font-bold text-black bg-[#FFFDF7] border-2 border-black rounded-lg focus:outline-hidden focus:bg-white"
                          />
                          {officeSearch && (
                            <button
                              type="button"
                              onClick={() => setOfficeSearch('')}
                              aria-label="ล้างคำค้นหา"
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-600 hover:text-black cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1 flex-wrap">
                          {OFFICE_REGIONS.map((region) => {
                            const active = selectedRegion === region.id;
                            return (
                              <button
                                key={region.id}
                                type="button"
                                onClick={() => setSelectedRegion(region.id)}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-black transition cursor-pointer whitespace-nowrap ${
                                  active
                                    ? 'bg-[#FFE500] text-black border-black shadow-[1px_1px_0px_0px_#000000]'
                                    : 'bg-slate-50 text-slate-700 border-slate-300 hover:border-black hover:text-black'
                                }`}
                              >
                                {region.id === 'all' && <Globe className="w-3 h-3" />}
                                <span>{region.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="max-h-44 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-lg">
                          {filteredOffices.length === 0 ? (
                            <div className="p-3 text-center text-xs font-bold text-slate-500">
                              ไม่พบสำนักงานที่ตรงกับ "{officeSearch}"
                            </div>
                          ) : (
                            filteredOffices.map((office) => {
                              const isSelected = office.name === selectedOffice;
                              return (
                                <button
                                  key={office.name}
                                  type="button"
                                  onClick={() => handleSelectOffice(office.name)}
                                  className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition cursor-pointer ${
                                    isSelected
                                      ? 'bg-[#D1FAE5] font-black text-black'
                                      : 'hover:bg-[#FEF9C3] font-bold text-slate-900'
                                  }`}
                                >
                                  <span className="truncate">{office.name}</span>
                                  <span className="text-[10px] font-bold text-slate-500 shrink-0">
                                    {isSelected ? '✓ เลือกอยู่' : office.regionLabel}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. เลขประจำตัวแรงงาน (บังคับกรอก 13 หลัก) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="corr-worker-id" className="text-xs font-black text-black flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5 text-black" />
                        <span>เลขประจำตัวแรงงาน (บังคับกรอก 13 หลัก) *</span>
                      </label>
                      <span
                        className={`text-[11px] font-mono font-black tabular-nums ${
                          workerIdComplete ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {workerIdDigits.length}/13 หลัก {workerIdComplete ? '✓ ครบแล้ว' : ''}
                      </span>
                    </div>
                    <input
                      id="corr-worker-id"
                      name={`corr-worker-id-${formResetKey}`}
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={formatWorkerId13Display(workerIdDigits)}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 13);
                        setWorkerIdDigits(digits);
                        setFormError(null);
                      }}
                      placeholder="X-XXXX-XXXXX-XX-X (ตัวเลข 13 หลัก)"
                      required
                      className={`w-full px-3 py-2.5 text-sm font-mono font-black tracking-wider text-black bg-white border-2 rounded-xl focus:outline-hidden tabular-nums ${
                        workerIdDigits.length > 0 && !workerIdComplete
                          ? 'border-amber-600 bg-amber-50/40'
                          : workerIdComplete
                          ? 'border-emerald-700 bg-emerald-50/40'
                          : 'border-black focus:bg-[#FFFDF7]'
                      }`}
                    />
                  </div>

                  {/* 2.5 ชื่อ-นามสกุลแรงงานต่างด้าว * */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="corr-worker-name" className="text-xs font-black text-black flex items-center gap-1.5">
                        <UserIcon className="w-3.5 h-3.5 text-black" />
                        <span>ชื่อ-นามสกุลแรงงานต่างด้าว *</span>
                      </label>
                      <span className="text-[11px] font-mono font-bold text-slate-500 tabular-nums">
                        {workerName.length}/150
                      </span>
                    </div>
                    <input
                      id="corr-worker-name"
                      name={`corr-worker-name-${formResetKey}`}
                      type="text"
                      maxLength={150}
                      autoComplete="off"
                      value={workerName}
                      onChange={(e) => {
                        setWorkerName(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="ระบุชื่อ-นามสกุลแรงงาน (เช่น MR. KYAW ZIN หรือ นาย/นางสาว...)"
                      required
                      className="w-full px-3 py-2.5 text-xs sm:text-sm font-bold text-black bg-white border-2 border-black rounded-xl focus:outline-hidden focus:bg-[#FFFDF7]"
                    />
                  </div>

                  {/* 3. รายละเอียดข้อมูลที่ต้องการแก้ไข * */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="corr-details" className="text-xs font-black text-black flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-black" />
                        <span>รายละเอียดข้อมูลที่ต้องการแก้ไข *</span>
                      </label>
                      <span className="text-[11px] font-mono font-bold text-slate-500 tabular-nums">
                        {details.length}/1500
                      </span>
                    </div>
                    <textarea
                      id="corr-details"
                      name={`corr-details-${formResetKey}`}
                      rows={3}
                      maxLength={1500}
                      autoComplete="off"
                      value={details}
                      onChange={(e) => {
                        setDetails(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="ระบุข้อมูลที่ผิด และต้องการแก้ไขเป็นข้อมูลที่ถูกต้องคือ..."
                      required
                      className="w-full px-3 py-2.5 text-xs sm:text-sm font-bold text-black bg-white border-2 border-black rounded-xl focus:outline-hidden focus:bg-[#FFFDF7] resize-y leading-relaxed"
                    />
                  </div>

                  {/* 4. ชื่อและเบอร์โทรศัพท์ผู้แจ้ง * (บังคับกรอกให้ครบทั้ง 2 ช่อง) */}
                  <div className="space-y-2 pt-1 border-t border-slate-200">
                    <div className="flex items-baseline justify-between gap-2 flex-wrap">
                      <span className="text-xs font-black text-black">
                        ชื่อและเบอร์โทรศัพท์ผู้แจ้ง *
                      </span>
                      <span className="text-[11px] font-bold text-slate-600">
                        (บังคับกรอกให้ครบทั้ง 2 ช่อง)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label htmlFor="corr-reporter-name" className="text-[11px] font-black text-slate-800 flex items-center gap-1">
                          <UserIcon className="w-3 h-3" />
                          <span>ชื่อ-นามสกุลผู้แจ้ง *</span>
                        </label>
                        <input
                          id="corr-reporter-name"
                          name={`corr-reporter-name-${formResetKey}`}
                          type="text"
                          maxLength={120}
                          autoComplete="off"
                          value={reporterName}
                          onChange={(e) => {
                            setReporterName(e.target.value);
                            setFormError(null);
                          }}
                          placeholder="ระบุชื่อ-นามสกุลเจ้าหน้าที่"
                          required
                          className="w-full px-3 py-2 text-xs sm:text-sm font-bold text-black bg-white border-2 border-black rounded-xl focus:outline-hidden focus:bg-[#FFFDF7]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="corr-reporter-phone" className="text-[11px] font-black text-slate-800 flex items-center gap-1">
                          <Phone className="w-3 h-3" />
                          <span>เบอร์โทรศัพท์ (เช่น 081-xxx-xxxx) *</span>
                        </label>
                        <input
                          id="corr-reporter-phone"
                          name={`corr-reporter-phone-${formResetKey}`}
                          type="tel"
                          maxLength={25}
                          autoComplete="off"
                          value={reporterPhone}
                          onChange={(e) => {
                            setReporterPhone(formatThaiPhoneInput(e.target.value));
                            setFormError(null);
                          }}
                          placeholder="081-xxx-xxxx"
                          required
                          className="w-full px-3 py-2 text-xs sm:text-sm font-mono font-bold text-black bg-white border-2 border-black rounded-xl focus:outline-hidden focus:bg-[#FFFDF7] tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Submit Action */}
                  <div className="pt-1 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={handleCloseModal}
                      disabled={isSubmitting}
                      className="px-4 py-2.5 rounded-xl border-2 border-black bg-white hover:bg-slate-100 text-black text-xs font-black cursor-pointer whitespace-nowrap"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border-2 border-black bg-[#6EE7B7] hover:bg-[#34D399] disabled:opacity-60 text-black text-xs sm:text-sm font-black shadow-[3px_3px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition cursor-pointer whitespace-nowrap"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>กำลังส่งเรื่องแจ้งแก้ไข...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4 stroke-[2.5]" />
                          <span>ส่งเรื่องแจ้งแก้ไขข้อมูล</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
