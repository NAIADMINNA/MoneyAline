import React, { useEffect } from 'react';
import { BellRing, Check, MinusCircle, PlusCircle, X } from 'lucide-react';
import { OfficerPositionsRemoteUpdate } from '../services/firestorePositions';

interface PositionUpdateBannerProps {
  update: OfficerPositionsRemoteUpdate | null;
  onDismiss: () => void;
}

export const PositionUpdateBanner: React.FC<PositionUpdateBannerProps> = ({
  update,
  onDismiss,
}) => {
  useEffect(() => {
    if (!update) return;
    const timer = setTimeout(() => {
      onDismiss();
    }, 15000);
    return () => clearTimeout(timer);
  }, [update, onDismiss]);

  if (!update) return null;

  const updatedTimeStr = new Date(update.updatedAtMillis).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const formatListPreview = (items: string[]) => {
    if (items.length <= 3) return items.join(', ');
    return `${items.slice(0, 3).join(', ')} และอีก ${items.length - 3} รายการ`;
  };

  return (
    <div className="fixed top-22 inset-x-4 sm:inset-x-auto sm:right-6 sm:max-w-md z-50 animate-in slide-in-from-top-4 fade-in duration-300 print:hidden">
      <div className="bg-[#FFFDF7] text-black rounded-2xl p-4 shadow-[8px_8px_0px_0px_#000000] border-3 border-black">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#60A5FA] border-2 border-black text-black flex items-center justify-center shrink-0 shadow-[3px_3px_0px_0px_#000000] font-black animate-bounce">
            <BellRing className="w-5 h-5 stroke-[2.5]" />
          </div>

          <div className="flex-1 min-w-0 pr-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-black tracking-wide bg-[#60A5FA] text-black border-2 border-black px-2 py-0.5 rounded-md shadow-[2px_2px_0px_0px_#000000]">
                อัปเดตตำแหน่งเรียลไทม์
              </span>
              <span className="text-[11px] font-mono font-black text-black bg-[#FFE500] px-2 py-0.5 rounded-md border-2 border-black">
                {updatedTimeStr} น.
              </span>
            </div>

            <h4 className="text-sm font-black text-black mt-1.5 leading-snug">
              แอดมินปรับปรุงรายการ "ตำแหน่งเจ้าหน้าที่" แล้ว
            </h4>

            <div className="mt-1.5 space-y-1 text-xs font-bold text-slate-900">
              {update.added.length > 0 && (
                <div className="flex items-start gap-1.5 bg-[#D1FAE5] border border-black rounded-lg px-2 py-1">
                  <PlusCircle className="w-3.5 h-3.5 text-emerald-900 shrink-0 mt-0.5 stroke-[2.5]" />
                  <span className="leading-snug">
                    <strong>เพิ่ม ({update.added.length}):</strong> {formatListPreview(update.added)}
                  </span>
                </div>
              )}

              {update.removed.length > 0 && (
                <div className="flex items-start gap-1.5 bg-[#FECACA] border border-black rounded-lg px-2 py-1">
                  <MinusCircle className="w-3.5 h-3.5 text-red-900 shrink-0 mt-0.5 stroke-[2.5]" />
                  <span className="leading-snug">
                    <strong>ลบ ({update.removed.length}):</strong> {formatListPreview(update.removed)}
                  </span>
                </div>
              )}

              <p className="text-[11px] text-slate-800 font-bold leading-relaxed pt-0.5">
                ช่องเลือก <strong>"ตำแหน่ง"</strong> ในแบบฟอร์มอัปเดตอัตโนมัติแล้ว (ทั้งหมด {update.positions.length} ตำแหน่ง) สามารถใช้งานต่อได้ทันทีโดยไม่ต้องรีเฟรชหน้าจอ
              </p>
            </div>

            <div className="flex items-center gap-2 mt-3">
              <button
                type="button"
                onClick={onDismiss}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#6EE7B7] hover:bg-[#34D399] border-2 border-black text-black font-black text-xs shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
                <span>รับทราบ</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            className="text-black bg-white hover:bg-[#FF6B6B] border-2 border-black p-1 rounded-lg shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer shrink-0"
            title="ปิดการแจ้งเตือน"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
