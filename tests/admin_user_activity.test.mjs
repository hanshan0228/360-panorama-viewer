import { emailTestEnv } from './email_services_fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, __resetEdgeRateLimits } from '../functions/api/[[route]].ts';

const schemaSql = fs.readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8');

function sqliteD1(database) {
  __resetEdgeRateLimits();
  return {
    prepare(sql) {
      let params = [];
      const statement = {
        sql,
        bind(...values) {
          params = values;
          return statement;
        },
        execute() {
          const result = database.prepare(sql).run(...params);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
        async run() {
          return statement.execute();
        },
        async first() {
          return database.prepare(sql).get(...params) || null;
        },
        async all() {
          return { results: database.prepare(sql).all(...params) };
        },
      };
      return statement;
    },
    async batch(statements) {
      database.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.execute());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function createMemoryKv(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    async get(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async put(key, value) {
      map.set(key, String(value));
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

function makeCtx(db, envOverrides, pathname, method = 'GET', body, headers = {}) {
  const reqHeaders = new Headers({
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  });
  return {
    env: {
      ...emailTestEnv,
      ADMIN_PASSWORD: 'admin-activity-test-password',
      DB: db,
      ...envOverrides,
    },
    request: new Request(`https://360panoramaviewer.com${pathname}`, {
      method,
      headers: reqHeaders,
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    }),
  };
}

function setupDatabase() {
  const database = new DatabaseSync(':memory:');
  database.exec(schemaSql);
  database.exec(`
    ALTER TABLE panorama_works ADD COLUMN thumbnail TEXT NOT NULL DEFAULT '';
    CREATE TABLE IF NOT EXISTS email_verifications (
      user_id TEXT PRIMARY KEY, email TEXT NOT NULL, source TEXT NOT NULL DEFAULT '',
      eligible INTEGER NOT NULL DEFAULT 0, verified_at INTEGER NOT NULL DEFAULT 0,
      credits_granted INTEGER NOT NULL DEFAULT 0, grant_id TEXT,
      token_hash TEXT UNIQUE, expires_at INTEGER NOT NULL DEFAULT 0, last_sent_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS marketing_consent (
      user_id TEXT PRIMARY KEY, email TEXT NOT NULL, opted_in INTEGER NOT NULL DEFAULT 0,
      consented_at INTEGER NOT NULL, activity_at INTEGER NOT NULL, unsubscribe_id TEXT NOT NULL UNIQUE,
      unsubscribed_at INTEGER, reminder_claimed_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS marketing_sends (
      user_id TEXT NOT NULL, kind TEXT NOT NULL, sent_at INTEGER NOT NULL, PRIMARY KEY (user_id, kind)
    );
    CREATE TABLE IF NOT EXISTS panorama_shares (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL, width INTEGER NOT NULL,
      height INTEGER NOT NULL, size INTEGER NOT NULL, allow_download INTEGER NOT NULL,
      created_at INTEGER NOT NULL, revoked_at INTEGER, ready INTEGER NOT NULL DEFAULT 0,
      stored_bytes INTEGER NOT NULL DEFAULT 20971520, listed INTEGER NOT NULL DEFAULT 0, thumbnail TEXT
    );
    CREATE TABLE IF NOT EXISTS panorama_quality_reviews (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, endpoint_id TEXT NOT NULL, prompt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'generating', cost INTEGER NOT NULL, issues TEXT NOT NULL DEFAULT '[]',
      explanation TEXT NOT NULL DEFAULT '', review_model TEXT NOT NULL DEFAULT '',
      review_attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL, lease_until INTEGER,
      payload_ready INTEGER NOT NULL DEFAULT 0, candidate_mime TEXT NOT NULL DEFAULT '',
      candidate_parts INTEGER NOT NULL DEFAULT 0, reference_parts TEXT NOT NULL DEFAULT '[]',
      refunded INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      completed_at INTEGER
    );
  `);
  return database;
}

async function loginAdmin(db) {
  const res = await onRequest(
    makeCtx(db, {}, '/api/admin/login', 'POST', {
      username: 'admin',
      password: 'admin-activity-test-password',
    })
  );
  assert.equal(res.status, 200);
  const { token } = await res.json();
  assert.ok(token);
  return { Authorization: `Bearer ${token}` };
}

test('admin user behavior and works endpoints require authentication', async (t) => {
  const database = setupDatabase();
  const db = sqliteD1(database);
  t.after(() => database.close());

  assert.equal((await onRequest(makeCtx(db, {}, '/api/admin/users/detail?userId=u1'))).status, 401);
  assert.equal((await onRequest(makeCtx(db, {}, '/api/admin/works'))).status, 401);
  assert.equal(
    (await onRequest(makeCtx(db, {}, '/api/admin/works/image?id=0123456789abcdef0123456789abcdef'))).status,
    401
  );
  assert.equal(
    (await onRequest(makeCtx(db, {}, '/api/admin/shares/revoke', 'POST', { shareId: 'share_1' }))).status,
    401
  );
  assert.equal(
    (
      await onRequest(
        makeCtx(db, {}, '/api/admin/works/thumbnail', 'POST', {
          id: '0123456789abcdef0123456789abcdef',
          thumbnail: 'data:image/jpeg;base64,/9j/',
        })
      )
    ).status,
    401
  );
});

test('admin endpoints expose user behavior, attribution, works, full-res KV image, share revoke, and >100 users', async (t) => {
  const database = setupDatabase();
  const db = sqliteD1(database);
  const workId = '0123456789abcdef0123456789abcdef';
  const kv = createMemoryKv({
    [`work:${workId}:0`]: 'QUJD',
    [`work:${workId}:1`]: 'REVG',
  });
  t.after(() => database.close());

  const insertUser = database.prepare(`
    INSERT INTO users (id, email, name, plan, credits_balance, credits_total, api_calls_count, status, created_at, password_hash)
    VALUES (?, ?, ?, 'free', 4, 4, 1, 'active', ?, 'hashed-secret-never-return')
  `);
  for (let i = 1; i <= 105; i++) {
    insertUser.run(
      `usr_${i}`,
      `user${i}@example.com`,
      `User ${i}`,
      new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString()
    );
  }

  database
    .prepare(`INSERT INTO user_attribution (user_id, first_landing, first_referrer, utm_source, utm_medium, utm_campaign, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run('usr_105', '/skybox-generator/', 'https://google.com/', 'google', 'cpc', 'skybox-q4', '2026-11-28T00:00:00Z');
  database
    .prepare(`INSERT INTO email_verifications (user_id, email, source, eligible, verified_at, credits_granted) VALUES (?, ?, 'register', 1, ?, 4)`)
    .run('usr_105', 'user105@example.com', 1764288000000);
  database
    .prepare(`INSERT INTO marketing_consent (user_id, email, opted_in, consented_at, activity_at, unsubscribe_id) VALUES (?, ?, 1, ?, ?, ?)`)
    .run('usr_105', 'user105@example.com', 1764288000000, 1764299000000, 'unsub_105');
  database
    .prepare(`INSERT INTO marketing_sends (user_id, kind, sent_at) VALUES (?, ?, ?)`)
    .run('usr_105', 'credits-empty', 1764300000000);
  database
    .prepare(`INSERT INTO orders (checkout_session_id, user_id, status, plan, billing_cycle, currency, amount_cents, credits, created_at) VALUES (?, ?, 'pending', 'pro', 'monthly', 'usd', 990, 120, ?)`)
    .run('chk_105', 'usr_105', '2026-11-29T01:00:00Z');
  database
    .prepare(`INSERT INTO invoices (id, user_id, amount, currency, status, checkout_session_id, created_at) VALUES (?, ?, 4.99, 'USD', 'paid', 'chk_paid', ?)`)
    .run('inv_105', 'usr_105', '2026-11-29T02:00:00Z');
  database
    .prepare(`INSERT INTO panorama_works (id, owner_id, prompt, model, resolution, width, height, mime, parts, created_at, ready, thumbnail, stored_bytes) VALUES (?, ?, ?, ?, '2K', 2048, 1024, 'image/png', 2, ?, 1, 'data:image/png;base64,iVBOR', 1024)`)
    .run(workId, 'usr_105', 'cyberpunk neon harbor at midnight', 'gemini-3.1-flash-image-preview', 1764295000000);
  database
    .prepare(`INSERT INTO panorama_shares (id, owner_id, title, width, height, size, allow_download, created_at, ready, listed) VALUES (?, ?, ?, 2048, 1024, 1024, 1, ?, 1, 1)`)
    .run('share_105', 'usr_105', 'Harbor Sunset', 1764296000000);
  database
    .prepare(`INSERT INTO panorama_quality_reviews (id, owner_id, endpoint_id, prompt, status, cost, explanation, review_model, next_attempt_at, refunded, created_at, updated_at) VALUES (?, ?, ?, ?, 'passed', 2, 'looks seamless', 'gemini-3-flash', ?, 0, ?, ?)`)
    .run('rev_105', 'usr_105', 'gemini-official', 'cyberpunk neon harbor at midnight', 1764295000000, 1764295001000, 1764295002000);

  const headers = await loginAdmin(db);

  // 1. /api/admin/store returns all 105 users + activity metadata
  const storeRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, '/api/admin/store', 'GET', undefined, headers));
  assert.equal(storeRes.status, 200);
  const storeJson = await storeRes.json();
  assert.equal(storeJson.users.length, 105);
  const u105 = storeJson.users.find((u) => u.id === 'usr_105');
  assert.equal(u105.worksCount, 1);
  assert.equal(u105.sharesCount, 1);
  assert.equal(u105.emailVerified, true);
  assert.equal(u105.utmSource, 'google');
  assert.equal(u105.firstLanding, '/skybox-generator/');
  assert.equal('password_hash' in u105, false);

  // 2. /api/admin/users/detail returns full user timeline sources & strips password_hash
  const detailRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, '/api/admin/users/detail?userId=usr_105', 'GET', undefined, headers));
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.user.id, 'usr_105');
  assert.equal('password_hash' in detail.user, false);
  assert.equal(detail.attribution.utm_campaign, 'skybox-q4');
  assert.equal(detail.verification.credits_granted, 4);
  assert.equal(detail.marketing.sends.length, 1);
  assert.equal(detail.orders.length, 1);
  assert.equal(detail.invoices.length, 1);
  assert.equal(detail.works.length, 1);
  assert.equal(detail.shares.length, 1);
  assert.equal(detail.reviews.length, 1);

  // 3. /api/admin/works filters by query and lists global works/shares/reviews
  const worksRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, '/api/admin/works?q=cyberpunk', 'GET', undefined, headers));
  assert.equal(worksRes.status, 200);
  const worksJson = await worksRes.json();
  assert.equal(worksJson.totalWorks, 1);
  assert.equal(worksJson.works[0].user_email, 'user105@example.com');
  assert.equal(worksJson.reviews.length, 1);

  // 4. /api/admin/works/image streams multi-part original from KV
  const imgRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, `/api/admin/works/image?id=${workId}`, 'GET', undefined, headers));
  assert.equal(imgRes.status, 200);
  const imgJson = await imgRes.json();
  assert.equal(imgJson.imageUrl, 'data:image/png;base64,QUJDREVG');

  // 5. /api/admin/shares/revoke revokes & unlists share
  const revokeRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, '/api/admin/shares/revoke', 'POST', { shareId: 'share_105' }, headers));
  assert.equal(revokeRes.status, 200);
  const revokeJson = await revokeRes.json();
  assert.equal(revokeJson.revoked, true);
  const rowAfter = database.prepare('SELECT revoked_at, listed FROM panorama_shares WHERE id = ?').get('share_105');
  assert.ok(rowAfter.revoked_at > 0);
  assert.equal(rowAfter.listed, 0);

  // 6. /api/admin/works/thumbnail fills empty thumbnails without overwriting existing ones
  const missingId = 'fedcba9876543210fedcba9876543210';
  database
    .prepare(`INSERT INTO panorama_works (id, owner_id, prompt, model, resolution, width, height, mime, parts, created_at, ready, thumbnail, stored_bytes) VALUES (?, 'usr_105', 'missing thumb', 'gemini', '2K', 2048, 1024, 'image/png', 1, ?, 1, '', 1024)`)
    .run(missingId, 1764297000000);
  const fillRes = await onRequest(
    makeCtx(
      db,
      {},
      '/api/admin/works/thumbnail',
      'POST',
      { id: missingId, thumbnail: 'data:image/jpeg;base64,AAAA' },
      headers
    )
  );
  assert.equal(fillRes.status, 200);
  assert.equal((await fillRes.json()).updated, true);
  assert.equal(database.prepare('SELECT thumbnail FROM panorama_works WHERE id = ?').get(missingId).thumbnail, 'data:image/jpeg;base64,AAAA');
  const overwriteRes = await onRequest(
    makeCtx(
      db,
      {},
      '/api/admin/works/thumbnail',
      'POST',
      { id: missingId, thumbnail: 'data:image/jpeg;base64,BBBB' },
      headers
    )
  );
  assert.equal(overwriteRes.status, 200);
  assert.equal((await overwriteRes.json()).updated, false);
  assert.equal(database.prepare('SELECT thumbnail FROM panorama_works WHERE id = ?').get(missingId).thumbnail, 'data:image/jpeg;base64,AAAA');

  // 7. /api/admin/works/image normalizes unexpected mime to image/png
  const badMimeId = 'abcdefabcdefabcdefabcdefabcdef01';
  await kv.put(`work:${badMimeId}:0`, 'QUJD');
  database
    .prepare(`INSERT INTO panorama_works (id, owner_id, prompt, model, resolution, width, height, mime, parts, created_at, ready, thumbnail, stored_bytes) VALUES (?, 'usr_105', 'bad mime', 'gemini', '2K', 2048, 1024, 'image/svg+xml"', 1, ?, 1, '', 1024)`)
    .run(badMimeId, 1764298000000);
  const badMimeRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, `/api/admin/works/image?id=${badMimeId}`, 'GET', undefined, headers));
  assert.equal(badMimeRes.status, 200);
  assert.equal((await badMimeRes.json()).imageUrl, 'data:image/png;base64,QUJD');

  // 8. /api/user/me reports hasPurchased strictly from paid orders/invoices/plan (not credits_total > freeMonthlyCredits)
  database.prepare(`INSERT INTO user_sessions (token, user_id, expires_at) VALUES (?, ?, ?)`).run('tok_u1', 'usr_1', Date.now() + 3600_000);
  database.prepare(`INSERT INTO user_sessions (token, user_id, expires_at) VALUES (?, ?, ?)`).run('tok_u105', 'usr_105', Date.now() + 3600_000);
  const meFreeRes = await onRequest(makeCtx(db, {}, '/api/user/me', 'GET', undefined, { Authorization: 'Bearer tok_u1' }));
  assert.equal(meFreeRes.status, 200);
  assert.equal((await meFreeRes.json()).user.hasPurchased, false);
  const mePaidInvRes = await onRequest(makeCtx(db, {}, '/api/user/me', 'GET', undefined, { Authorization: 'Bearer tok_u105' }));
  assert.equal(mePaidInvRes.status, 200);
  assert.equal((await mePaidInvRes.json()).user.hasPurchased, true);

  database.prepare(`INSERT INTO orders (checkout_session_id, user_id, status, plan, billing_cycle, currency, amount_cents, credits, created_at) VALUES (?, ?, 'fulfilled', 'pack-25', 'one_time', 'USD', 499, 25, ?)`).run('chk_u1', 'usr_1', '2026-12-01T00:00:00Z');
  const mePaidOrderRes = await onRequest(makeCtx(db, {}, '/api/user/me', 'GET', undefined, { Authorization: 'Bearer tok_u1' }));
  assert.equal(mePaidOrderRes.status, 200);
  assert.equal((await mePaidOrderRes.json()).user.hasPurchased, true);

  // 9. /api/admin/paypal/reconcile rejects unauthenticated and regular user tokens
  assert.equal((await onRequest(makeCtx(db, {}, '/api/admin/paypal/reconcile', 'POST', {}))).status, 401);
  assert.equal((await onRequest(makeCtx(db, {}, '/api/admin/paypal/reconcile', 'POST', {}, { Authorization: 'Bearer tok_u1' }))).status, 401);
});


test('admin works storage stats, delete, cleanup, and share revoke physical cleanup work end-to-end', async (t) => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec(schemaSql);
  const db = sqliteD1(database);
  const kvStore = new Map();
  const kv = {
    async get(k) { return kvStore.get(k) ?? null; },
    async put(k, v) { kvStore.set(k, v); },
    async delete(k) { kvStore.delete(k); },
  };

  database.prepare(`INSERT INTO users (id, email, name, plan, credits_balance, credits_total, status, created_at) VALUES (?, ?, ?, ?, 3, 3, 'active', ?)`).run('usr_free', 'free@example.com', 'Free User', 'free', '2026-10-01T00:00:00Z');
  database.prepare(`INSERT INTO users (id, email, name, plan, credits_balance, credits_total, status, created_at) VALUES (?, ?, ?, ?, 100, 100, 'active', ?)`).run('usr_pro', 'pro@example.com', 'Pro User', 'pro', '2026-10-01T00:00:00Z');

  const oldFreeId = '11111111111111111111111111111111';
  const proWorkId = '22222222222222222222222222222222';
  const fortyDaysAgo = Date.now() - 40 * 86400000;
  await kv.put(`work:${oldFreeId}:0`, 'QUJD');
  await kv.put(`work:${proWorkId}:0`, 'REVG');
  await kv.put('panorama:share_del', 'SHARE_DATA');

  database.prepare(`INSERT INTO panorama_works (id, owner_id, prompt, model, resolution, width, height, mime, parts, created_at, ready, stored_bytes) VALUES (?, 'usr_free', 'old free', 'm', '2K', 2048, 1024, 'image/png', 1, ?, 1, 5000000)`).run(oldFreeId, fortyDaysAgo);
  database.prepare(`INSERT INTO panorama_works (id, owner_id, prompt, model, resolution, width, height, mime, parts, created_at, ready, stored_bytes) VALUES (?, 'usr_pro', 'pro work', 'm', '4K', 4096, 2048, 'image/png', 1, ?, 1, 8000000)`).run(proWorkId, fortyDaysAgo);
  database.prepare(`INSERT INTO panorama_shares (id, owner_id, title, width, height, size, allow_download, created_at, ready, listed, stored_bytes) VALUES ('share_del', 'usr_free', 'To revoke', 2048, 1024, 1024, 1, ?, 1, 1, 2000000)`).run(fortyDaysAgo);

  const headers = await loginAdmin(db);

  // /api/admin/works includes storage telemetry
  const worksRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, '/api/admin/works', 'GET', undefined, headers));
  assert.equal(worksRes.status, 200);
  const worksJson = await worksRes.json();
  assert.equal(worksJson.storage.usedBytes, 13000000);
  assert.equal(worksJson.storage.reclaimableFree30dCount, 1);
  assert.equal(worksJson.storage.sharesUsedBytes, 2000000);

  // /api/admin/shares/revoke deletes KV object and zeros stored_bytes
  const revRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, '/api/admin/shares/revoke', 'POST', { shareId: 'share_del' }, headers));
  assert.equal(revRes.status, 200);
  assert.equal(kvStore.has('panorama:share_del'), false);
  assert.equal(database.prepare('SELECT stored_bytes FROM panorama_shares WHERE id = ?').get('share_del').stored_bytes, 0);

  // /api/admin/works/cleanup cleans expired free work (>30d) and leaves pro work untouched
  const cleanRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, '/api/admin/works/cleanup', 'POST', { freeOlderThanDays: 30 }, headers));
  assert.equal(cleanRes.status, 200);
  const cleanJson = await cleanRes.json();
  assert.equal(cleanJson.expiredFreeCleaned, 1);
  assert.equal(cleanJson.bytesFreed, 5000000);
  assert.equal(kvStore.has(`work:${oldFreeId}:0`), false);
  assert.equal(kvStore.has(`work:${proWorkId}:0`), true);

  // /api/admin/works/delete deletes pro work on explicit admin command
  const delRes = await onRequest(makeCtx(db, { PANORAMA_SHARES: kv }, '/api/admin/works/delete', 'POST', { id: proWorkId }, headers));
  assert.equal(delRes.status, 200);
  assert.equal(kvStore.has(`work:${proWorkId}:0`), false);
  assert.equal(database.prepare('SELECT stored_bytes FROM panorama_works WHERE id = ?').get(proWorkId).stored_bytes, 0);
});


test('admin service-notice endpoint is idempotent, awards bonus credits once, and sends via Resend', async (t) => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec(schemaSql);
  const db = sqliteD1(database);
  database.prepare(`INSERT INTO users (id, email, name, plan, credits_balance, credits_total, status, created_at) VALUES (?, ?, ?, 'free', 1, 3, 'active', ?)`).run('usr_notice', 'user@example.com', 'User', '2026-12-26T00:00:00Z');
  const headers = await loginAdmin(db);

  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://api.resend.com/emails') {
      calls += 1;
      const body = JSON.parse(String(init?.body || '{}'));
      assert.equal(body.to[0], 'user@example.com');
      return new Response(JSON.stringify({ id: 're_test_123' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(url, init);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const envExtra = { RESEND_API_KEY: 're_key', VERIFICATION_FROM_EMAIL: 'support@360panoramaviewer.com' };
  const payload = { userId: 'usr_notice', subject: 'Apology', text: 'Credits added', idempotencyKey: 'inc-20261227-usr_notice', bonusCredits: 4 };
  const r1 = await onRequest(makeCtx(db, envExtra, '/api/admin/users/service-notice', 'POST', payload, headers));
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.alreadySent, false);
  assert.equal(j1.remainingCredits, 5);
  assert.equal(j1.resendId, 're_test_123');
  assert.equal(calls, 1);

  // Repeat call is strictly idempotent: no second email and no double credit grant
  const r2 = await onRequest(makeCtx(db, envExtra, '/api/admin/users/service-notice', 'POST', payload, headers));
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.alreadySent, true);
  assert.equal(j2.remainingCredits, 5);
  assert.equal(calls, 1);
});

test('D1 Edge /api/generate routes Iris360 Photo-to-360 (2K native) and 4K ESRGAN 1.5x JPEG upscale end-to-end with credit debit', async (t) => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec(schemaSql);
  const db = sqliteD1(database);
  const now = Date.now();
  await onRequest(makeCtx(db, {}, '/api/health', 'GET'));
  database.prepare(`INSERT INTO users (id, email, name, plan, credits_balance, credits_total, status, created_at) VALUES (?, ?, ?, 'pro', 20, 120, 'active', ?)`).run('usr_iris', 'iris@example.com', 'Iris User', '2026-12-31T00:00:00Z');
  database.prepare(`INSERT INTO user_sessions (token, user_id, expires_at) VALUES ('tok_iris', 'usr_iris', ?)`).run(now + 3600_000);
  database.prepare(`INSERT OR REPLACE INTO admin_config (key, value) VALUES ('models_config', ?)`).run(JSON.stringify({
    endpoints: [{
      id: 'model_1795942106320',
      name: 'Iris360 Native 360° (fal.ai)',
      provider: 'fal',
      baseUrl: 'https://fal.run',
      model: 'speridlabs/iris360-dev/fast',
      maxResolution: '4K',
      apiKey: 'fal-live-mock-key',
      isEnabled: true,
      isDefault: true,
    }],
    routingConfig: { mode: 'single', primaryEndpointId: 'model_1795942106320' },
  }));

  function jpegHeader(w, h) {
    const b = Buffer.alloc(24);
    b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 8, 8]);
    b.writeUInt16BE(h, 13);
    b.writeUInt16BE(w, 15);
    b[17] = 1;
    return b;
  }

  const falCalls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://fal.run/speridlabs/iris360-dev/fast') {
      const body = JSON.parse(String(init?.body || '{}'));
      falCalls.push({ endpoint: 'iris360', body });
      return new Response(JSON.stringify({ images: [{ url: 'https://v3.fal.media/files/iris_3200.jpg' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u === 'https://fal.run/fal-ai/esrgan') {
      const body = JSON.parse(String(init?.body || '{}'));
      falCalls.push({ endpoint: 'esrgan', body });
      return new Response(JSON.stringify({ image: { url: 'https://v3.fal.media/files/iris_4800.jpg' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u === 'https://v3.fal.media/files/iris_3200.jpg') {
      return new Response(jpegHeader(3200, 1600), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (u === 'https://v3.fal.media/files/iris_4800.jpg') {
      return new Response(jpegHeader(4800, 2400), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    return originalFetch(url, init);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  // 1. 2K Photo-to-360: sends image_urls + output_format jpeg + no_people false, skips ESRGAN, debits 2 credits
  const ref = 'data:image/png;base64,AA==';
  const res2k = await onRequest(makeCtx(db, {}, '/api/generate', 'POST', {
    prompt: 'Treat the attached reference photos as perspective views of ONE part of the source scene. no fisheye, rendered globe or little planet. Apply these requested changes: Golden sunset',
    referenceImages: [ref],
    resolution: '2K',
  }, { Authorization: 'Bearer tok_iris' }));
  assert.equal(res2k.status, 200);
  const j2k = await res2k.json();
  assert.equal(j2k.success, true);
  assert.equal(j2k.creditsDeducted, 2);
  assert.equal(j2k.remainingCredits, 18);
  assert.equal(j2k.imageResolution.width, 3200);
  assert.equal(j2k.imageResolution.height, 1600);
  assert.equal(j2k.imageResolution.status, 'met');
  assert.equal(falCalls.length, 1);
  assert.deepEqual(falCalls[0].body.image_urls, [ref]);
  assert.equal(falCalls[0].body.output_format, 'jpeg');
  assert.equal(falCalls[0].body.no_people, false);
  assert.equal(falCalls[0].body.prompt, 'Golden sunset');

  // 2. 4K Text-to-360: triggers fal-ai/esrgan scale=1.5 output_format=jpeg, delivers 4800x2400, debits 4 credits
  const res4k = await onRequest(makeCtx(db, {}, '/api/generate', 'POST', {
    prompt: 'Alpine peak at sunrise, full 360 degree equirectangular projection panorama, no vignettes',
    resolution: '4K',
  }, { Authorization: 'Bearer tok_iris' }));
  assert.equal(res4k.status, 200);
  const j4k = await res4k.json();
  assert.equal(j4k.success, true);
  assert.equal(j4k.creditsDeducted, 4);
  assert.equal(j4k.remainingCredits, 14);
  assert.equal(j4k.imageResolution.width, 4800);
  assert.equal(j4k.imageResolution.height, 2400);
  assert.equal(j4k.imageResolution.status, 'met');
  assert.equal(falCalls.length, 3);
  assert.equal(falCalls[2].endpoint, 'esrgan');
  assert.equal(falCalls[2].body.scale, 1.5);
  assert.equal(falCalls[2].body.output_format, 'jpeg');
});
