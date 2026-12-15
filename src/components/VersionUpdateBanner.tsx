import React, { useState } from 'react';
import { Sparkles, RefreshCw, X, Clock, Pause, Play } from 'lucide-react';
import { VersionInfo } from '../utils/versionCheck';

interface VersionUpdateBannerProps {
  hasNewVersion: boolean;
  newVersionInfo: VersionInfo | null;
  autoUpdateSecondsLeft?: number | null;
  isWaitingForIdle?: boolean;
  isAutoUpdatePaused?: boolean;
  onUpdate: () => void;
  onPauseAutoUpdate?: () => void;
  onResumeAutoUpdate?: () => void;
  onDismiss: () => void;
}

export const VersionUpdateBanner: React.FC<VersionUpdateBannerProps> = ({
  hasNewVersion,
  newVersionInfo,
  autoUpdateSecondsLeft = null,
  isWaitingForIdle = false,
  isAutoUpdatePaused = false,
  onUpdate,
  onPauseAutoUpdate,
  onResumeAutoUpdate,
  onDismiss,
}) => {
  const [isUpdating, setIsUpdating] = useState(false);

  if (!hasNewVersion) return null;

  const handleUpdateClick = () => {
    setIsUpdating(true);
    onUpdate();
  };

  const isCountingDown =
    !isUpdating && !isWaitingForIdle && !isAutoUpdatePaused && autoUpdateSecondsLeft !== null;
  const progressPercent =
    isCountingDown && autoUpdateSecondsLeft !== null
      ? Math.max(0, Math.min(100, ((10 - autoUpdateSecondsLeft) / 10) * 100))
      : 0;

  return (
    <div className="fixed top-20 inset-x-4 sm:inset-x-auto sm:right-6 sm:max-w-md z-50 animate-in slide-in-from-top-4 fade-in duration-300 print:hidden">
      <div className="bg-[#FFFDF7] text-black rounded-2xl p-4 shadow-[8px_8px_0px_0px_#000000] border-3 border-black">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#FFE500] border-2 border-black text-black flex items-center justify-center shrink-0 shadow-[3px_3px_0px_0px_#000000] font-black animate-bounce">
            <Sparkles className="w-5 h-5" />
          </div>

          <div className="flex-1 min-w-0 pr-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-black tracking-wider uppercase bg-[#FFE500] text-black border-2 border-black px-2 py-0.5 rounded-md shadow-[2px_2px_0px_0px_#000000]">
                อัปเดตอัตโนมัติ
              </span>
              <span className="text-xs font-mono font-black text-black bg-[#6EE7B7] px-2 py-0.5 rounded-md border-2 border-black">
                v{newVersionInfo?.version || 'ใหม่'}
              </span>
            </div>

            <h4 className="text-sm font-black text-black mt-1.5">
              {isCountingDown
                ? `กำลังอัปเดตเป็นเวอร์ชันล่าสุดใน ${autoUpdateSecondsLeft} วินาที`
                : isWaitingForIdle
                ? 'พบเวอร์ชันใหม่ (รอให้บันทึกงานเสร็จก่อนอัปเดต)'
                : 'ระบบมีเวอร์ชันใหม่พร้อมใช้งาน'}
            </h4>

            <p className="text-xs text-slate-800 font-bold mt-0.5 leading-relaxed">
              {isCountingDown
                ? 'ระบบจะรีเฟรชให้อัตโนมัติเพื่อให้ทุกเครื่องใช้เวอร์ชันเดียวกัน'
                : isWaitingForIdle
                ? 'ระบบตรวจพบว่ากำลังกรอกหรือส่งข้อมูลอยู่ จะอัปเดตให้อัตโนมัติทันทีที่ทำรายการเสร็จ'
                : 'เพื่อให้ข้อมูลและการทำงานตรงกันกับผู้ใช้งานทุกคน กรุณากดอัปเดตระบบ'}
            </p>

            {newVersionInfo?.description && (
              <p className="text-[11px] text-slate-900 font-bold mt-1 italic bg-[#FEF3C7] px-2 py-0.5 rounded border border-black">
                "{newVersionInfo.description}"
              </p>
            )}

            {isCountingDown && (
              <div className="mt-2.5">
                <div className="w-full h-2.5 rounded-full bg-slate-200 border-2 border-black overflow-hidden">
                  <div
                    className="h-full bg-[#34D399] transition-all duration-1000 ease-linear"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>
            )}

            {isWaitingForIdle && (
              <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-black text-amber-900 bg-amber-100 border border-black px-2 py-1 rounded-lg">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>ปลอดภัย: ไม่รีเฟรชขณะกำลังคีย์หรือส่งข้อมูล</span>
              </div>
            )}

            <div className="flex items-center flex-wrap gap-2 mt-3">
              <button
                type="button"
                onClick={handleUpdateClick}
                disabled={isUpdating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FFE500] hover:bg-[#facc15] border-2 border-black text-black font-black text-xs shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isUpdating ? 'animate-spin' : ''}`} />
                <span>{isUpdating ? 'กำลังอัปเดต...' : 'อัปเดตทันที'}</span>
              </button>

              {isCountingDown && onPauseAutoUpdate && (
                <button
                  type="button"
                  onClick={onPauseAutoUpdate}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border-2 border-black bg-white text-black hover:bg-slate-100 text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>พักไว้ก่อน</span>
                </button>
              )}

              {isAutoUpdatePaused && !isWaitingForIdle && onResumeAutoUpdate && (
                <button
                  type="button"
                  onClick={onResumeAutoUpdate}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border-2 border-black bg-[#6EE7B7] text-black hover:bg-[#34D399] text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>นับถอยหลังอัปเดต</span>
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            className="text-black bg-white hover:bg-[#FF6B6B] border-2 border-black p-1 rounded-lg shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer"
            title="ปิดการแจ้งเตือน"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
