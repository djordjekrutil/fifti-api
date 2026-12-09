import { Module } from '@nestjs/common';
import { SharesModule } from '../shares/shares.module';
import { UsageWriter } from './usage-writer.service';
import { UsagesController } from './usages.controller';
import { UsagesService } from './usages.service';

@Module({
  imports: [SharesModule],
  controllers: [UsagesController],
  providers: [UsageWriter, UsagesService],
  exports: [UsageWriter],
})
export class UsagesModule {}
