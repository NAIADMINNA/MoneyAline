export type OfficeRegionId =
  | 'all'
  | 'bangkok_central'
  | 'central'
  | 'north'
  | 'northeast'
  | 'east'
  | 'west'
  | 'south';

export interface OfficeRegionTab {
  id: OfficeRegionId;
  label: string;
}

export interface EmploymentOfficeItem {
  name: string;
  region: Exclude<OfficeRegionId, 'all'>;
  regionLabel: string;
  searchText: string;
}

export const OFFICE_REGIONS: OfficeRegionTab[] = [
  { id: 'all', label: 'ทุกภูมิภาค' },
  { id: 'bangkok_central', label: 'กทม. / ส่วนกลาง' },
  { id: 'central', label: 'ภาคกลาง' },
  { id: 'north', label: 'ภาคเหนือ' },
  { id: 'northeast', label: 'ภาคอีสาน' },
  { id: 'east', label: 'ภาคตะวันออก' },
  { id: 'west', label: 'ภาคตะวันตก' },
  { id: 'south', label: 'ภาคใต้' },
];

const REGION_LABEL_MAP: Record<Exclude<OfficeRegionId, 'all'>, string> = {
  bangkok_central: 'กทม. / ส่วนกลาง',
  central: 'ภาคกลาง',
  north: 'ภาคเหนือ',
  northeast: 'ภาคตะวันออกเฉียงเหนือ',
  east: 'ภาคตะวันออก',
  west: 'ภาคตะวันตก',
  south: 'ภาคใต้',
};

const RAW_OFFICES_BY_REGION: Record<Exclude<OfficeRegionId, 'all'>, string[]> = {
  // 12 แห่ง (ส่วนกลาง 2 แห่ง + สจก. พื้นที่ 1-10)
  bangkok_central: [
    'สำนักบริหารแรงงานต่างด้าว (ส่วนกลาง)',
    'กองทะเบียนจัดหางานกลางและคุ้มครองคนหางาน',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 1',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 2',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 3',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 4',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 5',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 6',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 7',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 8',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 9',
    'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 10',
  ],
  // 21 จังหวัด
  central: [
    'สำนักงานจัดหางานจังหวัดกำแพงเพชร',
    'สำนักงานจัดหางานจังหวัดชัยนาท',
    'สำนักงานจัดหางานจังหวัดนครนายก',
    'สำนักงานจัดหางานจังหวัดนครปฐม',
    'สำนักงานจัดหางานจังหวัดนครสวรรค์',
    'สำนักงานจัดหางานจังหวัดนนทบุรี',
    'สำนักงานจัดหางานจังหวัดปทุมธานี',
    'สำนักงานจัดหางานจังหวัดพระนครศรีอยุธยา',
    'สำนักงานจัดหางานจังหวัดพิจิตร',
    'สำนักงานจัดหางานจังหวัดพิษณุโลก',
    'สำนักงานจัดหางานจังหวัดเพชรบูรณ์',
    'สำนักงานจัดหางานจังหวัดลพบุรี',
    'สำนักงานจัดหางานจังหวัดสมุทรปราการ',
    'สำนักงานจัดหางานจังหวัดสมุทรสงคราม',
    'สำนักงานจัดหางานจังหวัดสมุทรสาคร',
    'สำนักงานจัดหางานจังหวัดสิงห์บุรี',
    'สำนักงานจัดหางานจังหวัดสุโขทัย',
    'สำนักงานจัดหางานจังหวัดสุพรรณบุรี',
    'สำนักงานจัดหางานจังหวัดสระบุรี',
    'สำนักงานจัดหางานจังหวัดอ่างทอง',
    'สำนักงานจัดหางานจังหวัดอุทัยธานี',
  ],
  // 9 จังหวัด
  north: [
    'สำนักงานจัดหางานจังหวัดเชียงราย',
    'สำนักงานจัดหางานจังหวัดเชียงใหม่',
    'สำนักงานจัดหางานจังหวัดน่าน',
    'สำนักงานจัดหางานจังหวัดพะเยา',
    'สำนักงานจัดหางานจังหวัดแพร่',
    'สำนักงานจัดหางานจังหวัดแม่ฮ่องสอน',
    'สำนักงานจัดหางานจังหวัดลำปาง',
    'สำนักงานจัดหางานจังหวัดลำพูน',
    'สำนักงานจัดหางานจังหวัดอุตรดิตถ์',
  ],
  // 20 จังหวัด
  northeast: [
    'สำนักงานจัดหางานจังหวัดกาฬสินธุ์',
    'สำนักงานจัดหางานจังหวัดขอนแก่น',
    'สำนักงานจัดหางานจังหวัดชัยภูมิ',
    'สำนักงานจัดหางานจังหวัดนครพนม',
    'สำนักงานจัดหางานจังหวัดนครราชสีมา',
    'สำนักงานจัดหางานจังหวัดบึงกาฬ',
    'สำนักงานจัดหางานจังหวัดบุรีรัมย์',
    'สำนักงานจัดหางานจังหวัดมหาสารคาม',
    'สำนักงานจัดหางานจังหวัดมุกดาหาร',
    'สำนักงานจัดหางานจังหวัดยโสธร',
    'สำนักงานจัดหางานจังหวัดร้อยเอ็ด',
    'สำนักงานจัดหางานจังหวัดเลย',
    'สำนักงานจัดหางานจังหวัดศรีสะเกษ',
    'สำนักงานจัดหางานจังหวัดสกลนคร',
    'สำนักงานจัดหางานจังหวัดสุรินทร์',
    'สำนักงานจัดหางานจังหวัดหนองคาย',
    'สำนักงานจัดหางานจังหวัดหนองบัวลำภู',
    'สำนักงานจัดหางานจังหวัดอำนาจเจริญ',
    'สำนักงานจัดหางานจังหวัดอุดรธานี',
    'สำนักงานจัดหางานจังหวัดอุบลราชธานี',
  ],
  // 7 จังหวัด
  east: [
    'สำนักงานจัดหางานจังหวัดจันทบุรี',
    'สำนักงานจัดหางานจังหวัดฉะเชิงเทรา',
    'สำนักงานจัดหางานจังหวัดชลบุรี',
    'สำนักงานจัดหางานจังหวัดตราด',
    'สำนักงานจัดหางานจังหวัดปราจีนบุรี',
    'สำนักงานจัดหางานจังหวัดระยอง',
    'สำนักงานจัดหางานจังหวัดสระแก้ว',
  ],
  // 5 จังหวัด
  west: [
    'สำนักงานจัดหางานจังหวัดกาญจนบุรี',
    'สำนักงานจัดหางานจังหวัดตาก',
    'สำนักงานจัดหางานจังหวัดประจวบคีรีขันธ์',
    'สำนักงานจัดหางานจังหวัดเพชรบุรี',
    'สำนักงานจัดหางานจังหวัดราชบุรี',
  ],
  // 14 จังหวัด
  south: [
    'สำนักงานจัดหางานจังหวัดกระบี่',
    'สำนักงานจัดหางานจังหวัดชุมพร',
    'สำนักงานจัดหางานจังหวัดตรัง',
    'สำนักงานจัดหางานจังหวัดนครศรีธรรมราช',
    'สำนักงานจัดหางานจังหวัดนราธิวาส',
    'สำนักงานจัดหางานจังหวัดปัตตานี',
    'สำนักงานจัดหางานจังหวัดพังงา',
    'สำนักงานจัดหางานจังหวัดพัทลุง',
    'สำนักงานจัดหางานจังหวัดภูเก็ต',
    'สำนักงานจัดหางานจังหวัดยะลา',
    'สำนักงานจัดหางานจังหวัดระนอง',
    'สำนักงานจัดหางานจังหวัดสงขลา',
    'สำนักงานจัดหางานจังหวัดสตูล',
    'สำนักงานจัดหางานจังหวัดสุราษฎร์ธานี',
  ],
};

const thaiCollator = new Intl.Collator('th', { sensitivity: 'base', numeric: true });

function buildSearchAlias(name: string, regionLabel: string): string {
  const aliases: string[] = [name, regionLabel];
  if (name.includes('กรุงเทพมหานครพื้นที่')) {
    const numMatch = name.match(/พื้นที่\s*(\d+)/);
    if (numMatch) {
      aliases.push(`กทม ${numMatch[1]}`, `กทม.${numMatch[1]}`, `สจก ${numMatch[1]}`, `สจก.${numMatch[1]}`);
    }
  } else if (name.includes('สำนักบริหารแรงงานต่างด้าว')) {
    aliases.push('สบต', 'ส่วนกลาง');
  } else if (name.includes('กองทะเบียนจัดหางานกลาง')) {
    aliases.push('กทจ', 'ส่วนกลาง');
  } else {
    const shortProvince = name.replace('สำนักงานจัดหางานจังหวัด', '').trim();
    aliases.push(shortProvince, `สจจ.${shortProvince}`, `สจจ ${shortProvince}`);
  }
  return aliases.join(' ').toLowerCase();
}

export const ALL_88_EMPLOYMENT_OFFICES: EmploymentOfficeItem[] = (
  Object.keys(RAW_OFFICES_BY_REGION) as Exclude<OfficeRegionId, 'all'>[]
).flatMap((regionKey) => {
  const regionLabel = REGION_LABEL_MAP[regionKey];
  const sortedNames =
    regionKey === 'bangkok_central'
      ? RAW_OFFICES_BY_REGION[regionKey]
      : [...RAW_OFFICES_BY_REGION[regionKey]].sort((a, b) => thaiCollator.compare(a, b));
  return sortedNames.map((name) => ({
    name,
    region: regionKey,
    regionLabel,
    searchText: buildSearchAlias(name, regionLabel),
  }));
});

const CURRENT_OFFICE_STORAGE_KEY = 'doe_current_employment_office_v1';

export function getSavedCurrentOffice(): string {
  try {
    const saved = localStorage.getItem(CURRENT_OFFICE_STORAGE_KEY);
    if (saved && ALL_88_EMPLOYMENT_OFFICES.some((o) => o.name === saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return ALL_88_EMPLOYMENT_OFFICES[2]?.name || 'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 1';
}

export function saveCurrentOffice(officeName: string): void {
  try {
    localStorage.setItem(CURRENT_OFFICE_STORAGE_KEY, officeName);
  } catch {
    // ignore storage errors
  }
}

export function getOfficeRegionLabel(officeName: string): string {
  const found = ALL_88_EMPLOYMENT_OFFICES.find((o) => o.name === officeName);
  return found ? found.regionLabel : 'กทม. / ส่วนกลาง';
}

/**
 * จัดรูปแบบเลขประจำตัวแรงงาน 13 หลัก (X-XXXX-XXXXX-XX-X)
 */
export function formatWorkerId13Display(digitsOnly: string): string {
  const d = digitsOnly.replace(/\D/g, '').slice(0, 13);
  if (d.length <= 1) return d;
  if (d.length <= 5) return `${d.slice(0, 1)}-${d.slice(1)}`;
  if (d.length <= 10) return `${d.slice(0, 1)}-${d.slice(1, 5)}-${d.slice(5)}`;
  if (d.length <= 12) return `${d.slice(0, 1)}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10)}`;
  return `${d.slice(0, 1)}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d.slice(12)}`;
}

/**
 * จัดรูปแบบเบอร์โทรศัพท์ (เช่น 081-234-5678 หรือ 02-123-4567)
 */
export function formatThaiPhoneInput(raw: string): string {
  const cleaned = raw.replace(/[^\d\-+() ]/g, '').slice(0, 25);
  const digits = cleaned.replace(/\D/g, '');
  if (/^\d+$/.test(cleaned.replace(/-/g, ''))) {
    if (digits.startsWith('02') && digits.length <= 9) {
      if (digits.length <= 2) return digits;
      if (digits.length <= 5) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
      return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5, 9)}`;
    }
    if (digits.length <= 10) {
      if (digits.length <= 3) return digits;
      if (digits.length <= 6) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
      return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
    }
  }
  return cleaned;
}
