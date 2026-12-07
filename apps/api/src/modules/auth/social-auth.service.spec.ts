import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';

import type { Env } from '../../config/env';
import { SocialAuthService } from './social-auth.service';

function service(google: string[], apple: string) {
  return new SocialAuthService({
    GOOGLE_CLIENT_IDS: google,
    APPLE_CLIENT_ID: apple,
  } as Env);
}

describe('SocialAuthService', () => {
  it('reports only the providers it can verify', () => {
    expect(service([], '').providers()).toEqual([]);
    expect(service(['web-client'], '').providers()).toEqual(['google']);
    expect(service([], 'zm.com.kumvwa.client').providers()).toEqual(['apple']);
    expect(service(['web-client'], 'zm.com.kumvwa.client').providers()).toEqual([
      'google',
      'apple',
    ]);
  });

  it('refuses instead of half-working when a provider is not configured', async () => {
    await expect(service([], '').verify('google', 'token')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(service([], '').verify('apple', 'token')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('rejects an unknown provider before touching any keys', async () => {
    await expect(service(['web-client'], '').verify('facebook', 'token')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
