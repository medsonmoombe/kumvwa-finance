import 'dotenv/config';
import 'reflect-metadata';

import * as Sentry from '@sentry/node';
import compression from 'compression';

import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  ValidationPipe,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { loadEnv } from './config/env';
import { MAX_RECONCILE_ATTEMPTS, PaymentsService } from './modules/payments/payments.service';

/** Recursively turns BigInt into its decimal string, for JSON output only. */
function bigintToString(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(bigintToString);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, bigintToString(v)]),
    );
  }
  return value;
}

/** Keeps money BigInts from becoming 500s at the express serialiser. */
@Injectable()
class BigIntJsonInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map(bigintToString));
  }
}

async function bootstrap(): Promise<void> {
  const env = loadEnv();

  // Error tracking is opt-in: with no DSN the API behaves exactly as before.
  if (env.SENTRY_DSN) {
    Sentry.init({
      dsn: env.SENTRY_DSN,
      environment: env.NODE_ENV,
      // Errors always; a light trace sample keeps the bill predictable.
      tracesSampleRate: 0.1,
    });
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    // Keep the raw request body so payment webhooks can verify an HMAC
    // signature over the exact bytes the provider signed.
    rawBody: true,
  });
  app.useLogger(app.get(Logger));

  // The boot guard allows sandbox in prod only through the explicit opt-in
  // flag, so say so loudly in the deploy logs — a simulated rail must never
  // be invisible while real borrowers press "Pay".
  if (env.PAYMENTS_ALLOW_SANDBOX_IN_PROD) {
    app
      .get(Logger)
      .warn(
        'PAYMENTS: running the SANDBOX rail in prod. Every charge approves without moving money. Set PAYMENTS_DRIVER=live with real provider credentials before taking real payments.',
      );
  }

  // Every managed host (Render, Fly, Heroku, Cloudflare) terminates TLS in
  // front of the app, so the socket's peer is the proxy, not the client.
  // Without this, `req.ip` is the load balancer for every request: the throttler
  // would put all callers in ONE bucket (100 requests/min platform-wide, and
  // 5-10/min on auth), and the audit log would record the proxy's address
  // instead of the borrower's. `1` = trust exactly one hop.
  app.set('trust proxy', 1);

  const isProd = env.NODE_ENV === 'prod';
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          // Swagger UI injects inline script/styles; it is served in dev only,
          // so prod can stay strict without breaking the docs page.
          scriptSrc: isProd ? ["'self'"] : ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: isProd ? ["'self'"] : ["'self'", 'http://localhost:*', 'ws://localhost:*'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      // The console opens presigned MinIO/S3 objects, cross-origin by design.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // Correlate an API response with its log line (pino already mints req.id).
  app.use((req: Request, res: Response, next: NextFunction) => {
    // pino-http's genReqId() yields a UUID string; the type is deliberately
    // broad, so only primitive ids are echoed back.
    const id = req.id;
    res.setHeader('X-Request-Id', typeof id === 'string' || typeof id === 'number' ? `${id}` : '');
    next();
  });

  // JSON and CSV responses are large; without this every dashboard payload
  // travels uncompressed.
  app.use(compression());

  app.enableCors({
    origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : true, // true = DEV only
    // The console's refresh token is an httpOnly cookie, so the browser has to
    // be allowed to send credentials. The cookie is SameSite per
    // COOKIE_SAMESITE (strict when console and API share a domain, none when
    // they are separate sites), and the refresh/logout routes additionally
    // require a matching Origin (see CookieOriginGuard).
    credentials: true,
  });
  app.setGlobalPrefix('api/v1'); // matches the mobile app's Env.apiBaseUrl
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  // Money is BigInt in the DB; JSON has no BigInt and express turns an
  // un-serialised one into a 500. Render them as strings app-wide so a
  // controller that forgets to map a field can't take an endpoint down.
  app.useGlobalInterceptors(new BigIntJsonInterceptor());
  // 5xx are logged with the request id and never echo a stack trace.
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  if (!isProd) {
    const docConfig = new DocumentBuilder()
      .setTitle('Kumvwa Finance API')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, docConfig));
  }

  await app.listen(env.PORT);

  // ── payments sweep ──
  // Advance in-flight charges against the provider and lapse intents nobody
  // approved. Provider adapters live in this process (not the worker) because
  // the registry is a Nest DI concern, so the reconciler has to run here.
  // Overlapping ticks are skipped rather than queued: a slow provider must not
  // pile up duplicate sweeps.
  const payments = app.get(PaymentsService);
  const log = app.get(Logger);
  let sweeping = false;
  setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    void (async () => {
      try {
        const { checked, settled, abandoned } = await payments.reconcileInFlight();
        const expired = await payments.expireStaleIntents();
        if (settled > 0 || expired > 0) {
          log.log(`payments sweep: ${settled} settled, ${expired} expired (${checked} in flight)`);
        }
        if (abandoned > 0) {
          log.warn(
            `payments: ${abandoned} charge(s) unresolved after ${MAX_RECONCILE_ATTEMPTS} attempts: ` +
              'left untouched for manual reconciliation. Check the Transactions tab.',
          );
        }
      } catch (e) {
        log.warn({ err: e }, 'payments sweep failed');
      } finally {
        sweeping = false;
      }
    })();
  }, 30_000);

  app.get(Logger).log(`API ready on :${env.PORT} (${env.NODE_ENV})`);
}

void bootstrap();
