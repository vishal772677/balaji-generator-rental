export type RateLimitBucket = 'sheetsRead' | 'sheetsWrite' | 'bookingSubmit' | 'ownerAuth' | 'catalogWrite';

export type RateLimitProfile = 'conservative' | 'standard' | 'high';

export interface BucketRule {
  label: string;
  maxRequests: number;
  windowMs: number;
  minIntervalMs: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
  limit: number;
  reason?: string;
}

export interface BucketStatus {
  bucket: RateLimitBucket;
  label: string;
  used: number;
  limit: number;
  remaining: number;
  windowMs: number;
  cooldownRemainingMs: number;
}

export const RATE_LIMIT_PROFILES: Record<RateLimitProfile, Record<RateLimitBucket, BucketRule>> = {
  conservative: {
    sheetsRead: { label: 'Catalog Pulls (Sheets)', maxRequests: 10, windowMs: 60 * 1000, minIntervalMs: 2000 },
    sheetsWrite: { label: 'Sheet Writes & Updates', maxRequests: 6, windowMs: 60 * 1000, minIntervalMs: 2500 },
    bookingSubmit: { label: 'Customer Bookings', maxRequests: 3, windowMs: 60 * 1000, minIntervalMs: 3000 },
    ownerAuth: { label: 'Owner Sign-In', maxRequests: 10, windowMs: 60 * 1000, minIntervalMs: 500 },
    catalogWrite: { label: 'Catalog Updates', maxRequests: 30, windowMs: 60 * 1000, minIntervalMs: 0 },
  },
  standard: {
    sheetsRead: { label: 'Catalog Pulls (Sheets)', maxRequests: 20, windowMs: 60 * 1000, minIntervalMs: 1000 },
    sheetsWrite: { label: 'Sheet Writes & Updates', maxRequests: 12, windowMs: 60 * 1000, minIntervalMs: 1500 },
    bookingSubmit: { label: 'Customer Bookings', maxRequests: 5, windowMs: 60 * 1000, minIntervalMs: 2000 },
    ownerAuth: { label: 'Owner Sign-In', maxRequests: 15, windowMs: 60 * 1000, minIntervalMs: 350 },
    catalogWrite: { label: 'Catalog Updates', maxRequests: 60, windowMs: 60 * 1000, minIntervalMs: 0 },
  },
  high: {
    sheetsRead: { label: 'Catalog Pulls (Sheets)', maxRequests: 40, windowMs: 60 * 1000, minIntervalMs: 500 },
    sheetsWrite: { label: 'Sheet Writes & Updates', maxRequests: 24, windowMs: 60 * 1000, minIntervalMs: 750 },
    bookingSubmit: { label: 'Customer Bookings', maxRequests: 10, windowMs: 60 * 1000, minIntervalMs: 1000 },
    ownerAuth: { label: 'Owner Sign-In', maxRequests: 25, windowMs: 60 * 1000, minIntervalMs: 250 },
    catalogWrite: { label: 'Catalog Updates', maxRequests: 100, windowMs: 60 * 1000, minIntervalMs: 0 },
  },
};

export class RateLimitError extends Error {
  bucket: RateLimitBucket;
  retryAfterMs: number;

  constructor(bucket: RateLimitBucket, retryAfterMs: number, message: string) {
    super(message);
    this.name = 'RateLimitError';
    this.bucket = bucket;
    this.retryAfterMs = retryAfterMs;
  }
}

export class SlidingWindowRateLimiter {
  private profile: RateLimitProfile;
  private rules: Record<RateLimitBucket, BucketRule>;
  private timestamps: Record<RateLimitBucket, number[]>;
  private cooldownUntil: Record<RateLimitBucket, number>;
  private backoffLevel: Record<RateLimitBucket, number>;
  private listeners: Set<() => void>;

  constructor(initialProfile: RateLimitProfile = 'standard') {
    this.profile = initialProfile;
    this.rules = { ...RATE_LIMIT_PROFILES[initialProfile] };
    this.timestamps = {
      sheetsRead: [],
      sheetsWrite: [],
      bookingSubmit: [],
      ownerAuth: [],
      catalogWrite: [],
    };
    this.cooldownUntil = {
      sheetsRead: 0,
      sheetsWrite: 0,
      bookingSubmit: 0,
      ownerAuth: 0,
      catalogWrite: 0,
    };
    this.backoffLevel = {
      sheetsRead: 0,
      sheetsWrite: 0,
      bookingSubmit: 0,
      ownerAuth: 0,
      catalogWrite: 0,
    };
    this.listeners = new Set();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  getProfile(): RateLimitProfile {
    return this.profile;
  }

  setProfile(profile: RateLimitProfile): void {
    this.profile = profile;
    this.rules = { ...RATE_LIMIT_PROFILES[profile] };
    this.notify();
  }

  private prune(bucket: RateLimitBucket, now: number): number[] {
    const windowStart = now - this.rules[bucket].windowMs;
    const active = this.timestamps[bucket].filter((ts) => ts > windowStart);
    this.timestamps[bucket] = active;
    return active;
  }

  check(bucket: RateLimitBucket, now = Date.now()): RateLimitCheckResult {
    const rule = this.rules[bucket];
    const active = this.prune(bucket, now);

    const cooldownRemaining = this.cooldownUntil[bucket] - now;
    if (cooldownRemaining > 0) {
      const waitSec = Math.ceil(cooldownRemaining / 1000);
      return {
        allowed: false,
        retryAfterMs: cooldownRemaining,
        remaining: 0,
        limit: rule.maxRequests,
        reason: `${rule.label} is cooling down to protect quota. Try again in ${waitSec}s.`,
      };
    }

    const lastRequest = active.length > 0 ? active[active.length - 1] : 0;
    const sinceLast = now - lastRequest;
    if (lastRequest > 0 && sinceLast < rule.minIntervalMs) {
      const retryAfterMs = rule.minIntervalMs - sinceLast;
      const waitSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
      return {
        allowed: false,
        retryAfterMs,
        remaining: Math.max(0, rule.maxRequests - active.length),
        limit: rule.maxRequests,
        reason: `${rule.label} throttled to prevent rapid retries. Wait ${waitSec}s.`,
      };
    }

    if (active.length >= rule.maxRequests) {
      const oldest = active[0];
      const retryAfterMs = Math.max(1000, oldest + rule.windowMs - now);
      const waitSec = Math.ceil(retryAfterMs / 1000);
      return {
        allowed: false,
        retryAfterMs,
        remaining: 0,
        limit: rule.maxRequests,
        reason: `${rule.label} limit reached (${rule.maxRequests} requests). Try again in ${waitSec}s.`,
      };
    }

    return {
      allowed: true,
      retryAfterMs: 0,
      remaining: rule.maxRequests - active.length,
      limit: rule.maxRequests,
    };
  }

  consume(bucket: RateLimitBucket, now = Date.now()): RateLimitCheckResult {
    const checkResult = this.check(bucket, now);
    if (!checkResult.allowed) {
      throw new RateLimitError(
        bucket,
        checkResult.retryAfterMs,
        checkResult.reason ?? 'Rate limit exceeded. Please wait before retrying.'
      );
    }

    this.timestamps[bucket].push(now);
    this.backoffLevel[bucket] = 0;
    this.notify();

    return {
      allowed: true,
      retryAfterMs: 0,
      remaining: Math.max(0, checkResult.remaining - 1),
      limit: checkResult.limit,
    };
  }

  triggerBackoff(bucket: RateLimitBucket, now = Date.now(), retryAfterSeconds?: number): number {
    const level = Math.min(4, this.backoffLevel[bucket] + 1);
    this.backoffLevel[bucket] = level;

    const computedMs =
      retryAfterSeconds && retryAfterSeconds > 0
        ? retryAfterSeconds * 1000
        : Math.min(120_000, 15_000 * Math.pow(2, level - 1));

    this.cooldownUntil[bucket] = now + computedMs;
    this.notify();
    return computedMs;
  }

  reset(bucket?: RateLimitBucket): void {
    const buckets: RateLimitBucket[] = bucket
      ? [bucket]
      : ['sheetsRead', 'sheetsWrite', 'bookingSubmit', 'ownerAuth', 'catalogWrite'];
    for (const key of buckets) {
      this.timestamps[key] = [];
      this.cooldownUntil[key] = 0;
      this.backoffLevel[key] = 0;
    }
    this.notify();
  }

  getSnapshot(now = Date.now()): BucketStatus[] {
    const buckets: RateLimitBucket[] = ['sheetsRead', 'sheetsWrite', 'bookingSubmit', 'ownerAuth', 'catalogWrite'];
    return buckets.map((bucket) => {
      const rule = this.rules[bucket];
      const active = this.prune(bucket, now);
      const cooldownRemainingMs = Math.max(0, this.cooldownUntil[bucket] - now);
      return {
        bucket,
        label: rule.label,
        used: active.length,
        limit: rule.maxRequests,
        remaining: Math.max(0, rule.maxRequests - active.length),
        windowMs: rule.windowMs,
        cooldownRemainingMs,
      };
    });
  }
}

export const appRateLimiter = new SlidingWindowRateLimiter('standard');
