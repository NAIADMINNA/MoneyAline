import React, { useState, useEffect, useMemo } from 'react';
import {
  Inbox,
  CheckCircle2,
  Clock,
  Search,
  Trash2,
  Phone,
  MapPin,
  CreditCard,
  AlertCircle,
  Check,
  ShieldCheck,
  X,
  FileSpreadsheet,
  Loader2,
  User as UserIcon,
} from 'lucide-react';
import {
  CorrectionRequestRecord,
  subscribeCorrectionRequestsForAdmin,
  updateCorrectionRequestStatus,
  deleteCorrectionRequest,
} from '../services/firestoreCorrections';
import {
  appendCorrectionToSheetViaOAuth,
  getAppsScriptUrl,
  submitCorrectionViaAppsScript,
  updateCorrectionStatusViaAppsScript,
  updateCorrectionStatusViaOAuth,
} from '../services/googleSheets';
import { formatWorkerId13Display } from '../data/employmentOffices';

interface AdminCorrectionInboxProps {
  isAdminSignedIn: boolean;
  isModalOpen: boolean;
  accessToken?: string | null;
  onAdminSignIn: () => Promise<void>;
  onNotify: (message: string) => void;
}

function formatDateTimeThai(ms: number): string {
  if (!ms) return 'เมื่อสักครู่';
  return new Date(ms).toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminCorrectionInbox: React.FC<AdminCorrectionInboxProps> = ({
  isAdminSignedIn,
  isModalOpen,
  accessToken,
  onAdminSignIn,
  onNotify,
}) => {
  const [items, setItems] = useState<CorrectionRequestRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'resolved'>('pending');
  const [searchTerm, setSearchTerm] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [syncedIds, setSyncedIds] = useState<Record<string, boolean>>({});
  const [isBulkSyncing, setIsBulkSyncing] = useState(false);

  useEffect(() => {
    if (!isModalOpen || !isAdminSignedIn) {
      setItems([]);
      setErrorMsg(null);
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    const unsubscribe = subscribeCorrectionRequestsForAdmin(
      (records) => {
        setItems(records);
        setLoading(false);
      },
      (msg) => {
        setErrorMsg(msg);
        setLoading(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [isModalOpen, isAdminSignedIn]);

  const counts = useMemo(() => {
    let pending = 0;
    let resolved = 0;
    for (const item of items) {
      if (item.status === 'resolved') resolved++;
      else pending++;
    }
    return { all: items.length, pending, resolved };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.employmentOffice.toLowerCase().includes(q) ||
        item.workerId13.includes(q.replace(/\D/g, '') || '__none__') ||
        (item.workerName || '').toLowerCase().includes(q) ||
        item.details.toLowerCase().includes(q) ||
        item.reporterName.toLowerCase().includes(q) ||
        item.reporterPhone.toLowerCase().includes(q) ||
        item.requestId.toLowerCase().includes(q)
      );
    });
  }, [items, statusFilter, searchTerm]);

  const pushSingleItemToSheet = async (item: CorrectionRequestRecord): Promise<{ ok: boolean; message?: string }> => {
    const payload = {
      requestId: item.requestId,
      employmentOffice: item.employmentOffice,
      region: item.region,
      workerId13: item.workerId13,
      workerName: item.workerName || '',
      details: item.details,
      reporterName: item.reporterName,
      reporterPhone: item.reporterPhone,
      status: item.status,
      adminNote: item.adminNote,
    };

    const webhookUrl = getAppsScriptUrl();
    if (webhookUrl) {
      const scriptRes = await submitCorrectionViaAppsScript(webhookUrl, payload);
      if (scriptRes.sheetSaved) {
        return { ok: true };
      }
      if (!accessToken) {
        return { ok: false, message: scriptRes.message };
      }
    }

    if (accessToken) {
      const oauthRes = await appendCorrectionToSheetViaOAuth(accessToken, payload);
      if (oauthRes.sheetSaved) {
        return { ok: true };
      }
      return { ok: false, message: oauthRes.message };
    }

    return { ok: false, message: 'กรุณา Deploy Apps Script v2.2 หรือเชื่อมต่อ Google Sheets ก่อนส่งข้อมูล' };
  };

  const handleSyncItemToSheet = async (item: CorrectionRequestRecord) => {
    setBusyId(item.requestId);
    setErrorMsg(null);
    try {
      const res = await pushSingleItemToSheet(item);
      if (res.ok) {
        setSyncedIds((prev) => ({ ...prev, [item.requestId]: true }));
        onNotify(`ส่งเรื่อง ${item.requestId} ลงแท็บ "แจ้งแก้ไขข้อมูล" ใน Google Sheet เรียบร้อยแล้ว`);
      } else {
        setErrorMsg(res.message || 'ส่งลง Google Sheet ไม่สำเร็จ');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'ส่งลง Google Sheet ไม่สำเร็จ');
    } finally {
      setBusyId(null);
    }
  };

  const unsyncedItems = useMemo(
    () => items.filter((item) => !item.sheetSynced && !syncedIds[item.requestId]),
    [items, syncedIds]
  );

  const handleSyncAllToSheet = async () => {
    if (unsyncedItems.length === 0) {
      onNotify('รายการแจ้งแก้ไขทั้งหมดถูกส่งลง Google Sheet ครบแล้ว');
      return;
    }
    setIsBulkSyncing(true);
    setErrorMsg(null);
    let successCount = 0;
    let lastErr = '';
    try {
      for (const item of unsyncedItems) {
        const res = await pushSingleItemToSheet(item);
        if (res.ok) {
          successCount++;
          setSyncedIds((prev) => ({ ...prev, [item.requestId]: true }));
        } else {
          lastErr = res.message || 'ไม่สามารถส่งเข้า Google Sheet ได้';
          break;
        }
      }
      if (successCount > 0) {
        onNotify(`ส่งรายการแจ้งแก้ไขลงแท็บ "แจ้งแก้ไขข้อมูล" ใน Google Sheet สำเร็จ ${successCount} รายการ`);
      }
      if (lastErr) {
        setErrorMsg(lastErr);
      }
    } finally {
      setIsBulkSyncing(false);
    }
  };

  const handleSetStatus = async (item: CorrectionRequestRecord, nextStatus: 'pending' | 'resolved') => {
    const noteToSave =
      noteDrafts[item.requestId] !== undefined ? noteDrafts[item.requestId] : item.adminNote;

    setBusyId(item.requestId);
    setErrorMsg(null);
    try {
      await updateCorrectionRequestStatus(item.requestId, nextStatus, noteToSave);

      // ซิงค์สถานะกลับลงแท็บ "แจ้งแก้ไขข้อมูล" ใน Google Sheet อัตโนมัติ (Apps Script v2.2 + OAuth Fallback)
      const webhookUrl = getAppsScriptUrl();
      let sheetRes = webhookUrl
        ? await updateCorrectionStatusViaAppsScript(webhookUrl, {
            requestId: item.requestId,
            status: nextStatus,
            adminNote: noteToSave,
          })
        : { ok: false, sheetUpdated: false };

      if (!sheetRes.sheetUpdated && accessToken) {
        const oauthUpd = await updateCorrectionStatusViaOAuth(accessToken, {
          requestId: item.requestId,
          status: nextStatus,
          adminNote: noteToSave,
        });
        if (oauthUpd.sheetUpdated) {
          sheetRes = oauthUpd;
        }
      }

      if (nextStatus === 'resolved') {
        onNotify(
          sheetRes.sheetUpdated
            ? `เปลี่ยนสถานะเรื่อง ${item.requestId} เป็น "แก้ไขแล้ว" (แจ้งเตือนผู้แจ้ง + อัปเดต Google Sheet เรียบร้อย)`
            : `เปลี่ยนสถานะเรื่อง ${item.requestId} เป็น "แก้ไขแล้ว" (ส่งแจ้งเตือนถึงผู้แจ้งแบบ Real-time เรียบร้อย)`
        );
      } else if (noteToSave.trim()) {
        onNotify(
          sheetRes.sheetUpdated
            ? `ส่งข้อความ/หมายเหตุเรื่อง ${item.requestId} ถึงผู้แจ้งแบบ Real-time และอัปเดต Google Sheet แล้ว`
            : `ส่งข้อความ/หมายเหตุเรื่อง ${item.requestId} ถึงผู้แจ้งแบบ Real-time เรียบร้อยแล้ว`
        );
      } else {
        onNotify(
          sheetRes.sheetUpdated
            ? `เปลี่ยนสถานะเรื่อง ${item.requestId} เป็น "รอดำเนินการ" แล้ว (อัปเดต Google Sheet แล้ว)`
            : `เปลี่ยนสถานะเรื่อง ${item.requestId} เป็น "รอดำเนินการ" แล้ว`
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'ไม่สามารถอัปเดตสถานะได้');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: CorrectionRequestRecord) => {
    if (!window.confirm(`ต้องการลบเรื่องแจ้งแก้ไข ${item.requestId} (${item.employmentOffice}) ออกจากกล่องข้อความใช่หรือไม่?`)) {
      return;
    }
    setBusyId(item.requestId);
    try {
      await deleteCorrectionRequest(item.requestId);
      onNotify(`ลบรายการแจ้งแก้ไข ${item.requestId} เรียบร้อยแล้ว`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'ไม่สามารถลบรายการได้');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-[#EEF2FF] border-3 border-black rounded-xl p-4 space-y-3 shadow-[5px_5px_0px_0px_#000000]">
      {/* Header Row */}
      <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b-2 border-black">
        <div className="text-xs sm:text-sm font-black text-black flex items-center gap-2">
          <span className="w-7 h-7 rounded-lg bg-[#60A5FA] border-2 border-black flex items-center justify-center shadow-[2px_2px_0px_0px_#000000]">
            <Inbox className="w-4 h-4 text-black stroke-[2.5]" />
          </span>
          <span>กล่องรายการแจ้งข้อมูลที่บันทึกผิด (JEABNAKUB Real-time)</span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="text-[11px] font-black text-slate-800 tabular-nums">
            รอดำเนินการ {counts.pending} · แก้ไขแล้ว {counts.resolved} · ทั้งหมด {counts.all}
          </div>
          {isAdminSignedIn && unsyncedItems.length > 0 && (
            <button
              type="button"
              disabled={isBulkSyncing}
              onClick={handleSyncAllToSheet}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border-2 border-black bg-[#6EE7B7] hover:bg-[#34D399] disabled:opacity-50 text-black text-[11px] font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer whitespace-nowrap"
              title="ส่งรายการแจ้งแก้ไขที่ยังไม่ได้บันทึกลงแท็บ แจ้งแก้ไขข้อมูล ใน Google Sheet"
            >
              {isBulkSyncing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3 h-3" />
              )}
              <span>ส่งลง Sheet ({unsyncedItems.length})</span>
            </button>
          )}
        </div>
      </div>

      {!isAdminSignedIn ? (
        <div className="bg-white border-2 border-black rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="text-xs font-bold text-slate-800 leading-relaxed">
            <strong className="text-black font-black block">
              ข้อมูลแจ้งแก้ไขมีเลข 13 หลักและเบอร์โทรผู้แจ้ง (ป้องกันสิทธิ์เฉพาะแอดมิน)
            </strong>
            กรุณาเข้าสู่ระบบบัญชีแอดมิน (Firebase) เพื่อดูรายการแจ้งแก้ไขแบบ Real-time และอัปเดตสถานะ
          </div>
          <button
            type="button"
            onClick={onAdminSignIn}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border-2 border-black bg-[#FFE500] hover:bg-[#FDE047] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>เข้าสู่ระบบแอดมิน</span>
          </button>
        </div>
      ) : (
        <>
          {errorMsg && (
            <div className="bg-[#FEE2E2] border-2 border-black rounded-lg p-2.5 flex items-start gap-2 text-xs font-black text-red-900">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-white border-2 border-black rounded-lg">
              {(
                [
                  { id: 'pending', label: `รอดำเนินการ (${counts.pending})` },
                  { id: 'resolved', label: `แก้ไขแล้ว (${counts.resolved})` },
                  { id: 'all', label: `ทั้งหมด (${counts.all})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-black transition cursor-pointer whitespace-nowrap tabular-nums ${
                    statusFilter === tab.id
                      ? 'bg-[#FFE500] text-black border border-black'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:max-w-[240px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ค้นหาสำนักงาน / เลข 13 หลัก / ชื่อ..."
                className="w-full pl-8 pr-7 py-1.5 text-xs font-bold text-black bg-white border-2 border-black rounded-lg focus:outline-hidden"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-black cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Ticket List */}
          {loading ? (
            <div className="bg-white border-2 border-black rounded-xl p-4 text-center text-xs font-bold text-slate-600">
              กำลังโหลดรายการแจ้งแก้ไขข้อมูล...
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="bg-white border-2 border-black rounded-xl p-5 text-center space-y-1">
              <div className="text-xs font-black text-black">
                {statusFilter === 'pending'
                  ? 'ไม่มีรายการค้างรอดำเนินการ'
                  : 'ไม่พบรายการแจ้งแก้ไขข้อมูลตามเงื่อนไขนี้'}
              </div>
              <div className="text-[11px] font-bold text-slate-600">
                เมื่อเจ้าหน้าที่ส่งเรื่องผ่านหุ่นยนต์ JEABNAKUB รายการจะเด้งขึ้นมาที่นี่ทันทีแบบ Real-time
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-0.5">
              {filteredItems.map((item) => {
                const isResolved = item.status === 'resolved';
                const isBusy = busyId === item.requestId;
                const draftNote =
                  noteDrafts[item.requestId] !== undefined ? noteDrafts[item.requestId] : item.adminNote;

                return (
                  <div
                    key={item.requestId}
                    className={`rounded-xl border-2 border-black p-3 space-y-2 transition ${
                      isResolved ? 'bg-[#F0FDF4]' : 'bg-white'
                    }`}
                  >
                    {/* Top Metadata Line */}
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-black flex items-center gap-1.5 flex-wrap">
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span>{item.employmentOffice}</span>
                        </div>
                        <div className="text-[11px] font-bold text-slate-600 mt-0.5 tabular-nums">
                          {item.region} · {formatDateTimeThai(item.createdAtMs)} · รหัส{' '}
                          <span className="font-mono text-black">{item.requestId}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {item.sheetSynced || syncedIds[item.requestId] ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black px-1.5 py-0.5 rounded border border-emerald-700 bg-emerald-50 text-emerald-900">
                            <FileSpreadsheet className="w-3 h-3" />
                            <span>เข้า Sheet แล้ว</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy || isBulkSyncing}
                            onClick={() => handleSyncItemToSheet(item)}
                            title="ส่งรายการนี้ลงแท็บ แจ้งแก้ไขข้อมูล ใน Google Sheet"
                            className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded border border-black bg-[#BFDBFE] hover:bg-[#93C5FD] text-black disabled:opacity-50 cursor-pointer"
                          >
                            <FileSpreadsheet className="w-3 h-3" />
                            <span>ส่งลง Sheet</span>
                          </button>
                        )}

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
                          disabled={isBusy}
                          onClick={() => handleDelete(item)}
                          title="ลบรายการนี้"
                          className="p-1 rounded-md border border-black bg-white hover:bg-[#FECACA] text-black disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Worker ID, Worker Name & Reporter Info */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded-lg p-2">
                      <div className="flex items-center gap-1.5 font-bold text-slate-800">
                        <CreditCard className="w-3.5 h-3.5 text-black shrink-0" />
                        <span>เลข 13 หลัก:</span>
                        <span className="font-mono font-black text-black tabular-nums">
                          {formatWorkerId13Display(item.workerId13)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 font-bold text-slate-800">
                        <Phone className="w-3.5 h-3.5 text-black shrink-0" />
                        <span className="truncate">
                          {item.reporterName} ·{' '}
                          <span className="font-mono text-black tabular-nums">{item.reporterPhone}</span>
                        </span>
                      </div>
                      {item.workerName && (
                        <div className="sm:col-span-2 flex items-center gap-1.5 font-bold text-slate-800 pt-1 border-t border-slate-200">
                          <UserIcon className="w-3.5 h-3.5 text-black shrink-0" />
                          <span>ชื่อแรงงาน:</span>
                          <span className="font-black text-black">{item.workerName}</span>
                        </div>
                      )}
                    </div>

                    {/* Details */}
                    <div className="text-xs font-bold text-black whitespace-pre-wrap leading-relaxed bg-[#FFFDF7] border border-black/15 rounded-lg p-2.5">
                      {item.details}
                    </div>

                    {/* Admin Note + Explicit Status Selector (แจ้งหมายเหตุ-รอดำเนินการ / แก้ไขแล้ว) */}
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-0.5">
                      <input
                        type="text"
                        maxLength={500}
                        value={draftNote}
                        onChange={(e) =>
                          setNoteDrafts((prev) => ({ ...prev, [item.requestId]: e.target.value }))
                        }
                        placeholder="พิมพ์ข้อความ/หมายเหตุถึงผู้แจ้ง (เช่น ขอเลขคำขอเพิ่มเติม หรือแก้ไขแถวที่ 42 แล้ว)..."
                        className="flex-1 px-2.5 py-1.5 text-[11px] font-bold text-black bg-white border border-black rounded-lg focus:outline-hidden"
                      />
                      <div className="inline-flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleSetStatus(item, 'pending')}
                          title="บันทึกข้อความ/หมายเหตุถึงผู้แจ้งทันที โดยคงสถานะเป็น รอดำเนินการ"
                          className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border-2 border-black text-[11px] font-black transition disabled:opacity-50 cursor-pointer whitespace-nowrap ${
                            !isResolved
                              ? 'bg-[#FDE68A] hover:bg-[#FCD34D] text-black shadow-[2px_2px_0px_0px_#000000]'
                              : 'bg-white hover:bg-[#FEF3C7] text-slate-700'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>{draftNote.trim() ? 'ส่งหมายเหตุ (รอดำเนินการ)' : 'รอดำเนินการ'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleSetStatus(item, 'resolved')}
                          className={`inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg border-2 border-black text-[11px] font-black transition disabled:opacity-50 cursor-pointer whitespace-nowrap ${
                            isResolved
                              ? 'bg-[#6EE7B7] text-black shadow-[2px_2px_0px_0px_#000000]'
                              : 'bg-white hover:bg-[#6EE7B7] text-black shadow-[2px_2px_0px_0px_#000000]'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          <span>แก้ไขแล้ว</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
