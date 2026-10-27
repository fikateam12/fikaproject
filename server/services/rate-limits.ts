import { deleteRateLimitsBefore, hitRateLimit } from "../models/rate-limits";

// Fixed-window request counting shared by every API instance through PostgreSQL (SRS 3.1, 8.3).

/** SRS 8.3: at most 10 attempts a minute per IP address or phone number. */
export const DEFAULT_LIMIT = { max: 10, windowMs: 60_000 };

/** Counts one request under key; says whether it is allowed and, if not, when to retry (seconds). */
export async function consumeRateLimit(
  key: string,
  limit: { max: number; windowMs: number } = DEFAULT_LIMIT,
  now = Date.now(),
): Promise<{ allowed: boolean; retryAfter: number }> {
  const windowStart = Math.floor(now / limit.windowMs) * limit.windowMs;
  const hits = await hitRateLimit(key, new Date(windowStart));
  return { allowed: hits <= limit.max, retryAfter: Math.ceil((windowStart + limit.windowMs - now) / 1000) };
}

/** Drops counters whose window ended long ago (the table is UNLOGGED scratch space). */
export function purgeRateLimits(olderThanMs = 60 * 60_000): Promise<number> {
  return deleteRateLimitsBefore(new Date(Date.now() - olderThanMs));
}
