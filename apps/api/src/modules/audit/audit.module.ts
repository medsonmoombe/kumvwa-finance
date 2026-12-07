import { Module } from '@nestjs/common';

import { AuditTrailModule } from '../audit-trail/audit-trail.module';
import { AuditService } from './audit.service';
import { AuditController } from './audit.controller';

@Module({
  // The log mirrors every entry into the trail, so the trail service must be
  // resolvable here. One direction only: the trail never depends on the log.
  imports: [AuditTrailModule],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
