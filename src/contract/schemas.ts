/**
 * Zod schemas for the app-facing contract (docs/API_CONTRACT.md). They validate input,
 * shape output (ZodResponse strips unknown fields) and generate the OpenAPI spec.
 */
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * Optional input field that also accepts null (clients often send null for "not set").
 * null and a missing field mean the same thing, so services only ever see undefined.
 */
const optionalIn = <T extends z.ZodType>(schema: T) => schema.nullish().transform((v) => v ?? undefined);

export const MemberColorSchema = z
  .enum(['aqua', 'lime', 'lavender', 'peach', 'coral', 'green'])
  .meta({ id: 'MemberColor' });
export type MemberColorName = z.infer<typeof MemberColorSchema>;

export const ShareCategorySchema = z
  .enum(['food', 'fitness', 'carwash', 'sport', 'coffee', 'wellness', 'other'])
  .meta({ id: 'ShareCategory' });

export const PlatformSchema = z.enum(['ios', 'android', 'web']).meta({ id: 'Platform' });

export const UnitSchema = z
  .object({ one: z.string(), few: z.string(), many: z.string() })
  .meta({ id: 'Unit', description: 'Serbian plural forms, e.g. obrok / obroka / obroka' });

const isoDate = z.string().meta({ format: 'date-time' });
const uuid = z.uuid();

export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
    }),
  })
  .meta({ id: 'Error' });

// ---------- auth ----------

export const UserSchema = z
  .object({ id: uuid, displayName: z.string().nullable(), createdAt: isoDate })
  .meta({ id: 'User' });

/**
 * Lenient on purpose: clients send whatever their platform reports. Platform is lowercased and an
 * unknown or missing value becomes 'web'; deviceName (often a long user agent on web) is cut to 80.
 */
const DevicePlatform = z.preprocess((v) => {
  const p = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return p === 'ios' || p === 'android' ? p : 'web';
}, PlatformSchema);
const DeviceName = optionalIn(z.string()).transform((v) => v?.trim().slice(0, 80) || undefined);

export const AnonymousAuthBody = z.object({
  platform: DevicePlatform,
  deviceName: DeviceName,
});
export class AnonymousAuthDto extends createZodDto(AnonymousAuthBody) {}

export const RefreshBody = z.object({ refreshToken: z.string().min(10).max(200) });
export class RefreshDto extends createZodDto(RefreshBody) {}

export const RecoverBody = z.object({
  recoveryKey: z.string().min(4).max(40),
  platform: DevicePlatform,
  deviceName: DeviceName,
});
export class RecoverDto extends createZodDto(RecoverBody) {}

export const TokenPairSchema = z
  .object({ accessToken: z.string(), refreshToken: z.string() })
  .meta({ id: 'TokenPair' });
export class TokenPairDto extends createZodDto(TokenPairSchema) {}

export const AnonymousAuthResponse = TokenPairSchema.extend({
  user: UserSchema,
  recoveryKey: z.string().meta({ example: 'K7QF-2M9X-PL4D' }),
}).meta({ id: 'AnonymousAuthResponse' });
export class AnonymousAuthResponseDto extends createZodDto(AnonymousAuthResponse) {}

export const RecoverResponse = TokenPairSchema.extend({
  user: UserSchema,
  /** Only when a RECONNECT code created a new user: their recovery key, shown once. */
  recoveryKey: z.string().optional(),
}).meta({
  id: 'RecoverResponse',
});
export class RecoverResponseDto extends createZodDto(RecoverResponse) {}

// ---------- me ----------

export const MeSchema = UserSchema.extend({
  totals: z.object({
    activeShares: z.number().int(),
    savingsMinor: z.number().int(),
    currency: z.string(),
  }),
}).meta({ id: 'Me' });
export class MeDto extends createZodDto(MeSchema) {}

export const PatchMeBody = z.object({ displayName: z.string().trim().min(1).max(40) });
export class PatchMeDto extends createZodDto(PatchMeBody) {}

export const DeviceSchema = z
  .object({
    id: uuid,
    platform: PlatformSchema,
    name: z.string().nullable(),
    lastSeenAt: isoDate,
    createdAt: isoDate,
    current: z.boolean(),
  })
  .meta({ id: 'Device' });
export class DeviceDto extends createZodDto(DeviceSchema) {}

export const RecoveryKeySchema = z.object({ recoveryKey: z.string() }).meta({ id: 'RecoveryKey' });
export class RecoveryKeyDto extends createZodDto(RecoveryKeySchema) {}

// ---------- shares ----------

export const MemberStatSchema = z
  .object({
    id: uuid,
    nickname: z.string(),
    color: MemberColorSchema,
    status: z.enum(['active', 'left', 'removed']),
    used: z.number().int(),
    savingsMinor: z.number().int().nullable(),
    entitlement: z.number().int().nullable(),
  })
  .meta({ id: 'MemberStat' });

export const UsageSchema = z
  .object({
    id: uuid,
    clientId: uuid,
    shareId: uuid,
    memberId: uuid,
    createdByMemberId: uuid.nullable(),
    item: z
      .object({ id: uuid, name: z.string(), imageUrl: z.string().nullable().optional() })
      .nullable(),
    quantity: z.number().int(),
    usedAt: isoDate,
    regularPriceMinor: z.number().int().nullable(),
    savingsMinor: z.number().int().nullable(),
    createdAt: isoDate,
    updatedAt: isoDate,
    version: z.number().int(),
    canEdit: z.boolean(),
  })
  .meta({ id: 'Usage' });
export type UsageView = z.infer<typeof UsageSchema>;

export const ForecastSchema = z
  .object({ weeklyAverage: z.number(), estimatedEndDate: isoDate })
  .nullable()
  .meta({ id: 'Forecast' });

export const ShareSummarySchema = z
  .object({
    id: uuid,
    name: z.string(),
    subtitle: z.string().nullable(),
    category: ShareCategorySchema,
    unit: UnitSchema,
    imageUrl: z.string().nullable(),
    capacity: z.number().int(),
    used: z.number().int(),
    remaining: z.number().int(),
    status: z.enum(['active', 'completed', 'expired', 'archived']),
    expiresAt: isoDate.nullable(),
    members: z.array(MemberStatSchema),
    me: z.object({ memberId: uuid }),
    savingsMinor: z.number().int().nullable(),
    currency: z.string(),
    version: z.number().int(),
  })
  .meta({ id: 'ShareSummary' });
export type ShareSummaryView = z.infer<typeof ShareSummarySchema>;
export class ShareSummaryDto extends createZodDto(ShareSummarySchema) {}

export const ShareDetailSchema = ShareSummarySchema.extend({
  totalPriceMinor: z.number().int(),
  unitCostMinor: z.number().int(),
  regularUnitPriceMinor: z.number().int().nullable(),
  allowLogForOthers: z.boolean(),
  forecast: ForecastSchema,
  totals: z.object({
    regularMinor: z.number().int(),
    paidMinor: z.number().int(),
    savingsMinor: z.number().int(),
    usageWithoutPrice: z.number().int(),
  }),
  recentUsages: z.array(UsageSchema),
}).meta({ id: 'ShareDetail' });
export type ShareDetailView = z.infer<typeof ShareDetailSchema>;
export class ShareDetailDto extends createZodDto(ShareDetailSchema) {}

export const ListSharesQuery = z.object({
  status: z.enum(['active', 'archived']).default('active'),
});
export class ListSharesQueryDto extends createZodDto(ListSharesQuery) {}

export const PatchMembershipBody = z
  .object({
    archived: optionalIn(z.boolean()),
    nickname: optionalIn(z.string().trim().min(1).max(24)),
    color: optionalIn(MemberColorSchema),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export class PatchMembershipDto extends createZodDto(PatchMembershipBody) {}

// ---------- join ----------

export const JoinPreviewBody = z.object({ code: z.string().min(3).max(40) });
export class JoinPreviewDto extends createZodDto(JoinPreviewBody) {}

export const SharePreviewSchema = z
  .object({
    name: z.string(),
    subtitle: z.string().nullable(),
    category: ShareCategorySchema,
    unit: UnitSchema,
    imageUrl: z.string().nullable(),
    capacity: z.number().int(),
    totalPriceMinor: z.number().int(),
    currency: z.string(),
    memberLimit: z.number().int().nullable(),
    members: z.array(z.object({ nickname: z.string(), color: MemberColorSchema })),
    takenColors: z.array(MemberColorSchema),
    codeType: z.enum(['JOIN', 'RECONNECT']),
    reconnectMember: z
      .object({ nickname: z.string(), color: MemberColorSchema })
      .nullable()
      .meta({ description: 'For RECONNECT codes: the member the caller will become' }),
  })
  .meta({ id: 'SharePreview' });
export class SharePreviewDto extends createZodDto(SharePreviewSchema) {}

export const JoinBody = z.object({
  code: z.string().min(3).max(40),
  nickname: optionalIn(z.string().trim().min(1).max(24)),
  color: optionalIn(MemberColorSchema),
});
export class JoinDto extends createZodDto(JoinBody) {}

export const JoinResponse = z
  .object({ shareId: uuid, member: MemberStatSchema })
  .meta({ id: 'JoinResponse' });
export class JoinResponseDto extends createZodDto(JoinResponse) {}

// ---------- items ----------

export const ItemSchema = z
  .object({
    id: uuid,
    name: z.string(),
    description: z.string().nullable(),
    category: z.string().nullable(),
    imageUrl: z.string().nullable(),
    regularPriceMinor: z.number().int().nullable(),
    unitCost: z.number().int(),
    available: z.boolean(),
    myCount: z.number().int(),
    totalCount: z.number().int(),
  })
  .meta({ id: 'Item' });
export type ItemView = z.infer<typeof ItemSchema>;

export const ItemsQuery = z.object({
  search: z.string().trim().max(80).optional(),
  category: z.string().trim().max(80).optional(),
});
export class ItemsQueryDto extends createZodDto(ItemsQuery) {}

export const ItemsResponse = z
  .object({ categories: z.array(z.string()), frequent: z.array(ItemSchema), items: z.array(ItemSchema) })
  .meta({ id: 'ItemsResponse' });
export class ItemsResponseDto extends createZodDto(ItemsResponse) {}

// ---------- usages ----------

export const ListUsagesQuery = z.object({
  memberId: uuid.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export class ListUsagesQueryDto extends createZodDto(ListUsagesQuery) {}

export const UsagePageSchema = z
  .object({ items: z.array(UsageSchema), nextCursor: z.string().nullable() })
  .meta({ id: 'UsagePage' });
export class UsagePageDto extends createZodDto(UsagePageSchema) {}

export const CreateUsageBody = z.object({
  clientId: uuid,
  itemId: optionalIn(uuid),
  quantity: z.number().int().min(1).max(20).nullish().transform((v) => v ?? 1),
  usedAt: optionalIn(z.iso.datetime({ offset: true })),
  forMemberId: optionalIn(uuid),
});
export class CreateUsageDto extends createZodDto(CreateUsageBody) {}

export const UpdateUsageBody = z.object({
  itemId: uuid.nullable().optional(),
  quantity: optionalIn(z.number().int().min(1).max(20)),
  usedAt: optionalIn(z.iso.datetime({ offset: true })),
  version: z.number().int().min(1),
});
export class UpdateUsageDto extends createZodDto(UpdateUsageBody) {}

export const UsageWithShareSchema = z
  .object({ usage: UsageSchema, share: ShareSummarySchema })
  .meta({ id: 'UsageWithShare' });
export class UsageWithShareDto extends createZodDto(UsageWithShareSchema) {}

export const ShareOnlySchema = z.object({ share: ShareSummarySchema }).meta({ id: 'ShareEnvelope' });
export class ShareOnlyDto extends createZodDto(ShareOnlySchema) {}

// ---------- stats ----------

export const StatsQuery = z.object({ period: z.enum(['week', 'month', 'all']).default('month') });
export class StatsQueryDto extends createZodDto(StatsQuery) {}

export const StatsSchema = z
  .object({
    totals: z.object({
      regularMinor: z.number().int(),
      paidMinor: z.number().int(),
      savingsMinor: z.number().int(),
      currency: z.string(),
    }),
    distribution: z.array(
      z.object({ memberId: uuid, used: z.number().int(), entitlement: z.number().int().nullable() }),
    ),
    buckets: z.array(
      z.object({
        start: isoDate,
        perMember: z.array(z.object({ memberId: uuid, used: z.number().int() })),
      }),
    ),
    topItems: z.array(
      z.object({ itemId: uuid, name: z.string(), imageUrl: z.string().nullable(), count: z.number().int() }),
    ),
    forecast: ForecastSchema,
    expiresAt: isoDate.nullable(),
  })
  .meta({ id: 'Stats' });
export type StatsView = z.infer<typeof StatsSchema>;
export class StatsDto extends createZodDto(StatsSchema) {}

export const IdParam = z.object({ id: uuid });
export class IdParamDto extends createZodDto(IdParam) {}
