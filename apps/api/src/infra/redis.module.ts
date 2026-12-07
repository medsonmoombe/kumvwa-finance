import { Global, Logger, Module } from '@nestjs/common';
import Redis from 'ioredis';

import { ENV, type Env } from '../config/env';
import { REDIS } from './cache.constants';
import { CacheService } from './cache.service';

export { REDIS };

/** Values that mean "run on the in-process cache only". */
const DISABLED = new Set(['', 'off', 'none', 'memory']);

/**
 * Builds the shared Redis client, or `null` when the cache is turned off.
 *
 * Every option here exists to protect request latency: the API reads this
 * cache on guarded routes, so a Redis that is down must cost one fast failure
 * — not a 2-retry connect storm per request. `enableOfflineQueue: false` makes
 * a command on a disconnected client reject immediately, and the short
 * timeouts bound the worst case when the TCP connection hangs instead of
 * refusing.
 */
export function createRedisClient(env: Env): Redis | null {
  const url = (env.REDIS_URL ?? '').trim();
  if (DISABLED.has(url.toLowerCase())) {
    new Logger('RedisModule').warn(
      'REDIS_URL is off. Caching, lockout counters and quotas run in-process on this instance',
    );
    return null;
  }

  const client = new Redis(url, {
    connectTimeout: 1_000,
    commandTimeout: 1_000,
    maxRetriesPerRequest: 1,
    // Reject while down instead of queueing: a queued command still has to be
    // waited on by the HTTP request that issued it.
    enableOfflineQueue: false,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy: (attempt) => Math.min(attempt * 250, 10_000),
  });

  // ioredis emits `error` on every reconnect attempt. CacheService reports the
  // outage once; without a listener here Node would treat it as unhandled.
  client.on('error', () => {});

  return client;
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: (env: Env) => createRedisClient(env),
    },
    CacheService,
  ],
  exports: [REDIS, CacheService],
})
export class RedisModule {}
