import { Module } from '@nestjs/common';

import { AdminAuditTrailController, AuditTrailController } from './audit-trail.controller';
import { AuditTrailService } from './audit-trail.service';

/**
 * The append-only business trail. Separate from `AuditModule`, which keeps the
 * cheap operational log the console already reads.
 */
@Module({
  controllers: [AuditTrailController, AdminAuditTrailController],
  providers: [AuditTrailService],
  exports: [AuditTrailService],
})
export class AuditTrailModule {}
