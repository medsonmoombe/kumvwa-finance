/**
 * Injection token for the (optional) shared Redis client.
 *
 * It lives in its own file so `CacheService` and the Redis provider can both
 * import it without a circular evaluation at decoration time.
 */
export const REDIS = Symbol('REDIS');
