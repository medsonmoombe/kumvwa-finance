import type Redis from 'ioredis';

import { CacheService } from './cache.service';

/** A client that is connected according to `status` but fails every command. */
function failingRedis(): Redis {
  const reject = () => Promise.reject(new Error('ECONNREFUSED'));
  return {
    status: 'ready',
    get: reject,
    set: reject,
    del: reject,
    incr: reject,
    expire: reject,
    ping: reject,
  } as unknown as Redis;
}

describe('CacheService', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('serves reads and writes with no Redis client at all', async () => {
    const cache = new CacheService(null);
    await cache.set('k', 'v', 60);
    expect(await cache.get('k')).toBe('v');
    expect(await cache.get('missing')).toBeNull();
  });

  it('counts up and clears', async () => {
    const cache = new CacheService(null);
    expect(await cache.incr('c', 60)).toBe(1);
    expect(await cache.incr('c', 60)).toBe(2);
    await cache.del('c');
    expect(await cache.get('c')).toBeNull();
  });

  it('expires a key once its TTL has passed', async () => {
    jest.useFakeTimers();
    const cache = new CacheService(null);
    await cache.set('k', 'v', 1);
    jest.advanceTimersByTime(1_500);
    expect(await cache.get('k')).toBeNull();
  });

  it('keeps working when Redis accepts the connection but rejects commands', async () => {
    const cache = new CacheService(failingRedis());

    await cache.set('lockout', '3', 60);
    expect(await cache.get('lockout')).toBe('3');
    expect(await cache.incr('lockout', 60)).toBe(4);
    expect(await cache.backend()).toBe('memory');
  });

  it('never lets a Redis failure escape to the caller', async () => {
    const cache = new CacheService(failingRedis());
    await expect(cache.set('a', 'b', 60)).resolves.toBeUndefined();
    await expect(cache.del('a')).resolves.toBeUndefined();
    await expect(cache.incr('n', 60)).resolves.toBe(1);
  });
});
