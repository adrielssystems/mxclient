import { timingSafeEqual } from "node:crypto";

/**
 * timingSafeCompare
 * Compares two strings in a way that prevents timing attacks.
 */
export function timingSafeCompare(userInput, secretKey) {
  if (!userInput || !secretKey) return false;
  
  const userBuf = Buffer.from(userInput);
  const secretBuf = Buffer.from(secretKey);

  if (userBuf.length !== secretBuf.length) {
    // We still do a dummy comparison to help mask the source of the timing difference
    timingSafeEqual(secretBuf, secretBuf);
    return false;
  }

  return timingSafeEqual(userBuf, secretBuf);
}

/**
 * Simple In-Memory Rate Limiter Middleware Factory
 */
const rateLimitMap = new Map();
const MAX_RATE_LIMIT_ENTRIES = 10000;

function getClientIp(c) {
  const realIp = c.req.header("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

export const rateLimiter = (options) => {
  const { windowMs, max, message, keyPrefix = "global" } = options;

  return async (c, next) => {
    const ip = getClientIp(c);
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const windowStart = now - windowMs;

    if (rateLimitMap.size > MAX_RATE_LIMIT_ENTRIES) {
      for (const [k, v] of rateLimitMap.entries()) {
        if (!v.requests.some((ts) => ts > windowStart)) {
          rateLimitMap.delete(k);
        }
      }
    }

    const userData = rateLimitMap.get(key) || { requests: [], lastReset: now };
    userData.requests = userData.requests.filter((timestamp) => timestamp > windowStart);

    if (userData.requests.length >= max) {
      return c.json({ error: message || "Too many requests" }, 429);
    }

    userData.requests.push(now);
    rateLimitMap.set(key, userData);

    await next();
  };
};
