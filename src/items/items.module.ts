import { Module } from '@nestjs/common';
import { SharesModule } from '../shares/shares.module';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';

@Module({ imports: [SharesModule], controllers: [ItemsController], providers: [ItemsService] })
export class ItemsModule {}
