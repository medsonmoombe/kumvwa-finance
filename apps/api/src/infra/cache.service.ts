import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type Redis from 'ioredis';

import { REDIS } from './cache.constants';

/**
 * Where the last successful command was served from.
 * - `redis`  — the shared cache answered.
 * - `memory` — Redis is configured but unreachable; this process is serving
 *              from an in-memory map instead.
 */
export type CacheBackend = 'redis' | 'memory';

/** Cap on the fallback map, so a long Redis outage cannot become a leak. */
const MEMORY_MAX_KEYS = 5_000;

/**
 * How long to stop calling Redis after a failure. Without this, every request
 * during an outage pays a fresh connect/socket timeout; with it, at most one
 * request every 15s waits on the dead server.
 */
const RETRY_AFTER_MS = 15_000;

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

/**
 * Redis-first cache with an in-memory fallback.
 *
 * Redis is a shared convenience here (lockout counters, tenant-status cache,
 * download quotas), not a source of truth. A lender whose cache server is down
 * must still be able to sign in and open their loans, so:
 *
 *  - commands fail fast (the client runs with `enableOfflineQueue: false`),
 *  - a failure opens a 15s circuit instead of retrying per request,
 *  - every write falls back to a bounded in-process map, so the feature that
 *    relied on the key keeps working for that window.
 *
 * The trade-off is honest: counters held in memory are per-instance, so in a
 * multi-node deployment a Redis outage weakens (not removes) rate limiting
 * until Redis returns.
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);
  private readonly memory = new Map<string, MemoryEntry>();
  private downUntil = 0;
  private loggedDown = false;

  constructor(@Optional() @Inject(REDIS) private readonly redis: Redis | null = null) {}

  /** True when the shared cache can be used right now without waiting. */
  private get redisReady(): boolean {
    return this.redis !== null && this.redis.status === 'ready' && Date.now() >= this.downUntil;
  }

  private markDown(error: unknown): void {
    this.downUntil = Date.now() + RETRY_AFTER_MS;
    if (this.loggedDown) return;
    this.loggedDown = true;
    const reason = error instanceof Error ? error.message : 'unknown error';
    this.logger.warn(
      `Redis unavailable (${reason}). Serving cache from memory for ${RETRY_AFTER_MS / 1000}s`,
    );
  }

  private markUp(): void {
    if (this.loggedDown) {
      this.logger.log('Redis reachable again: shared cache resumed');
    }
    this.loggedDown = false;
    this.downUntil = 0;
  }

  async get(key: string): Promise<string | null> {
    if (this.redisReady) {
      try {
        const value = await this.redis!.get(key);
        if (value !== null) return value;
      } catch (error) {
        this.markDown(error);
      }
    }
    return this.memoryGet(key);
  }

  async set(key: string, value: string, ttlSec: number): Promise<void> {
    if (this.redisReady) {
      try {
        await this.redis!.set(key, value, 'EX', ttlSec);
        this.markUp();
        return;
      } catch (error) {
        this.markDown(error);
      }
    }
    this.memorySet(key, value, ttlSec);
  }

  async del(key: string): Promise<void> {
    this.memory.delete(key);
    if (!this.redisReady) return;
    try {
      await this.redis!.del(key);
      this.markUp();
    } catch (error) {
      this.markDown(error);
    }
  }

  /**
   * Atomic counter starting at 1 with a TTL, used for lockouts and quotas.
   * Returns the new value; the caller compares it against its own ceiling.
   */
  async incr(key: string, ttlSec: number): Promise<number> {
    if (this.redisReady) {
      try {
        const n = await this.redis!.incr(key);
        if (n === 1) await this.redis!.expire(key, ttlSec);
        this.markUp();
        return n;
      } catch (error) {
        this.markDown(error);
      }
    }
    return this.memoryIncr(key, ttlSec);
  }

  /**
   * Health probe that also decides whether the circuit may close again, so
   * `/health/ready` is the one place that retries a dead Redis early.
   */
  async backend(): Promise<CacheBackend> {
    if (!this.redis) return 'memory';
    if (this.redis.status !== 'ready' && Date.now() < this.downUntil) {
      return 'memory';
    }
    try {
      await this.redis.ping();
      this.markUp();
      return 'redis';
    } catch (error) {
      this.markDown(error);
      return 'memory';
    }
  }

  // ── fallback map ─────────────────────────────────────────────────────────

  private memoryGet(key: string): string | null {
    const hit = this.memory.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
      this.memory.delete(key);
      return null;
    }
    return hit.value;
  }

  private memorySet(key: string, value: string, ttlSec: number): void {
    this.memory.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
    this.prune();
  }

  private memoryIncr(key: string, ttlSec: number): number {
    const now = Date.now();
    const hit = this.memory.get(key);
    if (hit && hit.expiresAt > now) {
      const next = Number(hit.value) + 1;
      // The window, not the last hit, decides the expiry — otherwise a caller
      // that keeps retrying would extend its own lockout forever.
      this.memory.set(key, { value: String(next), expiresAt: hit.expiresAt });
      return next;
    }
    this.memory.set(key, { value: '1', expiresAt: now + ttlSec * 1000 });
    this.prune();
    return 1;
  }

  /** Drops expired entries, then the oldest, so the map stays bounded. */
  private prune(): void {
    if (this.memory.size <= MEMORY_MAX_KEYS) return;
    const now = Date.now();
    for (const [key, entry] of this.memory) {
      if (entry.expiresAt <= now) this.memory.delete(key);
    }
    while (this.memory.size > MEMORY_MAX_KEYS) {
      const oldest = this.memory.keys().next().value;
      if (oldest === undefined) break;
      this.memory.delete(oldest);
    }
  }
}
