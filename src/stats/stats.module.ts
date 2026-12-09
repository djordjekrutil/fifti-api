import { Module } from '@nestjs/common';
import { SharesModule } from '../shares/shares.module';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';

@Module({ imports: [SharesModule], controllers: [StatsController], providers: [StatsService] })
export class StatsModule {}
