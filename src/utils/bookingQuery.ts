import type { BookingQueryInput, BookingQueryRecord } from '../types.ts';

export const QUERY_HEADERS = [
  'QueryID',
  'SubmittedAt',
  'CustomerName',
  'Phone',
  'Email',
  'SiteAddress',
  'GeneratorModel',
  'Quantity',
  'StartDate',
  'EndDate',
  'Days',
  'Message',
];

export function calculateQueryDays(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 0;
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 0;
  return diffDays + 1;
}

export function calculateEstimatedTotal(dailyRate: number, quantity: number, days: number): number {
  if (!Number.isFinite(dailyRate) || dailyRate <= 0 || quantity <= 0 || days <= 0) return 0;
  return Math.round(dailyRate * quantity * days);
}

export function formatRupees(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function validateBookingQuery(input: BookingQueryInput): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!input.customerName.trim()) {
    errors.customerName = 'Enter your full name.';
  }
  if (!input.phone.trim() || input.phone.replace(/\D/g, '').length < 7) {
    errors.phone = 'Enter a valid phone number (at least 7 digits).';
  }
  if (!input.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }
  if (!input.siteAddress.trim() || input.siteAddress.trim().length < 6) {
    errors.siteAddress = 'Enter the delivery or site address.';
  }
  if (!input.generatorId.trim()) {
    errors.generatorId = 'Select a generator capacity.';
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 50) {
    errors.quantity = 'Enter a quantity between 1 and 50.';
  }
  if (!input.startDate) {
    errors.startDate = 'Choose a start date.';
  }
  if (!input.endDate) {
    errors.endDate = 'Choose an end date.';
  } else if (input.startDate && calculateQueryDays(input.startDate, input.endDate) === 0) {
    errors.endDate = 'End date must be on or after the start date.';
  }

  return errors;
}

export function generateNextQueryId(existingIds: string[]): string {
  let maxNum = 1000;
  for (const id of existingIds) {
    const match = id.match(/QRY-(\d+)/i);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `QRY-${maxNum + 1}`;
}

export function sanitizeSheetCell(value: string): string {
  const cleaned = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!cleaned) return '';
  if (/^[=+\-@\t]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

export function bookingQueryToSheetRow(query: BookingQueryRecord): (string | number)[] {
  return [
    sanitizeSheetCell(query.queryId),
    query.createdAt,
    sanitizeSheetCell(query.customerName),
    sanitizeSheetCell(query.phone),
    sanitizeSheetCell(query.email),
    sanitizeSheetCell(query.siteAddress),
    sanitizeSheetCell(`${query.generatorName} (${query.generatorKva} kVA)`),
    query.quantity,
    query.startDate,
    query.endDate,
    query.days,
    sanitizeSheetCell(query.message),
  ];
}

export function validateAppsScriptUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== 'script.google.com') return null;
    if (parsed.port !== '') return null;

    const normalizedPath = parsed.pathname.replace(/\/+$/, '');
    const isPersonal = /^\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/.test(normalizedPath);
    const isWorkspace = /^\/a\/macros\/[A-Za-z0-9.-]+\/s\/[A-Za-z0-9_-]{20,}\/exec$/.test(normalizedPath);
    if (!isPersonal && !isWorkspace) return null;

    return `https://script.google.com${normalizedPath}`;
  } catch {
    return null;
  }
}

export function diagnoseAppsScriptUrlError(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return 'Paste your deployed Google Apps Script Web App URL ending in /exec.';
  }
  if (trimmed.includes('docs.google.com/spreadsheets')) {
    return 'That is your Google Sheet link, not the Web App URL. In your Sheet, open Extensions → Apps Script → Deploy → New deployment → Web app, and paste the https://script.google.com/macros/s/.../exec URL.';
  }
  if (/script\.google\.com\/.*\/dev(\?|$|\/)/i.test(trimmed)) {
    return 'You pasted a test (/dev) URL. Choose Deploy → New deployment → Web app and copy the live URL ending in /exec.';
  }
  if (/script\.google\.com\/(u\/\d+\/)?home\/projects/i.test(trimmed)) {
    return 'That is the Apps Script editor link. Click Deploy → New deployment → Web app and copy the URL ending in /exec.';
  }
  return 'Enter a valid Google Apps Script Web App URL starting with https://script.google.com/macros/s/... and ending in /exec.';
}

export function isAllowedAppsScriptRedirectUrl(url: string, baseUrl?: string): boolean {
  try {
    const parsed = baseUrl ? new URL(url, baseUrl) : new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'script.google.com' ||
      parsed.hostname === 'script.googleusercontent.com'
    );
  } catch {
    return false;
  }
}

function csvEscape(value: string | number): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatQueriesCsv(queries: BookingQueryRecord[]): string {
  return [
    QUERY_HEADERS.map(csvEscape).join(','),
    ...queries.map((q) => bookingQueryToSheetRow(q).map(csvEscape).join(',')),
  ].join('\n');
}

export const SIMPLE_APPS_SCRIPT_CODE = `// Balaji Generator Rental — Booking Queries & Live Catalog Google Sheet Script
// 1. Open your Google Sheet -> Extensions -> Apps Script
// 2. Replace everything in Code.gs with this script and click Save
// 3. Click Deploy -> New deployment -> Web app
// 4. Execute as: "Me" | Who has access: "Anyone" -> Deploy -> Copy the /exec URL

const HEADERS = ${JSON.stringify(QUERY_HEADERS)};
const CATALOG_HEADERS = ['ID','Name','kVA','SizeGroup','FuelType','Phase','DailyRate','NoiseLevelDb','FuelTankLiters','BestFor','ImageUrl','Summary','PhotoData'];

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getQueriesSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Open your Google Sheet first and launch Extensions -> Apps Script.');
  let sheet = ss.getSheetByName('Queries');
  if (!sheet) {
    sheet = ss.insertSheet('Queries');
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
  }
  return { ss, sheet };
}

function readCatalogRows(ss) {
  const sheet = ss.getSheetByName('Catalog');
  if (!sheet || sheet.getLastRow() < 1) return null;
  const lastRow = sheet.getLastRow();
  if (lastRow === 1) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, CATALOG_HEADERS.length).getValues();
  return rows
    .filter(function(r) { return r[0] && r[1]; })
    .map(function(r) {
      return {
        id: String(r[0]),
        name: String(r[1]),
        kva: Number(r[2]),
        sizeGroup: String(r[3] || 'Medium'),
        fuelType: String(r[4] || 'Diesel'),
        phase: String(r[5] || 'Three-Phase 400V'),
        dailyRate: Number(r[6]),
        noiseLevelDb: Number(r[7]),
        fuelTankLiters: Number(r[8]),
        bestFor: String(r[9] || ''),
        imageUrl: String(r[10] || ''),
        summary: String(r[11] || ''),
        photoData: String(r[12] || ''),
      };
    });
}

function writeCatalogRows(ss, catalog) {
  let sheet = ss.getSheetByName('Catalog');
  if (!sheet) {
    sheet = ss.insertSheet('Catalog');
  }
  sheet.clearContents();
  sheet.getRange(1, 1, 1, CATALOG_HEADERS.length).setValues([CATALOG_HEADERS]);
  sheet.setFrozenRows(1);
  if (Array.isArray(catalog) && catalog.length > 0) {
    const rows = catalog.map(function(u) {
      return [
        String(u.id || ''),
        String(u.name || ''),
        Number(u.kva || 0),
        String(u.sizeGroup || 'Medium'),
        String(u.fuelType || 'Diesel'),
        String(u.phase || 'Three-Phase 400V'),
        Number(u.dailyRate || 0),
        Number(u.noiseLevelDb || 65),
        Number(u.fuelTankLiters || 100),
        String(u.bestFor || ''),
        String(u.imageUrl || ''),
        String(u.summary || ''),
        String(u.photoData || ''),
      ];
    });
    sheet.getRange(2, 1, rows.length, CATALOG_HEADERS.length).setValues(rows);
  }
}

function doGet() {
  try {
    const { ss } = getQueriesSheet();
    const catalog = readCatalogRows(ss);
    return jsonOut({ ok: true, sheetName: ss.getName(), catalog: catalog });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const { ss, sheet } = getQueriesSheet();
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'saveCatalog' && Array.isArray(body.catalog)) {
      writeCatalogRows(ss, body.catalog);
      return jsonOut({ ok: true, sheetName: ss.getName(), savedCatalog: true });
    }
    if (Array.isArray(body.row) && body.row.length > 0) {
      sheet.appendRow(body.row);
    }
    return jsonOut({ ok: true, sheetName: ss.getName() });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}`;
