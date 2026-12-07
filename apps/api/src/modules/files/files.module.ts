import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import {
  ClientFilesController,
  FilesDownloadController,
  FilesController,
  LocalStorageController,
  PlatformProfileFilesController,
} from './files.controller';
import { FileScanService } from './file-scan.service';
import { FilesService } from './files.service';
import { StorageService } from './storage.service';

@Module({
  imports: [AuditModule],
  controllers: [
    FilesController,
    FilesDownloadController,
    ClientFilesController,
    PlatformProfileFilesController,
    LocalStorageController,
  ],
  providers: [FilesService, StorageService, FileScanService],
  exports: [FilesService, StorageService, FileScanService],
})
export class FilesModule {}
