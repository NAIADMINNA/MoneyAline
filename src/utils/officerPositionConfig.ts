/**
 * การจัดการรายการตำแหน่งเจ้าหน้าที่ (Officer Positions List)
 * สำหรับให้ผู้ใช้งานเลือกจากรายการ (Dropdown) เพื่อป้องกันการพิมพ์ผิดพลาด
 * และซิงค์ข้อมูลกับแท็บ "Positions" บน Google Sheet เพื่อให้ทุกเครื่องอัปเดตตรงกันอัตโนมัติ
 */

export const DEFAULT_OFFICER_POSITIONS: string[] = [
  'นักวิชาการแรงงานปฏิบัติการ',
  'นักวิชาการแรงงานชำนาญการ',
  'นักวิชาการแรงงานชำนาญการพิเศษ',
  'นักวิชาการแรงงาน',
  'เจ้าพนักงานแรงงานปฏิบัติงาน',
  'เจ้าพนักงานแรงงานชำนาญงาน',
  'เจ้าพนักงานแรงงาน',
  'เจ้าพนักงานการเงินและบัญชีปฏิบัติงาน',
  'เจ้าพนักงานการเงินและบัญชีชำนาญงาน',
  'เจ้าพนักงานการเงินและบัญชี',
  'นักวิชาการเงินและบัญชีปฏิบัติการ',
  'นักวิชาการเงินและบัญชีชำนาญการ',
  'เจ้าพนักงานธุรการปฏิบัติงาน',
  'เจ้าพนักงานธุรการชำนาญงาน',
  'เจ้าพนักงานธุรการ',
  'เจ้าหน้าที่บันทึกข้อมูล',
  'เจ้าหน้าที่ธุรการ',
  'เจ้าหน้าที่บริหารงานทั่วไป',
  'ลูกจ้างชั่วคราว',
  'พนักงานจ้างเหมาบริการ',
];

export const OFFICER_POSITIONS_STORAGE_KEY = 'doe_officer_positions_list_v1';
export const OFFICER_POSITIONS_EVENT = 'doe_officer_positions_changed';

let lastLocalPositionWriteAt = 0;

/**
 * บันทึกเวลาที่แอดมินแก้ไขรายการในเครื่องนี้ เพื่อป้องกันไม่ให้รอบ Auto-Sync ที่กำลังค้างอยู่มาเขียนทับทันที
 */
export function markLocalPositionWrite(): void {
  lastLocalPositionWriteAt = Date.now();
}

export function isWithinLocalPositionWriteGracePeriod(graceMs = 8000): boolean {
  return Date.now() - lastLocalPositionWriteAt < graceMs;
}

const thaiPositionCollator = new Intl.Collator('th', {
  sensitivity: 'base',
  numeric: true,
});

/**
 * เรียงลำดับชื่อตำแหน่งตามตัวอักษรภาษาไทย (ก-ฮ) และอังกฤษ (A-Z)
 */
export function sortOfficerPositionsAlphabetically(list: string[]): string[] {
  return [...list].sort((a, b) => thaiPositionCollator.compare(a, b));
}

/**
 * ทำความสะอาด ลบรายการซ้ำ และเรียงลำดับตามตัวอักษร (ก-ฮ)
 */
export function normalizePositionList(list: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of list) {
    const trimmed = String(item || '').trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      cleaned.push(trimmed);
    }
  }
  return sortOfficerPositionsAlphabetically(cleaned);
}

/**
 * โหลดรายการตำแหน่งเจ้าหน้าที่จาก localStorage (หากยังไม่มีจะใช้ค่าเริ่มต้น)
 */
export function getOfficerPositions(): string[] {
  try {
    const saved = localStorage.getItem(OFFICER_POSITIONS_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        return normalizePositionList(parsed);
      }
    }
  } catch {
    // ignore storage read errors
  }
  return sortOfficerPositionsAlphabetically(DEFAULT_OFFICER_POSITIONS);
}

/**
 * บันทึกรายการตำแหน่งลง localStorage และกระจายเหตุการณ์แจ้งเตือนคอมโพเนนต์อื่นๆ ทันที
 */
export function saveOfficerPositions(positions: string[], isLocalEdit = true): string[] {
  const cleaned = normalizePositionList(positions);
  if (isLocalEdit) {
    markLocalPositionWrite();
  }
  try {
    localStorage.setItem(OFFICER_POSITIONS_STORAGE_KEY, JSON.stringify(cleaned));
    window.dispatchEvent(new CustomEvent(OFFICER_POSITIONS_EVENT, { detail: cleaned }));
  } catch {
    // ignore storage quota errors
  }
  return cleaned;
}

/**
 * อัปเดตรายการตำแหน่งที่ดึงมาจาก Google Sheet (ฐานข้อมูลกลาง)
 * คืนค่า true หากมีการเปลี่ยนแปลงจากรายการเดิมในเครื่อง
 */
export function applyRemoteOfficerPositions(
  remotePositions: string[] | null | undefined,
  force = false
): boolean {
  if (!Array.isArray(remotePositions)) return false;
  if (!force && isWithinLocalPositionWriteGracePeriod()) return false;

  const cleanedRemote = normalizePositionList(remotePositions);
  if (cleanedRemote.length === 0) return false;

  const current = getOfficerPositions();
  const isSame =
    current.length === cleanedRemote.length &&
    current.every((val, idx) => val === cleanedRemote[idx]);

  if (isSame) return false;

  saveOfficerPositions(cleanedRemote, false);
  return true;
}

/**
 * เพิ่มตำแหน่งใหม่ (รองรับการเพิ่มทีละ 1 รายการ หรือหลายรายการคั่นด้วยจุลภาค/ขึ้นบรรทัดใหม่)
 */
export function addOfficerPositions(rawInput: string): {
  list: string[];
  addedItems: string[];
  duplicateItems: string[];
} {
  const current = getOfficerPositions();
  const existingSet = new Set(current);
  const candidates = rawInput
    .split(/[,\n]+/)
    .map((s) => s.trim())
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

  const nextList = addedItems.length > 0 ? saveOfficerPositions([...current, ...addedItems], true) : current;
  return { list: nextList, addedItems, duplicateItems };
}

/**
 * ลบตำแหน่งออกจากรายการ
 */
export function removeOfficerPosition(positionToRemove: string): string[] {
  const current = getOfficerPositions();
  const filtered = current.filter((item) => item !== positionToRemove);
  return saveOfficerPositions(filtered, true);
}

/**
 * คืนค่ารายการตำแหน่งเป็นค่าเริ่มต้นมาตรฐานของกรมการจัดหางาน
 */
export function resetOfficerPositions(): string[] {
  return saveOfficerPositions([...DEFAULT_OFFICER_POSITIONS], true);
}
