/**
 * Development seed: one OWNER admin, the salad bar example share with a menu and realistic usage,
 * a gym share, and the JOIN code SALAD-7K2Q. Example data lives ONLY here.
 *
 *   pnpm prisma db seed       (wipes Fifti tables first; refuses to run when NODE_ENV=production)
 */
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { createHmac, randomUUID } from 'node:crypto';
import { type MemberColor, PrismaClient } from '../generated/prisma/client';

try {
  process.loadEnvFile();
} catch {
  /* env from the shell */
}

if (process.env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
  console.error('Refusing to seed a production database (set SEED_ALLOW_PRODUCTION=true to override).');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const DAY = 24 * 60 * 60 * 1000;
const pepper = process.env.RECOVERY_KEY_PEPPER ?? 'dev-only-recovery-pepper-change-me-0123456789';
const recoveryHash = (key: string) => createHmac('sha256', pepper).update(key.replace(/-/g, '')).digest('hex');

const MENU: [name: string, category: string, priceRsd: number, description: string][] = [
  ['Cezar salata', 'Salate', 890, 'Piletina, romana, parmezan, krutoni, cezar dresing'],
  ['Grčka salata', 'Salate', 750, 'Paradajz, krastavac, feta, masline, crveni luk'],
  ['Tuna salata', 'Salate', 950, 'Tuna, mix zelenih salata, kukuruz, jaje'],
  ['Losos bowl', 'Bowl', 1190, 'Losos, pirinač, avokado, edamame, susam'],
  ['Piletina bowl', 'Bowl', 920, 'Grilovana piletina, kinoa, povrće, jogurt sos'],
  ['Vegan bowl', 'Bowl', 830, 'Leblebije, batat, spanać, tahini'],
  ['Tortilja piletina', 'Tortilje', 780, 'Integralna tortilja, piletina, salata, sos'],
  ['Kinoa salata', 'Salate', 820, 'Kinoa, nar, rukola, orasi'],
  ['Supa dana', 'Supe', 390, 'Sveža supa dana'],
  ['Smoothie zeleni', 'Pića', 450, 'Spanać, jabuka, banana, đumbir'],
];

/** Deterministic pseudo-random so every seed looks the same. */
let state = 42;
const rand = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

async function main() {
  await prisma.$transaction([
    prisma.auditLog.deleteMany(),
    prisma.menuImport.deleteMany(),
    prisma.usage.deleteMany(),
    prisma.accessCode.deleteMany(),
    prisma.memberPreference.deleteMany(),
    prisma.member.deleteMany(),
    prisma.item.deleteMany(),
    prisma.share.deleteMany(),
    prisma.device.deleteMany(),
    prisma.user.deleteMany(),
    prisma.adminSession.deleteMany(),
    prisma.admin.deleteMany(),
  ]);

  const email = (process.env.SEED_ADMIN_EMAIL ?? process.env.BOOTSTRAP_ADMIN_EMAIL ?? 'admin@fifti.local').toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? process.env.BOOTSTRAP_ADMIN_PASSWORD ?? 'fifti-admin-dev';
  const admin = await prisma.admin.create({
    data: { email, name: 'Owner', role: 'OWNER', passwordHash: await argon2.hash(password, { type: argon2.argon2id }) },
  });

  const now = Date.now();
  const startsAt = new Date(now - 60 * DAY);
  const salad = await prisma.share.create({
    data: {
      name: 'Salad bar Niš',
      subtitle: 'Jesen',
      category: 'food',
      unitOne: 'obrok',
      unitFew: 'obroka',
      unitMany: 'obroka',
      capacity: 90,
      totalPriceMinor: 5_000_000n,
      currency: 'RSD',
      regularUnitPriceMinor: 85_000n,
      startsAt,
      memberLimit: 2,
      allowLogForOthers: true,
      status: 'active',
    },
  });
  const items = [];
  for (const [i, [name, category, price, description]] of MENU.entries()) {
    items.push(
      await prisma.item.create({
        data: { shareId: salad.id, name, category, description, regularPriceMinor: BigInt(price * 100), sortOrder: i },
      }),
    );
  }

  // Two anonymous users with known recovery keys (dev only).
  const people: { nickname: string; color: MemberColor; key: string; count: number }[] = [
    { nickname: 'Đorđe', color: 'aqua', key: 'DJRD-0000-0001', count: 25 },
    { nickname: 'Kile', color: 'lime', key: 'K1KE-0000-0002', count: 22 },
  ];
  const members = [];
  for (const p of people) {
    const user = await prisma.user.create({ data: { displayName: p.nickname, recoveryKeyHash: recoveryHash(p.key) } });
    const member = await prisma.member.create({
      data: { shareId: salad.id, userId: user.id, nickname: p.nickname, color: p.color, joinedAt: startsAt },
    });
    members.push({ ...p, user, member });
  }
  for (const m of members) {
    for (let n = 0; n < m.count; n++) {
      const item = items[Math.floor(rand() * items.length)];
      const usedAt = new Date(startsAt.getTime() + ((n + rand()) / m.count) * (now - startsAt.getTime() - DAY));
      usedAt.setUTCHours(10 + Math.floor(rand() * 5), Math.floor(rand() * 60));
      await prisma.usage.create({
        data: {
          clientId: randomUUID(),
          shareId: salad.id,
          memberId: m.member.id,
          createdByMemberId: m.member.id,
          createdByUserId: m.user.id,
          itemId: item.id,
          quantity: 1,
          usedAt,
          regularPriceMinor: item.regularPriceMinor,
        },
      });
    }
  }
  await prisma.accessCode.create({
    data: { shareId: salad.id, code: 'SALAD7K2Q', display: 'SALAD-7K2Q', type: 'JOIN', maxUses: 5, createdByAdminId: admin.id },
  });

  const gym = await prisma.share.create({
    data: {
      name: 'Teretana',
      subtitle: 'Mesečna karta',
      category: 'fitness',
      unitOne: 'trening',
      unitFew: 'treninga',
      unitMany: 'treninga',
      capacity: 30,
      totalPriceMinor: 900_000n,
      currency: 'RSD',
      regularUnitPriceMinor: 50_000n,
      startsAt: new Date(now - 40 * DAY),
      expiresAt: new Date(Date.UTC(new Date().getUTCFullYear(), 11, 31, 22, 59, 59)),
      status: 'active',
    },
  });
  const gymMember = await prisma.member.create({
    data: { shareId: gym.id, userId: members[0].user.id, nickname: 'Đorđe', color: 'aqua', joinedAt: gym.startsAt },
  });
  for (let n = 0; n < 24; n++) {
    await prisma.usage.create({
      data: {
        clientId: randomUUID(),
        shareId: gym.id,
        memberId: gymMember.id,
        createdByMemberId: gymMember.id,
        createdByUserId: members[0].user.id,
        quantity: 1,
        usedAt: new Date(gym.startsAt.getTime() + (n + 0.5) * ((now - gym.startsAt.getTime() - DAY) / 24)),
        regularPriceMinor: 50_000n,
      },
    });
  }

  console.log(`Seeded: admin ${email}, shares "${salad.name}" (code SALAD-7K2Q) and "${gym.name}".`);
  console.log(`Dev recovery keys: ${people.map((p) => `${p.nickname} ${p.key}`).join(', ')}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
