import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import type { AdminPrincipal } from '../common/auth/auth.types';
import { AdminAuth, CurrentAdmin, Public } from '../common/auth/decorators';
import { AppError, validation } from '../common/errors';
import { SensitiveThrottle } from '../common/throttle';
import {
  AccessCodeDto,
  AdminCreateUsageDto,
  AdminDto,
  AdminItemDto,
  AdminLoginDto,
  AdminLoginResponseDto,
  AdminMemberDto,
  AdminShareDto,
  AdminSharePageDto,
  AdminUpdateUsageDto,
  AdminUsagePageDto,
  AdminUsageResultDto,
  AdminUsagesQueryDto,
  ApplyImportDto,
  ApplyImportResponseDto,
  AuditPageDto,
  AuditQueryDto,
  CopyItemsParamsDto,
  CreateAdminDto,
  CreateCodeDto,
  CreateImportDto,
  CreateItemDto,
  CreateMemberDto,
  CreateShareDto,
  CsvImportResponseDto,
  DeleteItemResponseDto,
  ImportCreatedDto,
  ImportDto,
  ListAdminSharesQueryDto,
  UpdateAdminDto,
  UpdateCodeDto,
  UpdateItemDto,
  UpdateMemberDto,
  UpdateShareDto,
  UploadDto,
  UploadResponseDto,
} from '../contract/admin.schemas';
import { IdParamDto, RefreshDto, TokenPairDto } from '../contract/schemas';
import { ImportsService } from '../imports/imports.service';
import { StorageService } from '../storage/storage.service';
import { AdminAdminsService } from './admin-admins.service';
import { AdminAuthService } from './admin-auth.service';
import { AdminCodesService } from './admin-codes.service';
import { AdminItemsService } from './admin-items.service';
import { AdminMembersService } from './admin-members.service';
import { AdminSharesService } from './admin-shares.service';
import { AdminUsagesService } from './admin-usages.service';

const MAX_CSV_BYTES = 1024 * 1024;

@ApiTags('admin-auth')
@Controller('admin')
export class AdminAuthController {
  constructor(private readonly auth: AdminAuthService) {}

  @Public()
  @SensitiveThrottle()
  @Post('auth/login')
  @ZodResponse({ status: 200, type: AdminLoginResponseDto })
  login(@Body() body: AdminLoginDto) {
    return this.auth.login(body.email, body.password);
  }

  @Public()
  @Post('auth/refresh')
  @ZodResponse({ status: 200, type: TokenPairDto })
  refresh(@Body() body: RefreshDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @Public()
  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Body() body: RefreshDto): Promise<void> {
    await this.auth.logout(body.refreshToken);
  }

  @AdminAuth()
  @Get('me')
  @ZodResponse({ type: AdminDto })
  me(@CurrentAdmin() a: AdminPrincipal) {
    return this.auth.me(a.adminId);
  }
}

@ApiTags('admin-shares')
@AdminAuth()
@Controller('admin')
export class AdminSharesController {
  constructor(
    private readonly shares: AdminSharesService,
    private readonly codes: AdminCodesService,
    private readonly members: AdminMembersService,
  ) {}

  @Get('shares')
  @ZodResponse({ type: AdminSharePageDto })
  list(@Query() q: ListAdminSharesQueryDto) {
    return this.shares.list(q);
  }

  @Post('shares')
  @ZodResponse({ status: 201, type: AdminShareDto })
  create(@CurrentAdmin() a: AdminPrincipal, @Body() body: CreateShareDto) {
    return this.shares.create(a, body);
  }

  @Get('shares/:id')
  @ZodResponse({ type: AdminShareDto })
  detail(@Param() p: IdParamDto) {
    return this.shares.detail(p.id);
  }

  @Patch('shares/:id')
  @ZodResponse({ type: AdminShareDto })
  update(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: UpdateShareDto) {
    return this.shares.update(a, p.id, body);
  }

  @Get('shares/:id/codes')
  @ZodResponse({ type: [AccessCodeDto] })
  listCodes(@Param() p: IdParamDto) {
    return this.codes.list(p.id);
  }

  @Post('shares/:id/codes')
  @ZodResponse({ status: 201, type: AccessCodeDto })
  createCode(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: CreateCodeDto) {
    return this.codes.create(a, p.id, body);
  }

  @Patch('codes/:id')
  @ZodResponse({ type: AccessCodeDto })
  updateCode(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: UpdateCodeDto) {
    return this.codes.setRevoked(a, p.id, body.revoked);
  }

  @Get('shares/:id/members')
  @ZodResponse({ type: [AdminMemberDto] })
  listMembers(@Param() p: IdParamDto) {
    return this.members.list(p.id);
  }

  @Post('shares/:id/members')
  @ZodResponse({ status: 201, type: AdminMemberDto })
  createMember(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: CreateMemberDto) {
    return this.members.create(a, p.id, body);
  }

  @Patch('members/:id')
  @ZodResponse({ type: AdminMemberDto })
  updateMember(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: UpdateMemberDto) {
    return this.members.update(a, p.id, body);
  }
}

@ApiTags('admin-items')
@AdminAuth()
@Controller('admin')
export class AdminItemsController {
  constructor(
    private readonly items: AdminItemsService,
    private readonly imports: ImportsService,
  ) {}

  @Get('shares/:id/items')
  @ZodResponse({ type: [AdminItemDto] })
  list(@Param() p: IdParamDto) {
    return this.items.list(p.id);
  }

  @Post('shares/:id/items')
  @ZodResponse({ status: 201, type: AdminItemDto })
  create(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: CreateItemDto) {
    return this.items.create(a, p.id, body);
  }

  @Patch('items/:id')
  @ZodResponse({ type: AdminItemDto })
  update(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: UpdateItemDto) {
    return this.items.update(a, p.id, body);
  }

  @Delete('items/:id')
  @ZodResponse({ type: DeleteItemResponseDto })
  remove(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto) {
    return this.items.remove(a, p.id);
  }

  @Post('shares/:id/items/copy-from/:sourceShareId')
  @ZodResponse({ status: 201, type: [AdminItemDto] })
  copyFrom(@CurrentAdmin() a: AdminPrincipal, @Param() p: CopyItemsParamsDto) {
    return this.items.copyFrom(a, p.id, p.sourceShareId);
  }

  @Post('shares/:id/items/import-csv')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES } }))
  @ZodResponse({ status: 201, type: CsvImportResponseDto })
  importCsv(
    @CurrentAdmin() a: AdminPrincipal,
    @Param() p: IdParamDto,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
  ) {
    if (!file?.buffer?.length) throw validation('Upload a CSV file in the "file" field.');
    return this.items.importCsv(a, p.id, file.buffer.toString('utf8'));
  }

  @Post('shares/:id/imports')
  @ZodResponse({ status: 202, type: ImportCreatedDto })
  createImport(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: CreateImportDto) {
    return this.imports.create(a, p.id, body.query, body.urls);
  }

  @Get('imports/:id')
  @ZodResponse({ type: ImportDto })
  getImport(@Param() p: IdParamDto) {
    return this.imports.get(p.id);
  }

  @Post('imports/:id/apply')
  @ZodResponse({ status: 201, type: ApplyImportResponseDto })
  applyImport(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: ApplyImportDto) {
    return this.imports.apply(a, p.id, body.accept);
  }
}

@ApiTags('admin-usages')
@AdminAuth()
@Controller('admin')
export class AdminUsagesController {
  constructor(private readonly usages: AdminUsagesService) {}

  @Get('shares/:id/usages')
  @ZodResponse({ type: AdminUsagePageDto })
  list(@Param() p: IdParamDto, @Query() q: AdminUsagesQueryDto) {
    return this.usages.list(p.id, q);
  }

  @Post('shares/:id/usages')
  @ZodResponse({ status: 201, type: AdminUsageResultDto })
  create(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: AdminCreateUsageDto) {
    return this.usages.create(a, p.id, body);
  }

  @Patch('usages/:id')
  @ZodResponse({ type: AdminUsageResultDto })
  update(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: AdminUpdateUsageDto) {
    return this.usages.update(a, p.id, body);
  }

  @Delete('usages/:id')
  @ZodResponse({ type: AdminUsageResultDto })
  remove(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto) {
    return this.usages.remove(a, p.id);
  }
}

@ApiTags('admin-system')
@AdminAuth()
@Controller('admin')
export class AdminSystemController {
  constructor(
    private readonly admins: AdminAdminsService,
    private readonly storage: StorageService,
  ) {}

  @Get('audit-log')
  @ZodResponse({ type: AuditPageDto })
  auditLog(@Query() q: AuditQueryDto) {
    return this.admins.auditLog(q);
  }

  @Post('uploads')
  @ZodResponse({ status: 201, type: UploadResponseDto })
  upload(@Body() body: UploadDto) {
    if (!this.storage.enabled) throw new AppError('STORAGE_NOT_CONFIGURED', 'File storage is not configured.');
    return this.storage.presignUpload(body.contentType);
  }

  @AdminAuth('OWNER')
  @Get('admins')
  @ZodResponse({ type: [AdminDto] })
  listAdmins() {
    return this.admins.list();
  }

  @AdminAuth('OWNER')
  @Post('admins')
  @ZodResponse({ status: 201, type: AdminDto })
  createAdmin(@CurrentAdmin() a: AdminPrincipal, @Body() body: CreateAdminDto) {
    return this.admins.create(a, body);
  }

  @AdminAuth('OWNER')
  @Patch('admins/:id')
  @ZodResponse({ type: AdminDto })
  updateAdmin(@CurrentAdmin() a: AdminPrincipal, @Param() p: IdParamDto, @Body() body: UpdateAdminDto) {
    return this.admins.update(a, p.id, body);
  }
}
