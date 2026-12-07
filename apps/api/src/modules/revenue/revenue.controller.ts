import { Controller, DefaultValuePipe, Get, ParseIntPipe, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';

import type { TokenClaims } from '../../common/crypto/token.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/guards/permissions.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import { RevenueService } from './revenue.service';

/**
 * Platform revenue console. Role + permission gated separately from the rest
 * of admin so finance reporting can be granted without handing out tenant
 * management (`revenue.read` vs `tenants.manage`).
 */
@Roles('platform_admin')
@RequirePermissions('revenue.read')
@Controller('admin/revenue')
export class RevenueController {
  constructor(private readonly revenue: RevenueService) {}

  /** Headline numbers: cash collected, MRR/ARR, billed vs outstanding. */
  @Get('summary')
  summary() {
    return this.revenue.summary();
  }

  /** Month-by-month collected, invoiced, slots sold/expired. */
  @Get('series')
  series(@Query('months', new DefaultValuePipe(12), ParseIntPipe) months: number) {
    return this.revenue.series(months);
  }

  /** Per-lender revenue table, SQL-aggregated and paginated. */
  @Get('lenders')
  lenders(
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('sort') sort?: string,
  ) {
    return this.revenue.lenders({
      limit,
      offset,
      sort: sort === 'recent' ? 'recent' : 'collected',
    });
  }

  /** CSV of the lender table. Rate-limited and audited — it leaves the box. */
  @Get('export.csv')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async export(@CurrentUser() u: TokenClaims, @Req() req: Request, @Res() res: Response) {
    const csv = await this.revenue.exportCsv(u.sub, req.ip, req.headers['user-agent']);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="kumvwa-revenue-${stamp}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(csv);
  }
}
