import { AppError, WrongCredentialsError } from "@/lib/errors";

/**
 * Minimal in-memory fixed-window rate limiter (per server process).
 * Good enough for login brute-force protection on a single instance;
 * move to Redis when running several app instances.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, options: { limit: number; windowMs: number }): void {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + options.windowMs });
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    return;
  }
  bucket.count += 1;
  if (bucket.count > options.limit) {
    const seconds = Math.ceil((bucket.resetAt - now) / 1000);
    throw new AppError(429, "TOO_MANY_REQUESTS", `Too many attempts. Please try again in ${seconds} seconds.`);
  }
}

/**
 * Login lock: too many WRONG passwords for one login (a shop's login ID, or a platform admin's email) locks it for a
 * while, wherever the attempts come from. The per-IP limit above alone is not enough: the IP is read from the
 * X-Forwarded-For header, which a client can fake (a new fake IP per attempt would never hit the limit).
 * In memory, per server process, like rateLimit. A correct password clears the count.
 */
export const LOGIN_LOCK = { maxFailures: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 } as const;

type FailureCount = { count: number; firstAt: number; lockedUntil: number };
const failures = new Map<string, FailureCount>();

/** 429 while the login is locked */
export function assertLoginNotLocked(key: string, now = Date.now()): void {
  const entry = failures.get(key);
  if (entry && entry.lockedUntil > now) {
    const minutes = Math.ceil((entry.lockedUntil - now) / 60_000);
    throw new AppError(
      429,
      "TOO_MANY_REQUESTS",
      `Too many wrong passwords. This login is locked for ${minutes} more minute${minutes === 1 ? "" : "s"}.`,
    );
  }
}

/** One wrong password: after LOGIN_LOCK.maxFailures within windowMs the login is locked for lockMs. */
export function recordLoginFailure(key: string, options: { maxFailures: number; windowMs: number; lockMs: number } = LOGIN_LOCK, now = Date.now()): void {
  let entry = failures.get(key);
  if (!entry || (entry.lockedUntil <= now && now - entry.firstAt > options.windowMs)) entry = { count: 0, firstAt: now, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= options.maxFailures) {
    entry.lockedUntil = now + options.lockMs;
    entry.count = 0;
    entry.firstAt = now;
  }
  failures.set(key, entry);
  if (failures.size > 10_000) {
    for (const [k, e] of failures) if (e.lockedUntil <= now && now - e.firstAt > options.windowMs) failures.delete(k);
  }
}

/** A correct password: start counting again */
export function clearLoginFailures(key: string): void {
  failures.delete(key);
}

/**
 * Runs a sign-in with the login lock: refused while locked, a wrong password (WrongCredentialsError) counts,
 * success clears the count. Other refusals (account disabled …) do not count — the password was right.
 */
export async function withLoginLock<T>(key: string, signIn: () => Promise<T>): Promise<T> {
  assertLoginNotLocked(key);
  try {
    const result = await signIn();
    clearLoginFailures(key);
    return result;
  } catch (error) {
    if (error instanceof WrongCredentialsError) recordLoginFailure(key);
    throw error;
  }
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}
