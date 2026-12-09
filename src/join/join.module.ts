import { Module } from '@nestjs/common';
import { SharesModule } from '../shares/shares.module';
import { JoinController } from './join.controller';
import { JoinService } from './join.service';

@Module({ imports: [SharesModule], controllers: [JoinController], providers: [JoinService] })
export class JoinModule {}
