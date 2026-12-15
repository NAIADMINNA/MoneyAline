import React, { useEffect, useState } from 'react';
import {
  X,
  Download,
  Printer,
  FileImage,
  ArrowRight,
  ArrowDown,
  CheckSquare,
  AlertTriangle,
  Info,
  CheckCircle2,
  Loader2,
  PlayCircle,
  ClipboardList,
  Bot,
  ShieldCheck,
} from 'lucide-react';
import {
  INFOGRAPHIC_HEADER,
  INFOGRAPHIC_QUICK_RULES,
  INFOGRAPHIC_SECTIONS,
  InfographicSectionId,
} from '../data/infographicManualData';
import { downloadInfographicPng } from '../utils/infographicCanvasExporter';

interface InfographicManualModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
  onSwitchToVideo?: () => void;
}

const FILTER_OPTIONS: { id: InfographicSectionId; label: string; shortLabel: string }[] = [
  { id: 'all', label: 'ภาพรวมครบ 3 ส่วน', shortLabel: 'ครบ 3 ส่วน' },
  { id: 'record', label: 'ส่วนที่ 1: บันทึกข้อมูล (4 ขั้นตอน)', shortLabel: '1. บันทึกข้อมูล' },
  { id: 'correction', label: 'ส่วนที่ 2: แจ้งแก้ไข (JEABNAKUB)', shortLabel: '2. แจ้งแก้ไข' },
  { id: 'admin', label: 'ส่วนที่ 3: ฝั่งแอดมิน', shortLabel: '3. ฝั่งแอดมิน' },
];

const SECTION_COLOR_CLASSES: Record<
  'record' | 'correction' | 'admin',
  { softBg: string; accentBg: string }
> = {
  record: { softBg: 'bg-[#ECFDF5]', accentBg: 'bg-[#6EE7B7]' },
  correction: { softBg: 'bg-[#EFF6FF]', accentBg: 'bg-[#BFDBFE]' },
  admin: { softBg: 'bg-[#F5F3FF]', accentBg: 'bg-[#E9D5FF]' },
};

const RULE_BADGE_CLASSES: Record<string, string> = {
  'กฎ 01': 'bg-[#6EE7B7]',
  'กฎ 02': 'bg-[#FFE500]',
  'กฎ 03': 'bg-[#FDBA74]',
  'กฎ 04': 'bg-[#BFDBFE]',
};

export const InfographicManualModal: React.FC<InfographicManualModalProps> = ({
  isOpen,
  onClose,
  onNotify,
  onSwitchToVideo,
}) => {
  const [activeFilter, setActiveFilter] = useState<InfographicSectionId>('all');
  const [isExportingPng, setIsExportingPng] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const visibleSections =
    activeFilter === 'all'
      ? INFOGRAPHIC_SECTIONS
      : INFOGRAPHIC_SECTIONS.filter((sec) => sec.id === activeFilter);

  const handleDownloadPng = async () => {
    if (isExportingPng) return;
    setIsExportingPng(true);
    try {
      const filename = await downloadInfographicPng(activeFilter);
      onNotify?.(`ดาวน์โหลดภาพคู่มือ Infographic เรียบร้อยแล้ว (${filename})`);
    } catch (err: any) {
      onNotify?.(`ไม่สามารถส่งออกภาพ PNG ได้: ${err?.message || 'โปรดลองใหม่อีกครั้ง'}`);
    } finally {
      setIsExportingPng(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const getSectionIcon = (id: 'record' | 'correction' | 'admin') => {
    if (id === 'record') return <ClipboardList className="w-5 h-5 text-black" />;
    if (id === 'correction') return <Bot className="w-5 h-5 text-black" />;
    return <ShieldCheck className="w-5 h-5 text-black" />;
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150 print:static print:bg-white print:p-0 print:block"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="infographic-manual-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl bg-[#FFFDF7] border-3 border-black rounded-2xl shadow-[10px_10px_0px_0px_#000000] overflow-hidden flex flex-col max-h-[94vh] print:max-h-none print:border-0 print:shadow-none print:rounded-none print:max-w-none"
      >
        {/* Sticky Top Toolbar */}
        <div className="bg-[#FFE500] border-b-3 border-black px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-black text-[#FFE500] flex items-center justify-center shrink-0">
              <FileImage className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="infographic-manual-title"
                className="text-sm sm:text-base font-black text-black leading-tight truncate"
              >
                คู่มือการดำเนินการระบบ (รูปแบบ Infographic)
              </h2>
              <p className="text-[11px] font-bold text-black/80 truncate">
                ใช้งานได้ทันทีไม่ต้องใช้เสียงพากย์ · รองรับดาวน์โหลดภาพ HD (.png) และพิมพ์ PDF
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {onSwitchToVideo && (
              <button
                type="button"
                onClick={onSwitchToVideo}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-white hover:bg-slate-100 text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer whitespace-nowrap"
              >
                <PlayCircle className="w-3.5 h-3.5" />
                <span className="hidden md:inline">โหมดวิดีโอ</span>
              </button>
            )}

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-white hover:bg-slate-100 text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">พิมพ์ / PDF</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={isExportingPng}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border-2 border-black bg-[#6EE7B7] hover:bg-[#34D399] disabled:opacity-60 text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] transition cursor-pointer whitespace-nowrap"
            >
              {isExportingPng ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5 stroke-[2.5]" />
              )}
              <span>{isExportingPng ? 'กำลังสร้างภาพ PNG...' : 'ดาวน์โหลดภาพ PNG (HD)'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดหน้าต่างคู่มือ Infographic"
              className="w-8 h-8 rounded-lg bg-white hover:bg-[#FF6B6B] border-2 border-black flex items-center justify-center text-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer"
            >
              <X className="w-4 h-4 stroke-[2.5]" />
            </button>
          </div>
        </div>

        {/* Section Filter Bar */}
        <div className="bg-white border-b-2 border-black px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap shrink-0 print:hidden">
          <div className="flex items-center gap-1.5 flex-wrap">
            {FILTER_OPTIONS.map((opt) => {
              const isActive = activeFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setActiveFilter(opt.id)}
                  className={`px-3 py-1.5 rounded-lg border-2 border-black text-xs font-black transition cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-black text-[#FFE500] shadow-[2px_2px_0px_0px_#FFE500]'
                      : 'bg-[#FFFDF7] text-black hover:bg-[#FEF9C3]'
                  }`}
                >
                  <span className="hidden sm:inline">{opt.label}</span>
                  <span className="sm:hidden">{opt.shortLabel}</span>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] font-bold text-slate-600">
            เลือกส่วนที่ต้องการแล้วกด <strong className="text-black">ดาวน์โหลดภาพ PNG</strong> เพื่อส่งต่อใน LINE หรือเอกสารอบรมได้ทันที
          </p>
        </div>

        {/* Scrollable Infographic Poster Canvas */}
        <div className="overflow-y-auto flex-1 p-4 sm:p-6 lg:p-8 space-y-7 print:overflow-visible print:p-0 print:space-y-5">
          {/* Official Masthead */}
          <header className="bg-[#FFE500] border-3 border-black rounded-2xl p-5 sm:p-7 shadow-[6px_6px_0px_0px_#000000] print:shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <span className="inline-block bg-black text-[#FFE500] text-[11px] sm:text-xs font-black px-3 py-1 rounded-md tracking-wide">
                {INFOGRAPHIC_HEADER.kicker}
              </span>
              <span className="text-xs font-black text-black">
                {activeFilter === 'all'
                  ? 'ฉบับสมบูรณ์ · ครบ 3 ส่วน'
                  : visibleSections[0]?.shortTabLabel}
              </span>
            </div>

            <h1 className="text-xl sm:text-3xl font-black text-black leading-snug tracking-tight">
              {INFOGRAPHIC_HEADER.title}
            </h1>
            <p className="text-xs sm:text-sm font-bold text-slate-900 mt-2 leading-relaxed max-w-4xl">
              {INFOGRAPHIC_HEADER.subtitle}
            </p>

            <div className="mt-4 pt-3 border-t-2 border-black text-[11px] sm:text-xs font-black text-black leading-relaxed">
              {INFOGRAPHIC_HEADER.metaLine}
            </div>
          </header>

          {/* End-to-End 3-Phase Visual Flow Summary (shown in 'all' view) */}
          {activeFilter === 'all' && (
            <section aria-label="แผนผังภาพรวมการทำงาน 3 ส่วน">
              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr] items-stretch gap-3">
                <button
                  type="button"
                  onClick={() => setActiveFilter('record')}
                  className="text-left bg-[#6EE7B7] border-2 border-black rounded-xl p-4 shadow-[4px_4px_0px_0px_#000000] hover:-translate-y-0.5 transition cursor-pointer print:shadow-none"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-black text-white font-black text-sm flex items-center justify-center shrink-0">
                      01
                    </span>
                    <div className="font-black text-sm text-black leading-tight">
                      บันทึกข้อมูล 4 ขั้นตอน
                    </div>
                  </div>
                  <p className="text-xs font-bold text-slate-900 mt-2">
                    เอกสาร · นายจ้าง · แรงงาน · สำนักงาน (86 แห่ง) + ส่งออก CSV
                  </p>
                </button>

                <div className="flex items-center justify-center text-black">
                  <ArrowRight className="w-5 h-5 stroke-[2.5] hidden md:block" />
                  <ArrowDown className="w-5 h-5 stroke-[2.5] md:hidden" />
                </div>

                <button
                  type="button"
                  onClick={() => setActiveFilter('correction')}
                  className="text-left bg-[#BFDBFE] border-2 border-black rounded-xl p-4 shadow-[4px_4px_0px_0px_#000000] hover:-translate-y-0.5 transition cursor-pointer print:shadow-none"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-black text-white font-black text-sm flex items-center justify-center shrink-0">
                      02
                    </span>
                    <div className="font-black text-sm text-black leading-tight">
                      แจ้งแก้ไขผ่าน JEABNAKUB
                    </div>
                  </div>
                  <p className="text-xs font-bold text-slate-900 mt-2">
                    กรอกเลขแรงงาน 13 หลักแม่นยำ · ระบุจุดผิด-จุดแก้ชัดเจน · ติดตาม Real-time
                  </p>
                </button>

                <div className="flex items-center justify-center text-black">
                  <ArrowRight className="w-5 h-5 stroke-[2.5] hidden md:block" />
                  <ArrowDown className="w-5 h-5 stroke-[2.5] md:hidden" />
                </div>

                <button
                  type="button"
                  onClick={() => setActiveFilter('admin')}
                  className="text-left bg-[#E9D5FF] border-2 border-black rounded-xl p-4 shadow-[4px_4px_0px_0px_#000000] hover:-translate-y-0.5 transition cursor-pointer print:shadow-none"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-black text-white font-black text-sm flex items-center justify-center shrink-0">
                      03
                    </span>
                    <div className="font-black text-sm text-black leading-tight">
                      แอดมินตรวจสอบ &amp; ปิดงาน
                    </div>
                  </div>
                  <p className="text-xs font-bold text-slate-900 mt-2">
                    ส่งหมายเหตุสอบถาม หรือกดแก้ไขแล้ว · ซิงค์ Google Sheet อัตโนมัติ
                  </p>
                </button>
              </div>
            </section>
          )}

          {/* Detailed Sections */}
          <div className="space-y-7">
            {visibleSections.map((section) => {
              const colorCls = SECTION_COLOR_CLASSES[section.id];
              return (
                <section
                  key={section.id}
                  className={`border-3 border-black rounded-2xl overflow-hidden shadow-[6px_6px_0px_0px_#000000] print:shadow-none print:break-inside-avoid-page ${colorCls.softBg}`}
                >
                  {/* Section Header Band */}
                  <div
                    className={`px-5 py-4 border-b-2 border-black flex flex-wrap items-center justify-between gap-3 ${colorCls.accentBg}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="px-3 py-2 rounded-xl bg-black text-white font-black text-xs sm:text-sm shrink-0">
                        {section.indexLabel}
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-base sm:text-xl font-black text-black leading-snug">
                          {section.title}
                        </h2>
                        <p className="text-xs font-bold text-slate-900 mt-0.5">
                          {section.subtitle} · ผู้ใช้งาน: {section.audience}
                        </p>
                      </div>
                    </div>
                    <div className="w-10 h-10 rounded-xl bg-white border-2 border-black flex items-center justify-center shrink-0 shadow-[2px_2px_0px_0px_#000000]">
                      {getSectionIcon(section.id)}
                    </div>
                  </div>

                  {/* Steps Vertical Flow */}
                  <div className="p-4 sm:p-6 space-y-3">
                    {section.steps.map((step, idx) => (
                      <React.Fragment key={step.stepNumber}>
                        <article className="bg-white border-2 border-black rounded-xl p-4 sm:p-5 shadow-[4px_4px_0px_0px_#000000] print:shadow-none print:break-inside-avoid">
                          <div className="flex items-start gap-3.5">
                            <div
                              className={`w-12 h-11 rounded-xl border-2 border-black flex items-center justify-center font-black text-base text-black shrink-0 shadow-[2px_2px_0px_0px_#000000] tabular-nums ${colorCls.accentBg}`}
                            >
                              {step.stepNumber}
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="text-sm sm:text-base font-black text-black leading-snug">
                                {step.title}
                              </h3>
                              <p className="text-xs font-bold text-slate-600 mt-0.5">
                                {step.subtitle}
                              </p>
                            </div>
                          </div>

                          <ul className="mt-3.5 pt-3.5 border-t border-slate-200 space-y-2">
                            {step.items.map((item, itemIdx) => (
                              <li
                                key={itemIdx}
                                className="flex items-start gap-2.5 text-xs sm:text-sm font-semibold text-slate-800 leading-relaxed"
                              >
                                <CheckSquare className="w-4 h-4 text-black shrink-0 mt-0.5" />
                                <span>{item}</span>
                              </li>
                            ))}
                          </ul>

                          {step.highlightNote && (
                            <div
                              className={`mt-3.5 rounded-xl border-2 border-black p-3 flex items-start gap-2.5 ${
                                step.highlightNote.tone === 'warning'
                                  ? 'bg-[#FEF3C7]'
                                  : step.highlightNote.tone === 'success'
                                  ? 'bg-[#DCFCE7]'
                                  : 'bg-[#DBEAFE]'
                              }`}
                            >
                              {step.highlightNote.tone === 'warning' ? (
                                <AlertTriangle className="w-4 h-4 text-black shrink-0 mt-0.5" />
                              ) : step.highlightNote.tone === 'success' ? (
                                <CheckCircle2 className="w-4 h-4 text-black shrink-0 mt-0.5" />
                              ) : (
                                <Info className="w-4 h-4 text-black shrink-0 mt-0.5" />
                              )}
                              <p className="text-xs font-bold text-black leading-relaxed">
                                <strong className="font-black underline decoration-2 underline-offset-2 mr-1.5">
                                  {step.highlightNote.label}:
                                </strong>
                                {step.highlightNote.text}
                              </p>
                            </div>
                          )}
                        </article>

                        {idx < section.steps.length - 1 && (
                          <div className="flex justify-center py-0.5 text-black" aria-hidden="true">
                            <ArrowDown className="w-5 h-5 stroke-[2.5]" />
                          </div>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Quick Operational Reference Rules */}
          <section className="bg-white border-3 border-black rounded-2xl p-5 sm:p-6 shadow-[6px_6px_0px_0px_#000000] print:shadow-none print:break-inside-avoid">
            <h2 className="text-base sm:text-lg font-black text-black mb-4">
              สรุป 4 ข้อควรจำสำคัญในการปฏิบัติงาน
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {INFOGRAPHIC_QUICK_RULES.map((rule) => (
                <div
                  key={rule.code}
                  className="bg-[#FFFDF7] border-2 border-black rounded-xl p-4 shadow-[3px_3px_0px_0px_#000000] print:shadow-none"
                >
                  <div className="flex items-center gap-2.5 mb-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-md border-2 border-black text-xs font-black text-black shrink-0 ${
                        RULE_BADGE_CLASSES[rule.code] || 'bg-[#FFE500]'
                      }`}
                    >
                      {rule.code}
                    </span>
                    <h3 className="text-sm font-black text-black leading-snug">{rule.title}</h3>
                  </div>
                  <p className="text-xs font-semibold text-slate-700 leading-relaxed">
                    {rule.detail}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Footer Bar */}
          <footer className="bg-black text-white rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span className="text-[#FFE500] font-black">
              ระบบบันทึกข้อมูลเงินหลักประกัน · กรมการจัดหางาน (คู่มือรูปแบบ Infographic)
            </span>
            <span className="text-slate-300">
              รองรับการดาวน์โหลดไฟล์ภาพ HD (.png) เพื่อส่งต่อในกลุ่มไลน์และเอกสารอบรม
            </span>
          </footer>
        </div>
      </div>
    </div>
  );
};
