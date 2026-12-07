import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV, type Env } from '../../config/env';
import type { EmailContent } from './templates';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly transport: Transporter | null;

  constructor(@Inject(ENV) private readonly env: Env) {
    if (env.SMTP_HOST) {
      this.logger.log(
        `EmailService: transport configured host=${env.SMTP_HOST} port=${env.SMTP_PORT} user=${env.SMTP_USER || '(none)'}`,
      );
      this.transport = createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
        // Reuse a handful of connections instead of a TLS handshake per
        // sign-in, and put a ceiling on every phase: an unreachable relay must
        // fail in seconds, not hold a socket open until the OS gives up.
        pool: true,
        maxConnections: 3,
        maxMessages: 50,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      });
    } else {
      this.logger.warn('EmailService: SMTP_HOST is not set. Emails will only be logged to console');
      this.transport = null;
    }
  }

  /**
   * Sends without the caller awaiting delivery.
   *
   * Every caller already persists an `EmailOutbox` row first, so the message is
   * durably recorded before it is handed to SMTP. Awaiting the relay added its
   * full latency (connect + TLS + handshake) to sign-in and OTP requests; this
   * keeps the request as fast as the database write that queues the mail.
   */
  sendInBackground(to: string, content: EmailContent): void {
    void this.send(to, content).catch((err: unknown) => {
      this.logger.error(
        `EmailService: background send threw to=${to} subject="${content.subject}" error=${(err as Error)?.message ?? err}`,
      );
    });
  }

  /**
   * One message, two renderings: `text` for clients that strip HTML and the
   * outbox record, `html` for everyone else. Both carry the same words, so a
   * code or a deadline can never exist in only one of them.
   */
  async send(to: string, content: EmailContent): Promise<void> {
    if (!this.transport) {
      this.logger.log(`EMAIL(dev-console) to=${to} subject="${content.subject}"`);
      return;
    }
    this.logger.log(`EmailService: sending to=${to} subject="${content.subject}"`);
    try {
      const info = await this.transport.sendMail({
        from: this.env.SMTP_FROM,
        to,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });
      this.logger.log(`EmailService: sent to=${to} messageId=${info.messageId}`);
    } catch (err) {
      this.logger.error(
        `EmailService: FAILED to send to=${to} subject="${content.subject}" error=${(err as Error).message}`,
      );
      this.logger.error(err);
    }
  }
}
