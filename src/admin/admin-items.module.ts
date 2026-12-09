import { Module } from '@nestjs/common';
import { AdminItemsService } from './admin-items.service';

@Module({ providers: [AdminItemsService], exports: [AdminItemsService] })
export class AdminItemsModule {}
