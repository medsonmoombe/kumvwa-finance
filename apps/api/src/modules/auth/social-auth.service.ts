import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

import { ENV, type Env } from '../../config/env';

export type SocialProvider = 'google' | 'apple';

export interface SocialIdentity {
  email: string;
  emailVerified: boolean;
  firstName?: string;
  lastName?: string;
}

const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const APPLE_JWKS = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));

/**
 * Verifies a provider ID token before any account is touched.
 *
 * Only OIDC-signed tokens from the provider's published keys are accepted, and
 * only for OUR client IDs, otherwise a token minted for any other app could
 * mint a Kumvwa account. No access tokens, no implicit flow.
 */
@Injectable()
export class SocialAuthService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Which providers this deployment can actually verify. */
  providers(): SocialProvider[] {
    const out: SocialProvider[] = [];
    if (this.env.GOOGLE_CLIENT_IDS.length > 0) out.push('google');
    if (this.env.APPLE_CLIENT_ID.trim()) out.push('apple');
    return out;
  }

  async verify(provider: string, idToken: string): Promise<SocialIdentity> {
    if (provider === 'google') {
      if (this.env.GOOGLE_CLIENT_IDS.length === 0) {
        throw new ServiceUnavailableException('Google sign-in is not configured on this server');
      }
      const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: this.env.GOOGLE_CLIENT_IDS,
      });
      return this.identityFrom(payload, provider);
    }

    if (provider === 'apple') {
      if (!this.env.APPLE_CLIENT_ID.trim()) {
        throw new ServiceUnavailableException('Apple sign-in is not configured on this server');
      }
      const { payload } = await jwtVerify(idToken, APPLE_JWKS, {
        issuer: 'https://appleid.apple.com',
        audience: this.env.APPLE_CLIENT_ID.trim(),
      });
      return this.identityFrom(payload, provider);
    }

    throw new BadRequestException('Unsupported sign-in provider');
  }

  private identityFrom(payload: JWTPayload, provider: SocialProvider): SocialIdentity {
    const email = typeof payload.email === 'string' ? payload.email : '';
    if (!email) {
      throw new UnauthorizedException('The provider did not share an email address');
    }
    // Google sends a boolean; Apple has historically sent the string "true".
    const verified = payload.email_verified === true || payload.email_verified === 'true';
    // Apple only returns a name on the first consent, and never in the token.
    const given = provider === 'google' ? payload.given_name : undefined;
    const family = provider === 'google' ? payload.family_name : undefined;
    return {
      email: email.toLowerCase(),
      emailVerified: verified,
      firstName: typeof given === 'string' ? given : undefined,
      lastName: typeof family === 'string' ? family : undefined,
    };
  }
}
