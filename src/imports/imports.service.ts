import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../common/auth/auth.types';
import { AppError, notFound } from '../common/errors';
import { parseMajorToMinor, toNum } from '../common/money';
import type { ImportSuggestion } from '../contract/admin.schemas';
import { JobsService } from '../jobs/jobs.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { AdminItemsService } from '../admin/admin-items.service';
import { ImportFailedError, type MenuResearcher, RESEARCHER } from './menu-researcher';

export const IMPORT_QUEUE = 'menu-import';

@Injectable()
export class ImportsService implements OnModuleInit {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly items: AdminItemsService,
    @Inject(RESEARCHER) private readonly researcher: MenuResearcher,
  ) {}

  onModuleInit(): void {
    this.jobs.register<{ importId: string }>(IMPORT_QUEUE, ({ importId }) => this.run(importId));
  }

  async create(admin: AdminPrincipal, shareId: string, query: string, urls: string[]) {
    const share = await this.prisma.share.findUnique({ where: { id: shareId } });
    if (!share) throw notFound('Share');
    const imp = await this.prisma.menuImport.create({
      data: { shareId, query, urls, createdByAdminId: admin.adminId },
    });
    await this.audit.log({ actor: admin, shareId, entity: 'MenuImport', entityId: imp.id, action: 'create', diff: { query, urls } });
    await this.jobs.send(IMPORT_QUEUE, { importId: imp.id });
    return { importId: imp.id };
  }

  async get(importId: string) {
    const imp = await this.prisma.menuImport.findUnique({ where: { id: importId } });
    if (!imp) throw notFound('Import');
    return {
      id: imp.id,
      shareId: imp.shareId,
      query: imp.query,
      urls: imp.urls,
      status: imp.status,
      suggestions: imp.suggestions as unknown as ImportSuggestion[],
      error: imp.error ? { code: imp.error.split(':', 1)[0], message: imp.error.slice(imp.error.indexOf(':') + 1).trim() } : null,
      createdAt: imp.createdAt.toISOString(),
      updatedAt: imp.updatedAt.toISOString(),
    };
  }

  /** Worker: research the menu and store suggestions. Never creates items. */
  async run(importId: string): Promise<void> {
    const claimed = await this.prisma.menuImport.updateMany({
      where: { id: importId, status: 'queued' },
      data: { status: 'running' },
    });
    if (claimed.count === 0) return;
    const imp = await this.prisma.menuImport.findUniqueOrThrow({ where: { id: importId }, include: { share: true } });
    try {
      const menu = await this.researcher.research({
        query: imp.query,
        urls: imp.urls,
        shareName: imp.share.name,
        currency: imp.share.currency,
      });
      const suggestions: ImportSuggestion[] = menu.items.map((it) => {
        const currency = (it.currency ?? imp.share.currency).toUpperCase();
        const warnings = [...it.warnings];
        const price = parseMajorToMinor(it.price, currency);
        if (it.price && price === null) warnings.push(`Price "${it.price}" could not be read.`);
        if (currency !== imp.share.currency) warnings.push(`Price is in ${currency}, the package is in ${imp.share.currency}.`);
        return {
          id: randomUUID(),
          name: it.name.trim(),
          description: it.description?.trim() || null,
          category: it.category?.trim() || null,
          regularPriceMinor: toNum(price),
          currency,
          imageUrl: safeUrl(it.imageUrl),
          sourceUrl: safeUrl(it.sourceUrl) ?? '',
          sourceName: it.sourceName ?? null,
          confidence: it.confidence,
          warnings,
        };
      });
      if (suggestions.length === 0) throw new ImportFailedError('IMPORT_NO_RESULTS: No menu items were found.');
      await this.prisma.menuImport.update({
        where: { id: importId },
        data: { status: 'ready', suggestions, error: null },
      });
    } catch (err) {
      const raw = err instanceof ImportFailedError ? err.message : 'Menu research failed. Try again later.';
      // stored as "CODE: message"
      const message = /^[A-Z_]+: /.test(raw) ? raw : `IMPORT_FAILED: ${raw}`;
      this.logger.error(`Import ${importId} failed: ${(err as Error).message}`);
      await this.prisma.menuImport.update({ where: { id: importId }, data: { status: 'failed', error: message } });
    }
  }

  async apply(admin: AdminPrincipal, importId: string, accept: { suggestionId: string; overrides?: Record<string, unknown> }[]) {
    const imp = await this.prisma.menuImport.findUnique({ where: { id: importId } });
    if (!imp) throw notFound('Import');
    if (imp.status !== 'ready' && imp.status !== 'applied') {
      throw new AppError('IMPORT_NOT_READY', 'Import is not ready yet.', { status: imp.status });
    }
    const suggestions = imp.suggestions as unknown as ImportSuggestion[];
    const created = [];
    for (const a of accept) {
      const s = suggestions.find((x) => x.id === a.suggestionId);
      if (!s) throw new AppError('VALIDATION_FAILED', `Unknown suggestion ${a.suggestionId}.`);
      const o = (a.overrides ?? {}) as Partial<{
        name: string; description: string | null; category: string | null; imageUrl: string | null;
        regularPriceMinor: number | null; unitCost: number; available: boolean; sortOrder: number; sourceUrl: string | null;
      }>;
      const remoteImage = o.imageUrl !== undefined ? o.imageUrl : s.imageUrl;
      const imageUrl = remoteImage ? ((await this.storage.copyRemoteImage(remoteImage)) ?? remoteImage) : null;
      created.push(
        await this.items.create(admin, imp.shareId, {
          name: o.name ?? s.name,
          description: o.description !== undefined ? o.description : s.description,
          category: o.category !== undefined ? o.category : s.category,
          imageUrl,
          regularPriceMinor: o.regularPriceMinor !== undefined ? o.regularPriceMinor : s.regularPriceMinor,
          unitCost: o.unitCost ?? 1,
          available: o.available ?? true,
          sortOrder: o.sortOrder,
          sourceUrl: o.sourceUrl !== undefined ? o.sourceUrl : s.sourceUrl || null,
          importId: imp.id,
        }),
      );
    }
    await this.prisma.menuImport.update({ where: { id: imp.id }, data: { status: 'applied' } });
    await this.audit.log({
      actor: admin,
      shareId: imp.shareId,
      entity: 'MenuImport',
      entityId: imp.id,
      action: 'apply',
      diff: { accepted: accept.map((a) => a.suggestionId), created: created.map((c) => c.id) },
    });
    return { items: created };
  }
}

function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}
