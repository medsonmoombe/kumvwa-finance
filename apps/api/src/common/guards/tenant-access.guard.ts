import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { TokenClaims } from '../crypto/token.service';
import { CacheService } from '../../infra/cache.service';
import { PrismaService } from '../../infra/prisma.module';
import { ALLOW_UNVERIFIED_TENANT } from './unverified-tenant.decorator';

/** How long a tenant's status may be cached. Suspension takes effect in ≤20s. */
const STATUS_TTL_SEC = 20;

/**
 * Blocks lenders whose business is not `active` (pending review, rejected or
 * suspended) from every lender route.
 *
 * The status read is cached in Redis for a few seconds because this guard runs
 * on every authenticated lender request: without it every dashboard tile is a
 * extra round trip to Postgres. The TTL, not an event, is the invalidation
 * strategy on purpose: a stale "active" can delay a suspension by at most 20
 * seconds, whereas a missed invalidation event would leave a suspended lender
 * working indefinitely.
 */
@Injectable()
export class TenantAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_UNVERIFIED_TENANT, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowed) return true;

    const request = context.switchToHttp().getRequest<{ user?: TokenClaims }>();
    const user = request.user;
    if (!user?.tenantId || (user.role !== 'tenant_owner' && user.role !== 'tenant_staff')) {
      return true;
    }

    const status = await this.statusOf(user.tenantId);
    if (status === 'active') return true;

    const message =
      status === 'rejected'
        ? 'Business verification was rejected. Resubmit your documents to continue.'
        : status === 'suspended'
          ? 'This business is suspended. Contact Kumvwa support.'
          : 'Business verification is still under review.';
    throw new ForbiddenException({
      message,
      code: 'TENANT_NOT_ACTIVE',
      tenantStatus: status ?? 'missing',
    });
  }

  private async statusOf(tenantId: string): Promise<string | null> {
    const key = `tenant:status:${tenantId}`;
    // CacheService falls back to process memory when Redis is down, so this
    // never turns a cache outage into a database round trip per request.
    const cached = await this.cache.get(key);
    if (cached) return cached;

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { status: true },
    });
    if (tenant) {
      await this.cache.set(key, tenant.status, STATUS_TTL_SEC);
    }
    return tenant?.status ?? null;
  }
}
