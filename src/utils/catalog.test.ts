import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveSizeGroup,
  detectImageFormatFromBytes,
  generateNextGeneratorId,
  isSafeCatalogImageUrl,
  validateCatalogInput,
} from './catalog';

test('deriveSizeGroup categorizes generator kVA accurately', () => {
  assert.equal(deriveSizeGroup(20), 'Small');
  assert.equal(deriveSizeGroup(60), 'Small');
  assert.equal(deriveSizeGroup(100), 'Medium');
  assert.equal(deriveSizeGroup(180), 'Medium');
  assert.equal(deriveSizeGroup(250), 'Heavy');
  assert.equal(deriveSizeGroup(500), 'Heavy');
});

test('validateCatalogInput catches invalid fields and accepts valid generator specs', () => {
  const invalid = validateCatalogInput({
    name: '',
    kva: 2,
    fuelType: 'Nuclear',
    phase: 'Three-Phase 400V',
    dailyRate: 0,
    noiseLevelDb: 10,
    fuelTankLiters: 5,
    bestFor: '',
    summary: '',
  });
  assert.ok(invalid.name);
  assert.ok(invalid.kva);
  assert.ok(invalid.fuelType);
  assert.ok(invalid.dailyRate);
  assert.ok(invalid.noiseLevelDb);
  assert.ok(invalid.fuelTankLiters);
  assert.ok(invalid.bestFor);
  assert.ok(invalid.summary);

  const valid = validateCatalogInput({
    name: 'TurboGen 150 kVA',
    kva: 150,
    fuelType: 'Diesel',
    phase: 'Three-Phase 400V',
    dailyRate: 520,
    noiseLevelDb: 66,
    fuelTankLiters: 420,
    bestFor: 'Mid-size construction and events',
    summary: 'Heavy-duty silent canopy with digital AVR.',
  });
  assert.deepEqual(valid, {});
});

test('generateNextGeneratorId avoids collisions with existing IDs', () => {
  assert.equal(generateNextGeneratorId(['VG-020', 'VG-045'], 150), 'VG-150');
  assert.equal(generateNextGeneratorId(['VG-100'], 100), 'VG-100-2');
});

test('isSafeCatalogImageUrl allows only internal assets, uploaded images, or empty string', () => {
  assert.equal(isSafeCatalogImageUrl(''), true);
  assert.equal(isSafeCatalogImageUrl('/src/assets/images/gen_portable_20kva_1796527064393.jpg'), true);
  assert.equal(isSafeCatalogImageUrl('/uploads/550e8400-e29b-41d4-a716-446655440000.png'), true);
  assert.equal(isSafeCatalogImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeCatalogImageUrl('/uploads/../../etc/passwd'), false);
  assert.equal(isSafeCatalogImageUrl('https://evil.example.com/x.svg'), false);
});

test('detectImageFormatFromBytes validates JPEG, PNG, and WebP magic bytes and blocks SVG/HTML', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  const svg = new TextEncoder().encode('<svg onload=alert(1)></svg>');

  assert.deepEqual(detectImageFormatFromBytes(jpeg), { ext: '.jpg', mime: 'image/jpeg' });
  assert.deepEqual(detectImageFormatFromBytes(png), { ext: '.png', mime: 'image/png' });
  assert.deepEqual(detectImageFormatFromBytes(webp), { ext: '.webp', mime: 'image/webp' });
  assert.equal(detectImageFormatFromBytes(svg), null);
});
