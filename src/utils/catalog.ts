import type { GeneratorOption, GeneratorSizeGroup } from '../types.ts';

export interface CatalogUnitInput {
  name: string;
  kva: number;
  fuelType: string;
  phase: 'Single-Phase 240V' | 'Three-Phase 400V';
  dailyRate: number;
  noiseLevelDb: number;
  fuelTankLiters: number;
  bestFor: string;
  summary: string;
  imageUrl?: string;
}

export const ALLOWED_FUEL_TYPES = ['Diesel', 'Dual-Fuel', 'Natural Gas'] as const;
export const ALLOWED_PHASES: Array<'Single-Phase 240V' | 'Three-Phase 400V'> = [
  'Single-Phase 240V',
  'Three-Phase 400V',
];

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export function deriveSizeGroup(kva: number): GeneratorSizeGroup {
  if (kva <= 60) return 'Small';
  if (kva <= 180) return 'Medium';
  return 'Heavy';
}

export function validateCatalogInput(input: CatalogUnitInput): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!input.name.trim() || input.name.trim().length < 2) {
    errors.name = 'Enter a generator model name.';
  }
  if (!Number.isFinite(input.kva) || input.kva < 5 || input.kva > 5000) {
    errors.kva = 'Enter a valid capacity between 5 and 5,000 kVA.';
  }
  if (!Number.isFinite(input.dailyRate) || input.dailyRate < 100 || input.dailyRate > 1000000) {
    errors.dailyRate = 'Enter a valid daily rate (₹100 – ₹10,00,000).';
  }
  if (!ALLOWED_FUEL_TYPES.includes(input.fuelType as (typeof ALLOWED_FUEL_TYPES)[number])) {
    errors.fuelType = 'Select a valid fuel type.';
  }
  if (!ALLOWED_PHASES.includes(input.phase)) {
    errors.phase = 'Select a valid electrical phase.';
  }
  if (!Number.isFinite(input.noiseLevelDb) || input.noiseLevelDb < 40 || input.noiseLevelDb > 120) {
    errors.noiseLevelDb = 'Enter a noise level between 40 and 120 dBA.';
  }
  if (!Number.isFinite(input.fuelTankLiters) || input.fuelTankLiters < 10 || input.fuelTankLiters > 20000) {
    errors.fuelTankLiters = 'Enter a fuel tank size between 10 and 20,000 L.';
  }
  if (!input.bestFor.trim()) {
    errors.bestFor = 'Enter what this generator is best suited for.';
  }
  if (!input.summary.trim()) {
    errors.summary = 'Enter a short customer description.';
  }

  return errors;
}

export function generateNextGeneratorId(existingIds: string[], kva: number): string {
  const base = `VG-${String(Math.round(kva)).padStart(3, '0')}`;
  const lowerSet = new Set(existingIds.map((id) => id.toLowerCase()));
  if (!lowerSet.has(base.toLowerCase())) {
    return base;
  }
  for (let suffix = 2; suffix < 1000; suffix++) {
    const candidate = `${base}-${suffix}`;
    if (!lowerSet.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `VG-${Date.now()}`;
}

export function isSafeCatalogImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true; // empty string = no photo (renders clean fallback)
  return (
    /^\/src\/assets\/images\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(trimmed) ||
    /^\/uploads\/[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(trimmed)
  );
}

export type DetectedImageFormat = { ext: '.jpg' | '.png' | '.webp'; mime: string } | null;

/**
 * Inspects binary magic bytes to verify genuine JPEG, PNG, or WebP images.
 * Blocks SVG, HTML, scripts, and disguised files.
 */
export function detectImageFormatFromBytes(bytes: Uint8Array): DetectedImageFormat {
  if (!bytes || bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: '.png', mime: 'image/png' };
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }

  return null;
}

export function normalizeCatalogUnit(id: string, input: CatalogUnitInput): GeneratorOption {
  const kva = Math.round(input.kva);
  const safeImage = isSafeCatalogImageUrl(input.imageUrl ?? '') ? (input.imageUrl ?? '').trim() : '';
  return {
    id,
    name: input.name.trim(),
    kva,
    sizeGroup: deriveSizeGroup(kva),
    fuelType: input.fuelType,
    phase: input.phase,
    dailyRate: Math.round(input.dailyRate),
    noiseLevelDb: Math.round(input.noiseLevelDb),
    fuelTankLiters: Math.round(input.fuelTankLiters),
    bestFor: input.bestFor.trim(),
    summary: input.summary.trim(),
    imageUrl: safeImage,
  };
}
