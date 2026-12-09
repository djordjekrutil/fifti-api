import { Module } from '@nestjs/common';
import { ShareViewService } from './share-view.service';
import { SharesController } from './shares.controller';
import { SharesService } from './shares.service';

@Module({
  controllers: [SharesController],
  providers: [ShareViewService, SharesService],
  exports: [ShareViewService],
})
export class SharesModule {}
