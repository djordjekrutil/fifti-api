/** Zod schemas for the CMS (admin) part of the contract. */
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  MemberColorSchema,
  MemberStatSchema,
  ShareCategorySchema,
  TokenPairSchema,
  UnitSchema,
  UsageSchema,
} from './schemas';

const isoDate = z.string().meta({ format: 'date-time' });
const uuid = z.uuid();
const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const currency = z
  .string()
  .length(3)
  .transform((s) => s.toUpperCase());

export const AdminRoleSchema = z.enum(['OWNER', 'ADMIN']).meta({ id: 'AdminRole' });

export const AdminSchema = z
  .object({
    id: uuid,
    email: z.string(),
    name: z.string().nullable(),
    role: AdminRoleSchema,
    active: z.boolean(),
    createdAt: isoDate,
  })
  .meta({ id: 'Admin' });
export class AdminDto extends createZodDto(AdminSchema) {}

export const AdminLoginBody = z.object({ email: z.email(), password: z.string().min(1).max(200) });
export class AdminLoginDto extends createZodDto(AdminLoginBody) {}

export const AdminLoginResponse = TokenPairSchema.extend({ admin: AdminSchema }).meta({
  id: 'AdminLoginResponse',
});
export class AdminLoginResponseDto extends createZodDto(AdminLoginResponse) {}

export const CreateAdminBody = z.object({
  email: z.email(),
  password: z.string().min(10).max(200),
  name: z.string().trim().max(80).optional(),
  role: AdminRoleSchema.default('ADMIN'),
});
export class CreateAdminDto extends createZodDto(CreateAdminBody) {}

export const UpdateAdminBody = z.object({
  name: z.string().trim().max(80).nullable().optional(),
  role: AdminRoleSchema.optional(),
  password: z.string().min(10).max(200).optional(),
  active: z.boolean().optional(),
});
export class UpdateAdminDto extends createZodDto(UpdateAdminBody) {}

// ---------- shares ----------

export const ShareStatusSchema = z.enum(['draft', 'active', 'completed', 'archived']).meta({ id: 'ShareStatus' });

const shareFields = {
  name: z.string().trim().min(1).max(80),
  subtitle: z.string().trim().max(80).nullable(),
  category: ShareCategorySchema,
  imageUrl: z.url().nullable(),
  unit: UnitSchema,
  capacity: z.number().int().min(1).max(100_000),
  totalPriceMinor: money,
  currency,
  regularUnitPriceMinor: money.nullable(),
  startsAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
  memberLimit: z.number().int().min(1).max(100).nullable(),
  allowLogForOthers: z.boolean(),
  status: ShareStatusSchema,
};

export const CreateShareBody = z.object({
  ...shareFields,
  subtitle: shareFields.subtitle.optional(),
  category: shareFields.category.default('other'),
  imageUrl: shareFields.imageUrl.optional(),
  unit: shareFields.unit.default({ one: 'korišćenje', few: 'korišćenja', many: 'korišćenja' }),
  currency: shareFields.currency.default('RSD'),
  regularUnitPriceMinor: shareFields.regularUnitPriceMinor.optional(),
  startsAt: shareFields.startsAt.optional(),
  expiresAt: shareFields.expiresAt.optional(),
  memberLimit: shareFields.memberLimit.optional(),
  allowLogForOthers: shareFields.allowLogForOthers.default(false),
  status: z.enum(['draft', 'active']).default('draft'),
});
export class CreateShareDto extends createZodDto(CreateShareBody) {}

export const UpdateShareBody = z
  .object({
    ...shareFields,
    version: z.number().int().min(1).meta({ description: 'Optimistic concurrency: 409 VERSION_CONFLICT when stale' }),
  })
  .partial()
  .refine((v) => Object.keys(v).filter((k) => k !== 'version').length > 0, 'Nothing to update');
export class UpdateShareDto extends createZodDto(UpdateShareBody) {}

export const AdminShareSchema = z
  .object({
    id: uuid,
    name: z.string(),
    subtitle: z.string().nullable(),
    category: ShareCategorySchema,
    imageUrl: z.string().nullable(),
    unit: UnitSchema,
    capacity: z.number().int(),
    used: z.number().int(),
    remaining: z.number().int(),
    totalPriceMinor: z.number().int(),
    unitCostMinor: z.number().int(),
    currency: z.string(),
    regularUnitPriceMinor: z.number().int().nullable(),
    startsAt: isoDate,
    expiresAt: isoDate.nullable(),
    memberLimit: z.number().int().nullable(),
    allowLogForOthers: z.boolean(),
    status: ShareStatusSchema,
    expired: z.boolean(),
    activeMembers: z.number().int(),
    savingsMinor: z.number().int().nullable(),
    members: z.array(MemberStatSchema),
    totals: z.object({
      regularMinor: z.number().int(),
      paidMinor: z.number().int(),
      savingsMinor: z.number().int(),
      usageWithoutPrice: z.number().int(),
    }),
    forecast: z.object({ weeklyAverage: z.number(), estimatedEndDate: isoDate }).nullable(),
    version: z.number().int(),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .meta({ id: 'AdminShare' });
export type AdminShareView = z.infer<typeof AdminShareSchema>;
export class AdminShareDto extends createZodDto(AdminShareSchema) {}

export const ListAdminSharesQuery = z.object({
  status: ShareStatusSchema.optional(),
  category: ShareCategorySchema.optional(),
  search: z.string().trim().max(80).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export class ListAdminSharesQueryDto extends createZodDto(ListAdminSharesQuery) {}

export const AdminSharePageSchema = z
  .object({ items: z.array(AdminShareSchema), nextCursor: z.string().nullable() })
  .meta({ id: 'AdminSharePage' });
export class AdminSharePageDto extends createZodDto(AdminSharePageSchema) {}

// ---------- codes ----------

export const CodeTypeSchema = z.enum(['JOIN', 'RECONNECT']).meta({ id: 'CodeType' });

export const CreateCodeBody = z
  .object({
    type: CodeTypeSchema.default('JOIN'),
    maxUses: z.number().int().min(1).max(10_000).optional(),
    expiresAt: z.iso.datetime({ offset: true }).optional(),
    memberId: uuid.optional(),
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9 -]{3,30}$/, 'Letters, digits, dashes; 4–31 characters')
      .optional()
      .meta({ description: 'Custom code (JOIN only); generated when omitted' }),
  })
  .refine((v) => v.type !== 'RECONNECT' || Boolean(v.memberId), {
    message: 'memberId is required for RECONNECT codes',
    path: ['memberId'],
  });
export class CreateCodeDto extends createZodDto(CreateCodeBody) {}

export const AccessCodeSchema = z
  .object({
    id: uuid,
    shareId: uuid,
    code: z.string().meta({ description: 'Display form, e.g. SALAD-7K2Q' }),
    type: CodeTypeSchema,
    memberId: uuid.nullable(),
    memberNickname: z.string().nullable(),
    maxUses: z.number().int().nullable(),
    uses: z.number().int(),
    expiresAt: isoDate.nullable(),
    revoked: z.boolean(),
    status: z.enum(['active', 'expired', 'revoked', 'exhausted']),
    createdAt: isoDate,
    joinUrl: z.string(),
    qrSvg: z.string(),
  })
  .meta({ id: 'AccessCode' });
export class AccessCodeDto extends createZodDto(AccessCodeSchema) {}

export const UpdateCodeBody = z.object({ revoked: z.boolean() });
export class UpdateCodeDto extends createZodDto(UpdateCodeBody) {}

// ---------- items ----------

const itemFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable(),
  category: z.string().trim().max(80).nullable(),
  imageUrl: z.url().nullable(),
  regularPriceMinor: money.nullable(),
  unitCost: z.number().int().min(1).max(100),
  available: z.boolean(),
  sortOrder: z.number().int(),
  sourceUrl: z.url().nullable(),
};

export const CreateItemBody = z.object({
  ...itemFields,
  description: itemFields.description.optional(),
  category: itemFields.category.optional(),
  imageUrl: itemFields.imageUrl.optional(),
  regularPriceMinor: itemFields.regularPriceMinor.optional(),
  unitCost: itemFields.unitCost.default(1),
  available: itemFields.available.default(true),
  sortOrder: itemFields.sortOrder.optional(),
  sourceUrl: itemFields.sourceUrl.optional(),
});
export class CreateItemDto extends createZodDto(CreateItemBody) {}

export const UpdateItemBody = z.object(itemFields).partial();
export class UpdateItemDto extends createZodDto(UpdateItemBody) {}

export const AdminItemSchema = z
  .object({
    id: uuid,
    shareId: uuid,
    name: z.string(),
    description: z.string().nullable(),
    category: z.string().nullable(),
    imageUrl: z.string().nullable(),
    regularPriceMinor: z.number().int().nullable(),
    unitCost: z.number().int(),
    available: z.boolean(),
    sortOrder: z.number().int(),
    sourceUrl: z.string().nullable(),
    totalCount: z.number().int().meta({ description: 'Units recorded with this item (non-deleted usages)' }),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .meta({ id: 'AdminItem' });
export class AdminItemDto extends createZodDto(AdminItemSchema) {}

export const DeleteItemResponse = z
  .object({ deleted: z.boolean(), item: AdminItemSchema.nullable() })
  .meta({ id: 'DeleteItemResponse', description: 'deleted=false: item was used, so it was marked unavailable' });
export class DeleteItemResponseDto extends createZodDto(DeleteItemResponse) {}

export const CopyItemsParams = z.object({ id: uuid, sourceShareId: uuid });
export class CopyItemsParamsDto extends createZodDto(CopyItemsParams) {}

export const CsvImportResponse = z
  .object({
    created: z.array(AdminItemSchema),
    /** Rows whose name matched an existing item; only non-empty cells were applied. */
    updated: z.array(AdminItemSchema),
    /** Skipped rows, plus warnings (e.g. an image that is not a link) for rows that were imported. */
    errors: z.array(z.object({ line: z.number().int(), message: z.string() })),
  })
  .meta({ id: 'CsvImportResponse' });
export class CsvImportResponseDto extends createZodDto(CsvImportResponse) {}

// ---------- imports (Claude menu research) ----------

export const CreateImportBody = z.object({
  query: z.string().trim().min(3).max(300),
  urls: z.array(z.url()).max(10).default([]),
});
export class CreateImportDto extends createZodDto(CreateImportBody) {}

export const ImportCreatedSchema = z.object({ importId: uuid }).meta({ id: 'ImportCreated' });
export class ImportCreatedDto extends createZodDto(ImportCreatedSchema) {}

export const ImportSuggestionSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    category: z.string().nullable(),
    regularPriceMinor: z.number().int().nullable(),
    currency: z.string().nullable(),
    imageUrl: z.string().nullable(),
    sourceUrl: z.string(),
    sourceName: z.string().nullable(),
    confidence: z.enum(['high', 'medium', 'low']),
    warnings: z.array(z.string()),
  })
  .meta({ id: 'ImportSuggestion' });
export type ImportSuggestion = z.infer<typeof ImportSuggestionSchema>;

export const ImportSchema = z
  .object({
    id: uuid,
    shareId: uuid,
    query: z.string(),
    urls: z.array(z.string()),
    status: z.enum(['queued', 'running', 'ready', 'failed', 'applied']),
    suggestions: z.array(ImportSuggestionSchema),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .meta({ id: 'MenuImport' });
export class ImportDto extends createZodDto(ImportSchema) {}

export const ApplyImportBody = z.object({
  accept: z
    .array(
      z.object({
        suggestionId: z.string(),
        overrides: CreateItemBody.partial().optional(),
      }),
    )
    .min(1)
    .max(200),
});
export class ApplyImportDto extends createZodDto(ApplyImportBody) {}

export const ApplyImportResponse = z
  .object({ items: z.array(AdminItemSchema) })
  .meta({ id: 'ApplyImportResponse' });
export class ApplyImportResponseDto extends createZodDto(ApplyImportResponse) {}

// ---------- members ----------

export const AdminMemberSchema = MemberStatSchema.extend({
  shareId: uuid,
  userId: uuid.nullable(),
  joinedAt: isoDate,
  paidMinor: z.number().int(),
  regularMinor: z.number().int(),
}).meta({ id: 'AdminMember' });
export class AdminMemberDto extends createZodDto(AdminMemberSchema) {}

export const CreateMemberBody = z.object({
  nickname: z.string().trim().min(1).max(24),
  color: MemberColorSchema,
  entitlement: z.number().int().min(0).nullable().optional(),
});
export class CreateMemberDto extends createZodDto(CreateMemberBody) {}

export const UpdateMemberBody = z
  .object({
    nickname: z.string().trim().min(1).max(24),
    color: MemberColorSchema,
    entitlement: z.number().int().min(0).nullable(),
    status: z.enum(['active', 'left', 'removed']),
  })
  .partial();
export class UpdateMemberDto extends createZodDto(UpdateMemberBody) {}

// ---------- usages ----------

export const AdminUsagesQuery = z.object({
  memberId: uuid.optional(),
  itemId: uuid.optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  includeDeleted: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export class AdminUsagesQueryDto extends createZodDto(AdminUsagesQuery) {}

export const AdminUsageSchema = UsageSchema.extend({
  deletedAt: isoDate.nullable(),
  createdByAdminId: uuid.nullable(),
}).meta({ id: 'AdminUsage' });

export const AdminUsagePageSchema = z
  .object({ items: z.array(AdminUsageSchema), nextCursor: z.string().nullable() })
  .meta({ id: 'AdminUsagePage' });
export class AdminUsagePageDto extends createZodDto(AdminUsagePageSchema) {}

export const AdminCreateUsageBody = z.object({
  memberId: uuid,
  itemId: uuid.optional(),
  quantity: z.number().int().min(1).max(100).default(1),
  usedAt: z.iso.datetime({ offset: true }).optional(),
});
export class AdminCreateUsageDto extends createZodDto(AdminCreateUsageBody) {}

export const AdminUpdateUsageBody = z.object({
  itemId: uuid.nullable().optional(),
  quantity: z.number().int().min(1).max(100).optional(),
  usedAt: z.iso.datetime({ offset: true }).optional(),
  version: z.number().int().min(1).optional(),
});
export class AdminUpdateUsageDto extends createZodDto(AdminUpdateUsageBody) {}

export const AdminUsageResultSchema = z
  .object({ usage: AdminUsageSchema, share: AdminShareSchema })
  .meta({ id: 'AdminUsageResult' });
export class AdminUsageResultDto extends createZodDto(AdminUsageResultSchema) {}

// ---------- audit, uploads ----------

export const AuditQuery = z.object({
  shareId: uuid.optional(),
  entity: z.string().max(40).optional(),
  entityId: z.string().max(80).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export class AuditQueryDto extends createZodDto(AuditQuery) {}

export const AuditEntrySchema = z
  .object({
    id: uuid,
    at: isoDate,
    actor: z.object({
      type: z.enum(['user', 'admin', 'system']),
      id: z.string().nullable(),
      name: z.string(),
    }),
    action: z.string(),
    entity: z.string(),
    entityId: z.string(),
    shareId: uuid.nullable(),
    shareName: z.string().nullable(),
    summary: z.string(),
    diff: z.unknown(),
  })
  .meta({ id: 'AuditEntry' });
export const AuditPageSchema = z
  .object({ items: z.array(AuditEntrySchema), nextCursor: z.string().nullable() })
  .meta({ id: 'AuditPage' });
export class AuditPageDto extends createZodDto(AuditPageSchema) {}

export const UploadBody = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
});
export class UploadDto extends createZodDto(UploadBody) {}

export const UploadResponse = z
  .object({ uploadUrl: z.string(), publicUrl: z.string(), expiresIn: z.number().int() })
  .meta({ id: 'PresignedUpload', description: 'PUT the file to uploadUrl with the same Content-Type' });
export class UploadResponseDto extends createZodDto(UploadResponse) {}
