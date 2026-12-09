import { Injectable } from '@nestjs/common';
import type { Item } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../common/auth/auth.types';
import { parseCsv } from '../common/csv';
import { notFound, validation } from '../common/errors';
import { parseMajorToMinor, toNum } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { bumpShareVersion } from '../shares/capacity';

export interface ItemInput {
  name?: string;
  description?: string | null;
  category?: string | null;
  imageUrl?: string | null;
  regularPriceMinor?: number | null;
  unitCost?: number;
  available?: boolean;
  sortOrder?: number;
  sourceUrl?: string | null;
  importId?: string;
}

const MAX_CSV_ROWS = 500;

@Injectable()
export class AdminItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  view(i: Item, totalCount = 0) {
    return {
      id: i.id,
      shareId: i.shareId,
      name: i.name,
      description: i.description,
      category: i.category,
      imageUrl: i.imageUrl,
      regularPriceMinor: toNum(i.regularPriceMinor),
      unitCost: i.unitCost,
      available: i.available,
      sortOrder: i.sortOrder,
      sourceUrl: i.sourceUrl,
      totalCount,
      createdAt: i.createdAt.toISOString(),
      updatedAt: i.updatedAt.toISOString(),
    };
  }

  private async counts(itemIds: string[]) {
    const rows = await this.prisma.usage.groupBy({
      by: ['itemId'],
      where: { itemId: { in: itemIds }, deletedAt: null },
      _sum: { quantity: true },
    });
    return new Map(rows.map((r) => [r.itemId!, r._sum.quantity ?? 0]));
  }

  async list(shareId: string) {
    const items = await this.prisma.item.findMany({
      where: { shareId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const counts = await this.counts(items.map((i) => i.id));
    return items.map((i) => this.view(i, counts.get(i.id) ?? 0));
  }

  async create(admin: AdminPrincipal, shareId: string, input: ItemInput & { name: string }) {
    const share = await this.prisma.share.findUnique({ where: { id: shareId } });
    if (!share) throw notFound('Share');
    const sortOrder =
      input.sortOrder ??
      ((await this.prisma.item.aggregate({ where: { shareId }, _max: { sortOrder: true } }))._max.sortOrder ?? -1) + 1;
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.item.create({
        data: {
          shareId,
          name: input.name,
          description: input.description ?? null,
          category: input.category ?? null,
          imageUrl: input.imageUrl ?? null,
          regularPriceMinor: input.regularPriceMinor == null ? null : BigInt(input.regularPriceMinor),
          unitCost: input.unitCost ?? 1,
          available: input.available ?? true,
          sortOrder,
          sourceUrl: input.sourceUrl ?? null,
          importId: input.importId ?? null,
        },
      });
      await bumpShareVersion(tx, shareId);
      await this.audit.log({ actor: admin, shareId, entity: 'Item', entityId: created.id, action: 'create', diff: { ...input } }, tx);
      return created;
    });
    return this.view(item);
  }

  async update(admin: AdminPrincipal, itemId: string, input: ItemInput) {
    const before = await this.prisma.item.findUnique({ where: { id: itemId } });
    if (!before) throw notFound('Item');
    const item = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.item.update({
        where: { id: itemId },
        data: {
          name: input.name,
          description: input.description,
          category: input.category,
          imageUrl: input.imageUrl,
          regularPriceMinor:
            input.regularPriceMinor === undefined ? undefined : input.regularPriceMinor === null ? null : BigInt(input.regularPriceMinor),
          unitCost: input.unitCost,
          available: input.available,
          sortOrder: input.sortOrder,
          sourceUrl: input.sourceUrl,
        },
      });
      await bumpShareVersion(tx, before.shareId);
      await this.audit.log({ actor: admin, shareId: before.shareId, entity: 'Item', entityId: itemId, action: 'update', diff: { ...input } }, tx);
      return updated;
    });
    return this.view(item, (await this.counts([itemId])).get(itemId) ?? 0);
  }

  /** Hard delete when never used; otherwise mark unavailable so history keeps its names. */
  async remove(admin: AdminPrincipal, itemId: string) {
    const item = await this.prisma.item.findUnique({ where: { id: itemId } });
    if (!item) throw notFound('Item');
    const used = await this.prisma.usage.count({ where: { itemId } });
    return this.prisma.$transaction(async (tx) => {
      await bumpShareVersion(tx, item.shareId);
      if (used > 0) {
        const updated = await tx.item.update({ where: { id: itemId }, data: { available: false } });
        await this.audit.log({ actor: admin, shareId: item.shareId, entity: 'Item', entityId: itemId, action: 'disable' }, tx);
        return { deleted: false, item: this.view(updated, used) };
      }
      await tx.item.delete({ where: { id: itemId } });
      await this.audit.log({ actor: admin, shareId: item.shareId, entity: 'Item', entityId: itemId, action: 'delete', diff: { name: item.name } }, tx);
      return { deleted: true, item: null };
    });
  }

  async copyFrom(admin: AdminPrincipal, shareId: string, sourceShareId: string) {
    if (shareId === sourceShareId) throw validation('Source and target share are the same.');
    const [target, source] = await Promise.all([
      this.prisma.share.findUnique({ where: { id: shareId } }),
      this.prisma.item.findMany({ where: { shareId: sourceShareId, available: true }, orderBy: { sortOrder: 'asc' } }),
    ]);
    if (!target) throw notFound('Share');
    const created = [];
    for (const s of source) {
      created.push(
        await this.create(admin, shareId, {
          name: s.name,
          description: s.description,
          category: s.category,
          imageUrl: s.imageUrl,
          regularPriceMinor: toNum(s.regularPriceMinor),
          unitCost: s.unitCost,
          sourceUrl: s.sourceUrl,
        }),
      );
    }
    return created;
  }

  /**
   * CSV with a header row. Columns (case-insensitive, Serbian aliases accepted):
   * name|naziv, description|opis, category|kategorija, price|cena (major units, e.g. 850 or 1.250,00),
   * unitCost|krediti, imageUrl|slika (a public https link).
   *
   * A row whose name matches an item already in the share (case-insensitive) updates that item with
   * the non-empty cells, so a menu can be imported again to add images without duplicates.
   * When storage is configured, images are copied into the bucket; otherwise the link is kept.
   */
  async importCsv(admin: AdminPrincipal, shareId: string, csv: string) {
    const share = await this.prisma.share.findUnique({ where: { id: shareId } });
    if (!share) throw notFound('Share');
    const rows = parseCsv(csv);
    if (rows.length < 2) throw validation('CSV needs a header row and at least one item.');
    if (rows.length - 1 > MAX_CSV_ROWS) throw validation(`At most ${MAX_CSV_ROWS} rows per import.`);
    const header = rows[0].map((h) => h.trim().toLowerCase());
    const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
    const idx = {
      name: col('name', 'naziv', 'ime'),
      description: col('description', 'opis'),
      category: col('category', 'kategorija'),
      price: col('price', 'cena', 'regularprice'),
      unitCost: col('unitcost', 'krediti', 'unit_cost'),
      imageUrl: col('imageurl', 'image', 'slika'),
    };
    if (idx.name < 0) throw validation('CSV must have a "name" (or "naziv") column.');

    const existing = new Map<string, Item>();
    for (const item of await this.prisma.item.findMany({ where: { shareId }, orderBy: { createdAt: 'asc' } })) {
      const key = nameKey(item.name);
      if (!existing.has(key)) existing.set(key, item);
    }

    type Parsed = { line: number; name: string; input: ItemInput; image: string };
    const parsed: Parsed[] = [];
    const errors: { line: number; message: string }[] = [];
    const seen = new Set<string>();
    for (let r = 1; r < rows.length; r++) {
      const line = r + 1;
      const cell = (i: number) => (i >= 0 ? (rows[r][i] ?? '').trim() : '');
      const name = cell(idx.name).slice(0, 120);
      if (!name) {
        errors.push({ line, message: 'Missing name.' });
        continue;
      }
      if (seen.has(nameKey(name))) {
        errors.push({ line, message: `"${name}" appears more than once in this file.` });
        continue;
      }
      const priceRaw = cell(idx.price);
      const price = priceRaw ? parseMajorToMinor(priceRaw, share.currency) : null;
      if (priceRaw && price === null) {
        errors.push({ line, message: `Unreadable price "${priceRaw}".` });
        continue;
      }
      const unitCostRaw = cell(idx.unitCost);
      const unitCost = unitCostRaw ? Number(unitCostRaw) : undefined;
      if (unitCost !== undefined && (!Number.isInteger(unitCost) || unitCost < 1 || unitCost > 100)) {
        errors.push({ line, message: 'unitCost must be a whole number 1–100.' });
        continue;
      }
      const image = cell(idx.imageUrl);
      if (image && !/^https?:\/\//i.test(image)) {
        errors.push({ line, message: `Image "${image.slice(0, 80)}" is not an http(s) link; item imported without it.` });
      }
      seen.add(nameKey(name));
      parsed.push({
        line,
        name,
        image: /^https?:\/\//i.test(image) ? image : '',
        input: {
          description: cell(idx.description) || undefined,
          category: cell(idx.category) || undefined,
          regularPriceMinor: price === null ? undefined : toNum(price),
          unitCost,
        },
      });
    }

    const images = await mapLimit(parsed, 6, async (p) =>
      p.image ? ((await this.storage.copyRemoteImage(p.image)) ?? p.image) : undefined,
    );

    const created = [];
    const updated = [];
    for (const [i, p] of parsed.entries()) {
      const input: ItemInput = { ...p.input, imageUrl: images[i] };
      const match = existing.get(nameKey(p.name));
      if (match) {
        updated.push(await this.update(admin, match.id, input));
      } else {
        created.push(
          await this.create(admin, shareId, {
            name: p.name,
            description: input.description ?? null,
            category: input.category ?? null,
            regularPriceMinor: input.regularPriceMinor ?? null,
            unitCost: input.unitCost ?? 1,
            imageUrl: input.imageUrl ?? null,
          }),
        );
      }
    }
    errors.sort((a, b) => a.line - b.line);
    return { created, updated, errors };
  }
}

const nameKey = (name: string) => name.trim().toLocaleLowerCase('sr').replace(/\s+/g, ' ');

/** Runs fn over items with at most `limit` in flight; results keep input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
