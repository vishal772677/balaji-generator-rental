export interface PasscodeStrengthResult {
  valid: boolean;
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too weak' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
  error?: string;
  checks: {
    minLength: boolean;
    hasLetter: boolean;
    hasNumber: boolean;
    hasUpperOrSymbol: boolean;
    notCommon: boolean;
  };
}

export interface LockoutDecision {
  allowed: boolean;
  lockedUntil: number | null;
  retryAfterSec: number;
  failedAttempts: number;
  remainingAttempts: number;
}

export interface LockoutState {
  failedAttempts: number;
  lockoutCount: number;
  lockedUntil: number | null;
  lastFailedAt: number;
}

export const MIN_PASSCODE_LENGTH = 8;
export const MAX_PASSCODE_LENGTH = 100;
export const MAX_FAILED_ATTEMPTS = 5;
export const BASE_LOCKOUT_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_LOCKOUT_MS = 30 * 60 * 1000; // 30 minutes
export const FAILURE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const OWNER_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes idle auto-lock
export const OWNER_ABSOLUTE_SESSION_MS = 4 * 60 * 60 * 1000; // 4 hours max session

const COMMON_WEAK_PASSCODES = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'admin123',
  'admin1234',
  'owner123',
  'owner1234',
  'qwerty123',
  'welcome1',
  'welcome123',
  'letmein1',
  'voltgrid1',
  'voltgrid123',
  'balaji123',
  'balaji1234',
  'generator1',
  'passcode1',
  '00000000',
  '11111111',
]);

export function evaluatePasscodeStrength(rawPasscode: string): PasscodeStrengthResult {
  const passcode = rawPasscode.trim();
  const lower = passcode.toLowerCase();

  const checks = {
    minLength: passcode.length >= MIN_PASSCODE_LENGTH && passcode.length <= MAX_PASSCODE_LENGTH,
    hasLetter: /[a-zA-Z]/.test(passcode),
    hasNumber: /[0-9]/.test(passcode),
    hasUpperOrSymbol: /[A-Z]/.test(passcode) || /[^a-zA-Z0-9]/.test(passcode),
    notCommon: !COMMON_WEAK_PASSCODES.has(lower) && !/^(.)\1+$/.test(passcode),
  };

  let error: string | undefined;
  if (passcode.length < MIN_PASSCODE_LENGTH) {
    error = `Passcode must be at least ${MIN_PASSCODE_LENGTH} characters long.`;
  } else if (passcode.length > MAX_PASSCODE_LENGTH) {
    error = `Passcode must be ${MAX_PASSCODE_LENGTH} characters or fewer.`;
  } else if (!checks.hasLetter || !checks.hasNumber) {
    error = 'Passcode must include at least one letter and one number.';
  } else if (!checks.notCommon) {
    error = 'This passcode is too common. Choose a more unique combination.';
  }

  let score: 0 | 1 | 2 | 3 | 4 = 0;
  if (passcode.length > 0) {
    let raw = 0;
    if (checks.minLength) raw += 1;
    if (checks.hasLetter && checks.hasNumber) raw += 1;
    if (checks.hasUpperOrSymbol) raw += 1;
    if (passcode.length >= 12) raw += 1;
    if (!checks.notCommon) raw = Math.min(raw, 1);
    score = Math.min(4, Math.max(0, raw)) as 0 | 1 | 2 | 3 | 4;
  }

  const labelMap: Record<0 | 1 | 2 | 3 | 4, PasscodeStrengthResult['label']> = {
    0: 'Too weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very strong',
  };

  return {
    valid: !error,
    score,
    label: labelMap[score],
    error,
    checks,
  };
}

/**
 * Tracks failed sign-in attempts per key (IP or account) with progressive lockout.
 */
export class LoginLockoutTracker {
  private readonly records = new Map<string, LockoutState>();

  public check(key: string, now = Date.now()): LockoutDecision {
    const state = this.records.get(key);
    if (!state) {
      return {
        allowed: true,
        lockedUntil: null,
        retryAfterSec: 0,
        failedAttempts: 0,
        remainingAttempts: MAX_FAILED_ATTEMPTS,
      };
    }

    if (state.lockedUntil && state.lockedUntil > now) {
      return {
        allowed: false,
        lockedUntil: state.lockedUntil,
        retryAfterSec: Math.max(1, Math.ceil((state.lockedUntil - now) / 1000)),
        failedAttempts: state.failedAttempts,
        remainingAttempts: 0,
      };
    }

    // Lockout expired or failure window elapsed -> reset failure streak
    if (
      (state.lockedUntil && state.lockedUntil <= now) ||
      now - state.lastFailedAt > FAILURE_WINDOW_MS
    ) {
      state.failedAttempts = 0;
      state.lockedUntil = null;
      if (now - state.lastFailedAt > MAX_LOCKOUT_MS * 2) {
        this.records.delete(key);
        return {
          allowed: true,
          lockedUntil: null,
          retryAfterSec: 0,
          failedAttempts: 0,
          remainingAttempts: MAX_FAILED_ATTEMPTS,
        };
      }
    }

    return {
      allowed: true,
      lockedUntil: null,
      retryAfterSec: 0,
      failedAttempts: state.failedAttempts,
      remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - state.failedAttempts),
    };
  }

  public recordFailure(key: string, now = Date.now()): LockoutDecision {
    let state = this.records.get(key);
    if (!state || now - state.lastFailedAt > FAILURE_WINDOW_MS) {
      state = {
        failedAttempts: 0,
        lockoutCount: state ? state.lockoutCount : 0,
        lockedUntil: null,
        lastFailedAt: now,
      };
      this.records.set(key, state);
    }

    state.failedAttempts += 1;
    state.lastFailedAt = now;

    if (state.failedAttempts >= MAX_FAILED_ATTEMPTS) {
      const multiplier = Math.pow(2, Math.min(state.lockoutCount, 3));
      const durationMs = Math.min(MAX_LOCKOUT_MS, BASE_LOCKOUT_MS * multiplier);
      state.lockoutCount += 1;
      state.lockedUntil = now + durationMs;
      return {
        allowed: false,
        lockedUntil: state.lockedUntil,
        retryAfterSec: Math.max(1, Math.ceil(durationMs / 1000)),
        failedAttempts: state.failedAttempts,
        remainingAttempts: 0,
      };
    }

    // Bound memory growth
    if (this.records.size > 500) {
      for (const [k, v] of this.records.entries()) {
        if (now - v.lastFailedAt > MAX_LOCKOUT_MS * 2) {
          this.records.delete(k);
        }
      }
    }

    return {
      allowed: true,
      lockedUntil: null,
      retryAfterSec: 0,
      failedAttempts: state.failedAttempts,
      remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - state.failedAttempts),
    };
  }

  public recordSuccess(key: string): void {
    this.records.delete(key);
  }
}

export function maskIpAddress(rawIp: string): string {
  const cleaned = rawIp.replace(/^::ffff:/, '').trim();
  if (!cleaned || cleaned === 'unknown') return 'Local session';
  if (cleaned === '127.0.0.1' || cleaned === '::1') return 'Localhost';
  const v4Parts = cleaned.split('.');
  if (v4Parts.length === 4) {
    return `${v4Parts[0]}.${v4Parts[1]}.*.*`;
  }
  const v6Parts = cleaned.split(':').filter(Boolean);
  if (v6Parts.length >= 2) {
    return `${v6Parts[0]}:${v6Parts[1]}:****`;
  }
  return 'Masked IP';
}

export function summarizeUserAgent(userAgent: string | undefined): string {
  if (!userAgent) return 'Web Browser';
  const ua = userAgent.toLowerCase();
  let browser = 'Browser';
  if (ua.includes('edg/')) browser = 'Edge';
  else if (ua.includes('chrome/') && !ua.includes('edg/')) browser = 'Chrome';
  else if (ua.includes('firefox/')) browser = 'Firefox';
  else if (ua.includes('safari/') && !ua.includes('chrome/')) browser = 'Safari';

  let os = '';
  if (ua.includes('windows')) os = 'Windows';
  else if (ua.includes('mac os') || ua.includes('macintosh')) os = 'macOS';
  else if (ua.includes('android')) os = 'Android';
  else if (ua.includes('iphone') || ua.includes('ipad')) os = 'iOS';
  else if (ua.includes('linux')) os = 'Linux';

  return os ? `${browser} on ${os}` : browser;
}
