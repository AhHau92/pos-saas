/**
 * Login lock: wrong passwords lock one login for a while, wherever they come from. Run: npm test
 */
import assert from "node:assert/strict";
import test from "node:test";
import { AppError, UnauthorizedError, WrongCredentialsError } from "../src/lib/errors";
import { assertLoginNotLocked, clearLoginFailures, LOGIN_LOCK, recordLoginFailure, withLoginLock } from "../src/lib/rate-limit";

const MIN = 60_000;
const locked = (key: string, now: number) => {
  try {
    assertLoginNotLocked(key, now);
    return false;
  } catch (e) {
    assert.ok(e instanceof AppError && e.status === 429);
    return true;
  }
};

test("5 wrong passwords within 15 minutes lock the login for 15 minutes", () => {
  const key = "test:shop:mandy";
  const t0 = 1_000_000;
  for (let i = 0; i < LOGIN_LOCK.maxFailures - 1; i++) recordLoginFailure(key, LOGIN_LOCK, t0 + i * MIN);
  assert.equal(locked(key, t0 + 5 * MIN), false, "4 wrong: still open");
  recordLoginFailure(key, LOGIN_LOCK, t0 + 5 * MIN);
  assert.equal(locked(key, t0 + 6 * MIN), true, "5th wrong: locked");
  assert.throws(() => assertLoginNotLocked(key, t0 + 6 * MIN), /locked for 14 more minutes/);
  assert.equal(locked(key, t0 + 5 * MIN + LOGIN_LOCK.lockMs + 1), false, "open again after 15 minutes");
  // other logins are not affected
  assert.equal(locked("test:shop:cathy", t0 + 6 * MIN), false);
});

test("wrong passwords far apart do not add up; a correct password starts again", () => {
  const key = "test:shop:slow";
  const t0 = 5_000_000;
  for (let i = 0; i < 10; i++) recordLoginFailure(key, LOGIN_LOCK, t0 + i * 20 * MIN);
  assert.equal(locked(key, t0 + 200 * MIN), false, "one every 20 minutes never locks");
  const key2 = "test:shop:fixed";
  for (let i = 0; i < 4; i++) recordLoginFailure(key2, LOGIN_LOCK, t0 + i * MIN);
  clearLoginFailures(key2);
  recordLoginFailure(key2, LOGIN_LOCK, t0 + 5 * MIN);
  assert.equal(locked(key2, t0 + 6 * MIN), false, "count restarted after a correct password");
});

test("withLoginLock: only wrong passwords count, success clears", async () => {
  const key = `test:with:${Date.now()}`;
  const wrong = () => Promise.reject(new WrongCredentialsError("Invalid shop code, login ID or password"));
  for (let i = 0; i < LOGIN_LOCK.maxFailures - 1; i++) await assert.rejects(withLoginLock(key, wrong), WrongCredentialsError);
  // refused for another reason (password was right): does not count
  await assert.rejects(withLoginLock(key, () => Promise.reject(new UnauthorizedError("Your account is disabled"))), /disabled/);
  assert.equal(await withLoginLock(key, async () => "ok"), "ok");
  // the count was cleared: 4 more wrong ones still do not lock
  for (let i = 0; i < LOGIN_LOCK.maxFailures - 1; i++) await assert.rejects(withLoginLock(key, wrong), WrongCredentialsError);
  await assert.rejects(withLoginLock(key, wrong), WrongCredentialsError);
  // now locked: even the right password is refused until the lock ends
  await assert.rejects(withLoginLock(key, async () => "ok"), (e: unknown) => e instanceof AppError && e.status === 429);
});
