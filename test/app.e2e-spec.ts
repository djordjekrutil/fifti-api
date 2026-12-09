import sharp from 'sharp';
import { INestApplication } from '@nestjs/common';
import { adminToken, api, AppUser, bearer, createApp, join, newUser, researcherCalls, shareWithCode, uuid } from './helpers';

let app: INestApplication;
let admin: string;

beforeAll(async () => {
  app = await createApp();
  admin = await adminToken(app);
});

afterAll(async () => {
  await app.close();
});

describe('health and errors', () => {
  it('GET /health', async () => {
    const res = await api(app).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('unknown route uses the error shape', async () => {
    const res = await api(app).get('/v1/nope').expect(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
  });

  it('requires authentication by default', async () => {
    const res = await api(app).get('/v1/me').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects admin tokens on app routes and app tokens on admin routes', async () => {
    const user = await newUser(app);
    expect((await api(app).get('/v1/me').set(bearer(admin)).expect(403)).body.error.code).toBe('FORBIDDEN');
    expect((await api(app).get('/v1/admin/shares').set(bearer(user.token)).expect(403)).body.error.code).toBe('FORBIDDEN');
  });

  it('validation errors list the issues', async () => {
    const user = await newUser(app);
    const res = await api(app).post('/v1/join').set(bearer(user.token)).send({ code: 'x' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.issues[0].path).toBe('code');
  });

  it('anonymous auth accepts any platform spelling and a long device name', async () => {
    const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    for (const body of [{ platform: 'web', deviceName: null }, { platform: null }, { platform: 'Web', deviceName: ua }, { platform: 'nokia' }, {}, { platform: 'ANDROID', deviceName: '' }]) {
      const res = await api(app).post('/v1/auth/anonymous').send(body).expect(201);
      expect(res.body.accessToken).toBeTruthy();
    }
    const first = await api(app).post('/v1/auth/anonymous').send({ platform: ' iOS ', deviceName: ua }).expect(201);
    const devices = await api(app).get('/v1/me/devices').set(bearer(first.body.accessToken)).expect(200);
    expect(devices.body[0]).toMatchObject({ platform: 'ios', name: ua.slice(0, 80) });
  });

  it('optional fields accept null as "not set"', async () => {
    const { code } = await shareWithCode(app, admin);
    const user = await newUser(app);
    await api(app).post('/v1/join/preview').set(bearer(user.token)).send({ code }).expect(200);
    // Schema accepts null; the business rule (a new member needs a color) still answers clearly.
    const noColor = await api(app).post('/v1/join').set(bearer(user.token)).send({ code, nickname: 'Null Test', color: null }).expect(400);
    expect(noColor.body.error.details).toEqual({ field: 'color' });
    await api(app).post('/v1/join').set(bearer(user.token)).send({ code, nickname: 'Null Test', color: 'peach' }).expect(201);
  });
});

describe('identity', () => {
  it('first join gives a nameless user the nickname as displayName; a set name is kept', async () => {
    const { code } = await shareWithCode(app, admin);
    const fresh = await newUser(app);
    await api(app).post('/v1/join').set(bearer(fresh.token)).send({ code, nickname: 'Đole', color: 'lavender' }).expect(201);
    expect((await api(app).get('/v1/me').set(bearer(fresh.token)).expect(200)).body.displayName).toBe('Đole');

    const named = await newUser(app);
    await api(app).patch('/v1/me').set(bearer(named.token)).send({ displayName: 'Kile' }).expect(200);
    await api(app).post('/v1/join').set(bearer(named.token)).send({ code, nickname: 'Kum', color: 'coral' }).expect(201);
    expect((await api(app).get('/v1/me').set(bearer(named.token)).expect(200)).body.displayName).toBe('Kile');
  });

  it('anonymous user, me, displayName', async () => {
    const u = await newUser(app);
    expect(u.recoveryKey).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    await api(app).patch('/v1/me').set(bearer(u.token)).send({ displayName: 'Đorđe' }).expect(200);
    const me = await api(app).get('/v1/me').set(bearer(u.token)).expect(200);
    expect(me.body).toMatchObject({ id: u.userId, displayName: 'Đorđe', totals: { activeShares: 0, savingsMinor: 0 } });
  });

  it('refresh rotates; reusing an old refresh token revokes the device', async () => {
    const u = await newUser(app);
    const r1 = await api(app).post('/v1/auth/refresh').send({ refreshToken: u.refreshToken }).expect(200);
    expect(r1.body.refreshToken).not.toBe(u.refreshToken);
    const reuse = await api(app).post('/v1/auth/refresh').send({ refreshToken: u.refreshToken }).expect(401);
    expect(reuse.body.error.code).toBe('UNAUTHENTICATED');
    // the device is now revoked, so even the newest token is dead
    await api(app).post('/v1/auth/refresh').send({ refreshToken: r1.body.refreshToken }).expect(401);
  });

  it('recovery key restores the same user on a new device; devices can be listed and revoked', async () => {
    const u = await newUser(app);
    const rec = await api(app)
      .post('/v1/auth/recover')
      .send({ recoveryKey: u.recoveryKey.toLowerCase().replace(/-/g, ' '), platform: 'android', deviceName: 'Pixel' })
      .expect(200);
    expect(rec.body.user.id).toBe(u.userId);
    const devices = await api(app).get('/v1/me/devices').set(bearer(rec.body.accessToken)).expect(200);
    expect(devices.body).toHaveLength(2);
    const old = devices.body.find((d: { current: boolean }) => !d.current);
    await api(app).delete(`/v1/me/devices/${old.id}`).set(bearer(rec.body.accessToken)).expect(204);
    await api(app).post('/v1/auth/refresh').send({ refreshToken: u.refreshToken }).expect(401);
  });

  it('a share code typed as a recovery key gets a clear error', async () => {
    const { code } = await shareWithCode(app, admin);
    const res = await api(app).post('/v1/auth/recover').send({ recoveryKey: code.toLowerCase(), platform: null, deviceName: null }).expect(400);
    expect(res.body.error).toMatchObject({ code: 'NOT_A_RECOVERY_KEY', details: { codeType: 'JOIN' } });
  });

  it('unknown recovery key is rejected; rotated key replaces the old one', async () => {
    const unknown = await api(app).post('/v1/auth/recover').send({ recoveryKey: 'AAAA-BBBB-CCCC', platform: 'ios' }).expect(400);
    expect(unknown.body.error.code).toBe('RECOVERY_KEY_INVALID');
    const u = await newUser(app);
    const rot = await api(app).post('/v1/me/recovery-key/rotate').set(bearer(u.token)).expect(200);
    await api(app).post('/v1/auth/recover').send({ recoveryKey: u.recoveryKey, platform: 'ios' }).expect(400);
    await api(app).post('/v1/auth/recover').send({ recoveryKey: rot.body.recoveryKey, platform: 'ios' }).expect(200);
  });
});

describe('join', () => {
  it('preview, join, color taken, already member, member limit', async () => {
    const { shareId, code } = await shareWithCode(app, admin, { memberLimit: 2 });
    const a = await newUser(app);
    const b = await newUser(app);
    const c = await newUser(app);

    const preview = await api(app).post('/v1/join/preview').set(bearer(a.token)).send({ code: code.toLowerCase() }).expect(200);
    expect(preview.body).toMatchObject({ name: 'Salad bar Test', capacity: 10, codeType: 'JOIN', takenColors: [] });

    const joined = await api(app).post('/v1/join').set(bearer(a.token)).send({ code, nickname: 'Đorđe', color: 'aqua' }).expect(201);
    expect(joined.body).toMatchObject({ shareId, member: { nickname: 'Đorđe', color: 'aqua', used: 0 } });

    const taken = await api(app).post('/v1/join').set(bearer(b.token)).send({ code, nickname: 'Kile', color: 'aqua' }).expect(409);
    expect(taken.body.error.code).toBe('COLOR_TAKEN');
    const again = await api(app).post('/v1/join').set(bearer(a.token)).send({ code, nickname: 'X', color: 'lime' }).expect(409);
    expect(again.body.error.code).toBe('ALREADY_MEMBER');

    await api(app).post('/v1/join').set(bearer(b.token)).send({ code, nickname: 'Kile', color: 'lime' }).expect(201);
    const full = await api(app).post('/v1/join').set(bearer(c.token)).send({ code, nickname: 'Treći', color: 'coral' }).expect(409);
    expect(full.body.error.code).toBe('MEMBER_LIMIT_REACHED');
  });

  it('code errors: invalid, revoked, exhausted', async () => {
    const u = await newUser(app);
    expect((await api(app).post('/v1/join/preview').set(bearer(u.token)).send({ code: 'NOPE-0000' }).expect(410)).body.error.code).toBe(
      'CODE_INVALID',
    );
    const { shareId } = await shareWithCode(app, admin);
    const one = await api(app).post(`/v1/admin/shares/${shareId}/codes`).set(bearer(admin)).send({ type: 'JOIN', maxUses: 1 }).expect(201);
    await join(app, u, one.body.code, 'aqua');
    const v = await newUser(app);
    expect((await api(app).post('/v1/join').set(bearer(v.token)).send({ code: one.body.code, nickname: 'V', color: 'lime' }).expect(410)).body.error.code).toBe(
      'CODE_EXHAUSTED',
    );
    const codes = await api(app).get(`/v1/admin/shares/${shareId}/codes`).set(bearer(admin)).expect(200);
    expect(codes.body.find((c: { id: string }) => c.id === one.body.id)).toMatchObject({ uses: 1, status: 'exhausted' });

    const rev = await api(app).post(`/v1/admin/shares/${shareId}/codes`).set(bearer(admin)).send({ type: 'JOIN' }).expect(201);
    await api(app).patch(`/v1/admin/codes/${rev.body.id}`).set(bearer(admin)).send({ revoked: true }).expect(200);
    expect((await api(app).post('/v1/join/preview').set(bearer(v.token)).send({ code: rev.body.code }).expect(410)).body.error.code).toBe(
      'CODE_REVOKED',
    );
  });

  it('draft shares cannot be joined', async () => {
    const { code } = await shareWithCode(app, admin, { status: 'draft' });
    const u = await newUser(app);
    expect((await api(app).post('/v1/join/preview').set(bearer(u.token)).send({ code }).expect(409)).body.error.code).toBe('SHARE_NOT_ACTIVE');
  });

  it('RECONNECT code binds a new user to the pre-set member', async () => {
    const { shareId } = await shareWithCode(app, admin);
    const m = await api(app).post(`/v1/admin/shares/${shareId}/members`).set(bearer(admin)).send({ nickname: 'Kile', color: 'lime' }).expect(201);
    const rc = await api(app).post(`/v1/admin/shares/${shareId}/codes`).set(bearer(admin)).send({ type: 'RECONNECT', memberId: m.body.id }).expect(201);
    expect(rc.body).toMatchObject({ type: 'RECONNECT', maxUses: 1, memberNickname: 'Kile' });
    const u = await newUser(app);
    const preview = await api(app).post('/v1/join/preview').set(bearer(u.token)).send({ code: rc.body.code }).expect(200);
    expect(preview.body.reconnectMember).toEqual({ nickname: 'Kile', color: 'lime' });
    const res = await api(app).post('/v1/join').set(bearer(u.token)).send({ code: rc.body.code }).expect(201);
    expect(res.body.member.id).toBe(m.body.id);
    const list = await api(app).get('/v1/shares').set(bearer(u.token)).expect(200);
    expect(list.body[0].me.memberId).toBe(m.body.id);
  });

  it('a RECONNECT code typed on the "already use Fifti" screen signs the new device in as that user', async () => {
    const { shareId, code } = await shareWithCode(app, admin);
    const old = await newUser(app);
    const joined = await api(app).post('/v1/join').set(bearer(old.token)).send({ code, nickname: 'Đole', color: 'aqua' }).expect(201);
    const rc = await api(app)
      .post(`/v1/admin/shares/${shareId}/codes`)
      .set(bearer(admin))
      .send({ type: 'RECONNECT', memberId: joined.body.member.id })
      .expect(201);

    const typed = rc.body.code.toLowerCase().replace(/-/g, ' ');
    const res = await api(app).post('/v1/auth/recover').send({ recoveryKey: typed, platform: 'android' }).expect(200);
    expect(res.body.user.id).toBe(old.userId);
    expect(res.body.recoveryKey).toBeUndefined();
    const shares = await api(app).get('/v1/shares').set(bearer(res.body.accessToken)).expect(200);
    expect(shares.body.map((x: { id: string }) => x.id)).toContain(shareId);

    const again = await api(app).post('/v1/auth/recover').send({ recoveryKey: rc.body.code, platform: 'android' }).expect(410);
    expect(again.body.error.code).toBe('CODE_EXHAUSTED');
  });

  it('a RECONNECT code for a member without a user creates one and returns its recovery key', async () => {
    const { shareId } = await shareWithCode(app, admin);
    const m = await api(app).post(`/v1/admin/shares/${shareId}/members`).set(bearer(admin)).send({ nickname: 'Kum', color: 'coral' }).expect(201);
    const rc = await api(app).post(`/v1/admin/shares/${shareId}/codes`).set(bearer(admin)).send({ type: 'RECONNECT', memberId: m.body.id }).expect(201);
    const res = await api(app).post('/v1/auth/recover').send({ recoveryKey: rc.body.code }).expect(200);
    expect(res.body.recoveryKey).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(res.body.user.displayName).toBe('Kum');
    const shares = await api(app).get('/v1/shares').set(bearer(res.body.accessToken)).expect(200);
    expect(shares.body[0].me.memberId).toBe(m.body.id);
    await api(app).post('/v1/auth/recover').send({ recoveryKey: res.body.recoveryKey, platform: 'ios' }).expect(200);
  });
});

describe('usages', () => {
  let a: AppUser;
  let b: AppUser;
  let shareId: string;
  let memberA: string;
  let memberB: string;

  beforeAll(async () => {
    const s = await shareWithCode(app, admin, { capacity: 5 });
    shareId = s.shareId;
    a = await newUser(app);
    b = await newUser(app);
    memberA = await join(app, a, s.code, 'aqua', 'A');
    memberB = await join(app, b, s.code, 'lime', 'B');
  });

  it('records a usage, retries idempotently, and snapshots the price', async () => {
    const clientId = uuid();
    const first = await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(a.token)).send({ clientId }).expect(201);
    expect(first.body.usage).toMatchObject({ memberId: memberA, quantity: 1, regularPriceMinor: 85_000, savingsMinor: 85_000 - 1_000_000, canEdit: true });
    expect(first.body.share).toMatchObject({ used: 1, remaining: 4 });
    const retry = await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(a.token)).send({ clientId }).expect(200);
    expect(retry.body.usage.id).toBe(first.body.usage.id);
    expect(retry.body.share.used).toBe(1);
  });

  it('ETag and If-None-Match', async () => {
    const res = await api(app).get(`/v1/shares/${shareId}`).set(bearer(a.token)).expect(200);
    const etag = res.headers.etag;
    expect(etag).toBe(`"v${res.body.version}-f2"`);
    await api(app).get(`/v1/shares/${shareId}`).set(bearer(a.token)).set('If-None-Match', etag).expect(304);
    // An ETag from before the response format changed (image links) must not give 304.
    await api(app).get(`/v1/shares/${shareId}`).set(bearer(a.token)).set('If-None-Match', `"v${res.body.version}"`).expect(200);
    await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(b.token)).send({ clientId: uuid() }).expect(201);
    await api(app).get(`/v1/shares/${shareId}`).set(bearer(a.token)).set('If-None-Match', etag).expect(200);
  });

  it('recording for someone else needs allowLogForOthers', async () => {
    const res = await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(a.token)).send({ clientId: uuid(), forMemberId: memberB }).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('only the creator or owner edits; stale version conflicts', async () => {
    const created = await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(a.token)).send({ clientId: uuid() }).expect(201);
    const id = created.body.usage.id;
    const forbidden = await api(app).patch(`/v1/usages/${id}`).set(bearer(b.token)).send({ quantity: 1, version: 1 }).expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    const edited = await api(app)
      .patch(`/v1/usages/${id}`)
      .set(bearer(a.token))
      .send({ usedAt: new Date(Date.now() - 3600_000).toISOString(), version: 1 })
      .expect(200);
    expect(edited.body.usage.version).toBe(2);
    const stale = await api(app).patch(`/v1/usages/${id}`).set(bearer(a.token)).send({ quantity: 1, version: 1 }).expect(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const future = await api(app)
      .patch(`/v1/usages/${id}`)
      .set(bearer(a.token))
      .send({ usedAt: new Date(Date.now() + 3600_000).toISOString(), version: 2 })
      .expect(400);
    expect(future.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects over-capacity, completes the share, undo reopens it', async () => {
    const before = await api(app).get(`/v1/shares/${shareId}`).set(bearer(a.token)).expect(200);
    const remaining = before.body.remaining as number;
    const tooMuch = await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(a.token)).send({ clientId: uuid(), quantity: remaining + 1 }).expect(409);
    expect(tooMuch.body.error).toMatchObject({ code: 'INSUFFICIENT_CAPACITY', details: { remaining } });

    const last = await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(a.token)).send({ clientId: uuid(), quantity: remaining }).expect(201);
    expect(last.body.share).toMatchObject({ remaining: 0, status: 'completed' });
    const none = await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(b.token)).send({ clientId: uuid() }).expect(409);
    expect(none.body.error.code).toBe('INSUFFICIENT_CAPACITY');

    const undo = await api(app).delete(`/v1/usages/${last.body.usage.id}`).set(bearer(a.token)).expect(200);
    expect(undo.body.share).toMatchObject({ remaining, status: 'active' });
    // undo is idempotent
    await api(app).delete(`/v1/usages/${last.body.usage.id}`).set(bearer(a.token)).expect(200);
  });

  it('lists usages newest first with a cursor', async () => {
    const page1 = await api(app).get(`/v1/shares/${shareId}/usages?limit=2`).set(bearer(a.token)).expect(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toEqual(expect.any(String));
    const page2 = await api(app).get(`/v1/shares/${shareId}/usages?limit=2&cursor=${page1.body.nextCursor}`).set(bearer(a.token)).expect(200);
    const ids = [...page1.body.items, ...page2.body.items].map((u: { id: string }) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
    const t = (u: { usedAt: string }) => Date.parse(u.usedAt);
    expect(t(page1.body.items[1])).toBeGreaterThanOrEqual(t(page2.body.items[0]));
  });

  it('stats', async () => {
    const res = await api(app).get(`/v1/shares/${shareId}/stats?period=week`).set(bearer(a.token)).expect(200);
    expect(res.body.buckets).toHaveLength(7);
    expect(res.body.totals.currency).toBe('RSD');
    expect(res.body.distribution.map((d: { memberId: string }) => d.memberId).sort()).toEqual([memberA, memberB].sort());
  });

  it('non-members get 404', async () => {
    const stranger = await newUser(app);
    await api(app).get(`/v1/shares/${shareId}`).set(bearer(stranger.token)).expect(404);
    await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(stranger.token)).send({ clientId: uuid() }).expect(404);
  });

  it('archive is per user; leaving keeps history', async () => {
    await api(app).patch(`/v1/shares/${shareId}/membership`).set(bearer(a.token)).send({ archived: true }).expect(200);
    expect((await api(app).get('/v1/shares?status=archived').set(bearer(a.token)).expect(200)).body.map((s: { id: string }) => s.id)).toContain(shareId);
    expect((await api(app).get('/v1/shares').set(bearer(b.token)).expect(200)).body.map((s: { id: string }) => s.id)).toContain(shareId);
    await api(app).delete(`/v1/shares/${shareId}/membership`).set(bearer(b.token)).expect(204);
    const detail = await api(app).get(`/v1/shares/${shareId}`).set(bearer(a.token)).expect(200);
    expect(detail.body.members.find((m: { id: string }) => m.id === memberB).status).toBe('left');
  });
});

describe('concurrency', () => {
  it('parallel requests never overconsume capacity', async () => {
    const { shareId, code } = await shareWithCode(app, admin, { capacity: 10 });
    const a = await newUser(app);
    const b = await newUser(app);
    await join(app, a, code, 'aqua');
    await join(app, b, code, 'lime');
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        api(app)
          .post(`/v1/shares/${shareId}/usages`)
          .set(bearer((i % 2 ? a : b).token))
          .send({ clientId: uuid() }),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(10);
    expect(statuses.filter((s) => s === 409)).toHaveLength(20);
    const share = await api(app).get(`/v1/shares/${shareId}`).set(bearer(a.token)).expect(200);
    expect(share.body).toMatchObject({ used: 10, remaining: 0, status: 'completed' });
  });

  it('parallel retries of the same clientId create one usage', async () => {
    const { shareId, code } = await shareWithCode(app, admin, { capacity: 10 });
    const a = await newUser(app);
    await join(app, a, code, 'aqua');
    const clientId = uuid();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(a.token)).send({ clientId })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 200)).toHaveLength(7);
    expect(new Set(results.map((r) => r.body.usage.id)).size).toBe(1);
  });
});

describe('admin', () => {
  it('share lifecycle with version and status transitions', async () => {
    const created = await api(app)
      .post('/v1/admin/shares')
      .set(bearer(admin))
      .send({ name: 'Teretana', capacity: 30, totalPriceMinor: 900_000, category: 'fitness' })
      .expect(201);
    expect(created.body).toMatchObject({ status: 'draft', version: 1, members: [], unit: { one: 'korišćenje' } });
    const id = created.body.id;
    const bad = await api(app).patch(`/v1/admin/shares/${id}`).set(bearer(admin)).send({ status: 'completed' }).expect(409);
    expect(bad.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    const ok = await api(app).patch(`/v1/admin/shares/${id}`).set(bearer(admin)).send({ status: 'active', version: 1 }).expect(200);
    expect(ok.body).toMatchObject({ status: 'active', version: 2 });
    const stale = await api(app).patch(`/v1/admin/shares/${id}`).set(bearer(admin)).send({ name: 'X', version: 1 }).expect(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const list = await api(app).get('/v1/admin/shares?category=fitness&search=teret').set(bearer(admin)).expect(200);
    expect(list.body.items.map((s: { id: string }) => s.id)).toContain(id);
  });

  it('cannot lower capacity below what is used', async () => {
    const { shareId, code } = await shareWithCode(app, admin, { capacity: 5 });
    const u = await newUser(app);
    await join(app, u, code, 'aqua');
    await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(u.token)).send({ clientId: uuid(), quantity: 3 }).expect(201);
    const res = await api(app).patch(`/v1/admin/shares/${shareId}`).set(bearer(admin)).send({ capacity: 2 }).expect(409);
    expect(res.body.error).toMatchObject({ code: 'INSUFFICIENT_CAPACITY', details: { used: 3 } });
  });

  it('items: create, use, delete marks unavailable; app sees frequent items', async () => {
    const { shareId, code } = await shareWithCode(app, admin);
    const item = await api(app)
      .post(`/v1/admin/shares/${shareId}/items`)
      .set(bearer(admin))
      .send({ name: 'Cezar salata', category: 'Salate', regularPriceMinor: 89_000 })
      .expect(201);
    const unused = await api(app).post(`/v1/admin/shares/${shareId}/items`).set(bearer(admin)).send({ name: 'Supa' }).expect(201);
    const u = await newUser(app);
    await join(app, u, code, 'aqua');
    const used = await api(app).post(`/v1/shares/${shareId}/usages`).set(bearer(u.token)).send({ clientId: uuid(), itemId: item.body.id }).expect(201);
    expect(used.body.usage).toMatchObject({ regularPriceMinor: 89_000, item: { name: 'Cezar salata' } });

    // later price change does not rewrite history
    await api(app).patch(`/v1/admin/items/${item.body.id}`).set(bearer(admin)).send({ regularPriceMinor: 99_000 }).expect(200);
    const list = await api(app).get(`/v1/shares/${shareId}/usages`).set(bearer(u.token)).expect(200);
    expect(list.body.items[0].regularPriceMinor).toBe(89_000);

    const items = await api(app).get(`/v1/shares/${shareId}/items`).set(bearer(u.token)).expect(200);
    expect(items.body.frequent[0]).toMatchObject({ id: item.body.id, myCount: 1, totalCount: 1 });
    expect(items.body.categories).toEqual(['Salate']);

    expect((await api(app).delete(`/v1/admin/items/${item.body.id}`).set(bearer(admin)).expect(200)).body).toMatchObject({
      deleted: false,
      item: { available: false },
    });
    expect((await api(app).delete(`/v1/admin/items/${unused.body.id}`).set(bearer(admin)).expect(200)).body).toEqual({ deleted: true, item: null });
  });

  it('CSV import', async () => {
    const { shareId } = await shareWithCode(app, admin);
    const csv = 'naziv;opis;kategorija;cena\nCezar;"Piletina; romana";Salate;890\nBowl;;Bowl;1.250,00\n;bez imena;;\nLoše;;;skupo\n';
    const res = await api(app)
      .post(`/v1/admin/shares/${shareId}/items/import-csv`)
      .set(bearer(admin))
      .attach('file', Buffer.from(csv), { filename: 'meni.csv', contentType: 'text/csv' })
      .expect(201);
    expect(res.body.created.map((i: { name: string; regularPriceMinor: number }) => [i.name, i.regularPriceMinor])).toEqual([
      ['Cezar', 89_000],
      ['Bowl', 125_000],
    ]);
    expect(res.body.errors.map((e: { line: number }) => e.line)).toEqual([4, 5]);
  });

  it('app gets item images through /v1/images, served from the API origin', async () => {
    const { shareId, code } = await shareWithCode(app, admin);
    const user = await newUser(app);
    await api(app).post('/v1/join').set(bearer(user.token)).send({ code, nickname: 'Slike', color: 'aqua' }).expect(201);
    const item = await api(app)
      .post(`/v1/admin/shares/${shareId}/items`)
      .set(bearer(admin))
      .send({ name: 'Cezar', imageUrl: 'https://cdn.example.com/cezar.png' })
      .expect(201);
    const plain = await api(app).post(`/v1/admin/shares/${shareId}/items`).set(bearer(admin)).send({ name: 'Bez slike' }).expect(201);

    const list = await api(app).get(`/v1/shares/${shareId}/items`).set(bearer(user.token)).expect(200);
    const items = (Array.isArray(list.body) ? list.body : list.body.items) as { id: string; imageUrl: string | null }[];
    const url = items.find((i) => i.id === item.body.id)!.imageUrl!;
    expect(url).toMatch(new RegExp(`/v1/images/items/${item.body.id}\\?v=[0-9a-f]{10}$`));
    expect(items.find((i) => i.id === plain.body.id)!.imageUrl).toBeNull();

    // Like Wolt: the source answers with AVIF, which Flutter cannot decode.
    const avif = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#CBF56E' } }).avif().toBuffer();
    const realFetch = global.fetch;
    const spy = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const target = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
      if (target.startsWith('https://cdn.example.com/')) {
        return new Response(new Uint8Array(avif), { status: 200, headers: { 'content-type': 'image/avif' } });
      }
      return realFetch(input, init);
    });
    try {
      const path = new URL(url).pathname + new URL(url).search;
      const img = await api(app).get(path).set('Origin', 'http://localhost:5173').expect(200);
      expect(img.headers['content-type']).toBe('image/webp');
      expect(img.headers['cache-control']).toContain('max-age');
      expect(img.headers['access-control-allow-origin']).toBeTruthy();
      const meta = await sharp(Buffer.from(img.body as Buffer)).metadata();
      expect([meta.format, meta.width]).toEqual(['webp', 800]);
      const thumb = await api(app).get(`${path}&w=160`).expect(200);
      expect((await sharp(Buffer.from(thumb.body as Buffer)).metadata()).width).toBe(160);
    } finally {
      spy.mockRestore();
    }
    await api(app).get(`/v1/images/items/${plain.body.id}`).expect(404);
  });

  it('CSV re-import adds images to existing items instead of duplicating them', async () => {
    const { shareId } = await shareWithCode(app, admin);
    const post = (csv: string) =>
      api(app)
        .post(`/v1/admin/shares/${shareId}/items/import-csv`)
        .set(bearer(admin))
        .attach('file', Buffer.from(csv), { filename: 'meni.csv', contentType: 'text/csv' })
        .expect(201);
    await post('naziv,kategorija,cena\nCezar,Salate,890\nBowl,Bowl,1250\n');
    const res = await post('naziv,slika\ncezar ,https://cdn.example.com/cezar.jpg\nBowl,nije-link\nNovo,https://cdn.example.com/novo.png\n');
    expect(res.body.updated.map((i: { name: string; imageUrl: string | null; regularPriceMinor: number; category: string }) => [i.name, i.imageUrl, i.regularPriceMinor, i.category])).toEqual([
      ['Cezar', 'https://cdn.example.com/cezar.jpg', 89_000, 'Salate'],
      ['Bowl', null, 125_000, 'Bowl'],
    ]);
    expect(res.body.created.map((i: { name: string; imageUrl: string | null }) => [i.name, i.imageUrl])).toEqual([['Novo', 'https://cdn.example.com/novo.png']]);
    expect(res.body.errors.map((e: { line: number }) => e.line)).toEqual([3]);
    const items = await api(app).get(`/v1/admin/shares/${shareId}/items`).set(bearer(admin)).expect(200);
    const list = Array.isArray(items.body) ? items.body : items.body.items;
    expect(list).toHaveLength(3);
  });

  it('menu import with Claude (mocked): queued → ready → apply', async () => {
    const { shareId } = await shareWithCode(app, admin);
    const created = await api(app)
      .post(`/v1/admin/shares/${shareId}/imports`)
      .set(bearer(admin))
      .send({ query: 'Salad bar Niš meni', urls: ['https://example.com/meni'] })
      .expect(202);
    let imp = { status: 'queued', suggestions: [] as { id: string; regularPriceMinor: number; warnings: string[] }[] };
    for (let i = 0; i < 20 && imp.status !== 'ready'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      imp = (await api(app).get(`/v1/admin/imports/${created.body.importId}`).set(bearer(admin)).expect(200)).body;
    }
    expect(imp.status).toBe('ready');
    expect(researcherCalls.at(-1)).toMatchObject({ query: 'Salad bar Niš meni', currency: 'RSD' });
    expect(imp.suggestions.map((s) => s.regularPriceMinor)).toEqual([89_000, 119_000]);
    expect(imp.suggestions[1].warnings).toHaveLength(1);

    const applied = await api(app)
      .post(`/v1/admin/imports/${created.body.importId}/apply`)
      .set(bearer(admin))
      .send({ accept: [{ suggestionId: imp.suggestions[0].id, overrides: { name: 'Cezar (velika)' } }] })
      .expect(201);
    expect(applied.body.items).toHaveLength(1);
    expect(applied.body.items[0]).toMatchObject({ name: 'Cezar (velika)', regularPriceMinor: 89_000, sourceUrl: 'https://example.com/meni' });
  });

  it('admin corrections are audited', async () => {
    const { shareId, code } = await shareWithCode(app, admin);
    const u = await newUser(app);
    const memberId = await join(app, u, code, 'aqua');
    const rec = await api(app).post(`/v1/admin/shares/${shareId}/usages`).set(bearer(admin)).send({ memberId, quantity: 2 }).expect(201);
    expect(rec.body.share.used).toBe(2);
    await api(app).patch(`/v1/admin/usages/${rec.body.usage.id}`).set(bearer(admin)).send({ quantity: 1 }).expect(200);
    await api(app).delete(`/v1/admin/usages/${rec.body.usage.id}`).set(bearer(admin)).expect(200);
    const withDeleted = await api(app).get(`/v1/admin/shares/${shareId}/usages?includeDeleted=true`).set(bearer(admin)).expect(200);
    expect(withDeleted.body.items[0].deletedAt).toEqual(expect.any(String));
    const audit = await api(app).get(`/v1/admin/audit-log?shareId=${shareId}`).set(bearer(admin)).expect(200);
    const actions = audit.body.items.map((e: { entity: string; action: string }) => `${e.entity}.${e.action}`);
    expect(actions).toEqual(expect.arrayContaining(['Usage.create', 'Usage.update', 'Usage.delete', 'Member.join', 'AccessCode.create', 'Share.create']));
    expect(audit.body.items[0]).toMatchObject({ actor: { type: 'admin', name: 'Owner' }, shareName: 'Salad bar Test' });
  });

  it('admins: OWNER manages, ADMIN cannot; wrong password', async () => {
    const email = `admin-${uuid()}@test.local`;
    await api(app).post('/v1/admin/admins').set(bearer(admin)).send({ email, password: 'admin-password-1', role: 'ADMIN' }).expect(201);
    const dup = await api(app).post('/v1/admin/admins').set(bearer(admin)).send({ email, password: 'admin-password-1' }).expect(409);
    expect(dup.body.error.code).toBe('ALREADY_EXISTS');
    const wrong = await api(app).post('/v1/admin/auth/login').send({ email, password: 'nope-nope-nope' }).expect(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    const login = await api(app).post('/v1/admin/auth/login').send({ email, password: 'admin-password-1' }).expect(200);
    expect(login.body.admin).toMatchObject({ role: 'ADMIN', active: true });
    await api(app).get('/v1/admin/admins').set(bearer(login.body.accessToken)).expect(403);
    await api(app).get('/v1/admin/shares').set(bearer(login.body.accessToken)).expect(200);
    const me = await api(app).get('/v1/admin/me').set(bearer(admin)).expect(200);
    const self = await api(app).patch(`/v1/admin/admins/${me.body.id}`).set(bearer(admin)).send({ active: false }).expect(409);
    expect(self.body.error.code).toBe('CANNOT_CHANGE_SELF');
  });

  it('uploads need storage configuration', async () => {
    const res = await api(app).post('/v1/admin/uploads').set(bearer(admin)).send({ contentType: 'image/png' }).expect(503);
    expect(res.body.error.code).toBe('STORAGE_NOT_CONFIGURED');
  });
});
