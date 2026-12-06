import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bookingQueryToSheetRow,
  calculateEstimatedTotal,
  calculateQueryDays,
  diagnoseAppsScriptUrlError,
  formatQueriesCsv,
  formatRupees,
  generateNextQueryId,
  isAllowedAppsScriptRedirectUrl,
  QUERY_HEADERS,
  sanitizeSheetCell,
  validateAppsScriptUrl,
  validateBookingQuery,
} from './bookingQuery';

test('calculateQueryDays computes inclusive day counts and rejects inverted dates', () => {
  assert.equal(calculateQueryDays('2026-12-10', '2026-12-10'), 1);
  assert.equal(calculateQueryDays('2026-12-10', '2026-12-14'), 5);
  assert.equal(calculateQueryDays('2026-12-14', '2026-12-10'), 0);
});

test('calculateEstimatedTotal calculates rental estimate safely', () => {
  assert.equal(calculateEstimatedTotal(5500, 2, 3), 33000);
  assert.equal(calculateEstimatedTotal(5500, 0, 3), 0);
  assert.equal(calculateEstimatedTotal(5500, 1, 0), 0);
});

test('formatRupees formats Indian Rupee amounts with Indian comma grouping', () => {
  assert.equal(formatRupees(3500), '₹3,500');
  assert.equal(formatRupees(125000), '₹1,25,000');
  assert.equal(formatRupees(NaN), '₹0');
});

test('validateBookingQuery enforces required contact, address, generator, and date fields', () => {
  const bad = validateBookingQuery({
    customerName: '',
    phone: '123',
    email: 'invalid',
    siteAddress: '12',
    generatorId: '',
    quantity: 0,
    startDate: '2026-12-15',
    endDate: '2026-12-10',
    message: '',
  });
  assert.ok(bad.customerName);
  assert.ok(bad.phone);
  assert.ok(bad.email);
  assert.ok(bad.siteAddress);
  assert.ok(bad.generatorId);
  assert.ok(bad.quantity);
  assert.ok(bad.endDate);

  const ok = validateBookingQuery({
    customerName: 'Rohan Mehta',
    phone: '+91 98200 11223',
    email: 'rohan@example.com',
    siteAddress: 'Plot 14, Industrial Estate, Pune',
    generatorId: 'VG-100',
    quantity: 2,
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    message: 'Need morning delivery',
  });
  assert.deepEqual(ok, {});
});

test('generateNextQueryId increments cleanly from existing IDs', () => {
  assert.equal(generateNextQueryId([]), 'QRY-1001');
  assert.equal(generateNextQueryId(['QRY-1001', 'QRY-1004']), 'QRY-1005');
});

test('sanitizeSheetCell neutralizes formula injection prefixes', () => {
  assert.equal(sanitizeSheetCell('=CMD()'), '\'=CMD()');
  assert.equal(sanitizeSheetCell('+91 98200 11223'), '\'+91 98200 11223');
  assert.equal(sanitizeSheetCell('Normal text'), 'Normal text');
});

test('bookingQueryToSheetRow and formatQueriesCsv align with QUERY_HEADERS', () => {
  const record = {
    queryId: 'QRY-1001',
    createdAt: '2026-12-05T10:00:00Z',
    customerName: 'Priya Sharma',
    phone: '+91 98765 43210',
    email: 'priya@example.com',
    siteAddress: '42 Ring Road, Sector 5, Noida',
    generatorId: 'VG-045',
    generatorName: 'SilentPro 45 kVA',
    generatorKva: 45,
    quantity: 1,
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    days: 3,
    estimatedTotal: 720,
    status: 'New' as const,
    message: 'Wedding backup',
    savedToSheet: true,
  };
  const row = bookingQueryToSheetRow(record);
  assert.equal(row.length, QUERY_HEADERS.length);
  const csv = formatQueriesCsv([record]);
  assert.ok(csv.startsWith('QueryID,SubmittedAt,CustomerName'));
  assert.ok(csv.includes('"42 Ring Road, Sector 5, Noida"'));
});

test('validateAppsScriptUrl accepts personal & Workspace exec URLs and rejects unsafe URLs', () => {
  const personal = 'https://script.google.com/macros/s/AKfycbx1234567890abcdefghijkLMNOP/exec';
  const workspace = 'https://script.google.com/a/macros/company.com/s/AKfycbx1234567890abcdefghijkLMNOP/exec';
  assert.equal(validateAppsScriptUrl(personal), personal);
  assert.equal(validateAppsScriptUrl(`${personal}/`), personal);
  assert.equal(validateAppsScriptUrl(workspace), workspace);
  assert.equal(validateAppsScriptUrl('http://127.0.0.1:3000/secret'), null);
  assert.equal(validateAppsScriptUrl('https://docs.google.com/spreadsheets/d/1abc/edit'), null);

  assert.match(diagnoseAppsScriptUrlError('https://docs.google.com/spreadsheets/d/1abc/edit'), /Google Sheet link/);
  assert.match(diagnoseAppsScriptUrlError('https://script.google.com/macros/s/AKfycbx1234567890abcdefghijkLMNOP/dev'), /\/dev/);
  assert.equal(isAllowedAppsScriptRedirectUrl('https://script.googleusercontent.com/macros/echo?k=1'), true);
  assert.equal(isAllowedAppsScriptRedirectUrl('https://evil.example.com/x'), false);
});
