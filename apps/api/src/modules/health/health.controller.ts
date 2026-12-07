import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';

import { CacheService } from '../../infra/cache.service';
import { PrismaService } from '../../infra/prisma.module';
import { Public } from '../../common/guards/public.decorator';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  @Public()
  @Get()
  liveness(): { status: string } {
    return { status: 'ok' };
  }

  /**
   * Readiness is about what the API can actually do. A cache outage no longer
   * fails this check: the cache has an in-process fallback, so taking every
   * instance out of the load balancer for it would turn a degraded feature
   * into a full outage. The check names the fallback so an operator can see it.
   */
  @Public()
  @Get('ready')
  async readiness(): Promise<{ status: string; checks: Record<string, string> }> {
    const checks: Record<string, string> = {};

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      checks['db'] = 'ok';
    } catch {
      checks['db'] = 'fail';
    }

    const cache = await this.cache.backend();
    checks['cache'] = cache === 'redis' ? 'redis' : 'memory-fallback';

    if (checks['db'] !== 'ok') {
      throw new HttpException({ status: 'degraded', checks }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return { status: 'ready', checks };
  }
}
