import { Controller, Get, Param, Query } from '@nestjs/common';

import type { TokenClaims } from '../../common/crypto/token.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/guards/permissions.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import { AuditTrailService } from './audit-trail.service';

function pageNo(raw: string | undefined): number | undefined {
  const n = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * The lender's trail: only streams belonging to this tenant.
 *
 * `tenantId` comes from the token, never from the query string, a lender
 * cannot ask for another lender's history.
 */
@Roles('tenant_owner', 'tenant_staff')
@RequirePermissions('audit.view')
@Controller('audit-trail')
export class AuditTrailController {
  constructor(private readonly trail: AuditTrailService) {}

  // Literal routes before parameterised /:id
  @Get('stats')
  stats(@CurrentUser() user: TokenClaims) {
    return this.trail.stats(user.tenantId ?? null);
  }

  @Get()
  list(
    @CurrentUser() user: TokenClaims,
    @Query('q') q?: string,
    @Query('action') action?: string,
    @Query('streamType') streamType?: string,
    @Query('streamId') streamId?: string,
    @Query('actorId') actorId?: string,
    @Query('filter') filter?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.trail.list({
      tenantId: user.tenantId ?? null,
      search: q?.trim() || undefined,
      action: action?.trim() || undefined,
      streamType: streamType?.trim() || undefined,
      streamId: streamId?.trim() || undefined,
      actorId: actorId?.trim() || undefined,
      moneyOnly: filter === 'money',
      piiOnly: filter === 'pii',
      page: pageNo(page),
      pageSize: pageNo(pageSize),
    });
  }

  @Get('streams/:streamType/:streamId')
  stream(
    @CurrentUser() user: TokenClaims,
    @Param('streamType') streamType: string,
    @Param('streamId') streamId: string,
  ) {
    return this.trail.stream(streamType, streamId, user.tenantId ?? null);
  }

  @Get(':id')
  one(@CurrentUser() user: TokenClaims, @Param('id') id: string) {
    return this.trail.getOne(id, user.tenantId ?? null);
  }
}

/**
 * The platform's trail: every tenant and every platform-level stream.
 * No tenant filter = everything.
 */
@Roles('platform_admin')
@Controller('admin/audit-trail')
export class AdminAuditTrailController {
  constructor(private readonly trail: AuditTrailService) {}

  @Get('stats')
  stats(@Query('tenantId') tenantId?: string) {
    return this.trail.stats(tenantId?.trim() || undefined);
  }

  @Get()
  list(
    @Query('q') q?: string,
    @Query('tenantId') tenantId?: string,
    @Query('action') action?: string,
    @Query('streamType') streamType?: string,
    @Query('streamId') streamId?: string,
    @Query('actorId') actorId?: string,
    @Query('filter') filter?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.trail.list({
      tenantId: tenantId?.trim() || undefined,
      search: q?.trim() || undefined,
      action: action?.trim() || undefined,
      streamType: streamType?.trim() || undefined,
      streamId: streamId?.trim() || undefined,
      actorId: actorId?.trim() || undefined,
      moneyOnly: filter === 'money',
      piiOnly: filter === 'pii',
      page: pageNo(page),
      pageSize: pageNo(pageSize),
    });
  }

  @Get('streams/:streamType/:streamId')
  stream(@Param('streamType') streamType: string, @Param('streamId') streamId: string) {
    return this.trail.stream(streamType, streamId);
  }

  @Get(':id')
  one(@Param('id') id: string) {
    return this.trail.getOne(id);
  }
}
