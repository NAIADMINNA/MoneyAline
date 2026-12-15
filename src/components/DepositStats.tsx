import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  CircleDollarSign, 
  Users, 
  FileCheck2, 
  Building, 
  TrendingUp, 
  Download,
  Building2,
  FileSpreadsheet,
  CheckCircle2,
  Check,
  Layers,
  Sparkles,
  RefreshCw,
  RotateCcw,
  ArrowDownWideNarrow,
  Search,
  ChevronDown,
  X,
  Globe
} from 'lucide-react';
import { DepositRecord } from '../types/deposit';
import { formatThaiCurrency, formatNumber } from '../utils/thaiBahtText';
import { exportDatabaseToCSV } from '../utils/csvDatabaseExport';
import { BANGKOK_EMPLOYMENT_OFFICES, PROVINCIAL_EMPLOYMENT_OFFICES, normalizeAlienCategory } from '../data/initialData';

interface DepositStatsProps {
  records: DepositRecord[];
  onNotify?: (msg: string) => void;
  accessToken?: string | null;
  onRefreshFromSheet?: (silent?: boolean) => Promise<DepositRecord[] | void>;
  isRefreshing?: boolean;
  onClearAllRecords?: () => void;
  lastSyncTime?: string;
  syncCountdown?: number;
  isAutoSyncing?: boolean;
  onExportSuccess?: () => void;
}

export const DepositStats: React.FC<DepositStatsProps> = ({ 
  records, 
  onNotify, 
  accessToken, 
  onRefreshFromSheet,
  isRefreshing = false,
  onClearAllRecords,
  lastSyncTime,
  syncCountdown = 20,
  isAutoSyncing = false,
  onExportSuccess
}) => {
  // Strictly filter out any table header rows (แถวแรกที่เป็นหัวตาราง ไม่นับมาคำนวณในสถิติ)
  const cleanRecords = useMemo(() => {
    return records.filter(r => {
      if (!r) return false;
    const req = String(r.requestNumber || '').trim();
const emp = String(r.employerName || '').trim();
const office = String(r.employmentOffice || '').trim();
const date = String(r.paymentDate || '').trim();
const book = String(r.receiptBook || '').trim();
      if (
        req.includes('เลขที่คำขอ') ||
        emp.includes('ชื่อนายจ้าง') ||
        office.includes('สำนักงานจัดหางานที่รับคำขอ') ||
        date.includes('วันที่ชำระเงิน') ||
        book.includes('เล่มที่ใบเสร็จ')
      ) {
        return false;
      }
      return true;
    });
  }, [records]);

  // Pre-compute record counts per office for fast lookup
  const officeRecordCountMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of cleanRecords) {
      const office = (r.employmentOffice || '').trim();
      if (office) {
        map[office] = (map[office] || 0) + 1;
      }
    }
    return map;
  }, [cleanRecords]);

  // Selected employment office (Must always be a specific office, never "all")
  const [selectedOffice, setSelectedOffice] = useState<string>(() => {
    return BANGKOK_EMPLOYMENT_OFFICES[0] || 'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 1';
  });

  // Searchable dropdown state for fast office lookup
  const [officeSearch, setOfficeSearch] = useState('');
  const [isOfficeDropdownOpen, setIsOfficeDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const officeDropdownRef = useRef<HTMLDivElement>(null);
  const officeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (officeDropdownRef.current && !officeDropdownRef.current.contains(event.target as Node)) {
        setIsOfficeDropdownOpen(false);
        setOfficeSearch('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const matchesOfficeQuery = (office: string, query: string): boolean => {
    const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!q) return true;
    const normalizedOffice = office.toLowerCase();
    if (normalizedOffice.includes(q)) return true;
    const expanded = q
      .replace(/กทม\.?/g, 'กรุงเทพมหานคร')
      .replace(/สจก\.?\s*/g, 'กรุงเทพมหานครพื้นที่ ');
    if (expanded !== q && normalizedOffice.includes(expanded)) return true;
    const tokens = expanded.split(' ').filter(Boolean);
    return tokens.every((token) => normalizedOffice.includes(token));
  };

  const filteredBangkokOffices = useMemo(
    () => BANGKOK_EMPLOYMENT_OFFICES.filter((office) => matchesOfficeQuery(office, officeSearch)),
    [officeSearch]
  );

  const filteredProvincialOffices = useMemo(
    () => PROVINCIAL_EMPLOYMENT_OFFICES.filter((office) => matchesOfficeQuery(office, officeSearch)),
    [officeSearch]
  );

  const filteredAllOffices = useMemo(
    () => [...filteredBangkokOffices, ...filteredProvincialOffices],
    [filteredBangkokOffices, filteredProvincialOffices]
  );

  useEffect(() => {
    setHighlightedIndex(0);
  }, [officeSearch, isOfficeDropdownOpen]);

  const handleSelectOffice = (office: string) => {
    setSelectedOffice(office);
    setOfficeSearch('');
    setIsOfficeDropdownOpen(false);
  };

  const [exportSuccessMessage, setExportSuccessMessage] = useState<string | null>(null);
  const [isPreparingExport, setIsPreparingExport] = useState<boolean>(false);

  // สลับขอบเขตการแสดงผลสถิติ: 'all' = ภาพรวมทั้งประเทศ, 'selected' = เฉพาะสำนักงานที่เลือก
  const [statsScope, setStatsScope] = useState<'all' | 'selected'>('all');

  // Filter records strictly by the chosen office
  const filteredRecordsForExport = useMemo(() => {
    if (!selectedOffice) return [];
    return cleanRecords.filter((r) => (r.employmentOffice || '').trim() === selectedOffice.trim());
  }, [cleanRecords, selectedOffice]);

  // Active dataset used for the KPI cards and breakdown panels below
  const displayedRecords = useMemo(() => {
    return statsScope === 'selected' ? filteredRecordsForExport : cleanRecords;
  }, [statsScope, filteredRecordsForExport, cleanRecords]);

  // National total amount for percentage comparison when viewing a single office
  const nationalTotalAmount = useMemo(
    () => cleanRecords.reduce((acc, r) => acc + (r.totalAmount || 0), 0),
    [cleanRecords]
  );

  // Metrics based on active scope (National Overview vs Selected Office)
  const totalAmount = displayedRecords.reduce((acc, r) => acc + (r.totalAmount || 0), 0);
  const totalWorkers = displayedRecords.reduce((acc, r) => acc + (r.alienCount || 0), 0);
  const totalTransactions = displayedRecords.length;
  const juristicCount = displayedRecords.filter(r => r.employerType === 'company').length;
  const individualCount = displayedRecords.filter(r => r.employerType === 'individual').length;
  const selectedSharePct = nationalTotalAmount > 0 ? (totalAmount / nationalTotalAmount) * 100 : 0;

  // Breakdown by employment office
  const officeStats = useMemo(() => {
    return displayedRecords.reduce((acc, r) => {
      const office = (r.employmentOffice || 'ไม่ระบุสำนักงาน').trim();
      if (!acc[office]) {
        acc[office] = { count: 0, workers: 0, amount: 0 };
      }
      acc[office].count += 1;
      acc[office].workers += r.alienCount || 0;
      acc[office].amount += r.totalAmount || 0;
      return acc;
    }, {} as Record<string, { count: number; workers: number; amount: number }>);
  }, [displayedRecords]);

  // เรียงลำดับสำนักงานตามยอดจัดเก็บ ตามมากไปน้อย (descending)
  const sortedOfficeStats = useMemo(() => {
    return Object.entries(officeStats).sort(([, a], [, b]) => {
      if (b.amount !== a.amount) {
        return b.amount - a.amount; // ยอดจัดเก็บ มากไปน้อย
      }
      if (b.workers !== a.workers) {
        return b.workers - a.workers;
      }
      return b.count - a.count;
    });
  }, [officeStats]);

  // Breakdown by alien category (ล็อคเฉพาะ 3 ตัวเลือกที่กำหนดเท่านั้น)
  const categoryStats = useMemo(() => {
    return displayedRecords.reduce((acc, r) => {
      if (r.workers && r.workers.length > 0) {
        r.workers.forEach(w => {
          const cat = normalizeAlienCategory(w.category || r.alienCategory);
          acc[cat] = (acc[cat] || 0) + 1;
        });
      } else {
        const cat = normalizeAlienCategory(r.alienCategory);
        acc[cat] = (acc[cat] || 0) + (r.alienCount || 1);
      }
      return acc;
    }, {} as Record<string, number>);
  }, [displayedRecords]);

  const sortedCategoryStats = useMemo(() => {
    return Object.entries(categoryStats).sort(([, a], [, b]) => b - a);
  }, [categoryStats]);

  // Breakdown by worker nationality
  const nationalityStats = useMemo(() => {
    return displayedRecords.reduce((acc, r) => {
      (r.workers || []).forEach(w => {
        const nat = w.nationality ? w.nationality.split('(')[0].trim() : 'ไม่ระบุ';
        acc[nat] = (acc[nat] || 0) + 1;
      });
      return acc;
    }, {} as Record<string, number>);
  }, [displayedRecords]);

  const sortedNationalityStats = useMemo(() => {
    return Object.entries(nationalityStats).sort(([, a], [, b]) => b - a);
  }, [nationalityStats]);

  // Handle Export CSV: ดึงข้อมูลล่าสุดเต็มฐานข้อมูลจาก Google Sheet ก่อนส่งออกทุกครั้งเพื่อรับประกันว่าได้ครบทุกแถว/ทุกคน
  const handleExportCSV = async () => {
    if (!selectedOffice || isPreparingExport) return;
    setIsPreparingExport(true);
    try {
      let sourceRecords = cleanRecords;
      if (onRefreshFromSheet) {
        const refreshed = await onRefreshFromSheet(true);
        if (Array.isArray(refreshed) && refreshed.length > 0) {
          sourceRecords = refreshed.filter((r) => {
            if (!r) return false;
            const req = String(r.requestNumber || '').trim();
            const emp = String(r.employerName || '').trim();
            const office = String(r.employmentOffice || '').trim();
            const date = String(r.paymentDate || '').trim();
            const book = String(r.receiptBook || '').trim();
            return !(
              req.includes('เลขที่คำขอ') ||
              emp.includes('ชื่อนายจ้าง') ||
              office.includes('สำนักงานจัดหางานที่รับคำขอ') ||
              date.includes('วันที่ชำระเงิน') ||
              book.includes('เล่มที่ใบเสร็จ')
            );
          });
        }
      }

      const exportedCount = exportDatabaseToCSV(sourceRecords, selectedOffice);
      if (onExportSuccess) onExportSuccess();

      const successMsg = exportedCount > 0
        ? `ส่งออกไฟล์ CSV ฐานข้อมูล (${selectedOffice}) ครบ ${exportedCount.toLocaleString('th-TH')} แถว (แรงงาน) เรียบร้อยแล้ว`
        : `ส่งออกไฟล์ตารางฐานข้อมูล CSV (${selectedOffice}) เรียบร้อยแล้ว (0 รายการ)`;

      setExportSuccessMessage(successMsg);
      if (onNotify) onNotify(successMsg);

      setTimeout(() => {
        setExportSuccessMessage(null);
      }, 4500);
    } finally {
      setIsPreparingExport(false);
    }
  };

  const selectedOfficeStats = useMemo(() => {
    const count = filteredRecordsForExport.length;
    const workers = filteredRecordsForExport.reduce((sum, r) => sum + (r.alienCount || 0), 0);
    const amount = filteredRecordsForExport.reduce((sum, r) => sum + (r.totalAmount || 0), 0);
    return { count, workers, amount };
  }, [filteredRecordsForExport]);

  return (
    <div className="w-full space-y-6 transition-all duration-300">

      {/* CSV Export & Office Selector Panel (ตามที่ผู้ใช้งานร้องขอ) */}
      <div className="bg-[#D1FAE5] rounded-2xl border-3 border-black p-5 sm:p-6 shadow-[6px_6px_0px_0px_#000000] relative overflow-visible">
        
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
          
          {/* Header & Description */}
          <div className="space-y-1.5 max-w-xl">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#FFE500] text-black border-2 border-black flex items-center justify-center shadow-[3px_3px_0px_0px_#000000]">
                <FileSpreadsheet className="w-5 h-5 stroke-[2.5]" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-black text-black flex items-center gap-2 flex-wrap">
                  <span>ส่งออกไฟล์ฐานข้อมูล CSV รายสำนักงาน</span>
                  <span className="text-[11px] font-black bg-[#FFE500] text-black px-2.5 py-0.5 rounded-md border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                    22 คอลัมน์ฐานข้อมูล
                  </span>
                </h3>
              </div>
            </div>
          </div>

          {/* Controls: Office Searchable Combobox & Export Button */}
          <div className="w-full lg:w-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            
            {/* Searchable Employment Office Selector (Bangkok & Provincial only) */}
            <div ref={officeDropdownRef} className="relative min-w-[280px] sm:min-w-[350px]">
              <label className="block text-[11px] font-black text-black mb-1 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-black stroke-[2.5]" />
                <span>เลือกสำนักงานจัดหางาน (ระบุรายสำนักงาน):</span>
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-black stroke-[2.5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={officeInputRef}
                  type="text"
                  role="combobox"
                  aria-expanded={isOfficeDropdownOpen}
                  aria-autocomplete="list"
                  value={isOfficeDropdownOpen ? officeSearch : selectedOffice}
                  onFocus={() => {
                    setIsOfficeDropdownOpen(true);
                    setOfficeSearch('');
                  }}
                  onChange={(e) => {
                    setOfficeSearch(e.target.value);
                    if (!isOfficeDropdownOpen) setIsOfficeDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (!isOfficeDropdownOpen && (e.key === 'ArrowDown' || e.key === 'Enter')) {
                      setIsOfficeDropdownOpen(true);
                      return;
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setHighlightedIndex((prev) =>
                        filteredAllOffices.length > 0 ? (prev + 1) % filteredAllOffices.length : 0
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlightedIndex((prev) =>
                        filteredAllOffices.length > 0
                          ? (prev - 1 + filteredAllOffices.length) % filteredAllOffices.length
                          : 0
                      );
                    } else if (e.key === 'Enter' && isOfficeDropdownOpen) {
                      e.preventDefault();
                      const chosen = filteredAllOffices[highlightedIndex] || filteredAllOffices[0];
                      if (chosen) handleSelectOffice(chosen);
                    } else if (e.key === 'Escape') {
                      setIsOfficeDropdownOpen(false);
                      setOfficeSearch('');
                      officeInputRef.current?.blur();
                    }
                  }}
                  placeholder={
                    isOfficeDropdownOpen
                      ? `พิมพ์ชื่อจังหวัด หรือพื้นที่ เช่น ชลบุรี, พื้นที่ 6...`
                      : 'พิมพ์ค้นหาหรือเลือกสำนักงานจัดหางาน...'
                  }
                  className="w-full pl-9 pr-14 py-2.5 text-xs font-extrabold text-black bg-white border-2 border-black rounded-xl focus:outline-none focus:bg-[#FFFBEB] shadow-[3px_3px_0px_0px_#000000] transition"
                />

                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {isOfficeDropdownOpen && officeSearch && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOfficeSearch('');
                        officeInputRef.current?.focus();
                      }}
                      title="ล้างคำค้นหา"
                      className="p-1 rounded-md hover:bg-[#FECACA] text-black transition cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (isOfficeDropdownOpen) {
                        setIsOfficeDropdownOpen(false);
                        setOfficeSearch('');
                      } else {
                        setIsOfficeDropdownOpen(true);
                        setOfficeSearch('');
                        officeInputRef.current?.focus();
                      }
                    }}
                    title={isOfficeDropdownOpen ? 'ปิดรายการ' : 'เปิดรายการสำนักงานจัดหางาน'}
                    className="p-1 rounded-md hover:bg-[#FFE500] text-black transition cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 stroke-[2.5] transition-transform duration-150 ${
                        isOfficeDropdownOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Searchable Dropdown List Popover (Only Bangkok & Provincial groups) */}
              {isOfficeDropdownOpen && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border-2 border-black rounded-xl shadow-[6px_6px_0px_0px_#000000] z-40 max-h-80 overflow-y-auto">
                  {filteredAllOffices.length === 0 ? (
                    <div className="px-4 py-5 text-center text-xs font-bold text-neutral-600">
                      ไม่พบสำนักงานจัดหางานที่ตรงกับ "{officeSearch}"
                    </div>
                  ) : (
                    <div className="py-1">
                      {/* กลุ่ม 1: สำนักงานจัดหางานกรุงเทพมหานคร */}
                      {filteredBangkokOffices.length > 0 && (
                        <div>
                          <div className="sticky top-0 z-10 px-3 py-1.5 text-[11px] font-black text-black bg-[#FFE500] border-b-2 border-black flex items-center justify-between">
                            <span>สำนักงานจัดหางานกรุงเทพมหานคร</span>
                            <span className="font-mono text-[10px] bg-white px-1.5 py-0.2 rounded border border-black">
                              {filteredBangkokOffices.length} แห่ง
                            </span>
                          </div>
                          {filteredBangkokOffices.map((office, idx) => {
                            const count = officeRecordCountMap[office] || 0;
                            const isSelected = selectedOffice === office;
                            const isHighlighted = highlightedIndex === idx;
                            return (
                              <button
                                key={office}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  handleSelectOffice(office);
                                }}
                                onMouseEnter={() => setHighlightedIndex(idx)}
                                className={`w-full text-left px-3 py-2 text-xs font-bold flex items-center justify-between gap-2 border-b border-black/10 transition cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#6EE7B7] text-black font-black'
                                    : isHighlighted
                                    ? 'bg-[#FEF08A] text-black'
                                    : 'bg-white text-black hover:bg-[#FEF9C3]'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  {isSelected && <Check className="w-3.5 h-3.5 text-black shrink-0 stroke-[3]" />}
                                  <span className="truncate">{office}</span>
                                </span>
                                {count > 0 && (
                                  <span className="text-[10px] font-mono font-black bg-white text-black px-1.5 py-0.5 rounded border border-black shrink-0">
                                    {count} รายการ
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* กลุ่ม 2: สำนักงานจัดหางานจังหวัด */}
                      {filteredProvincialOffices.length > 0 && (
                        <div>
                          <div className="sticky top-0 z-10 px-3 py-1.5 text-[11px] font-black text-black bg-[#BFDBFE] border-y-2 border-black flex items-center justify-between">
                            <span>สำนักงานจัดหางานจังหวัด</span>
                            <span className="font-mono text-[10px] bg-white px-1.5 py-0.2 rounded border border-black">
                              {filteredProvincialOffices.length} จังหวัด
                            </span>
                          </div>
                          {filteredProvincialOffices.map((office, idx) => {
                            const globalIdx = filteredBangkokOffices.length + idx;
                            const count = officeRecordCountMap[office] || 0;
                            const isSelected = selectedOffice === office;
                            const isHighlighted = highlightedIndex === globalIdx;
                            return (
                              <button
                                key={office}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  handleSelectOffice(office);
                                }}
                                onMouseEnter={() => setHighlightedIndex(globalIdx)}
                                className={`w-full text-left px-3 py-2 text-xs font-bold flex items-center justify-between gap-2 border-b border-black/10 transition cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#6EE7B7] text-black font-black'
                                    : isHighlighted
                                    ? 'bg-[#FEF08A] text-black'
                                    : 'bg-white text-black hover:bg-[#FEF9C3]'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  {isSelected && <Check className="w-3.5 h-3.5 text-black shrink-0 stroke-[3]" />}
                                  <span className="truncate">{office}</span>
                                </span>
                                {count > 0 && (
                                  <span className="text-[10px] font-mono font-black bg-white text-black px-1.5 py-0.5 rounded border border-black shrink-0">
                                    {count} รายการ
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Pull from Google Sheet Button (ALWAYS visible to sync with online sheet) */}
            <div className="sm:self-end">
              <label className="block text-[11px] font-black text-black mb-1 flex items-center gap-1">
                <RefreshCw className="w-3.5 h-3.5 text-black stroke-[2.5]" />
                <span>ดึงข้อมูลฐานข้อมูล:</span>
              </label>
              <button
                type="button"
                onClick={() => onRefreshFromSheet?.(false)}
                disabled={isRefreshing || isPreparingExport}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#60A5FA] hover:bg-[#3B82F6] text-black text-xs font-black rounded-xl border-2 border-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0px_0px_#000000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer disabled:opacity-50"
                title="คลิกเพื่อดึงข้อมูลล่าสุดจาก Google Sheet เพื่ออัปเดตสถิติให้ตรงกับฐานข้อมูลจริงทันที"
              >
                <RefreshCw className={`w-4 h-4 text-black stroke-[2.5] ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูลจาก Google Sheet'}</span>
              </button>
            </div>

            {/* Export CSV Button (Always 1 row per worker & always pulls fresh database first) */}
            <div className="sm:self-end">
              <label className="block text-[11px] font-black text-black mb-1 flex items-center gap-1">
                <FileSpreadsheet className="w-3.5 h-3.5 text-black stroke-[2.5]" />
                <span>ดาวน์โหลด (แยก 1 แถวต่อคน):</span>
              </label>
              <button
                type="button"
                onClick={handleExportCSV}
                disabled={isPreparingExport || isRefreshing}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#FFE500] hover:bg-[#FDE047] disabled:opacity-60 text-black text-xs font-black rounded-xl border-2 border-black shadow-[3px_3px_0px_0px_#000000] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0px_0px_#000000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer"
                title={`คลิกเพื่อดึงข้อมูลล่าสุดและส่งออกข้อมูล ${selectedOffice}`}
              >
                <Download className={`w-4 h-4 text-black stroke-[2.5] ${isPreparingExport ? 'animate-bounce' : ''}`} />
                <span>
                  {isPreparingExport
                    ? 'กำลังดึงข้อมูลล่าสุด & สร้าง CSV...'
                    : `ส่งออกไฟล์ CSV (${formatNumber(selectedOfficeStats.workers)} คน / ${formatNumber(filteredRecordsForExport.length)} คำขอ)`}
                </span>
              </button>
            </div>

          </div>

        </div>

        {/* Selected office summary preview & Toast */}
        <div className="mt-4 pt-3.5 border-t-2 border-black flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3.5 flex-wrap text-black font-bold">
            <span className="font-extrabold text-black flex items-center gap-1.5">
              <span>สำนักงานที่เลือก:</span>
              <strong className="text-black bg-white border-2 border-black px-2.5 py-0.5 rounded-lg shadow-[2px_2px_0px_0px_#000000]">
                {selectedOffice || 'ยังไม่ได้เลือก'}
              </strong>
            </span>
            <span className="font-black">•</span>
            <span>
              จำนวนคำขอ: <strong className="text-black bg-[#FFE500] px-1.5 py-0.5 rounded border border-black font-mono font-black">{formatNumber(selectedOfficeStats.count)}</strong> ฉบับ
            </span>
            <span className="font-black">•</span>
            <span>
              แรงงานรวม: <strong className="text-black bg-[#BFDBFE] px-1.5 py-0.5 rounded border border-black font-mono font-black">{formatNumber(selectedOfficeStats.workers)}</strong> คน
            </span>
            <span className="font-black">•</span>
            <span>
              ยอดเงินรวม: <strong className="text-black bg-white px-2 py-0.5 rounded border-2 border-black font-mono font-black text-sm shadow-[2px_2px_0px_0px_#000000]">{formatThaiCurrency(selectedOfficeStats.amount)}</strong>
            </span>

            {selectedOfficeStats.count === 0 && (
              <span className="text-black bg-[#FDE68A] border-2 border-black px-2.5 py-0.5 rounded-md font-extrabold text-[11px] shadow-[2px_2px_0px_0px_#000000]">
                สำนักงานนี้ยังไม่มีข้อมูลในระบบ
              </span>
            )}
          </div>

          {exportSuccessMessage && (
            <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#FFE500] text-black border-2 border-black rounded-xl text-xs font-black shadow-[3px_3px_0px_0px_#000000] animate-in fade-in duration-200">
              <CheckCircle2 className="w-4 h-4 text-black stroke-[2.5]" />
              <span>{exportSuccessMessage}</span>
            </div>
          )}
        </div>
      </div>

      {/* Scope Toggle Bar: ภาพรวมทั้งประเทศ vs เฉพาะสำนักงานที่เลือก */}
      <div className="bg-white rounded-2xl border-3 border-black p-4 shadow-[5px_5px_0px_0px_#000000] flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 p-1.5 bg-[#F3F4F6] rounded-xl border-2 border-black shadow-[2px_2px_0px_0px_#000000] w-full md:w-auto">
          <button
            type="button"
            onClick={() => setStatsScope('all')}
            className={`flex-1 md:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-black border-2 transition-all cursor-pointer ${
              statsScope === 'all'
                ? 'bg-[#FFE500] text-black border-black shadow-[2px_2px_0px_0px_#000000] -translate-x-0.5 -translate-y-0.5'
                : 'bg-white text-neutral-800 border-transparent hover:border-black hover:bg-neutral-100'
            }`}
          >
            <Globe className="w-4 h-4 stroke-[2.5] shrink-0" />
            <span>ภาพรวมทั้งประเทศ</span>
            <span className="font-mono text-[10px] bg-white text-black px-1.5 py-0.5 rounded border border-black">
              {formatNumber(cleanRecords.length)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatsScope('selected')}
            className={`flex-1 md:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-black border-2 transition-all cursor-pointer ${
              statsScope === 'selected'
                ? 'bg-[#6EE7B7] text-black border-black shadow-[2px_2px_0px_0px_#000000] -translate-x-0.5 -translate-y-0.5'
                : 'bg-white text-neutral-800 border-transparent hover:border-black hover:bg-neutral-100'
            }`}
          >
            <Building2 className="w-4 h-4 stroke-[2.5] shrink-0" />
            <span>เฉพาะสำนักงานที่เลือก</span>
            <span className="font-mono text-[10px] bg-white text-black px-1.5 py-0.5 rounded border border-black">
              {formatNumber(filteredRecordsForExport.length)}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap text-xs font-bold text-black">
          <span className="text-neutral-700 font-extrabold">ขอบเขตสถิติที่แสดง:</span>
          {statsScope === 'all' ? (
            <span className="inline-flex items-center gap-1.5 bg-[#FEF3C7] text-black px-3 py-1 rounded-lg border-2 border-black font-black shadow-[2px_2px_0px_0px_#000000]">
              <Globe className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>ภาพรวมทุกสำนักงานทั้งประเทศ ({Object.keys(officeRecordCountMap).length} แห่งที่มีข้อมูล)</span>
            </span>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 bg-[#D1FAE5] text-black px-3 py-1 rounded-lg border-2 border-black font-black shadow-[2px_2px_0px_0px_#000000]">
                <Building2 className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>{selectedOffice}</span>
              </span>
              {nationalTotalAmount > 0 && (
                <span className="font-mono text-[11px] font-black bg-[#BFDBFE] text-black px-2 py-1 rounded-lg border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                  คิดเป็น {selectedSharePct.toFixed(1)}% ของทั้งประเทศ
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 3 Metric Cards with Neo-Brutalist High Contrast */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {/* Metric 1: ยอดเงินรวม */}
        <div className="bg-[#BFDBFE] text-black rounded-2xl border-3 border-black p-5 shadow-[6px_6px_0px_0px_#000000] relative overflow-hidden flex items-center justify-between hover:-translate-y-0.5 transition-transform duration-150">
          <div className="space-y-1">
            <p className="text-xs font-black text-neutral-900">
              {statsScope === 'selected' ? 'ยอดเงินหลักประกัน (เฉพาะสำนักงานที่เลือก)' : 'ยอดเงินหลักประกันรวมทั้งสิ้น'}
            </p>
            <h3 className="text-2xl sm:text-3xl font-black font-mono tracking-tight text-black">
              {formatThaiCurrency(totalAmount)}
            </h3>
            <p className="text-[11px] text-black flex items-center gap-1 font-extrabold pt-0.5">
              <TrendingUp className="w-3.5 h-3.5 text-black stroke-[2.5]" />
              <span>
                {statsScope === 'selected' && nationalTotalAmount > 0
                  ? `คิดเป็น ${selectedSharePct.toFixed(1)}% ของยอดรวมทั้งประเทศ`
                  : 'อัตราจัดเก็บ 1,000 บาท/คน'}
              </span>
            </p>
          </div>
          <div className="w-13 h-13 rounded-xl bg-white text-black border-2 border-black flex items-center justify-center shrink-0 shadow-[3px_3px_0px_0px_#000000]">
            <CircleDollarSign className="w-7 h-7 text-black stroke-[2.5]" />
          </div>
        </div>

        {/* Metric 2: จำนวนแรงงาน */}
        <div className="bg-[#6EE7B7] text-black rounded-2xl border-3 border-black p-5 shadow-[6px_6px_0px_0px_#000000] relative overflow-hidden flex items-center justify-between hover:-translate-y-0.5 transition-transform duration-150">
          <div className="space-y-1">
            <p className="text-xs font-black text-neutral-900">
              {statsScope === 'selected' ? 'จำนวนแรงงานต่างด้าว (เฉพาะสำนักงานที่เลือก)' : 'จำนวนแรงงานต่างด้าวรวม'}
            </p>
            <h3 className="text-2xl sm:text-3xl font-black font-mono tracking-tight text-black">
              {formatNumber(totalWorkers)} <span className="text-base font-extrabold text-black">คน</span>
            </h3>
            <p className="text-[11px] text-black font-extrabold pt-0.5">
              จาก {formatNumber(totalTransactions)} รายการคำขอ{statsScope === 'selected' ? 'ของสำนักงานนี้' : 'ในระบบ'}
            </p>
          </div>
          <div className="w-13 h-13 rounded-xl bg-white text-black border-2 border-black flex items-center justify-center shrink-0 shadow-[3px_3px_0px_0px_#000000]">
            <Users className="w-7 h-7 text-black stroke-[2.5]" />
          </div>
        </div>

        {/* Metric 3: สัดส่วนนายจ้าง */}
        <div className="bg-[#FDE68A] text-black rounded-2xl border-3 border-black p-5 shadow-[6px_6px_0px_0px_#000000] relative overflow-hidden flex items-center justify-between hover:-translate-y-0.5 transition-transform duration-150">
          <div className="space-y-1">
            <p className="text-xs font-black text-neutral-900">
              {statsScope === 'selected' ? 'สัดส่วนนายจ้าง (เฉพาะสำนักงานที่เลือก)' : 'สัดส่วนประเภทนายจ้าง'}
            </p>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-base sm:text-lg font-black text-black">
                นิติบุคคล {formatNumber(juristicCount)}
              </span>
              <span className="text-black font-black">/</span>
              <span className="text-base sm:text-lg font-black text-black">
                บุคคล {formatNumber(individualCount)}
              </span>
            </div>
            <p className="text-[11px] text-black font-extrabold pt-0.5">
              รวมนายจ้าง {formatNumber(juristicCount + individualCount)} ราย
            </p>
          </div>
          <div className="w-13 h-13 rounded-xl bg-white text-black border-2 border-black flex items-center justify-center shrink-0 shadow-[3px_3px_0px_0px_#000000]">
            <Building className="w-7 h-7 text-black stroke-[2.5]" />
          </div>
        </div>
      </div>

      {/* Breakdown Panels with Neo-Brutalist Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Office Breakdown (สถิติตามสำนักงานจัดหางาน - เรียงจากยอดจัดเก็บ ตามมากไปน้อย) */}
        <div className="bg-white rounded-2xl border-3 border-black p-5 shadow-[6px_6px_0px_0px_#000000]">
          <h4 className="text-sm font-black text-black pb-3 border-b-2 border-black mb-3 flex items-center justify-between gap-2 flex-wrap">
            <span className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-[#6EE7B7] text-black border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                <Building2 className="w-4 h-4 stroke-[2.5]" />
              </span>
              <span>สถิติตามสำนักงานจัดหางาน</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-black bg-[#FFE500] px-2 py-0.5 rounded-md border-2 border-black font-black shadow-[2px_2px_0px_0px_#000000]" title="เรียงจากยอดจัดเก็บ ตามมากไปน้อย">
              <ArrowDownWideNarrow className="w-3.5 h-3.5 text-black stroke-[2.5]" />
              <span>{statsScope === 'selected' ? 'เฉพาะสำนักงานที่เลือก' : 'ยอดจัดเก็บ (มาก ➔ น้อย)'}</span>
            </span>
          </h4>
          <div className="space-y-3.5 max-h-[560px] overflow-y-auto pr-1">
            {sortedOfficeStats.length === 0 ? (
              <p className="text-xs font-bold text-neutral-500 py-3 text-center">
                {statsScope === 'selected'
                  ? `ยังไม่มีข้อมูลสำหรับ ${selectedOffice}`
                  : 'ไม่มีข้อมูลสำนักงาน'}
              </p>
            ) : (
              sortedOfficeStats.map(([office, data], index) => {
                const denom = statsScope === 'selected' ? nationalTotalAmount : totalAmount;
                const pct = denom > 0 ? (data.amount / denom) * 100 : 0;
                return (
                  <div key={office} className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2 text-xs text-black">
                      <div className="flex items-start gap-1.5 min-w-0 flex-1">
                        <span className={`w-5 h-5 rounded flex items-center justify-center text-[10px] font-mono font-black shrink-0 mt-0.5 border-2 border-black ${
                          index === 0
                            ? 'bg-[#FFE500] text-black'
                            : index === 1
                            ? 'bg-[#6EE7B7] text-black'
                            : index === 2
                            ? 'bg-[#FDBA74] text-black'
                            : 'bg-[#F3F4F6] text-black'
                        }`}>
                          {index + 1}
                        </span>
                        <span className="font-extrabold text-black leading-snug break-words" title={office}>
                          {office}
                        </span>
                      </div>
                      <span className="font-mono font-black text-black shrink-0 text-right">
                        {formatThaiCurrency(data.amount)} <span className="text-neutral-700 font-bold">({data.workers} คน)</span>
                      </span>
                    </div>
                    <div className="w-full bg-[#F3F4F6] h-3 rounded-md border-2 border-black overflow-hidden">
                      <div 
                        className="bg-[#22C55E] h-full border-r-2 border-black transition-all duration-500" 
                        style={{ width: `${Math.max(pct, 3)}%` }} 
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Nationality Breakdown */}
        <div className="bg-white rounded-2xl border-3 border-black p-5 shadow-[6px_6px_0px_0px_#000000]">
          <h4 className="text-sm font-black text-black pb-3 border-b-2 border-black mb-3 flex items-center justify-between gap-2 flex-wrap">
            <span className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-[#E9D5FF] text-black border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                <Users className="w-4 h-4 stroke-[2.5]" />
              </span>
              <span>สถิติตามสัญชาติแรงงาน</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-black bg-[#E9D5FF] px-2 py-0.5 rounded-md border-2 border-black font-black shadow-[2px_2px_0px_0px_#000000]">
              <ArrowDownWideNarrow className="w-3.5 h-3.5 text-black stroke-[2.5]" />
              <span>จำนวนคน (มาก ➔ น้อย)</span>
            </span>
          </h4>
          <div className="space-y-3.5 max-h-[560px] overflow-y-auto pr-1">
            {sortedNationalityStats.length === 0 ? (
              <p className="text-xs font-bold text-neutral-500 py-3 text-center">ไม่มีข้อมูลแรงงานในระบบ</p>
            ) : (
              sortedNationalityStats.map(([nat, count], index) => {
                const totalNatWorkers = Object.values(nationalityStats).reduce((a, b) => a + b, 0);
                const pct = totalNatWorkers > 0 ? (count / totalNatWorkers) * 100 : 0;
                return (
                  <div key={nat} className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2 text-xs text-black">
                      <div className="flex items-start gap-1.5 min-w-0 flex-1">
                        <span className="w-5 h-5 rounded flex items-center justify-center text-[10px] font-mono font-black shrink-0 mt-0.5 bg-[#E9D5FF] text-black border-2 border-black">
                          {index + 1}
                        </span>
                        <span className="font-extrabold text-black leading-snug break-words">{nat}</span>
                      </div>
                      <span className="font-mono font-black text-black shrink-0 text-right">{formatNumber(count)} คน <span className="text-neutral-700 font-bold">({pct.toFixed(1)}%)</span></span>
                    </div>
                    <div className="w-full bg-[#F3F4F6] h-3 rounded-md border-2 border-black overflow-hidden">
                      <div 
                        className="bg-[#C084FC] h-full border-r-2 border-black transition-all duration-500" 
                        style={{ width: `${Math.max(pct, 3)}%` }} 
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Alien Category Breakdown */}
        <div className="bg-white rounded-2xl border-3 border-black p-5 shadow-[6px_6px_0px_0px_#000000]">
          <h4 className="text-sm font-black text-black pb-3 border-b-2 border-black mb-3 flex items-center justify-between gap-2 flex-wrap">
            <span className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-[#BFDBFE] text-black border-2 border-black shadow-[2px_2px_0px_0px_#000000]">
                <Layers className="w-4 h-4 stroke-[2.5]" />
              </span>
              <span>สถิติตามประเภทแรงงาน</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-black bg-[#BFDBFE] px-2 py-0.5 rounded-md border-2 border-black font-black shadow-[2px_2px_0px_0px_#000000]">
              <ArrowDownWideNarrow className="w-3.5 h-3.5 text-black stroke-[2.5]" />
              <span>จำนวนคน (มาก ➔ น้อย)</span>
            </span>
          </h4>
          <div className="space-y-3.5 max-h-[560px] overflow-y-auto pr-1">
            {sortedCategoryStats.length === 0 ? (
              <p className="text-xs font-bold text-neutral-500 py-3 text-center">ไม่มีข้อมูลประเภทแรงงานในระบบ</p>
            ) : (
              sortedCategoryStats.map(([cat, count], index) => {
                const pct = totalWorkers > 0 ? (count / totalWorkers) * 100 : 0;
                return (
                  <div key={cat} className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2 text-xs text-black">
                      <div className="flex items-start gap-1.5 min-w-0 flex-1">
                        <span className="w-5 h-5 rounded flex items-center justify-center text-[10px] font-mono font-black shrink-0 mt-0.5 bg-[#BFDBFE] text-black border-2 border-black">
                          {index + 1}
                        </span>
                        <span className="font-extrabold text-black leading-snug break-words">{cat}</span>
                      </div>
                      <span className="font-mono font-black text-black shrink-0 text-right">{formatNumber(count)} คน <span className="text-neutral-700 font-bold">({pct.toFixed(1)}%)</span></span>
                    </div>
                    <div className="w-full bg-[#F3F4F6] h-3 rounded-md border-2 border-black overflow-hidden">
                      <div 
                        className="bg-[#60A5FA] h-full border-r-2 border-black transition-all duration-500" 
                        style={{ width: `${Math.max(pct, 3)}%` }} 
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

      </div>

    </div>
  );
};

