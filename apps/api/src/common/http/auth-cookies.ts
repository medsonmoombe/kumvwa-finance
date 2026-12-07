import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';

import type { Env } from '../../config/env';

/**
 * The console keeps its long-lived credentials in cookies the browser cannot
 * read (httpOnly), so an XSS payload can no longer lift a 30-day refresh token
 * or a trusted-device token out of localStorage. Mobile clients are unaffected:
 * they have no cookie jar worth trusting and keep the token in the platform
 * keystore, so the API only withholds the token from the response body when the
 * caller identifies itself as the console.
 */
export const REFRESH_COOKIE = 'kx_refresh';
export const DEVICE_COOKIE = 'kx_device';

/** Scoped to the auth routes: no other request ever carries these cookies. */
const COOKIE_PATH = '/api/v1/auth';

export function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.cookie;
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return undefined;
}

function serialise(env: Env, name: string, value: string, maxAgeSec: number): string {
  const sameSite = env.COOKIE_SAMESITE;
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${COOKIE_PATH}`,
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    `SameSite=${sameSite === 'none' ? 'None' : sameSite === 'lax' ? 'Lax' : 'Strict'}`,
  ];
  // SameSite=None is only honoured on Secure cookies; prod is HTTPS anyway.
  if (env.NODE_ENV === 'prod' || sameSite === 'none') attrs.push('Secure');
  return attrs.join('; ');
}

function expired(env: Env, name: string): string {
  const sameSite = env.COOKIE_SAMESITE;
  const attrs = [
    `${name}=`,
    `Path=${COOKIE_PATH}`,
    'Max-Age=0',
    'HttpOnly',
    `SameSite=${sameSite === 'none' ? 'None' : sameSite === 'lax' ? 'Lax' : 'Strict'}`,
  ];
  if (env.NODE_ENV === 'prod' || sameSite === 'none') attrs.push('Secure');
  return attrs.join('; ');
}

export function refreshCookie(env: Env, token: string): string {
  return serialise(env, REFRESH_COOKIE, token, env.REFRESH_TOKEN_TTL_DAYS * 86_400);
}

export function deviceCookie(env: Env, token: string): string {
  return serialise(env, DEVICE_COOKIE, token, env.TRUSTED_DEVICE_DAYS * 86_400);
}

export function clearRefreshCookie(env: Env): string {
  return expired(env, REFRESH_COOKIE);
}

export function clearDeviceCookie(env: Env): string {
  return expired(env, DEVICE_COOKIE);
}

/**
 * Rejects a cookie-authenticated call made from another site.
 *
 * When console and API are on different sites the refresh cookie must be
 * SameSite=None, and a browser then attaches it to requests started by ANY
 * page — including one the user never meant to visit. The Origin header is the
 * browser's own attestation of who started the request, so a cross-site POST is
 * refused before a stored token is read or rotated. Requests without an Origin
 * come from the mobile app (which never sends cookies), so they pass.
 */
export function assertTrustedOrigin(req: Request, allowed: string[]): void {
  const origin = req.headers.origin;
  // No Origin header: not a browser navigation, nothing cookie-driven to guard.
  if (!origin || allowed.length === 0) return;
  if (allowed.includes(origin)) return;
  throw new ForbiddenException('Request origin is not allowed');
}

/** `true` when the caller is the browser console (cookies, no tokens in JSON). */
export function isConsoleClient(req: Request): boolean {
  return String(req.headers['x-client'] ?? '').toLowerCase() === 'console';
}
