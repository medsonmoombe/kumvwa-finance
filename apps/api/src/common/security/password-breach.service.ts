import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { ENV, type Env } from '../../config/env';
import { Inject } from '@nestjs/common';

/**
 * Refuses passwords that appear in known breach corpora.
 *
 * Uses Have I Been Pwned's k-anonymity range API: only the first five hex
 * characters of the SHA-1 are sent, and the matching is done locally against
 * the returned suffix list, the password never leaves this process.
 *
 * Network failure fails OPEN: an outage at HIBP must not stop a lender signing
 * up. The rule is additive to length/complexity, never the only gate.
 */
@Injectable()
export class PasswordBreachService {
  private readonly logger = new Logger('PasswordBreach');

  constructor(@Inject(ENV) private readonly env: Env) {}

  async assertNotBreached(password: string): Promise<void> {
    if (this.env.PASSWORD_BREACH_CHECK !== 'enabled') return;
    // Dev and CI must not depend on an external service; prod enforces it.
    if (this.env.NODE_ENV !== 'prod') return;

    const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
        signal: controller.signal,
        headers: { 'Add-Padding': 'true' },
      });
      clearTimeout(timer);
      if (!res.ok) return;

      const body = await res.text();
      const hit = body
        .split('\n')
        .map((line) => line.trim().split(':'))
        .find(([s]) => s === suffix);
      const count = hit ? Number.parseInt(hit[1] ?? '0', 10) : 0;
      if (count > 0) {
        throw new BadRequestException(
          'That password has appeared in a known data breach. Choose a password you have not used elsewhere.',
        );
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      // Timeout / DNS / 429 — fail open and let the complexity rules stand.
      this.logger.warn(`Breach check skipped: ${(error as Error).message}`);
    }
  }
}
