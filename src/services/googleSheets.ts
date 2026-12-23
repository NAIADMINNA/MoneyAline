import { DepositRecord, ForeignWorker } from '../types/deposit';
import { normalizeAlienCategory } from '../data/initialData';
import { 
  formatToBuddhistDate, 
  formatToBuddhistDateTime, 
  numberToThaiBahtText,
  normalizePaymentDateToIso 
} from '../utils/thaiBahtText';
import { clearExpiredToken } from './googleAuth';
import { applyRemoteOfficerPositions, normalizePositionList } from '../utils/officerPositionConfig';

export const POSITIONS_SHEET_NAME = 'Positions';
export const POSITIONS_SHEET_HEADER = 'ตำแหน่งเจ้าหน้าที่ (Position List)';

export const WORKER_STORAGE_MODE_KEY = 'doe_worker_storage_mode';

/**
 * Get whether to store foreign workers as 1 row per worker ('split') or combined in 1 row ('single')
 * Default: 'split' (แยก 1 แถวต่อแรงงาน 1 คน เพื่อไม่ให้ข้อมูลซ้อนกันในเซลล์)
 */
export function getWorkerStorageMode(): 'split' | 'single' {
  try {
    const saved = localStorage.getItem(WORKER_STORAGE_MODE_KEY);
    if (saved === 'single') return 'single';
  } catch {}
  return 'split';
}

export function setWorkerStorageMode(mode: 'split' | 'single') {
  try {
    localStorage.setItem(WORKER_STORAGE_MODE_KEY, mode);
  } catch {}
}

export const SPREADSHEET_ID = '1iHFYiENrsCO63VpYP23DBkHqxQwCCEv188v61-hCE4I';

export const SHEET_HEADERS = [
  'ลำดับที่',
  'วันที่ชำระเงิน',
  'เลขที่คำขอ',
  'เล่มที่ใบเสร็จ',
  'เลขที่ใบเสร็จ',
  'ประเภทนายจ้าง',
  'เลขประจำตัวผู้เสียภาษี/บัตรประชาชน',
  'ชื่อนายจ้าง/สถานประกอบการ',
  'เบอร์โทรศัพท์',
  'ประเภทคนต่างด้าว',
  'จำนวนแรงงาน (คน)',
  'อัตราต่อคน (บาท)',
  'จำนวนเงินรวม (บาท)',
  'จำนวนเงินตัวอักษร',
  'เลขประจำตัวคนต่างด้าว (13 หลัก)',
  'ชื่อ-นามสกุลคนต่างด้าว',
  'สัญชาติ',
  'สำนักงานจัดหางานที่รับคำขอ',
  'เจ้าหน้าที่ผู้รับเงิน',
  'ตำแหน่งเจ้าหน้าที่',
  'หมายเหตุ',
  'Timestamp',
];

/**
 * Helper to fetch with exponential backoff retry for high-concurrency requests
 */
async function fetchWithRetry(url: string, options: RequestInit, maxRetries = 3, baseDelay = 800): Promise<Response> {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      const res = await fetch(url, options);
      // Retry on HTTP 429 (Rate Limit) or 5xx (Google Server Busy)
      if (res.status === 429 || (res.status >= 500 && res.status <= 504)) {
        attempt++;
        if (attempt >= maxRetries) return res;
        const jitter = Math.floor(Math.random() * 400);
        const delay = baseDelay * Math.pow(2, attempt - 1) + jitter;
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      return res;
    } catch (err) {
      attempt++;
      if (attempt >= maxRetries) throw err;
      const delay = baseDelay * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return fetch(url, options);
}

/**
 * Escape sheet title with single quotes to support Thai, spaces, and special characters
 */
export function escapeSheetTitle(title: string): string {
  const clean = title.replace(/^'|'$/g, '');
  return `'${clean.replace(/'/g, "''")}'`;
}

/**
 * Fetch spreadsheet metadata to get the first sheet's title
 * (Avoid hardcoding 'Sheet1' per best practices)
 */
export async function getFirstSheetTitle(accessToken: string, spreadsheetId: string = SPREADSHEET_ID): Promise<string> {
  const res = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    if (res.status === 401) {
      clearExpiredToken();
      throw new Error('โทเค็นการเชื่อมต่อ Google หมดอายุ กรุณากดเชื่อมต่อ Google Sheets ใหม่อีกครั้ง');
    }
    const errorData = await res.json().catch(() => ({}));
    const rawMsg = errorData.error?.message || '';
    if (res.status === 403 || rawMsg.toLowerCase().includes('insufficient')) {
      throw new Error('สิทธิ์การเข้าถึง Google Sheets ไม่เพียงพอ กรุณากดเชื่อมต่อ Google Sheets ใหม่อีกครั้งและทำเครื่องหมายยินยอมให้สิทธิ์');
    }
    throw new Error(rawMsg || `ไม่สามารถเข้าถึง Google Sheet (${res.status})`);
  }

  const data = await res.json();
  const sheets = data.sheets || [];
  if (sheets.length === 0 || !sheets[0]?.properties?.title) {
    return 'Sheet1';
  }
  return sheets[0].properties.title;
}

/**
 * Ensure sheet has headers in row 1 if empty
 */
export async function ensureHeaders(
  accessToken: string,
  sheetTitle: string,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<number> {
  const quotedSheet = escapeSheetTitle(sheetTitle);
  // Read row 1 broadly (A1:Z1) to inspect current headers
  const range = `${quotedSheet}!A1:Z1`;
  const res = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const rawMsg = errorData.error?.message || '';
    if (res.status === 403 || rawMsg.toLowerCase().includes('insufficient')) {
      throw new Error('สิทธิ์การเข้าถึง Google Sheets ไม่เพียงพอ กรุณากดเชื่อมต่อ Google Sheets ใหม่อีกครั้งและทำเครื่องหมายยินยอมให้สิทธิ์');
    }
    throw new Error(rawMsg || 'ไม่สามารถตรวจสอบหัวตาราง Google Sheet ได้');
  }

  const data = await res.json();
  const values = data.values || [];
  const currentHeaders = values[0] || [];

  // Check if row 1 is empty or does NOT match the latest SHEET_HEADERS
  // (e.g. contains outdated columns like 'ช่องทางการชำระเงิน' or 'ที่ตั้งสถานที่ทำงาน' or missing 'ประเภทนายจ้าง')
  const needsHeaderUpdate = 
    currentHeaders.length === 0 ||
    currentHeaders.includes('ช่องทางการชำระเงิน') ||
    currentHeaders.includes('ที่ตั้งสถานที่ทำงาน') ||
    !currentHeaders.includes('ประเภทนายจ้าง') ||
    currentHeaders.length !== SHEET_HEADERS.length ||
    JSON.stringify(currentHeaders.slice(0, SHEET_HEADERS.length)) !== JSON.stringify(SHEET_HEADERS);

  if (needsHeaderUpdate) {
    // 1. Clear old row 1 from A1:Z1 so obsolete columns (e.g. old W, X, Y) are erased
    await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A1:Z1`)}:clear`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      }
    ).catch(() => {});

    // 2. Write exact new headers to A1:V1
    await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A1:V1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [SHEET_HEADERS],
        }),
      }
    );
  }

  // Get current row count to calculate next sequence number
  const colARange = `${quotedSheet}!A:A`;
  const colRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(colARange)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (colRes.ok) {
    const colData = await colRes.json();
    const rows = colData.values || [];
    // If rows <= 1 (only header or none), next sequence is 1
    return Math.max(1, rows.length);
  }

  return 1;
}

/**
 * Force rewrite headers in Google Sheet row 1 to match latest 22 columns
 */
export async function forceUpdateSheetHeaders(
  accessToken: string,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<string> {
  const sheetTitle = await getFirstSheetTitle(accessToken, spreadsheetId);
  const quotedSheet = escapeSheetTitle(sheetTitle);

  // Clear existing row 1 (A1:Z1)
  await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A1:Z1`)}:clear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    }
  ).catch(() => {});

  // Write current SHEET_HEADERS to A1:V1
  const res = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A1:V1`)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        values: [SHEET_HEADERS],
      }),
    }
  );

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error?.message || 'ไม่สามารถอัปเดตหัวตารางได้');
  }

  return sheetTitle;
}

/**
 * Restructure existing data in Google Sheet
 * Converts any rows with stacked multiline workers into 1 clean row per worker
 */
export async function restructureSheetDataToSingleWorkerRows(
  accessToken: string,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<{ originalRecordsCount: number; newRowsCount: number }> {
  const records = await fetchRecordsFromSheet(accessToken, spreadsheetId);
  if (records.length === 0) {
    throw new Error('ไม่พบข้อมูลใน Google Sheet ให้จัดระเบียบ');
  }

  const sheetTitle = await getFirstSheetTitle(accessToken, spreadsheetId);
  const quotedSheet = escapeSheetTitle(sheetTitle);

  // Generate expanded single-worker rows for all records
  const allRows: (string | number)[][] = [];
  records.forEach((r) => {
    const rows = formatRecordToRows(r, allRows.length + 1);
    allRows.push(...rows);
  });

  // Re-sequence column 1
  allRows.forEach((row, i) => {
    row[0] = i + 1;
  });

  // Ensure row 1 has the standard headers
  await ensureHeaders(accessToken, sheetTitle, spreadsheetId);

  // Clear existing data rows (A2:Z)
  await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A2:Z`)}:clear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    }
  ).catch(() => {});

  // Write new expanded rows into A2:V...
  const writeRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A2:V${allRows.length + 1}`)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        values: allRows,
      }),
    }
  );

  if (!writeRes.ok) {
    const errData = await writeRes.json().catch(() => ({}));
    throw new Error(errData.error?.message || 'ไม่สามารถเขียนข้อมูลที่จัดระเบียบใหม่ลง Google Sheet ได้');
  }

  return { originalRecordsCount: records.length, newRowsCount: allRows.length };
}

/**
 * Trigger restructure via Apps Script webhook
 */
export async function restructureViaAppsScript(scriptUrl: string): Promise<void> {
  await fetch(scriptUrl, {
    method: 'POST',
    mode: 'no-cors',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({ action: 'restructure' }),
  });
}

/**
 * Format a DepositRecord into row values matching the requested columns.
 * Single row format (แรงงานทุกคนรวมใน 1 แถว คั่นด้วย \n)
 */
export function formatRecordToRow(record: DepositRecord, fallbackSeq: number = 1): (string | number)[] {
  const workers = record.workers || [];
  let workerIdsStr = '-';
  let workerNamesStr = '-';
  let workerNationalitiesStr = '-';

  if (workers.length === 1) {
    workerIdsStr = workers[0].idCardNumber || '-';
    workerNamesStr = workers[0].name || '-';
    workerNationalitiesStr = workers[0].nationality || '-';
  } else if (workers.length > 1) {
    workerIdsStr = workers.map((w, idx) => `${idx + 1}. ${w.idCardNumber || '-'}`).join('\n');
    workerNamesStr = workers.map((w, idx) => `${idx + 1}. ${w.name || '-'}`).join('\n');
    workerNationalitiesStr = workers.map((w, idx) => `${idx + 1}. ${w.nationality || '-'}`).join('\n');
  }

  const employerType = 
    record.employerType === 'company' 
      ? 'นิติบุคคล' 
      : record.employerType === 'individual'
        ? 'บุคคลธรรมดา'
        : (record.companyName || record.companyId ? 'นิติบุคคล' : 'บุคคลธรรมดา');

  const buddhistPaymentDate = formatToBuddhistDate(record.paymentDate);
  const timestamp = formatToBuddhistDateTime(new Date());

  return [
    '=ROW()-1',                                          // 1. คอลัมน์แรก: สูตร =ROW()-1 รันลำดับที่อัตโนมัติบน Google Server
    buddhistPaymentDate || '',                           // 2. วันที่ชำระเงิน (พ.ศ.)
    record.requestNumber || '',                          // 3. เลขที่คำขอ
    record.receiptBook || '',                            // 4. เล่มที่ใบเสร็จ
    record.receiptNumber || '',                          // 5. เลขที่ใบเสร็จ
    employerType,                                        // 6. ประเภทนายจ้าง
    record.idCardNumber || '',                           // 7. เลขประจำตัวผู้เสียภาษี/บัตรประชาชน
    record.employerName || '',                           // 8. ชื่อนายจ้าง/สถานประกอบการ
    record.phoneNumber || '',                            // 9. เบอร์โทรศัพท์
    normalizeAlienCategory(workers[0]?.category || record.alienCategory), // 10. ประเภทคนต่างด้าว (ล็อค 3 ตัวเลือกเสมอ)
    record.alienCount || 0,                              // 11. จำนวนคน
    record.ratePerPerson || 1000,                        // 12. อัตราต่อคน (บาท)
    record.totalAmount || 0,                             // 13. จำนวนเงินรวม (บาท)
    record.thaiBahtText || '',                           // 14. จำนวนเงินตัวอักษร
    workerIdsStr,                                        // 15. เลขประจำตัวคนต่างด้าว (13 หลัก)
    workerNamesStr,                                      // 16. ชื่อ-นามสกุลคนต่างด้าว
    workerNationalitiesStr,                              // 17. สัญชาติ
    record.employmentOffice || '',                       // 18. สำนักงานจัดหางานที่รับคำขอ
    record.officerName || '',                            // 19. เจ้าหน้าที่ผู้รับเงิน
    record.officerPosition || '',                        // 20. ตำแหน่งเจ้าหน้าที่
    record.notes || '',                                  // 21. หมายเหตุ
    timestamp,                                           // 22. Timestamp
  ];
}

/**
 * Format a DepositRecord into an array of rows.
 * Always splits into 1 row per foreign worker (แยก 1 แถวต่อแรงงาน 1 คน อย่างเป็นระเบียบ)
 */
export function formatRecordToRows(
  record: DepositRecord,
  fallbackSeq: number = 1
): (string | number)[][] {
  const workers = record.workers || [];

  if (workers.length <= 1) {
    return [formatRecordToRow(record, fallbackSeq)];
  }

  const employerType = 
    record.employerType === 'company' 
      ? 'นิติบุคคล' 
      : record.employerType === 'individual'
        ? 'บุคคลธรรมดา'
        : (record.companyName || record.companyId ? 'นิติบุคคล' : 'บุคคลธรรมดา');

  const buddhistPaymentDate = formatToBuddhistDate(record.paymentDate);
  const timestamp = formatToBuddhistDateTime(new Date());
  const rate = record.ratePerPerson || 1000;

  // แยกออกเป็น 1 แถวต่อแรงงาน 1 คน
  const splitReqNumbers = (record.requestNumber || '')
    .split(/[,;\n\s]+/)
    .map(s => s.trim())
    .filter(Boolean);

  return workers.map((w, idx) => {
    const workerReqNum = w.requestNumber?.trim() || splitReqNumbers[idx] || splitReqNumbers[0] || record.requestNumber || '';
    return [
      '=ROW()-1',                                          // 1. ลำดับที่
      buddhistPaymentDate || '',                           // 2. วันที่ชำระเงิน
      workerReqNum,                                        // 3. เลขที่คำขอ (ของแรงงานคนนี้)
      record.receiptBook || '',                            // 4. เล่มที่ใบเสร็จ
      record.receiptNumber || '',                          // 5. เลขที่ใบเสร็จ
      employerType,                                        // 6. ประเภทนายจ้าง
      record.idCardNumber || '',                           // 7. เลขประจำตัวผู้เสียภาษี/บัตรประชาชน
      record.employerName || '',                           // 8. ชื่อนายจ้าง/สถานประกอบการ
      record.phoneNumber || '',                            // 9. เบอร์โทรศัพท์
      normalizeAlienCategory(w.category || record.alienCategory), // 10. ประเภทคนต่างด้าวของแรงงานคนนี้ (ล็อค 3 ตัวเลือกเสมอ)
      1,                                                   // 11. จำนวนคน (1 คนต่อแถว)
      rate,                                                // 12. อัตราต่อคน (บาท)
      rate,                                                // 13. จำนวนเงิน (1,000 บาท ต่อแถว คำนวณ SUM ได้แม่นยำ)
      'หนึ่งพันบาทถ้วน',                                    // 14. จำนวนเงินตัวอักษร
      w.idCardNumber || '-',                               // 15. เลขประจำตัวคนต่างด้าว (13 หลัก)
      w.name || '-',                                       // 16. ชื่อ-นามสกุลคนต่างด้าว
      w.nationality || '-',                                // 17. สัญชาติ
      record.employmentOffice || '',                       // 18. สำนักงานจัดหางานที่รับคำขอ
      record.officerName || '',                            // 19. เจ้าหน้าที่ผู้รับเงิน
      record.officerPosition || '',                        // 20. ตำแหน่งเจ้าหน้าที่
      record.notes ? `${record.notes} (คนลำดับที่ ${idx + 1}/${workers.length})` : `(คนลำดับที่ ${idx + 1}/${workers.length})`, // 21. หมายเหตุ
      timestamp,                                           // 22. Timestamp
    ];
  });
}

/**
 * Append a single deposit record to Google Sheets
 */
export async function appendRecordToSheet(
  accessToken: string,
  record: DepositRecord,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<{ sequenceNumber: number; sheetTitle: string }> {
  const sheetTitle = await getFirstSheetTitle(accessToken, spreadsheetId);
  const nextSeq = await ensureHeaders(accessToken, sheetTitle, spreadsheetId);

  const rowsData = formatRecordToRows(record, nextSeq);
  const quotedSheet = escapeSheetTitle(sheetTitle);

  // Use values:append without forced INSERT_ROWS so it fills the next available empty row directly
  const appendRange = `${quotedSheet}!A:V`;
  const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED`;

  const appendRes = await fetchWithRetry(appendUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      values: rowsData,
    }),
  });

  if (!appendRes.ok) {
    if (appendRes.status === 401) {
      clearExpiredToken();
      throw new Error('โทเค็นการเชื่อมต่อ Google หมดอายุ กรุณากดเชื่อมต่อ Google Sheets ใหม่อีกครั้ง');
    }
    const errorData = await appendRes.json().catch(() => ({}));
    const rawMsg = errorData.error?.message || '';
    if (appendRes.status === 403 || rawMsg.toLowerCase().includes('insufficient')) {
      throw new Error('สิทธิ์การเข้าถึง Google Sheets ไม่เพียงพอ กรุณากดเชื่อมต่อ Google Sheets ใหม่อีกครั้งและทำเครื่องหมายยินยอมให้สิทธิ์');
    }
    throw new Error(rawMsg || 'ไม่สามารถบันทึกข้อมูลลง Google Sheet ได้');
  }

  // Parse updatedRange from Google response (e.g. "'Sheet1'!A6:V6") to get exact row number
  let exactRowSeq = nextSeq;
  try {
    const appendData = await appendRes.json();
    const updatedRange = appendData.updates?.updatedRange || '';
    const match = updatedRange.match(/A(\d+)/);
    if (match && match[1]) {
      exactRowSeq = Math.max(1, parseInt(match[1], 10) - 1);
    }
  } catch (e) {
    // fallback to estimated nextSeq
  }

  return { sequenceNumber: exactRowSeq, sheetTitle };
}

/**
 * Batch append multiple deposit records to Google Sheets
 */
export async function batchAppendRecordsToSheet(
  accessToken: string,
  records: DepositRecord[],
  spreadsheetId: string = SPREADSHEET_ID
): Promise<{ count: number; sheetTitle: string }> {
  if (records.length === 0) return { count: 0, sheetTitle: '' };

  const sheetTitle = await getFirstSheetTitle(accessToken, spreadsheetId);
  let nextSeq = await ensureHeaders(accessToken, sheetTitle, spreadsheetId);

  const rows = records.flatMap((rec) => {
    return formatRecordToRows(rec, nextSeq);
  });

  const quotedSheet = escapeSheetTitle(sheetTitle);
  const appendRange = `${quotedSheet}!A:V`;
  const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED`;

  const appendRes = await fetchWithRetry(appendUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      values: rows,
    }),
  });

  if (!appendRes.ok) {
    if (appendRes.status === 401) {
      clearExpiredToken();
      throw new Error('โทเค็นการเชื่อมต่อ Google หมดอายุ กรุณากดเชื่อมต่อ Google Sheets ใหม่อีกครั้ง');
    }
    const errorData = await appendRes.json().catch(() => ({}));
    const rawMsg = errorData.error?.message || '';
    if (appendRes.status === 403 || rawMsg.toLowerCase().includes('insufficient')) {
      throw new Error('สิทธิ์การเข้าถึง Google Sheets ไม่เพียงพอ กรุณากดเชื่อมต่อ Google Sheets ใหม่อีกครั้งและทำเครื่องหมายยินยอมให้สิทธิ์');
    }
    throw new Error(rawMsg || 'ไม่สามารถบันทึกข้อมูลลง Google Sheet ได้');
  }

  return { count: records.length, sheetTitle };
}

/**
 * Clean RFC 4180 CSV parser supporting quoted commas, escaped quotes (""),
 * embedded newlines inside cells, CRLF/LF endings, and UTF-8 BOM stripping.
 */
export function parseCsvMatrix(csvText: string): string[][] {
  if (!csvText) return [];
  const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

/**
 * Strip auto-generated "(คนลำดับที่ X/Y)" suffix from notes so re-exporting CSV never duplicates it
 */
function stripAutoWorkerOrderNote(note: string): string {
  return String(note || '')
    .replace(/\s*\(คนลำดับที่\s*\d+\s*\/\s*\d+\)\s*/g, ' ')
    .trim();
}

/**
 * Transform raw Google Sheet rows into DepositRecord objects
 */
export function parseRowsToRecords(rows: any[][]): DepositRecord[] {
  // Filter out empty rows, null rows, and strictly EXCLUDE the header row
  const validRows = rows.filter((row: any[]) => {
    if (!row || !Array.isArray(row) || row.length === 0) return false;

    // Detect and discard table header row (แถวแรกที่เป็นหัวตาราง ไม่นับเป็นข้อมูล)
    const c0 = String(row[0] || '').replace(/^\uFEFF/, '').trim();
    const c1 = String(row[1] || '').trim();
    const c2 = String(row[2] || '').trim();
    const c3 = String(row[3] || '').trim();
    const c5 = String(row[5] || '').trim();
    const c7 = String(row[7] || '').trim();
    const c17 = String(row[17] || '').trim();

    if (
      c0 === 'ลำดับที่' ||
      c1.includes('วันที่ชำระเงิน') ||
      c2.includes('เลขที่คำขอ') ||
      c3.includes('เล่มที่ใบเสร็จ') ||
      c5.includes('ประเภทนายจ้าง') ||
      c5.includes('ประเภทผู้ยื่น') ||
      c7.includes('ชื่อนายจ้าง') ||
      c17.includes('สำนักงานจัดหางานที่รับคำขอ')
    ) {
      return false; // Skip header row!
    }

    return row.some((cell: any, idx: number) => {
      if (idx === 0) return false; // ignore sequential row number formula/value
      return cell !== undefined && cell !== null && String(cell).trim() !== '' && String(cell).trim() !== '-';
    });
  });

  // Group rows belonging to the same transaction (e.g. 1 employer with multiple workers on same receipt)
  // Always include employmentOffice & paymentDate in the key to prevent cross-office collisions!
  const groupedMap = new Map<
    string,
    { baseRow: any[]; workers: ForeignWorker[]; totalAmount: number; count: number; cleanNote: string }
  >();

  validRows.forEach((row: any[], rowIndex: number) => {
    const reqNum = String(row[2] || '').trim();
    const recBook = String(row[3] || '').trim();
    const recNum = String(row[4] || '').trim();
    const employerId = String(row[6] || '').trim();
    const officeKey = String(row[17] || '').trim();
    const dateKey = String(row[1] || '').trim();

    // Grouping key includes employmentOffice and paymentDate so rows from different offices/dates never collide
    const groupKey = (reqNum || recNum)
      ? `${reqNum}_${recBook}_${recNum}_${employerId}_${officeKey}_${dateKey}`
      : `row_${rowIndex}`;

    const ids = String(row[14] || '')
      .split('\n')
      .map((s: string) => s.replace(/^\d+\.\s*/, '').trim())
      .filter((s: string) => s !== '' && s !== '-');
    const names = String(row[15] || '')
      .split('\n')
      .map((s: string) => s.replace(/^\d+\.\s*/, '').trim())
      .filter((s: string) => s !== '' && s !== '-');
    const nats = String(row[16] || '')
      .split('\n')
      .map((s: string) => s.replace(/^\d+\.\s*/, '').trim())
      .filter((s: string) => s !== '' && s !== '-');

    const countInRow = parseInt(String(row[10] || '').replace(/\D/g, ''), 10) || Math.max(names.length, ids.length, 1);
    const normalizedRowCategory = normalizeAlienCategory(row[9]);
    const targetWorkerEntries = Math.max(names.length, ids.length, countInRow, 1);
    const currentWorkers: ForeignWorker[] = [];
    for (let i = 0; i < targetWorkerEntries; i++) {
      currentWorkers.push({
        id: `w-sheet-${rowIndex}-${i}`,
        idCardNumber: ids[i] || '-',
        name: names[i] || '-',
        nationality: nats[i] || nats[0] || 'เมียนมา (Myanmar)',
        category: normalizedRowCategory,
        requestNumber: reqNum || undefined,
      });
    }

    const rawAmt = String(row[12] || '').replace(/,/g, '').trim();
    const parsedAmt = parseFloat(rawAmt);
    const rowAmount = !isNaN(parsedAmt) && parsedAmt > 0 ? parsedAmt : (countInRow * 1000);
    const cleanedRowNote = stripAutoWorkerOrderNote(String(row[20] || ''));

    if (groupedMap.has(groupKey)) {
      const existing = groupedMap.get(groupKey)!;
      existing.workers.push(...currentWorkers);
      existing.totalAmount += rowAmount;
      existing.count += countInRow;
      if (!existing.cleanNote && cleanedRowNote) {
        existing.cleanNote = cleanedRowNote;
      }
    } else {
      groupedMap.set(groupKey, {
        baseRow: row,
        workers: currentWorkers,
        totalAmount: rowAmount,
        count: countInRow,
        cleanNote: cleanedRowNote,
      });
    }
  });

  const records: DepositRecord[] = [];
  let index = 0;
  groupedMap.forEach((item) => {
    const row = item.baseRow;
    const finalCount = Math.max(item.workers.length, item.count, 1);
    const finalAmount = item.totalAmount > 0 ? item.totalAmount : (finalCount * 1000);

    records.push({
      id: `sheet-rec-${index}-${row[2] || Date.now()}`,
      paymentDate: normalizePaymentDateToIso(row[1]) || String(row[1] || '').trim(),
      requestNumber: String(row[2] || '').trim(),
      receiptBook: String(row[3] || '').trim(),
      receiptNumber: String(row[4] || '').trim(),
      employerType: String(row[5] || '').trim() === 'นิติบุคคล' ? 'company' : 'individual',
      idCardNumber: String(row[6] || '').trim(),
      employerName: String(row[7] || '').trim(),
      phoneNumber: String(row[8] || '').trim(),
      alienCategory: normalizeAlienCategory(item.workers[0]?.category || row[9]),
      alienCount: finalCount,
      ratePerPerson: parseInt(String(row[11] || '').replace(/\D/g, ''), 10) || 1000,
      totalAmount: finalAmount,
      thaiBahtText: item.workers.length > 1 ? numberToThaiBahtText(finalAmount) : (String(row[13] || '').trim() || numberToThaiBahtText(finalAmount)),
      workers: item.workers,
      employmentOffice: String(row[17] || '').trim(),
      officerName: String(row[18] || '').trim(),
      officerPosition: String(row[19] || '').trim(),
      notes: item.cleanNote,
      createdAt: String(row[21] || '').trim() || new Date().toISOString(),
      syncedToSheet: true,
    });
    index++;
  });

  return records;
}

/**
 * Fetch all records from Google Sheet to sync live data across multiple officers/devices
 * Supports OAuth access token, Direct Public CSV Export (lossless & 0 login), GVIZ JSON, and Apps Script fallback
 */
export async function fetchRecordsFromSheet(
  accessToken?: string | null,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<DepositRecord[]> {
  // Method 1: Google Sheets API v4 with OAuth token
  if (accessToken) {
    try {
      const sheetTitle = await getFirstSheetTitle(accessToken, spreadsheetId);
      const quotedSheet = escapeSheetTitle(sheetTitle);
      const range = `${quotedSheet}!A2:V`; // Skip header row
      const res = await fetchWithRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );

      if (res.ok) {
        const data = await res.json();
        return parseRowsToRecords(data.values || []);
      }
      if (res.status === 401) {
        clearExpiredToken();
      }
    } catch (e: any) {
      if (e?.message?.includes('หมดอายุ') || String(e).includes('401')) {
        clearExpiredToken();
      }
      console.warn('OAuth fetch failed, trying fallbacks...', e);
    }
  }

  // Method 2: Direct Public CSV Export (Zero Login, ZERO Apps Script quota, AND ZERO dropped mixed-type cells!)
  // ใช้เป็นช่องทางอ่านหลักเพราะ gviz JSON มักตัดเซลล์ที่เป็นตัวอักษรในคอลัมน์ตัวเลข (เลขคำขอ/เล่มที่/เลขที่ใบเสร็จ) ทิ้งเป็น null
  try {
    const cacheBuster = Date.now();
    const csvRes = await fetch(
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=0&_t=${cacheBuster}`,
      { mode: 'cors', redirect: 'follow', cache: 'no-store' }
    );
    if (csvRes.ok) {
      const csvText = await csvRes.text();
      const trimmed = csvText.trimStart();
      if (trimmed && !trimmed.startsWith('<!DOCTYPE') && !trimmed.startsWith('<html')) {
        const matrix = parseCsvMatrix(csvText);
        if (matrix.length > 0) {
          return parseRowsToRecords(matrix);
        }
      }
    }
  } catch {
    // fallback to gviz JSON below
  }

  // Method 3: Google Visualization API JSON (Fallback if CSV export is blocked)
  try {
    const cacheBuster = Math.floor(Date.now() / 5000);
    const gvizRes = await fetch(
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:json&_t=${cacheBuster}`
    );
    if (gvizRes.ok) {
      const text = await gvizRes.text();
      if (text.includes('google.visualization.Query.setResponse')) {
        const match = text.match(/google\.visualization\.Query\.setResponse\(([\s\S]*)\);?/);
        if (match) {
          const parsed = JSON.parse(match[1]);
          if (parsed.table && Array.isArray(parsed.table.rows)) {
            const rows = parsed.table.rows.map((r: any) =>
              (r.c || []).map((cell: any) => {
                if (!cell) return '';
                if (cell.f !== undefined && cell.f !== null) return cell.f;
                return cell.v !== undefined && cell.v !== null ? cell.v : '';
              })
            );
            return parseRowsToRecords(rows);
          }
        }
      }
    }
  } catch (e) {
    // fallback to Apps Script doGet below
  }

  // Method 4: Google Apps Script Webhook (Fallback only when CSV & gviz & OAuth are unavailable)
  const webhookUrl = getAppsScriptUrl();
  if (webhookUrl) {
    try {
      const scriptRes = await fetch(webhookUrl);
      if (scriptRes.ok) {
        const json = await scriptRes.json().catch(() => null);
        if (json && json.status === 'success') {
          if (Array.isArray(json.positions) && json.positions.length > 0) {
            applyRemoteOfficerPositions(json.positions);
          }
          if (Array.isArray(json.values)) {
            return parseRowsToRecords(json.values);
          }
        }
      }
    } catch (e) {
      // ignore
    }
  }

  return [];
}

/**
 * Built-in Google Apps Script Web App Webhook URL (v2.2-batch)
 * (Allows ANY user to record multi-worker batches atomically to Google Sheets with 0 logins needed)
 */
export const BUILT_IN_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycby3Hd_ZvdVo5QnWEhHoIDDHH-5XftFrGSCvysh5BhuBF8v2DMexU8woDIq9U2vsXfNtrA/exec';

const LEGACY_APPS_SCRIPT_URLS = new Set<string>([
  'https://script.google.com/macros/s/AKfycbwRvIhWmhXs3bjiy6-7l7mp1B--Nj8CeDyTS5HeorL11KGLBJG4XpxIK4uG4_Wr_QAemg/exec',
]);

export const APPS_SCRIPT_STORAGE_KEY = 'foreign_worker_apps_script_url';

export const getAppsScriptUrl = (): string | null => {
  try {
    const custom = localStorage.getItem(APPS_SCRIPT_STORAGE_KEY)?.trim();
    if (custom) {
      if (LEGACY_APPS_SCRIPT_URLS.has(custom)) {
        localStorage.removeItem(APPS_SCRIPT_STORAGE_KEY);
        return BUILT_IN_APPS_SCRIPT_URL;
      }
      return custom;
    }
  } catch (e) {
    // ignore
  }
  return BUILT_IN_APPS_SCRIPT_URL;
};

export const setAppsScriptUrl = (url: string | null) => {
  try {
    if (url && url.trim()) {
      localStorage.setItem(APPS_SCRIPT_STORAGE_KEY, url.trim());
    } else {
      localStorage.removeItem(APPS_SCRIPT_STORAGE_KEY);
    }
  } catch (e) {
    console.error('Error saving apps script url', e);
  }
};

// Track per-worker row write progress in localStorage so interrupted multi-worker saves
// resume cleanly from the exact unsent worker without EVER losing or duplicating rows.
const BATCH_PROGRESS_STORAGE_KEY = 'doe_batch_written_rows_v1';

function loadBatchProgressMap(): Record<string, { written: number[]; updatedAt: number }> {
  try {
    const raw = localStorage.getItem(BATCH_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveBatchProgressMap(map: Record<string, { written: number[]; updatedAt: number }>): void {
  try {
    // Keep only the 150 most recent entries to keep storage tiny
    const entries = Object.entries(map)
      .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0))
      .slice(0, 150);
    localStorage.setItem(BATCH_PROGRESS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

function getSavedBatchWrittenIndices(batchId: string): number[] {
  const map = loadBatchProgressMap();
  const entry = map[batchId];
  return Array.isArray(entry?.written) ? entry.written : [];
}

function recordBatchWrittenIndices(batchId: string, indices: number[], totalRows: number): void {
  const map = loadBatchProgressMap();
  const existing = new Set<number>(Array.isArray(map[batchId]?.written) ? map[batchId].written : []);
  indices.forEach((idx) => existing.add(idx));

  if (existing.size >= totalRows) {
    delete map[batchId];
  } else {
    map[batchId] = { written: Array.from(existing).sort((a, b) => a - b), updatedAt: Date.now() };
  }
  saveBatchProgressMap(map);
}

interface AppsScriptPostJson {
  status?: string;
  result?: string;
  count?: number;
  duplicateSkipped?: boolean;
  version?: string;
  message?: string;
}

async function postJsonToAppsScript(
  scriptUrl: string,
  payload: Record<string, unknown>,
  maxRetries = 4
): Promise<AppsScriptPostJson> {
  let lastErrorMessage = 'เซิร์ฟเวอร์ Google Sheet กำลังติดคิวหนาแน่น';

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 28000);

    try {
      const res = await fetch(scriptUrl, {
        method: 'POST',
        mode: 'cors',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const text = await res.text();
        let json: AppsScriptPostJson | null = null;
        try {
          json = JSON.parse(text);
        } catch {
          lastErrorMessage = 'Google Apps Script ตอบกลับผิดรูปแบบ (อาจกำลังโหลดสูง)';
        }

        const isOk = Boolean(json && (json.status === 'success' || json.result === 'success'));
        if (isOk && json) {
          return json;
        }
        if (json && json.message) {
          lastErrorMessage = String(json.message);
        }
      } else if (res.status === 429 || res.status >= 500) {
        lastErrorMessage = `เซิร์ฟเวอร์ Google หนาแน่น (HTTP ${res.status})`;
      } else {
        lastErrorMessage = `ส่งข้อมูลไม่สำเร็จ (HTTP ${res.status})`;
      }
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err?.name === 'AbortError') {
        lastErrorMessage = 'หมดเวลารอตอบกลับจาก Google Sheet (Timeout)';
      } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
        lastErrorMessage = 'อุปกรณ์ไม่ได้เชื่อมต่ออินเทอร์เน็ต';
        break;
      } else {
        lastErrorMessage = err?.message || 'เชื่อมต่อ Google Apps Script ไม่สำเร็จ';
      }
    }

    if (attempt < maxRetries) {
      const jitter = Math.floor(Math.random() * 900);
      const delay = 900 * Math.pow(2, attempt - 1) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw new Error(lastErrorMessage);
}

// Prevent concurrent duplicate uploads of the exact same batchId (e.g. if 15s auto-retry triggers while a 14-worker upload is still in flight)
const activeBatchUploads = new Map<
  string,
  Promise<{ status: string; writtenRows: number; duplicateSkipped?: boolean }>
>();

/**
 * Append record using Google Apps Script Webhook (100% Verified Multi-Worker Mode)
 * - Compatible with BOTH v2-batch Apps Script (atomic 1-request write) AND v1-legacy Apps Script (single-row write).
 * - NEVER falsely assumes all workers were written when a legacy v1 script omits `json.count`!
 *   If legacy v1 is detected (only row 1 written), immediately sends workers 2..N individually and verifies every row.
 * - Tracks per-worker write progress per batchId and prevents concurrent overlapping uploads of the same batchId.
 */
export async function appendRecordViaAppsScript(
  scriptUrl: string,
  record: DepositRecord,
  maxRetries = 4
): Promise<{ status: string; writtenRows: number; duplicateSkipped?: boolean }> {
  const rowsData = formatRecordToRows(record, 1);
  if (rowsData.length === 0) {
    return { status: 'success', writtenRows: 0 };
  }

  const batchId = String(record.id || `${record.requestNumber}_${record.receiptNumber}_${record.createdAt}`);
  const existingFlight = activeBatchUploads.get(batchId);
  if (existingFlight) {
    return existingFlight;
  }

  const runUpload = (async (): Promise<{ status: string; writtenRows: number; duplicateSkipped?: boolean }> => {
    const writtenSet = new Set<number>(getSavedBatchWrittenIndices(batchId));
    const remainingIndices = rowsData.map((_, idx) => idx).filter((idx) => !writtenSet.has(idx));

    if (remainingIndices.length === 0) {
      return { status: 'success', writtenRows: rowsData.length, duplicateSkipped: true };
    }

    // Case A: Only 1 row remaining to send
    if (remainingIndices.length === 1) {
      const idx = remainingIndices[0];
      const row = rowsData[idx];
      const json = await postJsonToAppsScript(
        scriptUrl,
        {
          action: 'append_row',
          batchId: rowsData.length === 1 ? batchId : `${batchId}_r${idx}`,
          expectedRows: 1,
          rows: [row],
          row,
          totalWorkers: 1,
        },
        maxRetries
      );
      recordBatchWrittenIndices(batchId, [idx], rowsData.length);
      return {
        status: 'success',
        writtenRows: rowsData.length,
        duplicateSkipped: Boolean(json.duplicateSkipped),
      };
    }

    // Case B: Multiple workers remaining (2+ workers under same employer)
    const remainingRows = remainingIndices.map((idx) => rowsData[idx]);
    const attemptBatchId =
      writtenSet.size === 0 ? batchId : `${batchId}_rem_${remainingIndices[0]}_${remainingIndices.length}`;

    const firstResp = await postJsonToAppsScript(
      scriptUrl,
      {
        action: 'append_rows_batch',
        batchId: attemptBatchId,
        expectedRows: remainingRows.length,
        rows: remainingRows,
        row: remainingRows[0],
        totalWorkers: remainingRows.length,
      },
      maxRetries
    );

    // STRICT VERIFICATION:
    // Only treat the batch as completely written if Apps Script explicitly confirmed `count >= remainingRows.length`
    // (or explicitly flagged `duplicateSkipped: true` from v2 CacheService).
    const reportedCount = typeof firstResp.count === 'number' ? firstResp.count : null;
    if (
      (reportedCount !== null && reportedCount >= remainingRows.length) ||
      firstResp.duplicateSkipped === true
    ) {
      recordBatchWrittenIndices(batchId, remainingIndices, rowsData.length);
      return {
        status: 'success',
        writtenRows: rowsData.length,
        duplicateSkipped: Boolean(firstResp.duplicateSkipped),
      };
    }

    // Legacy v1 Apps Script detected (omitted `count` and wrote only `data.row` = remainingRows[0]),
    // OR partial batch write: persist confirmed rows immediately and send all remaining workers one-by-one!
    const confirmedInFirstCall =
      reportedCount !== null ? Math.max(0, Math.min(reportedCount, remainingRows.length)) : 1;

    if (confirmedInFirstCall > 0) {
      const confirmedIndices = remainingIndices.slice(0, confirmedInFirstCall);
      confirmedIndices.forEach((idx) => writtenSet.add(idx));
      recordBatchWrittenIndices(batchId, confirmedIndices, rowsData.length);
    }

    const stillToSend = remainingIndices.slice(confirmedInFirstCall);
    for (let i = 0; i < stillToSend.length; i++) {
      const idx = stillToSend[i];
      const row = rowsData[idx];

      // Gentle pacing between individual rows to avoid Apps Script lock contention
      await new Promise((resolve) => setTimeout(resolve, 180));

      try {
        await postJsonToAppsScript(
          scriptUrl,
          {
            action: 'append_row',
            batchId: `${batchId}_r${idx}`,
            expectedRows: 1,
            rows: [row],
            row,
            totalWorkers: 1,
          },
          maxRetries
        );
        writtenSet.add(idx);
        recordBatchWrittenIndices(batchId, [idx], rowsData.length);
      } catch (err: any) {
        const done = writtenSet.size;
        const missing = rowsData.length - done;
        throw new Error(
          `บันทึกแรงงานแล้ว ${done}/${rowsData.length} คน (ค้างอีก ${missing} คน — ${err?.message || 'ระบบจะส่งส่วนที่เหลือให้อัตโนมัติ'})`
        );
      }
    }

    return {
      status: 'success',
      writtenRows: rowsData.length,
      duplicateSkipped: false,
    };
  })();

  activeBatchUploads.set(batchId, runUpload);
  try {
    return await runUpload;
  } finally {
    activeBatchUploads.delete(batchId);
  }
}

/**
 * Batch append multiple records via Google Apps Script Webhook (Verified Sequential Queue)
 */
export async function batchAppendViaAppsScript(
  scriptUrl: string,
  records: DepositRecord[]
): Promise<number> {
  let count = 0;
  let lastErr: Error | null = null;
  for (let i = 0; i < records.length; i++) {
    try {
      await appendRecordViaAppsScript(scriptUrl, records[i], 3);
      count++;
    } catch (err: any) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
    if (i < records.length - 1) {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  if (count === 0 && lastErr) {
    throw lastErr;
  }
  return count;
}

/**
 * ตรวจสอบว่าแท็บ "Positions" มีอยู่บน Google Sheet หรือไม่ หากยังไม่มีจะสร้างให้อัตโนมัติ (OAuth)
 */
async function ensurePositionsSheetExists(
  accessToken: string,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<boolean> {
  const metaRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!metaRes.ok) return false;
  const meta = await metaRes.json();
  const sheets: Array<{ properties?: { title?: string } }> = meta.sheets || [];
  const exists = sheets.some((s) => s.properties?.title === POSITIONS_SHEET_NAME);
  if (exists) return true;

  const createRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: POSITIONS_SHEET_NAME,
              },
            },
          },
        ],
      }),
    }
  );
  return createRes.ok;
}

/**
 * บันทึกรายการตำแหน่งเจ้าหน้าที่ทั้งหมดลงแท็บ "Positions" บน Google Sheet
 * รองรับทั้งผ่าน Google OAuth API และ Apps Script Webhook เพื่อให้ทุกเครื่องซิงค์ตรงกัน
 */
export async function syncOfficerPositionsToSheet(
  positions: string[],
  accessToken?: string | null,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<{ synced: boolean; method: 'oauth' | 'webhook' | 'both' | 'none'; error?: string }> {
  const cleaned = normalizePositionList(positions);
  let oauthOk = false;
  let webhookOk = false;
  let lastError: string | undefined;

  // 1. บันทึกผ่าน Google Sheets API v4 (กรณีแอดมินเชื่อมต่อ Google OAuth ไว้)
  if (accessToken) {
    try {
      const sheetReady = await ensurePositionsSheetExists(accessToken, spreadsheetId);
      if (sheetReady) {
        const quotedSheet = escapeSheetTitle(POSITIONS_SHEET_NAME);
        // ล้างคอลัมน์ A เดิมก่อนเพื่อไม่ให้รายการเก่าที่ถูกลบค้างอยู่
        await fetchWithRetry(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A:A`)}:clear`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
          }
        );

        const rows = [[POSITIONS_SHEET_HEADER], ...cleaned.map((p) => [p])];
        const updateRes = await fetchWithRetry(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A1:A${rows.length}`)}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ values: rows }),
          }
        );

        if (updateRes.ok) {
          oauthOk = true;
        } else {
          const errData = await updateRes.json().catch(() => ({}));
          lastError = errData.error?.message || `HTTP ${updateRes.status}`;
        }
      }
    } catch (e: any) {
      lastError = e?.message || 'OAuth sync failed';
    }
  }

  // 2. บันทึกผ่าน Google Apps Script Webhook (ไม่ต้องล็อกอิน)
  const webhookUrl = getAppsScriptUrl();
  if (webhookUrl) {
    try {
      await fetch(webhookUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify({
          action: 'save_positions',
          positions: cleaned,
        }),
      });
      webhookOk = true;
    } catch (e: any) {
      lastError = e?.message || 'Webhook sync failed';
    }
  }

  if (oauthOk && webhookOk) return { synced: true, method: 'both' };
  if (oauthOk) return { synced: true, method: 'oauth' };
  if (webhookOk) return { synced: true, method: 'webhook' };
  return { synced: false, method: 'none', error: lastError };
}

/**
 * ดึงรายการตำแหน่งเจ้าหน้าที่ล่าสุดจากแท็บ "Positions" บน Google Sheet
 * รองรับทั้ง OAuth, Apps Script Webhook และ Public Google Visualization API (0 Login)
 */
export async function fetchOfficerPositionsFromSheet(
  accessToken?: string | null,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<string[] | null> {
  // Method 1: Google Sheets API v4 (OAuth)
  if (accessToken) {
    try {
      const quotedSheet = escapeSheetTitle(POSITIONS_SHEET_NAME);
      const res = await fetchWithRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A1:A`)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (res.ok) {
        const data = await res.json();
        const rows: any[][] = data.values || [];
        if (rows.length > 0) {
          const firstCell = String(rows[0]?.[0] || '').trim();
          const dataRows = firstCell.includes('ตำแหน่ง') || firstCell.toLowerCase().includes('position')
            ? rows.slice(1)
            : rows;
          const list = normalizePositionList(dataRows.map((r) => String(r?.[0] || '').trim()));
          if (list.length > 0) return list;
        }
      }
    } catch {
      // try next fallback
    }
  }

  // Method 2: Google Apps Script Webhook
  const webhookUrl = getAppsScriptUrl();
  if (webhookUrl) {
    try {
      const separator = webhookUrl.includes('?') ? '&' : '?';
      const scriptRes = await fetch(`${webhookUrl}${separator}action=get_positions`);
      if (scriptRes.ok) {
        const json = await scriptRes.json().catch(() => null);
        if (json && json.status === 'success' && Array.isArray(json.positions) && json.positions.length > 0) {
          return normalizePositionList(json.positions);
        }
      }
    } catch {
      // try next fallback
    }
  }

  // Method 3: Public Google Visualization API (Zero Login)
  // ตรวจสอบหัวตารางอย่างเข้มงวด เพื่อป้องกันกรณีแท็บ Positions ยังไม่ถูกสร้างแล้ว gviz ส่งแท็บหลักกลับมาแทน
  try {
    const gvizRes = await fetch(
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(POSITIONS_SHEET_NAME)}`
    );
    if (gvizRes.ok) {
      const text = await gvizRes.text();
      if (text.includes('google.visualization.Query.setResponse')) {
        const match = text.match(/google\.visualization\.Query\.setResponse\(([\s\S]*)\);?/);
        if (match) {
          const parsed = JSON.parse(match[1]);
          const cols: any[] = parsed?.table?.cols || [];
          const rows: any[] = parsed?.table?.rows || [];
          // แท็บ Positions ต้องมีเพียง 1-2 คอลัมน์ และหัวคอลัมน์แรกต้องระบุว่าเป็น "ตำแหน่งเจ้าหน้าที่" หรือ "Position"
          const col0Label = String(cols[0]?.label || '').trim();
          const firstRowCell0 = String(rows[0]?.c?.[0]?.v || rows[0]?.c?.[0]?.f || '').trim();
          const isValidPositionsTab =
            cols.length <= 2 &&
            (col0Label.includes('ตำแหน่ง') ||
              col0Label.toLowerCase().includes('position') ||
              firstRowCell0.includes('ตำแหน่งเจ้าหน้าที่') ||
              firstRowCell0.toLowerCase().includes('position list'));

          if (isValidPositionsTab && rows.length > 0) {
            const rawValues = rows.map((r: any) => {
              const cell = r?.c?.[0];
              if (!cell) return '';
              return String(cell.f ?? cell.v ?? '').trim();
            });
            const filteredValues = rawValues.filter(
              (v) => v && !v.includes('ตำแหน่งเจ้าหน้าที่') && !v.toLowerCase().includes('position list')
            );
            const cleaned = normalizePositionList(filteredValues);
            if (cleaned.length > 0) return cleaned;
          }
        }
      }
    }
  } catch {
    // ignore
  }

  return null;
}

export const CORRECTIONS_SHEET_NAME = 'แจ้งแก้ไขข้อมูล';

export const CORRECTIONS_SHEET_HEADERS = [
  'ลำดับ',
  'วัน-เวลาที่แจ้ง',
  'รหัสเรื่อง',
  'สำนักงานจัดหางาน',
  'ภูมิภาค',
  'เลขประจำตัวแรงงาน (13 หลัก)',
  'รายละเอียดที่ต้องการแก้ไข',
  'ชื่อผู้แจ้ง',
  'เบอร์โทรศัพท์ผู้แจ้ง',
  'สถานะ',
  'หมายเหตุแอดมิน',
  'วัน-เวลาที่อัปเดตสถานะ',
];

export interface CorrectionAppsScriptPayload {
  requestId: string;
  employmentOffice: string;
  region: string;
  workerId13: string;
  workerName?: string;
  details: string;
  reporterName: string;
  reporterPhone: string;
  status?: 'pending' | 'resolved';
  adminNote?: string;
}

export interface CorrectionAppsScriptResult {
  ok: boolean;
  sheetSaved: boolean;
  duplicateSkipped?: boolean;
  message?: string;
}

export interface AppsScriptHealthResult {
  ok: boolean;
  supportsCorrections: boolean;
  version: string;
  message: string;
}

/**
 * ตรวจสอบว่า Webhook URL ที่ใช้งานอยู่ได้ Deploy โค้ด Apps Script v2.2 จริงแล้วหรือยัง
 */
export async function checkAppsScriptHealth(scriptUrl: string): Promise<AppsScriptHealthResult> {
  if (!scriptUrl || !scriptUrl.trim()) {
    return {
      ok: false,
      supportsCorrections: false,
      version: 'none',
      message: 'ยังไม่ได้ระบุ Webhook URL',
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 14000);
  try {
    const separator = scriptUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${scriptUrl.trim()}${separator}action=ping`, {
      method: 'GET',
      mode: 'cors',
      redirect: 'follow',
      signal: controller.signal,
    });

    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    if (json && json.status === 'success' && (json.supportsCorrections || String(json.version || '').includes('v2.2'))) {
      return {
        ok: true,
        supportsCorrections: true,
        version: String(json.version || 'v2.2-batch'),
        message: 'เชื่อมต่อ Apps Script v2.2 สำเร็จ พร้อมสร้างและบันทึกแท็บ "แจ้งแก้ไขข้อมูล" อัตโนมัติแล้ว',
      };
    }

    if (text.includes('doGet') || text.includes('<!DOCTYPE html>')) {
      return {
        ok: false,
        supportsCorrections: false,
        version: 'v1-old',
        message:
          'URL นี้ยังรันโค้ดเวอร์ชันเก่าอยู่! กรุณาไปที่ Apps Script > ทำให้ใช้งานได้ (Deploy) > จัดการการทำให้ใช้งานได้ > รูปดินสอ > ช่องเวอร์ชันเลือก "เวอร์ชันใหม่" แล้วกด Deploy (หรือหากกดสร้าง Deployment ใหม่ ให้นำ URL ใหม่มาวางในช่องด้านบนแล้วกดบันทึก)',
      };
    }

    return {
      ok: false,
      supportsCorrections: false,
      version: String(json?.version || 'old'),
      message:
        'Webhook ตอบกลับได้แต่ยังเป็นเวอร์ชันเก่า (ยังไม่รองรับแท็บ "แจ้งแก้ไขข้อมูล") กรุณาวางโค้ด v2.2 แล้วกด Deploy > จัดการการทำให้ใช้งานได้ > เลือก "เวอร์ชันใหม่"',
    };
  } catch (err: any) {
    return {
      ok: false,
      supportsCorrections: false,
      version: 'error',
      message: `เชื่อมต่อ Webhook ไม่สำเร็จ: ${err?.message || 'ตรวจสอบสิทธิ์การเข้าถึงเป็น "ทุกคน (Anyone)"'}`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * ส่งคำร้องแจ้งแก้ไขข้อมูลไปยัง Google Apps Script Webhook (v2.2)
 * เพื่อบันทึกลงแท็บ "แจ้งแก้ไขข้อมูล" ใน Google Sheet
 */
export async function submitCorrectionViaAppsScript(
  scriptUrl: string,
  payload: CorrectionAppsScriptPayload
): Promise<CorrectionAppsScriptResult> {
  if (!scriptUrl) {
    return { ok: false, sheetSaved: false, message: 'ยังไม่ได้ตั้งค่า Webhook URL' };
  }

  const cleanWorkerName = String(payload.workerName || '').trim();
  const formattedDetails =
    cleanWorkerName && !payload.details.includes(cleanWorkerName)
      ? `ชื่อแรงงาน: ${cleanWorkerName}\n${payload.details}`
      : payload.details;

  const bodyStr = JSON.stringify({
    action: 'submit_correction_request',
    requestId: payload.requestId,
    employmentOffice: payload.employmentOffice,
    region: payload.region,
    workerId13: payload.workerId13,
    workerName: cleanWorkerName,
    details: formattedDetails,
    reporterName: payload.reporterName,
    reporterPhone: payload.reporterPhone,
    status: payload.status || 'pending',
    adminNote: payload.adminNote || '',
  });

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 16000);
    try {
      const res = await fetch(scriptUrl, {
        method: 'POST',
        mode: 'cors',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: bodyStr,
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }

      if (json && json.status === 'success' && json.correctionSaved) {
        return {
          ok: true,
          sheetSaved: true,
          duplicateSkipped: Boolean(json.duplicateSkipped),
          message: json.message,
        };
      }

      return {
        ok: false,
        sheetSaved: false,
        message:
          json?.message ||
          'Webhook URL ยังรันโค้ดเวอร์ชันเก่า (ต้อง Deploy > จัดการการทำให้ใช้งานได้ > เลือก "เวอร์ชันใหม่")',
      };
    } catch (err: any) {
      if (attempt === 2) {
        return {
          ok: false,
          sheetSaved: false,
          message: err?.message || 'เชื่อมต่อ Webhook ไม่สำเร็จ',
        };
      }
      await new Promise((r) => setTimeout(r, 900));
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return { ok: false, sheetSaved: false };
}

/**
 * ตรวจสอบว่าแท็บ "แจ้งแก้ไขข้อมูล" มีอยู่ในสเปรดชีตหรือไม่ หากไม่มีจะสร้างให้อัตโนมัติ (OAuth)
 */
async function ensureCorrectionsSheetExists(
  accessToken: string,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<boolean> {
  const metaRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!metaRes.ok) {
    if (metaRes.status === 401) clearExpiredToken();
    return false;
  }
  const meta = await metaRes.json();
  const sheets: Array<{ properties?: { title?: string } }> = meta.sheets || [];
  const exists = sheets.some((s) => s.properties?.title === CORRECTIONS_SHEET_NAME);
  if (exists) return true;

  const createRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: { title: CORRECTIONS_SHEET_NAME },
            },
          },
        ],
      }),
    }
  );
  return createRes.ok;
}

/**
 * บันทึกรายการแจ้งแก้ไขลงแท็บ "แจ้งแก้ไขข้อมูล" โดยตรงผ่าน Google Sheets API v4 (กรณีเชื่อมต่อ Google OAuth)
 * - สร้างแท็บ "แจ้งแก้ไขข้อมูล" และหัวตาราง 12 คอลัมน์อัตโนมัติ
 * - ป้องกันข้อมูลซ้ำด้วยรหัสเรื่อง (requestId ในคอลัมน์ C)
 */
export async function appendCorrectionToSheetViaOAuth(
  accessToken: string,
  payload: CorrectionAppsScriptPayload,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<CorrectionAppsScriptResult> {
  if (!accessToken) {
    return { ok: false, sheetSaved: false, message: 'ยังไม่ได้เชื่อมต่อบัญชี Google Sheets' };
  }
  try {
    const ready = await ensureCorrectionsSheetExists(accessToken, spreadsheetId);
    if (!ready) {
      return { ok: false, sheetSaved: false, message: 'ไม่สามารถสร้างหรือเข้าถึงแท็บ "แจ้งแก้ไขข้อมูล" ได้' };
    }

    const quotedSheet = escapeSheetTitle(CORRECTIONS_SHEET_NAME);
    const readRes = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A1:C`)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const existingRows: any[][] = readRes.ok ? ((await readRes.json()).values || []) : [];

    // เขียนหัวตารางแถว 1 หากยังว่าง
    if (existingRows.length === 0) {
      await fetchWithRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A1:L1`)}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ values: [CORRECTIONS_SHEET_HEADERS] }),
        }
      );
    } else {
      // กันซ้ำตามรหัสเรื่องในคอลัมน์ C
      const alreadyExists = existingRows.some(
        (r, idx) => idx > 0 && String(r?.[2] || '').trim() === payload.requestId
      );
      if (alreadyExists) {
        return { ok: true, sheetSaved: true, duplicateSkipped: true };
      }
    }

    const nowStr = formatToBuddhistDateTime(new Date());
    const cleanWorkerId = String(payload.workerId13 || '').replace(/\D/g, '').slice(0, 13);
    const cleanWorkerName = String(payload.workerName || '').trim();
    const formattedDetails =
      cleanWorkerName && !payload.details.includes(cleanWorkerName)
        ? `ชื่อแรงงาน: ${cleanWorkerName}\n${payload.details}`
        : payload.details;
    const statusLabel = payload.status === 'resolved' ? 'แก้ไขแล้ว' : 'รอดำเนินการ';
    const row = [
      '=ROW()-1',
      nowStr,
      payload.requestId,
      payload.employmentOffice,
      payload.region,
      `'${cleanWorkerId}`,
      formattedDetails,
      payload.reporterName,
      `'${String(payload.reporterPhone || '').trim()}`,
      statusLabel,
      payload.adminNote || '',
      payload.status === 'resolved' ? nowStr : '',
    ];

    const appendRes = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!A:L`)}:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [row] }),
      }
    );

    if (!appendRes.ok) {
      if (appendRes.status === 401) clearExpiredToken();
      const errData = await appendRes.json().catch(() => ({}));
      return {
        ok: false,
        sheetSaved: false,
        message: errData.error?.message || `HTTP ${appendRes.status}`,
      };
    }

    return { ok: true, sheetSaved: true };
  } catch (err: any) {
    return {
      ok: false,
      sheetSaved: false,
      message: err?.message || 'บันทึกลง Google Sheet ผ่าน OAuth ไม่สำเร็จ',
    };
  }
}

export interface UpdateCorrectionSheetStatusPayload {
  requestId: string;
  status: 'pending' | 'resolved';
  adminNote?: string;
}

export interface UpdateCorrectionSheetStatusResult {
  ok: boolean;
  sheetUpdated: boolean;
  message?: string;
}

/**
 * อัปเดตสถานะในแท็บ "แจ้งแก้ไขข้อมูล" ของ Google Sheet ให้ตรงกับสถานะในกล่องแอดมิน (Apps Script v2.2+)
 */
export async function updateCorrectionStatusViaAppsScript(
  scriptUrl: string,
  payload: UpdateCorrectionSheetStatusPayload
): Promise<UpdateCorrectionSheetStatusResult> {
  if (!scriptUrl) {
    return { ok: false, sheetUpdated: false, message: 'ยังไม่ได้ตั้งค่า Webhook URL' };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(scriptUrl, {
      method: 'POST',
      mode: 'cors',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'update_correction_status',
        requestId: payload.requestId,
        status: payload.status,
        adminNote: payload.adminNote || '',
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { ok: false, sheetUpdated: false, message: `HTTP ${res.status}` };
    }

    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    if (json && json.status === 'success' && json.statusUpdated) {
      return { ok: true, sheetUpdated: true };
    }

    return {
      ok: false,
      sheetUpdated: false,
      message: json?.message || 'Apps Script ยังเป็นเวอร์ชันเดิมหรือไม่พบรหัสเรื่องในชีต',
    };
  } catch (err: any) {
    return { ok: false, sheetUpdated: false, message: err?.message || 'เชื่อมต่อ Webhook ไม่สำเร็จ' };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * อัปเดตสถานะและหมายเหตุแอดมินในแท็บ "แจ้งแก้ไขข้อมูล" ผ่าน Google Sheets API v4 (OAuth Fallback)
 */
export async function updateCorrectionStatusViaOAuth(
  accessToken: string,
  payload: UpdateCorrectionSheetStatusPayload,
  spreadsheetId: string = SPREADSHEET_ID
): Promise<UpdateCorrectionSheetStatusResult> {
  if (!accessToken) {
    return { ok: false, sheetUpdated: false };
  }
  try {
    const quotedSheet = escapeSheetTitle(CORRECTIONS_SHEET_NAME);
    const colCRes = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!C1:C`)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!colCRes.ok) {
      return { ok: false, sheetUpdated: false };
    }
    const rows: any[][] = (await colCRes.json()).values || [];
    let foundRowNumber = -1;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i]?.[0] || '').trim() === payload.requestId) {
        foundRowNumber = i + 1;
        break;
      }
    }
    if (foundRowNumber === -1) {
      return { ok: false, sheetUpdated: false, message: 'ไม่พบรหัสเรื่องในแท็บแจ้งแก้ไขข้อมูล' };
    }

    const statusLabel = payload.status === 'resolved' ? 'แก้ไขแล้ว' : 'รอดำเนินการ';
    const updTimeStr = formatToBuddhistDateTime(new Date());
    const updRes = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${quotedSheet}!J${foundRowNumber}:L${foundRowNumber}`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [[statusLabel, String(payload.adminNote || '').trim(), updTimeStr]],
        }),
      }
    );
    return { ok: updRes.ok, sheetUpdated: updRes.ok };
  } catch {
    return { ok: false, sheetUpdated: false };
  }
}

