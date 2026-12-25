import Redis from 'ioredis';

const MAX_IN_MEMORY_KEYS = 10_000;
const REDIS_RATE_LIMIT_SCRIPT = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
if pttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return {current, pttl}
`;

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

export class SharedRateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private redisClient: Redis | null = null;
  private redisDisabled = false;
  private writeOps = 0;

  constructor(private readonly namespace: string) {}

  private getRedisClient(): Redis | null {
    if (this.redisDisabled || process.env.JEST_WORKER_ID !== undefined) {
      return null;
    }
    const redisUrl = process.env.REDIS_URL;
    const redisHost = process.env.REDIS_HOST;
    if (!redisUrl && !redisHost) {
      return null;
    }
    if (!this.redisClient) {
      this.redisClient = redisUrl
        ? new Redis(redisUrl, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
          })
        : new Redis({
            host: redisHost || 'localhost',
            port: Number(process.env.REDIS_PORT || 6381),
            password: process.env.REDIS_PASSWORD || undefined,
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
          });
      this.redisClient.on('error', () => {
        // Gracefully degrade to bounded in-memory limiter if Redis is unavailable
      });
    }
    return this.redisClient;
  }

  private evictExpired(now: number) {
    for (const [k, entry] of this.hits.entries()) {
      if (entry.resetAt <= now) {
        this.hits.delete(k);
      }
    }
    while (this.hits.size >= MAX_IN_MEMORY_KEYS) {
      const oldestKey = this.hits.keys().next().value;
      if (!oldestKey) break;
      this.hits.delete(oldestKey);
    }
  }

  async consume(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const client = this.getRedisClient();
    if (client) {
      try {
        if (client.status === 'wait') {
          await client.connect();
        }
        const redisKey = `semay:rl:${this.namespace}:${key}`;
        const raw = (await client.eval(
          REDIS_RATE_LIMIT_SCRIPT,
          1,
          redisKey,
          String(windowMs),
        )) as [number, number];
        const count = Number(raw?.[0] || 0);
        const pttl = Math.max(0, Number(raw?.[1] || windowMs));
        if (count > limit) {
          return {
            allowed: false,
            retryAfterSec: Math.max(1, Math.ceil(pttl / 1000)),
          };
        }
        return { allowed: true, retryAfterSec: 0 };
      } catch {
        // Fallback to bounded in-memory limiter below
      }
    }

    const now = Date.now();
    this.writeOps += 1;
    if (this.writeOps % 100 === 0 || this.hits.size >= MAX_IN_MEMORY_KEYS) {
      this.evictExpired(now);
    }

    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }

    if (entry.count >= limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }

    entry.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  async close(): Promise<void> {
    this.hits.clear();
    if (this.redisClient) {
      const client = this.redisClient;
      this.redisClient = null;
      this.redisDisabled = true;
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    }
  }
}

export function createOptionalRedisClient(): Redis | null {
  if (process.env.JEST_WORKER_ID !== undefined) {
    return null;
  }
  const redisUrl = process.env.REDIS_URL;
  const redisHost = process.env.REDIS_HOST;
  if (!redisUrl && !redisHost) {
    return null;
  }
  const client = redisUrl
    ? new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      })
    : new Redis({
        host: redisHost || 'localhost',
        port: Number(process.env.REDIS_PORT || 6381),
        password: process.env.REDIS_PASSWORD || undefined,
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      });
  client.on('error', () => {
    // Callers handle degraded fallback
  });
  return client;
}

/**
 * Redis-backed ephemeral JSON store (e.g. single-use OAuth exchange codes)
 * with a bounded in-memory TTL fallback when Redis is unavailable.
 */
export class SharedEphemeralStore<T = any> {
  private readonly fallback = new Map<
    string,
    { data: T; expiresAt: number }
  >();
  private redisClient: Redis | null = null;
  private redisDisabled = false;

  constructor(private readonly namespace: string) {}

  private getClient(): Redis | null {
    if (this.redisDisabled) return null;
    if (!this.redisClient) {
      this.redisClient = createOptionalRedisClient();
    }
    return this.redisClient;
  }

  private pruneFallback(now: number) {
    for (const [k, entry] of this.fallback.entries()) {
      if (entry.expiresAt <= now) {
        this.fallback.delete(k);
      }
    }
    while (this.fallback.size >= MAX_IN_MEMORY_KEYS) {
      const oldest = this.fallback.keys().next().value;
      if (!oldest) break;
      this.fallback.delete(oldest);
    }
  }

  async setOnce(key: string, data: T, ttlMs: number): Promise<void> {
    const client = this.getClient();
    const redisKey = `semay:ephemeral:${this.namespace}:${key}`;
    if (client) {
      try {
        if (client.status === 'wait') {
          await client.connect();
        }
        await client.set(redisKey, JSON.stringify(data), 'PX', ttlMs);
        return;
      } catch {
        // Fallback to bounded in-memory store
      }
    }

    const now = Date.now();
    this.pruneFallback(now);
    this.fallback.set(key, { data, expiresAt: now + ttlMs });
  }

  async takeOnce(key: string): Promise<T | null> {
    const client = this.getClient();
    const redisKey = `semay:ephemeral:${this.namespace}:${key}`;
    if (client) {
      try {
        if (client.status === 'wait') {
          await client.connect();
        }
        const raw =
          typeof (client as any).getdel === 'function'
            ? await (client as any).getdel(redisKey)
            : await client.get(redisKey).then(async (val) => {
                if (val !== null) await client.del(redisKey);
                return val;
              });
        if (raw) {
          return JSON.parse(raw) as T;
        }
      } catch {
        // Check fallback store if Redis errored mid-flight
      }
    }

    const now = Date.now();
    this.pruneFallback(now);
    const entry = this.fallback.get(key);
    this.fallback.delete(key);
    if (!entry || entry.expiresAt <= now) {
      return null;
    }
    return entry.data;
  }

  async close(): Promise<void> {
    this.fallback.clear();
    if (this.redisClient) {
      const client = this.redisClient;
      this.redisClient = null;
      this.redisDisabled = true;
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    }
  }
}
