import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_LOCKOUT_MS,
  evaluatePasscodeStrength,
  LoginLockoutTracker,
  maskIpAddress,
  MAX_FAILED_ATTEMPTS,
  summarizeUserAgent,
} from './ownerSecurity';

test('evaluatePasscodeStrength rejects short, letter-only, number-only, and common passcodes', () => {
  assert.equal(evaluatePasscodeStrength('1234').valid, false);
  assert.equal(evaluatePasscodeStrength('abcdefgh').valid, false);
  assert.equal(evaluatePasscodeStrength('98765432').valid, false);
  assert.equal(evaluatePasscodeStrength('password123').valid, false);
  assert.equal(evaluatePasscodeStrength('voltgrid123').valid, false);

  const validFair = evaluatePasscodeStrength('fleet2026');
  assert.equal(validFair.valid, true);
  assert.ok(validFair.score >= 2);

  const validStrong = evaluatePasscodeStrength('Grid#Power2026!');
  assert.equal(validStrong.valid, true);
  assert.equal(validStrong.score, 4);
  assert.equal(validStrong.label, 'Very strong');
});

test('LoginLockoutTracker locks out after MAX_FAILED_ATTEMPTS and unlocks after cooldown', () => {
  const tracker = new LoginLockoutTracker();
  const t0 = 1_700_000_000_000;

  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) {
    const res = tracker.recordFailure('203.0.113.10', t0 + i * 1000);
    assert.equal(res.allowed, true);
    assert.equal(res.remainingAttempts, MAX_FAILED_ATTEMPTS - i);
  }

  // 5th failure triggers lockout
  const locked = tracker.recordFailure('203.0.113.10', t0 + 10_000);
  assert.equal(locked.allowed, false);
  assert.equal(locked.remainingAttempts, 0);
  assert.ok(locked.retryAfterSec >= Math.floor(BASE_LOCKOUT_MS / 1000));

  // Still locked mid-window
  const duringLock = tracker.check('203.0.113.10', t0 + 60_000);
  assert.equal(duringLock.allowed, false);
  assert.ok(duringLock.retryAfterSec > 0);

  // Unlocked once cooldown passes
  const afterLock = tracker.check('203.0.113.10', t0 + 10_000 + BASE_LOCKOUT_MS + 1000);
  assert.equal(afterLock.allowed, true);
  assert.equal(afterLock.remainingAttempts, MAX_FAILED_ATTEMPTS);

  // Success clears history completely
  tracker.recordFailure('203.0.113.10', t0 + 10_000 + BASE_LOCKOUT_MS + 2000);
  tracker.recordSuccess('203.0.113.10');
  const cleared = tracker.check('203.0.113.10', t0 + 10_000 + BASE_LOCKOUT_MS + 3000);
  assert.equal(cleared.failedAttempts, 0);
  assert.equal(cleared.remainingAttempts, MAX_FAILED_ATTEMPTS);
});

test('maskIpAddress and summarizeUserAgent anonymize and format session details cleanly', () => {
  assert.equal(maskIpAddress('192.168.1.44'), '192.168.*.*');
  assert.equal(maskIpAddress('::ffff:10.0.4.12'), '10.0.*.*');
  assert.equal(maskIpAddress('127.0.0.1'), 'Localhost');
  assert.equal(
    summarizeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'),
    'Chrome on macOS'
  );
  assert.equal(summarizeUserAgent(undefined), 'Web Browser');
});
