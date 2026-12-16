import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { sortOfficerPositionsAlphabetically } from '../utils/officerPositionConfig';

interface OfficerPositionComboboxProps {
  value: string;
  positions: string[];
  onChange: (value: string) => void;
  placeholder?: string;
  hasError?: boolean;
}

export const OfficerPositionCombobox: React.FC<OfficerPositionComboboxProps> = ({
  value,
  positions,
  onChange,
  placeholder = 'พิมพ์ค้นหาหรือคลิกเลือกตำแหน่ง...',
  hasError = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // เรียงลำดับตามตัวอักษร (ก-ฮ) เสมอ พร้อมคงค่าเดิมที่อาจถูกลบออกไปแล้วหากเลือกค้างไว้
  const allSortedPositions = useMemo(() => {
    const base = sortOfficerPositionsAlphabetically(positions);
    if (value && !base.includes(value)) {
      return sortOfficerPositionsAlphabetically([...base, value]);
    }
    return base;
  }, [positions, value]);

  const filteredPositions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allSortedPositions;
    return allSortedPositions.filter((pos) => pos.toLowerCase().includes(q));
  }, [allSortedPositions, searchQuery]);

  // Reset highlight whenever filtered list changes
  useEffect(() => {
    setHighlightedIndex(0);
  }, [searchQuery, isOpen]);

  // Close when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setSearchQuery('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Scroll highlighted option into view when navigating via keyboard
  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const item = listRef.current.children[highlightedIndex] as HTMLElement | undefined;
    if (item) {
      item.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex, isOpen]);

  const handleSelect = (pos: string) => {
    onChange(pos);
    setSearchQuery('');
    setIsOpen(false);
    inputRef.current?.blur();
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange('');
    setSearchQuery('');
    setIsOpen(true);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      setHighlightedIndex((prev) =>
        filteredPositions.length > 0 ? (prev + 1) % filteredPositions.length : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      setHighlightedIndex((prev) =>
        filteredPositions.length > 0
          ? (prev - 1 + filteredPositions.length) % filteredPositions.length
          : 0
      );
    } else if (e.key === 'Enter') {
      if (isOpen && filteredPositions.length > 0) {
        e.preventDefault();
        const chosen = filteredPositions[highlightedIndex] ?? filteredPositions[0];
        if (chosen) handleSelect(chosen);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      setSearchQuery('');
      inputRef.current?.blur();
    }
  };

  const displayValue = isOpen ? searchQuery : value;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-600 absolute left-3 pointer-events-none stroke-[2.5]" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-invalid={hasError}
          value={displayValue}
          onFocus={() => {
            setIsOpen(true);
            setSearchQuery('');
          }}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={value ? value : placeholder}
          className={`w-full pl-9 pr-14 py-2 text-sm rounded-lg border-2 border-black ${
            hasError ? 'bg-[#FECACA]' : 'bg-white'
          } shadow-[2px_2px_0px_0px_#000000] focus:outline-none focus:bg-[#FFFBEB] focus:shadow-[4px_4px_0px_0px_#000000] transition-all font-bold ${
            value && !isOpen ? 'text-black' : 'text-black placeholder:text-slate-500 placeholder:font-semibold'
          }`}
        />

        <div className="absolute right-2 flex items-center gap-1">
          {(value || searchQuery) && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1 rounded hover:bg-[#FECACA] text-slate-700 hover:text-black transition cursor-pointer"
              title="ล้างตำแหน่งที่เลือก"
              tabIndex={-1}
            >
              <X className="w-3.5 h-3.5 stroke-[2.5]" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                setSearchQuery('');
              } else {
                setIsOpen(true);
                setSearchQuery('');
                inputRef.current?.focus();
              }
            }}
            className="p-1 rounded hover:bg-[#FEF08A] text-black transition cursor-pointer"
            title={isOpen ? 'ปิดรายการตำแหน่ง' : 'เปิดรายการตำแหน่งทั้งหมด'}
            tabIndex={-1}
          >
            <ChevronDown
              className={`w-4 h-4 stroke-[2.5] transition-transform duration-150 ${
                isOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 mt-1.5 z-40 bg-white border-2 border-black rounded-xl shadow-[5px_5px_0px_0px_#000000] overflow-hidden animate-in fade-in zoom-in-95 duration-100">
          <div className="px-3 py-1.5 bg-[#FEF3C7] border-b-2 border-black flex items-center justify-between text-[11px] font-black text-black">
            <span>
              {searchQuery.trim()
                ? `พบ ${filteredPositions.length} จาก ${allSortedPositions.length} ตำแหน่ง`
                : `รายการตำแหน่งทั้งหมด (${allSortedPositions.length} ตำแหน่ง · เรียง ก-ฮ)`}
            </span>
            <span className="text-[10px] font-bold text-slate-700">เลือกจากรายการ</span>
          </div>

          {filteredPositions.length === 0 ? (
            <div className="px-3.5 py-4 text-center text-xs font-bold text-slate-600">
              ไม่พบตำแหน่งที่ตรงกับ "<span className="text-black">{searchQuery}</span>"
            </div>
          ) : (
            <ul
              ref={listRef}
              role="listbox"
              className="max-h-60 overflow-y-auto divide-y divide-black/10"
            >
              {filteredPositions.map((pos, idx) => {
                const isSelected = pos === value;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <li key={pos} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        // Use mousedown so selection happens before input blur
                        e.preventDefault();
                        handleSelect(pos);
                      }}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      className={`w-full text-left px-3 py-2 text-xs sm:text-sm font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
                        isSelected
                          ? 'bg-[#6EE7B7] text-black font-black'
                          : isHighlighted
                          ? 'bg-[#FFE500] text-black'
                          : 'bg-white text-black hover:bg-[#FEF08A]'
                      }`}
                    >
                      <span className="truncate">{pos}</span>
                      {isSelected && <Check className="w-4 h-4 text-black shrink-0 stroke-[3]" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
