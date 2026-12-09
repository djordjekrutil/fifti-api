import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module';
import { SharesModule } from '../shares/shares.module';
import { UsagesModule } from '../usages/usages.module';
import { AdminAdminsService } from './admin-admins.service';
import { AdminAuthService } from './admin-auth.service';
import { AdminCodesService } from './admin-codes.service';
import {
  AdminAuthController,
  AdminItemsController,
  AdminSharesController,
  AdminSystemController,
  AdminUsagesController,
} from './admin.controllers';
import { AdminItemsModule } from './admin-items.module';
import { AdminMembersService } from './admin-members.service';
import { AdminSharesService } from './admin-shares.service';
import { AdminUsagesService } from './admin-usages.service';

@Module({
  imports: [SharesModule, UsagesModule, AdminItemsModule, ImportsModule],
  controllers: [AdminAuthController, AdminSharesController, AdminItemsController, AdminUsagesController, AdminSystemController],
  providers: [AdminAuthService, AdminSharesService, AdminCodesService, AdminMembersService, AdminUsagesService, AdminAdminsService],
})
export class AdminModule {}
