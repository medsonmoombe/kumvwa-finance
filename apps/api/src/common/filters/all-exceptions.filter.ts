import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import * as Sentry from '@sentry/node';
import type { Request, Response } from 'express';

type RequestWithId = Request & { id?: unknown };

/** Stable code per status, so clients can branch without matching copy. */
const CODE_BY_STATUS: Record<number, string> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHORIZED',
  402: 'LIMIT_REACHED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
};

/**
 * Makes a deliberate 4xx safe to display.
 *
 * Services throw for developers as often as for users, and a ValidationPipe
 * array ("size must be a positive number") is a diagnostic, not copy. The body
 * shape stays the same so both clients keep working: `message` is always
 * safe to render, `fields` carries per-field hints, and `code` is branchable.
 */
function normaliseClientError(
  status: number,
  body: Record<string, unknown>,
): Record<string, unknown> {
  const supplied = body['code'];
  const code =
    typeof supplied === 'string' && supplied.length > 0
      ? supplied
      : (CODE_BY_STATUS[status] ?? 'REQUEST_FAILED');
  const raw = body['message'];

  if (Array.isArray(raw)) {
    const fields: Record<string, string> = {};
    for (const entry of raw) {
      if (typeof entry !== 'string') continue;
      const [field, ...rest] = entry.split(' ');
      const key = field && field.length > 0 ? field : 'form';
      fields[key] ??= rest.join(' ') || 'This value is not valid.';
    }
    return {
      statusCode: status,
      code: 'VALIDATION_FAILED',
      message: 'Please check the information you entered and try again.',
      fields,
    };
  }

  return {
    ...body,
    statusCode: status,
    code,
    message:
      typeof raw === 'string' && raw.trim().length > 0
        ? raw
        : 'That request could not be completed. Please try again.',
  };
}

/** Request ids arrive as string | number | symbol depending on pino's config. */
function requestIdOf(req: RequestWithId): string | undefined {
  const raw = req.id;
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number') return String(raw);
  return undefined;
}

/**
 * One place that turns an unhandled error into a log line with the request id,
 * and into a response that never leaks a stack trace.
 *
 * 4xx responses keep their own body (they are deliberate: validation messages,
 * "invoice already paid", …). 5xx are logged in full, message + stack, and
 * the client only ever sees "Internal server error" plus the request id, which
 * is the same id in the logs and in the `X-Request-Id` header.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<RequestWithId>();
    const requestId = requestIdOf(req);

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status >= 500) {
        this.logger.error(
          { err: exception, path: req.url, requestId, method: req.method },
          'unhandled server error',
        );
      }
      const body: unknown = exception.getResponse();
      const payload =
        typeof body === 'string'
          ? { message: body }
          : body !== null && typeof body === 'object'
            ? (body as Record<string, unknown>)
            : {};
      res.status(status).json({ ...normaliseClientError(status, payload), requestId });
      return;
    }

    // Real errors (not deliberate 4xx) go to Sentry when a DSN is configured.
    Sentry.captureException(exception, {
      tags: { requestId, path: req.url, method: req.method },
    });
    this.logger.error(
      { err: exception, path: req.url, requestId, method: req.method },
      'unhandled error',
    );
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      requestId,
    });
  }
}
