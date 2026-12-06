import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimitError, SlidingWindowRateLimiter } from './rateLimiter';

test('enforces minimum spacing and max requests per window for bookingSubmit', () => {
  const limiter = new SlidingWindowRateLimiter('conservative'); // max 3 per min, 3s min interval
  let t = 1_000_000;

  limiter.consume('bookingSubmit', t);

  // Immediate retry violates 3s minimum spacing
  assert.throws(() => limiter.consume('bookingSubmit', t + 1000), RateLimitError);

  // 2nd and 3rd spaced 4s apart succeed
  t += 4000;
  limiter.consume('bookingSubmit', t);
  t += 4000;
  limiter.consume('bookingSubmit', t);

  // 4th within 60 seconds is blocked
  const blocked = limiter.check('bookingSubmit', t + 4000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterMs > 0);

  // Once window expires (60s after first request), request is allowed again
  const afterWindow = limiter.check('bookingSubmit', 1_000_000 + 60 * 1000 + 1);
  assert.equal(afterWindow.allowed, true);
});

test('triggerBackoff applies exponential cooldown for HTTP 429 responses', () => {
  const limiter = new SlidingWindowRateLimiter('standard');
  const t = 5_000_000;

  const firstCooldown = limiter.triggerBackoff('sheetsRead', t);
  assert.equal(firstCooldown, 15_000);

  const blocked = limiter.check('sheetsRead', t + 5_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterMs, 10_000);

  const secondCooldown = limiter.triggerBackoff('sheetsRead', t + 16_000);
  assert.equal(secondCooldown, 30_000);

  const headerCooldown = limiter.triggerBackoff('sheetsWrite', t, 45);
  assert.equal(headerCooldown, 45_000);
});

test('switching protection profile dynamically updates bucket limits', () => {
  const limiter = new SlidingWindowRateLimiter('standard');
  assert.equal(limiter.getSnapshot()[0].limit, 20); // sheetsRead standard

  limiter.setProfile('conservative');
  assert.equal(limiter.getProfile(), 'conservative');
  assert.equal(limiter.getSnapshot()[0].limit, 10);

  limiter.setProfile('high');
  assert.equal(limiter.getSnapshot()[0].limit, 40);
});
