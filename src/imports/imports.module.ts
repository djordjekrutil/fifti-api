import { Module } from '@nestjs/common';
import { AdminItemsModule } from '../admin/admin-items.module';
import { ImportsService } from './imports.service';
import { ClaudeMenuResearcher, RESEARCHER } from './menu-researcher';

@Module({
  imports: [AdminItemsModule],
  providers: [ImportsService, { provide: RESEARCHER, useClass: ClaudeMenuResearcher }],
  exports: [ImportsService],
})
export class ImportsModule {}
