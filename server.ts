import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GENERATOR_OPTIONS } from './src/data/seedData.ts';
import type {
  BookingQueryRecord,
  GeneratorOption,
  OwnerSessionInfo,
  QueryLeadStatus,
  SecurityAuditEvent,
} from './src/types.ts';
import { RateLimitError, SlidingWindowRateLimiter } from './src/utils/rateLimiter.ts';
import type { RateLimitBucket } from './src/utils/rateLimiter.ts';
import {
  bookingQueryToSheetRow,
  calculateEstimatedTotal,
  calculateQueryDays,
  generateNextQueryId,
  isAllowedAppsScriptRedirectUrl,
  validateAppsScriptUrl,
  validateBookingQuery,
} from './src/utils/bookingQuery.ts';
import {
  detectImageFormatFromBytes,
  generateNextGeneratorId,
  MAX_UPLOAD_BYTES,
  normalizeCatalogUnit,
  validateCatalogInput,
} from './src/utils/catalog.ts';
import type { CatalogUnitInput } from './src/utils/catalog.ts';
import {
  evaluatePasscodeStrength,
  LoginLockoutTracker,
  maskIpAddress,
  MAX_FAILED_ATTEMPTS,
  OWNER_ABSOLUTE_SESSION_MS,
  OWNER_IDLE_TIMEOUT_MS,
  summarizeUserAgent,
} from './src/utils/ownerSecurity.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const UPLOADS_DIR = path.resolve(__dirname, 'uploads');
const DATA_DIR = path.resolve(__dirname, 'data');
const CATALOG_FILE = path.resolve(DATA_DIR, 'catalog.json');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

const ENV_WEBHOOK_URL = validateAppsScriptUrl(process.env.SHEETS_WEBAPP_URL ?? '');
const ENV_OWNER_PASSCODE = (process.env.OWNER_PASSCODE ?? '').trim();

const VALID_LEAD_STATUSES: QueryLeadStatus[] = ['New', 'Contacted', 'Confirmed', 'Closed'];
const SAFE_UPLOAD_FILENAME = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;
const MAX_SHEET_PHOTO_BYTES = 35 * 1024; // ~47k base64 chars, safely under Google Sheets 50k cell limit

function loadCatalogFromDisk(): GeneratorOption[] {
  try {
    if (!fs.existsSync(CATALOG_FILE)) {
      return GENERATOR_OPTIONS.map((item) => ({ ...item }));
    }
    const raw = fs.readFileSync(CATALOG_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return GENERATOR_OPTIONS.map((item) => ({ ...item }));
    }
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) =>
        normalizeCatalogUnit(String(item.id ?? ''), {
          name: String(item.name ?? ''),
          kva: Number(item.kva ?? 100),
          fuelType: String(item.fuelType ?? 'Diesel'),
          phase:
            item.phase === 'Single-Phase 240V' || item.phase === 'Three-Phase 400V'
              ? item.phase
              : 'Three-Phase 400V',
          dailyRate: Number(item.dailyRate ?? 5000),
          noiseLevelDb: Number(item.noiseLevelDb ?? 65),
          fuelTankLiters: Number(item.fuelTankLiters ?? 150),
          bestFor: String(item.bestFor ?? ''),
          summary: String(item.summary ?? ''),
          imageUrl: typeof item.imageUrl === 'string' ? item.imageUrl : '',
        })
      )
      .filter((u) => u.id && u.name);
  } catch {
    return GENERATOR_OPTIONS.map((item) => ({ ...item }));
  }
}

function saveCatalogToDisk(catalog: GeneratorOption[]): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${CATALOG_FILE}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(catalog, null, 2), 'utf8');
    fs.renameSync(tmpPath, CATALOG_FILE);
  } catch (err) {
    console.error('Failed to persist catalog to disk:', err);
  }
}

// Server-side state (no plaintext secrets written to disk)
let claimedOwnerHash: { salt: string; hashHex: string } | null = null;
let runtimeWebhookUrl: string | null = null;
let runtimeSheetName: string | null = ENV_WEBHOOK_URL ? 'Connected Google Sheet' : null;
const storedQueries: BookingQueryRecord[] = [];
let storedCatalog: GeneratorOption[] = loadCatalogFromDisk();

interface StoredOwnerSession {
  id: string;
  tokenHash: string;
  deviceLabel: string;
  ipMasked: string;
  createdAt: number;
  lastActivityAt: number;
  idleExpiresAt: number;
  expiresAt: number;
}

type AuthedOwnerRequest = Request & { ownerSession?: StoredOwnerSession };

// Active owner sessions keyed by SHA-256 hash of Bearer token
const MAX_ACTIVE_SESSIONS = 5;
const ownerSessions = new Map<string, StoredOwnerSession>();
const loginLockout = new LoginLockoutTracker();
const securityAuditLog: SecurityAuditEvent[] = [];

// Per-IP sliding-window rate limiters
const ipLimiters = new Map<string, { limiter: SlidingWindowRateLimiter; lastSeen: number }>();

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function enforceServerRateLimit(req: Request, res: Response, bucket: RateLimitBucket): boolean {
  const ip = getClientIp(req);
  const now = Date.now();
  let entry = ipLimiters.get(ip);
  if (!entry) {
    entry = { limiter: new SlidingWindowRateLimiter('standard'), lastSeen: now };
    ipLimiters.set(ip, entry);
  }
  entry.lastSeen = now;

  if (ipLimiters.size > 500) {
    for (const [key, value] of ipLimiters.entries()) {
      if (now - value.lastSeen > 10 * 60 * 1000) {
        ipLimiters.delete(key);
      }
    }
  }

  try {
    entry.limiter.consume(bucket, now);
    return true;
  } catch (err) {
    if (err instanceof RateLimitError) {
      const retryAfterSec = Math.max(1, Math.ceil(err.retryAfterMs / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: err.message, retryAfterMs: err.retryAfterMs });
      return false;
    }
    throw err;
  }
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function hashPasscode(passcode: string, saltHex?: string): { salt: string; hashHex: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64);
  return { salt, hashHex: derived.toString('hex') };
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function verifyOwnerPasscode(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return false;

  if (ENV_OWNER_PASSCODE.length > 0) {
    return timingSafeStringEqual(trimmed, ENV_OWNER_PASSCODE);
  }

  if (!claimedOwnerHash) return false;
  const check = hashPasscode(trimmed, claimedOwnerHash.salt);
  return timingSafeStringEqual(check.hashHex, claimedOwnerHash.hashHex);
}

function recordSecurityEvent(
  req: Request,
  action: string,
  outcome: 'success' | 'warning' | 'blocked',
  detail: string
): void {
  securityAuditLog.unshift({
    id: `SEC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    timestamp: new Date().toISOString(),
    action,
    outcome,
    detail,
    ipMasked: maskIpAddress(getClientIp(req)),
  });
  if (securityAuditLog.length > 100) {
    securityAuditLog.length = 100;
  }
}

function pruneExpiredSessions(now = Date.now()): void {
  for (const [tokenHash, session] of ownerSessions.entries()) {
    if (session.expiresAt <= now || session.idleExpiresAt <= now) {
      ownerSessions.delete(tokenHash);
    }
  }
}

function issueOwnerSession(req: Request): { token: string; session: StoredOwnerSession } {
  const now = Date.now();
  pruneExpiredSessions(now);

  // Cap concurrent sessions by evicting the oldest active session
  while (ownerSessions.size >= MAX_ACTIVE_SESSIONS) {
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [key, sess] of ownerSessions.entries()) {
      if (sess.createdAt < oldestTs) {
        oldestTs = sess.createdAt;
        oldestKey = key;
      }
    }
    if (oldestKey) {
      ownerSessions.delete(oldestKey);
    } else {
      break;
    }
  }

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const session: StoredOwnerSession = {
    id: `SES-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    tokenHash,
    deviceLabel: summarizeUserAgent(req.headers['user-agent']),
    ipMasked: maskIpAddress(getClientIp(req)),
    createdAt: now,
    lastActivityAt: now,
    idleExpiresAt: now + OWNER_IDLE_TIMEOUT_MS,
    expiresAt: now + OWNER_ABSOLUTE_SESSION_MS,
  };
  ownerSessions.set(tokenHash, session);
  return { token, session };
}

function listOwnerSessions(currentTokenHash?: string): OwnerSessionInfo[] {
  pruneExpiredSessions();
  return Array.from(ownerSessions.values())
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    .map((s) => ({
      id: s.id,
      deviceLabel: s.deviceLabel,
      ipMasked: s.ipMasked,
      createdAt: new Date(s.createdAt).toISOString(),
      lastActivityAt: new Date(s.lastActivityAt).toISOString(),
      expiresAt: new Date(s.expiresAt).toISOString(),
      isCurrent: Boolean(currentTokenHash && s.tokenHash === currentTokenHash),
    }));
}

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) {
    return null;
  }
  const token = auth.slice(7).trim();
  return token || null;
}

function requireOwnerAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Owner authentication required.' });
    return;
  }

  const now = Date.now();
  const tokenHash = hashToken(token);
  const session = ownerSessions.get(tokenHash);
  if (!session) {
    res.status(401).json({ error: 'Owner session expired or signed out. Please sign in again.' });
    return;
  }

  if (session.expiresAt <= now) {
    ownerSessions.delete(tokenHash);
    res.status(401).json({ error: 'Owner session reached its 4-hour limit. Please sign in again.' });
    return;
  }

  if (session.idleExpiresAt <= now) {
    ownerSessions.delete(tokenHash);
    res.status(401).json({ error: 'Owner portal locked after 15 minutes of inactivity. Sign in again.' });
    return;
  }

  // Refresh sliding idle timeout on authenticated activity
  session.lastActivityAt = now;
  session.idleExpiresAt = Math.min(session.expiresAt, now + OWNER_IDLE_TIMEOUT_MS);
  (req as AuthedOwnerRequest).ownerSession = session;
  next();
}

function checkLoginLockoutStatus(req: Request) {
  const ipKey = `ip:${getClientIp(req)}`;
  const accountKey = 'owner:global';
  const ipDecision = loginLockout.check(ipKey);
  const accountDecision = loginLockout.check(accountKey);
  if (!ipDecision.allowed || !accountDecision.allowed) {
    return {
      allowed: false,
      retryAfterSec: Math.max(ipDecision.retryAfterSec, accountDecision.retryAfterSec),
      remainingAttempts: 0,
    };
  }
  return {
    allowed: true,
    retryAfterSec: 0,
    remainingAttempts: Math.min(ipDecision.remainingAttempts, accountDecision.remainingAttempts),
  };
}

function getActiveWebhookUrl(): string | null {
  return ENV_WEBHOOK_URL ?? runtimeWebhookUrl;
}

function maskWebhookUrl(url: string | null): string | null {
  if (!url) return null;
  if (url.length <= 48) return url;
  return `${url.slice(0, 36)}...${url.slice(-10)}`;
}

/**
 * Safely deletes an uploaded image inside UPLOADS_DIR if unused.
 */
function deleteUploadedPhotoIfPresent(imageUrl: string | undefined): void {
  if (!imageUrl || !imageUrl.startsWith('/uploads/')) return;
  const filename = imageUrl.slice('/uploads/'.length);
  if (!SAFE_UPLOAD_FILENAME.test(filename)) return;

  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return;

  try {
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Ignore file cleanup errors
  }
}

async function fetchAppsScriptSafe(
  targetUrl: string,
  method: 'GET' | 'POST',
  body?: string
): Promise<{ status: number; data: Record<string, unknown> }> {
  let currentUrl = targetUrl;
  let currentMethod = method;
  let currentBody = body;

  for (let hop = 0; hop < 5; hop++) {
    const response = await fetch(currentUrl, {
      method: currentMethod,
      redirect: 'manual',
      headers: {
        Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
        ...(currentMethod === 'POST' ? { 'Content-Type': 'text/plain;charset=utf-8' } : {}),
      },
      body: currentMethod === 'POST' ? currentBody : undefined,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Google Sheets Web App returned an empty redirect.');
      }

      let resolvedUrl: URL;
      try {
        resolvedUrl = new URL(location, currentUrl);
      } catch {
        throw new Error('Google Sheets Web App returned an invalid redirect URL.');
      }

      if (resolvedUrl.hostname === 'accounts.google.com') {
        throw new Error(
          'Google requested a login instead of running the script. In Apps Script, open Deploy → Manage deployments → Edit → set "Who has access" to "Anyone" → Deploy.'
        );
      }

      if (!isAllowedAppsScriptRedirectUrl(resolvedUrl.toString())) {
        throw new Error('Blocked unexpected redirect destination from Google Sheets bridge.');
      }

      currentUrl = resolvedUrl.toString();
      if (response.status === 302 || response.status === 303) {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      continue;
    }

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      if (rawText.includes('accounts.google.com') || rawText.includes('ServiceLogin')) {
        throw new Error(
          'Google requested sign-in. Set "Who has access" to "Anyone" in Apps Script Deploy → Manage deployments.'
        );
      }
      if (rawText.includes('Script function not found')) {
        throw new Error(
          'Your Apps Script is missing doGet/doPost. Paste the full script from Step 02, click Save, and create a New deployment.'
        );
      }
      if (!response.ok) {
        throw new Error(
          `Google Sheets Web App returned HTTP ${response.status}. Verify the /exec URL and set "Who has access" to "Anyone".`
        );
      }
      throw new Error(
        'Google Sheets Web App did not return valid JSON. Confirm you saved the script and deployed it as a Web App with access set to "Anyone".'
      );
    }

    if (parsed.ok === false) {
      throw new Error(
        typeof parsed.error === 'string' && parsed.error
          ? parsed.error
          : 'Google Apps Script reported an error while accessing your sheet.'
      );
    }

    return { status: response.status, data: parsed };
  }

  throw new Error('Too many redirects while contacting Google Sheets Web App.');
}

function parseCatalogBody(body: Record<string, unknown>): CatalogUnitInput {
  return {
    name: String(body.name ?? ''),
    kva: Number(body.kva),
    fuelType: String(body.fuelType ?? 'Diesel'),
    phase:
      body.phase === 'Single-Phase 240V' || body.phase === 'Three-Phase 400V'
        ? body.phase
        : 'Three-Phase 400V',
    dailyRate: Number(body.dailyRate),
    noiseLevelDb: Number(body.noiseLevelDb),
    fuelTankLiters: Number(body.fuelTankLiters),
    bestFor: String(body.bestFor ?? ''),
    summary: String(body.summary ?? ''),
    imageUrl: typeof body.imageUrl === 'string' ? body.imageUrl : '',
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  // Baseline security headers (safe inside preview iframes — no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Never cache private owner endpoints in browsers or proxies
  app.use('/api/owner', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Authenticate BEFORE parsing 8mb image payload so unauthenticated traffic cannot buffer large bodies
  app.post('/api/owner/uploads', requireOwnerAuth, express.json({ limit: '8mb' }), (req, res) => {
    if (!enforceServerRateLimit(req, res, 'catalogWrite')) return;

    const dataUrl = String(req.body?.dataUrl ?? '');
    const match = dataUrl.match(/^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Upload a valid JPEG, PNG, or WebP photo.' });
      return;
    }

    const buffer = Buffer.from(match[1], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'Photo must be smaller than 5 MB.' });
      return;
    }

    const detected = detectImageFormatFromBytes(buffer);
    if (!detected) {
      res.status(400).json({ error: 'File content is not a valid JPEG, PNG, or WebP image.' });
      return;
    }

    const filename = `${crypto.randomUUID()}${detected.ext}`;
    const destPath = path.resolve(UPLOADS_DIR, filename);
    if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload destination.' });
      return;
    }

    fs.writeFileSync(destPath, buffer);
    res.status(201).json({ imageUrl: `/uploads/${filename}` });
  });

  // Safe static serving for owner-uploaded photos with strict confinement & nosniff
  app.get('/uploads/:filename', (req, res) => {
    const filename = String(req.params.filename ?? '');
    if (!SAFE_UPLOAD_FILENAME.test(filename)) {
      res.status(404).end();
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved);
  });

  // Standard 64kb JSON parser for all remaining routes
  app.use(express.json({ limit: '64kb' }));

  // =========================================================================
  // PUBLIC CLIENT ROUTES — Live Catalog & Booking Query Submission (no login)
  // =========================================================================
  app.get('/api/catalog', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({ catalog: storedCatalog });
  });

  app.post('/api/queries', async (req, res) => {
    if (!enforceServerRateLimit(req, res, 'bookingSubmit')) return;

    const raw = req.body ?? {};
    const input = {
      customerName: String(raw.customerName ?? '').trim(),
      phone: String(raw.phone ?? '').trim(),
      email: String(raw.email ?? '').trim(),
      siteAddress: String(raw.siteAddress ?? '').trim(),
      generatorId: String(raw.generatorId ?? '').trim(),
      quantity: Number(raw.quantity),
      startDate: String(raw.startDate ?? '').trim(),
      endDate: String(raw.endDate ?? '').trim(),
      message: String(raw.message ?? '').trim().slice(0, 1000),
    };

    const validationErrors = validateBookingQuery(input);
    if (Object.keys(validationErrors).length > 0) {
      res.status(400).json({
        error: Object.values(validationErrors)[0],
        fieldErrors: validationErrors,
      });
      return;
    }

    const unit = storedCatalog.find((g) => g.id === input.generatorId);
    if (!unit) {
      res.status(400).json({ error: 'Selected generator capacity was not found.' });
      return;
    }

    const days = calculateQueryDays(input.startDate, input.endDate);
    const estimatedTotal = calculateEstimatedTotal(unit.dailyRate, input.quantity, days);
    const queryId = generateNextQueryId(storedQueries.map((q) => q.queryId));

    const record: BookingQueryRecord = {
      ...input,
      queryId,
      createdAt: new Date().toISOString(),
      generatorName: unit.name,
      generatorKva: unit.kva,
      days,
      estimatedTotal,
      status: 'New',
      savedToSheet: false,
    };

    const targetUrl = getActiveWebhookUrl();
    if (targetUrl) {
      try {
        const result = await fetchAppsScriptSafe(
          targetUrl,
          'POST',
          JSON.stringify({ row: bookingQueryToSheetRow(record) })
        );
        if (result.status < 400) {
          record.savedToSheet = true;
          if (typeof result.data.sheetName === 'string' && result.data.sheetName) {
            runtimeSheetName = result.data.sheetName;
          }
        }
      } catch (err) {
        record.sheetError = err instanceof Error ? err.message : 'Unable to reach Google Sheet';
      }
    }

    storedQueries.unshift(record);
    if (storedQueries.length > 500) {
      storedQueries.length = 500;
    }

    res.status(201).json({
      query: {
        queryId: record.queryId,
        createdAt: record.createdAt,
        customerName: record.customerName,
        phone: record.phone,
        email: record.email,
        siteAddress: record.siteAddress,
        generatorId: record.generatorId,
        generatorName: record.generatorName,
        generatorKva: record.generatorKva,
        quantity: record.quantity,
        startDate: record.startDate,
        endDate: record.endDate,
        days: record.days,
        estimatedTotal: record.estimatedTotal,
        message: record.message,
        status: record.status,
        savedToSheet: record.savedToSheet,
      },
    });
  });

  // =========================================================================
  // OWNER AUTH ROUTES (Strong Passcodes, Lockout Protection & Hashed Sessions)
  // =========================================================================
  app.get('/api/owner/status', (req, res) => {
    const envPasscodeActive = ENV_OWNER_PASSCODE.length > 0;
    const needsSetup = !envPasscodeActive && !claimedOwnerHash;
    const lockState = checkLoginLockoutStatus(req);
    res.json({
      needsSetup,
      envPasscodeActive,
      locked: !lockState.allowed,
      retryAfterSec: lockState.retryAfterSec,
    });
  });

  app.post('/api/owner/setup', (req, res) => {
    if (!enforceServerRateLimit(req, res, 'ownerAuth')) return;

    if (ENV_OWNER_PASSCODE.length > 0 || claimedOwnerHash) {
      res.status(409).json({ error: 'Owner passcode is already configured. Sign in instead.' });
      return;
    }

    const passcode = String(req.body?.passcode ?? '').trim();
    const strength = evaluatePasscodeStrength(passcode);
    if (!strength.valid) {
      res.status(400).json({ error: strength.error ?? 'Choose a stronger owner passcode.' });
      return;
    }

    claimedOwnerHash = hashPasscode(passcode);
    const { token } = issueOwnerSession(req);
    recordSecurityEvent(req, 'Passcode Setup', 'success', 'Initial owner passcode configured and portal unlocked.');
    res.status(201).json({ token });
  });

  app.post('/api/owner/login', (req, res) => {
    if (!enforceServerRateLimit(req, res, 'ownerAuth')) return;

    const envPasscodeActive = ENV_OWNER_PASSCODE.length > 0;
    if (!envPasscodeActive && !claimedOwnerHash) {
      res.status(400).json({ error: 'No owner passcode set yet. Create one first.' });
      return;
    }

    const lockCheck = checkLoginLockoutStatus(req);
    if (!lockCheck.allowed) {
      res.setHeader('Retry-After', String(lockCheck.retryAfterSec));
      recordSecurityEvent(
        req,
        'Blocked Sign-In',
        'blocked',
        `Sign-in blocked during lockout window (${lockCheck.retryAfterSec}s remaining).`
      );
      res.status(429).json({
        error: `Too many failed attempts. Owner portal is temporarily locked for ${Math.ceil(lockCheck.retryAfterSec / 60)} minute(s).`,
        locked: true,
        retryAfterSec: lockCheck.retryAfterSec,
      });
      return;
    }

    const passcode = String(req.body?.passcode ?? '');
    if (!verifyOwnerPasscode(passcode)) {
      const ipKey = `ip:${getClientIp(req)}`;
      const ipRes = loginLockout.recordFailure(ipKey);
      const acctRes = loginLockout.recordFailure('owner:global');
      const lockedNow = !ipRes.allowed || !acctRes.allowed;
      const retryAfterSec = Math.max(ipRes.retryAfterSec, acctRes.retryAfterSec);
      const remainingAttempts = Math.min(ipRes.remainingAttempts, acctRes.remainingAttempts);

      if (lockedNow) {
        recordSecurityEvent(
          req,
          'Lockout Triggered',
          'blocked',
          `Portal locked for ${Math.ceil(retryAfterSec / 60)}m after ${MAX_FAILED_ATTEMPTS} failed passcode attempts.`
        );
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: `Too many failed attempts. Owner portal is locked for ${Math.ceil(retryAfterSec / 60)} minute(s).`,
          locked: true,
          retryAfterSec,
          remainingAttempts: 0,
        });
        return;
      }

      recordSecurityEvent(
        req,
        'Failed Sign-In',
        'warning',
        `Incorrect passcode entered (${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining before lockout).`
      );
      res.status(401).json({
        error:
          remainingAttempts <= 2
            ? `Incorrect owner passcode. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} left before temporary lockout.`
            : 'Incorrect owner passcode.',
        remainingAttempts,
      });
      return;
    }

    loginLockout.recordSuccess(`ip:${getClientIp(req)}`);
    loginLockout.recordSuccess('owner:global');
    const { token, session } = issueOwnerSession(req);
    recordSecurityEvent(req, 'Owner Sign-In', 'success', `Signed in from ${session.deviceLabel}.`);
    res.json({ token });
  });

  app.post('/api/owner/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      const tokenHash = hashToken(token);
      const existing = ownerSessions.get(tokenHash);
      if (existing) {
        ownerSessions.delete(tokenHash);
        recordSecurityEvent(req, 'Owner Sign-Out', 'success', `Signed out session ${existing.id}.`);
      }
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // PROTECTED OWNER ROUTES — Dashboard, Security, Catalog CRUD & Google Sheets
  // =========================================================================
  app.get('/api/owner/dashboard', requireOwnerAuth, (req, res) => {
    const activeUrl = getActiveWebhookUrl();
    const currentSession = (req as AuthedOwnerRequest).ownerSession;
    res.json({
      sheetConnected: Boolean(activeUrl),
      sheetName: activeUrl ? runtimeSheetName || 'Connected Google Sheet' : null,
      sheetUrlPreview: ENV_WEBHOOK_URL ? null : maskWebhookUrl(runtimeWebhookUrl),
      useServerEnv: Boolean(ENV_WEBHOOK_URL),
      queries: storedQueries,
      catalog: storedCatalog,
      security: {
        envPasscodeActive: ENV_OWNER_PASSCODE.length > 0,
        idleTimeoutMinutes: Math.round(OWNER_IDLE_TIMEOUT_MS / 60000),
        maxSessionHours: Math.round(OWNER_ABSOLUTE_SESSION_MS / 3600000),
        maxFailedAttempts: MAX_FAILED_ATTEMPTS,
        sessions: listOwnerSessions(currentSession?.tokenHash),
        auditLog: securityAuditLog.slice(0, 40),
      },
    });
  });

  app.post('/api/owner/change-passcode', requireOwnerAuth, (req, res) => {
    if (!enforceServerRateLimit(req, res, 'ownerAuth')) return;

    if (ENV_OWNER_PASSCODE.length > 0) {
      res.status(400).json({
        error: 'Owner passcode is controlled by the OWNER_PASSCODE server secret. Update it in Settings → Secrets.',
      });
      return;
    }

    const currentPasscode = String(req.body?.currentPasscode ?? '');
    const newPasscode = String(req.body?.newPasscode ?? '').trim();

    if (!verifyOwnerPasscode(currentPasscode)) {
      recordSecurityEvent(req, 'Passcode Change Failed', 'warning', 'Wrong current passcode supplied while updating passcode.');
      res.status(401).json({ error: 'Current owner passcode is incorrect.' });
      return;
    }

    if (timingSafeStringEqual(currentPasscode.trim(), newPasscode)) {
      res.status(400).json({ error: 'New passcode must be different from your current passcode.' });
      return;
    }

    const strength = evaluatePasscodeStrength(newPasscode);
    if (!strength.valid) {
      res.status(400).json({ error: strength.error ?? 'Choose a stronger new passcode.' });
      return;
    }

    claimedOwnerHash = hashPasscode(newPasscode);
    const revokedOthers = Math.max(0, ownerSessions.size - 1);
    ownerSessions.clear();
    const { token } = issueOwnerSession(req);
    recordSecurityEvent(
      req,
      'Passcode Updated',
      'success',
      revokedOthers > 0
        ? `Owner passcode changed; rotated current session and signed out ${revokedOthers} other session(s).`
        : 'Owner passcode changed and session token rotated.'
    );
    res.json({ token, revokedOthers });
  });

  app.delete('/api/owner/sessions/:sessionId', requireOwnerAuth, (req, res) => {
    const targetId = String(req.params.sessionId ?? '');
    const currentSession = (req as AuthedOwnerRequest).ownerSession;

    let matchedHash: string | null = null;
    for (const [tokenHash, session] of ownerSessions.entries()) {
      if (session.id === targetId) {
        matchedHash = tokenHash;
        break;
      }
    }

    if (!matchedHash) {
      res.status(404).json({ error: 'Session not found or already expired.' });
      return;
    }

    const revokedSelf = Boolean(currentSession && matchedHash === currentSession.tokenHash);
    ownerSessions.delete(matchedHash);
    recordSecurityEvent(
      req,
      'Session Revoked',
      'success',
      revokedSelf ? `Revoked current session ${targetId}.` : `Revoked remote session ${targetId}.`
    );
    res.json({ revokedSelf });
  });

  app.post('/api/owner/sessions/revoke-all', requireOwnerAuth, (req, res) => {
    const includeCurrent = req.body?.includeCurrent !== false;
    const currentSession = (req as AuthedOwnerRequest).ownerSession;

    let revokedCount = 0;
    for (const [tokenHash] of ownerSessions.entries()) {
      if (!includeCurrent && currentSession && tokenHash === currentSession.tokenHash) {
        continue;
      }
      ownerSessions.delete(tokenHash);
      revokedCount += 1;
    }

    recordSecurityEvent(
      req,
      'Sessions Revoked',
      'success',
      includeCurrent
        ? `Signed out all ${revokedCount} active owner session(s).`
        : `Signed out ${revokedCount} other active owner session(s).`
    );
    res.json({ revokedCount });
  });

  function encodeUploadedPhotoForSheet(imageUrl: string): string {
    if (!imageUrl || !imageUrl.startsWith('/uploads/')) return '';
    const filename = imageUrl.slice('/uploads/'.length);
    if (!SAFE_UPLOAD_FILENAME.test(filename)) return '';
    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) return '';
    try {
      const buf = fs.readFileSync(resolved);
      if (buf.length === 0 || buf.length > MAX_SHEET_PHOTO_BYTES) return '';
      const detected = detectImageFormatFromBytes(buf);
      if (!detected) return '';
      return `data:${detected.mime};base64,${buf.toString('base64')}`;
    } catch {
      return '';
    }
  }

  function restoreUploadedPhotoFromSheet(imageUrl: string, photoData: string): string {
    if (!imageUrl || !imageUrl.startsWith('/uploads/')) return imageUrl;
    const filename = imageUrl.slice('/uploads/'.length);
    if (!SAFE_UPLOAD_FILENAME.test(filename)) return '';
    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return '';
    if (fs.existsSync(resolved)) return imageUrl;
    if (!photoData) return '';

    const match = photoData.match(/^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return '';
    const buf = Buffer.from(match[1], 'base64');
    if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) return '';
    const detected = detectImageFormatFromBytes(buf);
    if (!detected) return '';
    try {
      fs.writeFileSync(resolved, buf);
      return imageUrl;
    } catch {
      return '';
    }
  }

  function applySheetCatalogSnapshot(rawRows: unknown): boolean {
    if (!Array.isArray(rawRows)) return false;
    const restored: GeneratorOption[] = [];
    for (const item of rawRows) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const id = String(r.id ?? '').trim();
      const name = String(r.name ?? '').trim();
      if (!id || !name) continue;
      const rawImageUrl = typeof r.imageUrl === 'string' ? r.imageUrl.trim() : '';
      const rawPhotoData = typeof r.photoData === 'string' ? r.photoData.trim() : '';
      const imageUrl = restoreUploadedPhotoFromSheet(rawImageUrl, rawPhotoData);
      restored.push(
        normalizeCatalogUnit(id, {
          name,
          kva: Number(r.kva ?? 100),
          fuelType: String(r.fuelType ?? 'Diesel'),
          phase:
            r.phase === 'Single-Phase 240V' || r.phase === 'Three-Phase 400V'
              ? r.phase
              : 'Three-Phase 400V',
          dailyRate: Number(r.dailyRate ?? 5000),
          noiseLevelDb: Number(r.noiseLevelDb ?? 65),
          fuelTankLiters: Number(r.fuelTankLiters ?? 150),
          bestFor: String(r.bestFor ?? ''),
          summary: String(r.summary ?? ''),
          imageUrl,
        })
      );
    }
    storedCatalog = restored;
    saveCatalogToDisk(storedCatalog);
    return true;
  }

  async function syncCatalogToSheet(catalog: GeneratorOption[]): Promise<boolean> {
    const targetUrl = getActiveWebhookUrl();
    if (!targetUrl) return false;
    try {
      const payload = catalog.map((u) => ({
        ...u,
        photoData: encodeUploadedPhotoForSheet(u.imageUrl),
      }));
      const result = await fetchAppsScriptSafe(
        targetUrl,
        'POST',
        JSON.stringify({ action: 'saveCatalog', catalog: payload })
      );
      return result.status < 400 && Boolean(result.data.savedCatalog);
    } catch {
      return false;
    }
  }

  async function persistCatalogChanges(catalog: GeneratorOption[]): Promise<boolean> {
    saveCatalogToDisk(catalog);
    return syncCatalogToSheet(catalog);
  }

  app.post('/api/owner/catalog', requireOwnerAuth, async (req, res) => {
    if (!enforceServerRateLimit(req, res, 'catalogWrite')) return;

    const input = parseCatalogBody(req.body ?? {});
    const errors = validateCatalogInput(input);
    if (Object.keys(errors).length > 0) {
      res.status(400).json({ error: Object.values(errors)[0], fieldErrors: errors });
      return;
    }

    const id = generateNextGeneratorId(
      storedCatalog.map((u) => u.id),
      input.kva
    );
    const created = normalizeCatalogUnit(id, input);
    storedCatalog = [created, ...storedCatalog];
    await persistCatalogChanges(storedCatalog);
    recordSecurityEvent(req, 'Catalog Added', 'success', `Added ${created.name} (${created.id}) to catalog.`);
    res.status(201).json({ unit: created, catalog: storedCatalog });
  });

  app.put('/api/owner/catalog/:id', requireOwnerAuth, async (req, res) => {
    if (!enforceServerRateLimit(req, res, 'catalogWrite')) return;

    const id = String(req.params.id ?? '');
    const index = storedCatalog.findIndex((u) => u.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Generator unit not found.' });
      return;
    }

    const input = parseCatalogBody(req.body ?? {});
    const errors = validateCatalogInput(input);
    if (Object.keys(errors).length > 0) {
      res.status(400).json({ error: Object.values(errors)[0], fieldErrors: errors });
      return;
    }

    const previousImage = storedCatalog[index].imageUrl;
    const updated = normalizeCatalogUnit(id, input);
    storedCatalog[index] = updated;

    // Clean up replaced or deleted uploaded photo file
    if (previousImage && previousImage !== updated.imageUrl) {
      deleteUploadedPhotoIfPresent(previousImage);
    }

    await persistCatalogChanges(storedCatalog);
    recordSecurityEvent(req, 'Catalog Updated', 'success', `Updated ${updated.name} (${updated.id}).`);
    res.json({ unit: updated, catalog: storedCatalog });
  });

  app.delete('/api/owner/catalog/:id', requireOwnerAuth, async (req, res) => {
    if (!enforceServerRateLimit(req, res, 'catalogWrite')) return;

    const id = String(req.params.id ?? '');
    const existing = storedCatalog.find((u) => u.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Generator unit not found.' });
      return;
    }

    storedCatalog = storedCatalog.filter((u) => u.id !== id);
    deleteUploadedPhotoIfPresent(existing.imageUrl);
    await persistCatalogChanges(storedCatalog);
    recordSecurityEvent(req, 'Catalog Deleted', 'warning', `Deleted ${existing.name} (${existing.id}) from catalog.`);
    res.json({ catalog: storedCatalog });
  });

  app.delete('/api/owner/catalog/:id/photo', requireOwnerAuth, async (req, res) => {
    if (!enforceServerRateLimit(req, res, 'catalogWrite')) return;

    const id = String(req.params.id ?? '');
    const index = storedCatalog.findIndex((u) => u.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Generator unit not found.' });
      return;
    }

    const previousImage = storedCatalog[index].imageUrl;
    storedCatalog[index] = { ...storedCatalog[index], imageUrl: '' };
    deleteUploadedPhotoIfPresent(previousImage);
    await persistCatalogChanges(storedCatalog);
    recordSecurityEvent(req, 'Photo Removed', 'success', `Removed photo from ${storedCatalog[index].name}.`);
    res.json({ unit: storedCatalog[index], catalog: storedCatalog });
  });

  app.post('/api/owner/sheet', requireOwnerAuth, async (req, res) => {
    if (!enforceServerRateLimit(req, res, 'sheetsRead')) return;

    if (ENV_WEBHOOK_URL) {
      res.status(400).json({
        error: 'Google Sheet URL is managed via the SHEETS_WEBAPP_URL server secret.',
      });
      return;
    }

    const validated = validateAppsScriptUrl(String(req.body?.webhookUrl ?? ''));
    if (!validated) {
      res.status(400).json({
        error: 'Provide a valid Google Apps Script Web App URL ending in /exec.',
      });
      return;
    }

    try {
      const result = await fetchAppsScriptSafe(validated, 'GET');
      if (result.status >= 400) {
        res.status(result.status).json({ error: 'Unable to reach Google Sheets Web App.' });
        return;
      }

      runtimeWebhookUrl = validated;
      runtimeSheetName =
        typeof result.data.sheetName === 'string' && result.data.sheetName
          ? result.data.sheetName
          : 'Connected Google Sheet';

      // Restore catalog from Sheet if a Catalog tab already exists; otherwise push current catalog
      if (Array.isArray(result.data.catalog)) {
        applySheetCatalogSnapshot(result.data.catalog);
      } else {
        await syncCatalogToSheet(storedCatalog);
      }

      recordSecurityEvent(req, 'Sheet Connected', 'success', `Connected Google Sheet "${runtimeSheetName}".`);
      res.json({
        sheetConnected: true,
        sheetName: runtimeSheetName,
        sheetUrlPreview: maskWebhookUrl(runtimeWebhookUrl),
        catalog: storedCatalog,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reach Google Sheets Web App.',
      });
    }
  });

  app.delete('/api/owner/sheet', requireOwnerAuth, (req, res) => {
    if (ENV_WEBHOOK_URL) {
      res.status(400).json({
        error: 'Cannot disconnect a URL configured via SHEETS_WEBAPP_URL server secret.',
      });
      return;
    }
    runtimeWebhookUrl = null;
    runtimeSheetName = null;
    recordSecurityEvent(req, 'Sheet Disconnected', 'warning', 'Disconnected Google Sheets integration.');
    res.json({ ok: true });
  });

  app.patch('/api/owner/queries/:queryId/status', requireOwnerAuth, (req, res) => {
    const queryId = String(req.params.queryId ?? '');
    const nextStatus = String(req.body?.status ?? '') as QueryLeadStatus;
    if (!VALID_LEAD_STATUSES.includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid query status.' });
      return;
    }

    const record = storedQueries.find((q) => q.queryId === queryId);
    if (!record) {
      res.status(404).json({ error: 'Booking query not found.' });
      return;
    }

    record.status = nextStatus;
    res.json({ query: record });
  });

  app.post('/api/owner/queries/:queryId/retry', requireOwnerAuth, async (req, res) => {
    if (!enforceServerRateLimit(req, res, 'sheetsWrite')) return;

    const targetUrl = getActiveWebhookUrl();
    if (!targetUrl) {
      res.status(400).json({ error: 'Connect a Google Sheet URL first.' });
      return;
    }

    const queryId = String(req.params.queryId ?? '');
    const record = storedQueries.find((q) => q.queryId === queryId);
    if (!record) {
      res.status(404).json({ error: 'Booking query not found.' });
      return;
    }

    try {
      const result = await fetchAppsScriptSafe(
        targetUrl,
        'POST',
        JSON.stringify({ row: bookingQueryToSheetRow(record) })
      );
      if (result.status >= 400) {
        res.status(result.status).json({ error: 'Google Sheets rejected the sync request.' });
        return;
      }
      record.savedToSheet = true;
      delete record.sheetError;
      res.json({ query: record });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sync query to Google Sheets.';
      record.sheetError = msg;
      res.status(502).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // On cold boot (e.g., Render waking from sleep), restore saved Catalog from Google Sheet if configured
  if (ENV_WEBHOOK_URL) {
    fetchAppsScriptSafe(ENV_WEBHOOK_URL, 'GET')
      .then((result) => {
        if (typeof result.data.sheetName === 'string' && result.data.sheetName) {
          runtimeSheetName = result.data.sheetName;
        }
        if (Array.isArray(result.data.catalog)) {
          applySheetCatalogSnapshot(result.data.catalog);
        }
      })
      .catch(() => {
        // Keep local disk or default catalog if Sheets is temporarily unavailable on boot
      });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Balaji Generator Rental server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
