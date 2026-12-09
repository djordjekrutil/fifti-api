import './env';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { RESEARCHER, ResearchedMenu, ResearchInput } from '../src/imports/menu-researcher';
import { configureApp } from '../src/setup';

export const fakeMenu: ResearchedMenu = {
  items: [
    {
      name: 'Cezar salata',
      description: 'Piletina, romana',
      category: 'Salate',
      price: '890',
      currency: 'RSD',
      imageUrl: null,
      sourceUrl: 'https://example.com/meni',
      sourceName: 'Sajt restorana',
      confidence: 'high',
      warnings: [],
    },
    {
      name: 'Losos bowl',
      description: null,
      category: 'Bowl',
      price: '1.190,00',
      currency: 'RSD',
      imageUrl: null,
      sourceUrl: 'https://wolt.com/x',
      sourceName: 'Wolt',
      confidence: 'medium',
      warnings: ['Dve različite cene: 1.190 i 1.250'],
    },
  ],
};

export const researcherCalls: ResearchInput[] = [];

export async function createApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(RESEARCHER)
    .useValue({
      research: (input: ResearchInput) => {
        researcherCalls.push(input);
        return Promise.resolve(fakeMenu);
      },
    })
    .compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

export type Http = ReturnType<typeof request>;
export const api = (app: INestApplication) => request(app.getHttpServer());

export interface AppUser {
  token: string;
  refreshToken: string;
  userId: string;
  recoveryKey: string;
}

export async function newUser(app: INestApplication): Promise<AppUser> {
  const res = await api(app).post('/v1/auth/anonymous').send({ platform: 'ios' }).expect(201);
  return {
    token: res.body.accessToken,
    refreshToken: res.body.refreshToken,
    userId: res.body.user.id,
    recoveryKey: res.body.recoveryKey,
  };
}

export async function adminToken(app: INestApplication): Promise<string> {
  const res = await api(app)
    .post('/v1/admin/auth/login')
    .send({ email: 'owner@test.local', password: 'owner-password-123' })
    .expect(200);
  return res.body.accessToken;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
export const uuid = () => randomUUID();

/** Creates an active share and a JOIN code through the admin API. */
export async function shareWithCode(
  app: INestApplication,
  admin: string,
  overrides: Record<string, unknown> = {},
): Promise<{ shareId: string; code: string }> {
  const share = await api(app)
    .post('/v1/admin/shares')
    .set(bearer(admin))
    .send({
      name: 'Salad bar Test',
      category: 'food',
      unit: { one: 'obrok', few: 'obroka', many: 'obroka' },
      capacity: 10,
      totalPriceMinor: 5_000_000,
      regularUnitPriceMinor: 85_000,
      status: 'active',
      startsAt: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
      ...overrides,
    })
    .expect(201);
  const code = await api(app).post(`/v1/admin/shares/${share.body.id}/codes`).set(bearer(admin)).send({ type: 'JOIN' }).expect(201);
  return { shareId: share.body.id, code: code.body.code };
}

export async function join(app: INestApplication, user: AppUser, code: string, color: string, nickname = 'Član') {
  const res = await api(app).post('/v1/join').set(bearer(user.token)).send({ code, nickname, color }).expect(201);
  return res.body.member.id as string;
}
