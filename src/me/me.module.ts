import { Module } from '@nestjs/common';
import { SharesModule } from '../shares/shares.module';
import { MeController } from './me.controller';
import { MeService } from './me.service';

@Module({ imports: [SharesModule], controllers: [MeController], providers: [MeService] })
export class MeModule {}
