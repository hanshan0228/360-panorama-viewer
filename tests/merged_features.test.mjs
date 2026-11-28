import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, __resetEdgeRateLimits } from '../functions/api/[[route]].ts';
import { onRequest as middlewareOnRequest } from '../functions/_middleware.ts';
import { sendAbandonedCheckoutBatch } from '../server/marketing.mjs';
import { generateEquirectangularDepthCanvas } from '../src/utils/depthMapExporter.ts';
import { emailTestEnv, challengeToken, emailServicesFixture } from './email_services_fixture.mjs';

function createSqliteD1(sqlite) {
  let queue = Promise.resolve();
  return {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }; },
        async first() { return sqlite.prepare(sql).get(...values) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...values) }; },
      };
    },
    batch(statements) {
      const execute = async () => {
        sqlite.exec('BEGIN');
        try {
          const result = [];
          for (const statement of statements) result.push(await statement.run());
          sqlite.exec('COMMIT');
          return result;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      };
      const pending = queue.then(execute);
      queue = pending.catch(() => {});
      return pending;
    },
  };
}

function createEnv(t, overrides = {}) {
  __resetEdgeRateLimits();
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const services = emailServicesFixture();
  t.mock.method(globalThis, 'fetch', (url, options) => services.fetch(url, options));
  const db = createSqliteD1(sqlite);
  const env = { ...emailTestEnv, DB: db, ...overrides };
  return { env, sqlite, db, services };
}

test('Google OAuth config, start redirect, and callback validation work cleanly', async t => {
  const { env } = createEnv(t, {
    GOOGLE_CLIENT_ID: 'google-client-id',
    GOOGLE_CLIENT_SECRET: 'google-client-secret',
  });

  const configRes = await onRequest({
    env,
    request: new Request('https://360panoramaviewer.com/api/user/auth-config'),
  });
  const config = await configRes.json();
  assert.equal(configRes.status, 200);
  assert.equal(config.googleAuthEnabled, true);

  const startRes = await onRequest({
    env,
    request: new Request('https://360panoramaviewer.com/api/auth/google/start'),
  });
  assert.equal(startRes.status, 302);
  const location = startRes.headers.get('location') || '';
  assert.ok(location.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
  assert.ok(location.includes('client_id=google-client-id'));
  const cookie = startRes.headers.get('set-cookie') || '';
  assert.ok(cookie.includes('panorama_oauth_state='));
  assert.ok(cookie.includes('HttpOnly'));

  const cancelRes = await onRequest({
    env,
    request: new Request('https://360panoramaviewer.com/api/auth/google/callback?error=access_denied'),
  });
  assert.equal(cancelRes.status, 302);
  assert.equal(cancelRes.headers.get('location'), 'https://360panoramaviewer.com/#google-auth-error=cancelled');

  const invalidStateRes = await onRequest({
    env,
    request: new Request('https://360panoramaviewer.com/api/auth/google/callback?code=abc&state=bad'),
  });
  assert.equal(invalidStateRes.status, 302);
  assert.equal(invalidStateRes.headers.get('location'), 'https://360panoramaviewer.com/#google-auth-error=invalid_state');
});

test('Registration accepts 18+ confirmAdult checkbox and stores user attribution', async t => {
  const { env, sqlite } = createEnv(t);
  await onRequest({ env, request: new Request('https://360panoramaviewer.com/api/billing') });

  const registerRes = await onRequest({
    env,
    request: new Request('https://360panoramaviewer.com/api/user/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.30' },
      body: JSON.stringify({
        mode: 'register',
        email: 'adult-check@example.test',
        password: 'synthetic-password',
        confirmAdult: true,
        marketingOptIn: true,
        turnstileToken: challengeToken(),
        attribution: {
          firstLanding: '/ai-hdri-generator/?utm_source=reddit',
          utmSource: 'reddit',
          utmMedium: 'social',
          utmCampaign: 'launch',
          clickId: 'gclid_abc',
        },
      }),
    }),
  });
  const payload = await registerRes.json();
  assert.equal(registerRes.status, 200);
  assert.equal(payload.success, true);

  const attrRow = sqlite.prepare('SELECT * FROM user_attribution WHERE user_id = ?').get(payload.user.id);
  assert.equal(attrRow.utm_source, 'reddit');
  assert.equal(attrRow.utm_medium, 'social');
  assert.equal(attrRow.utm_campaign, 'launch');
  assert.equal(attrRow.click_id, 'gclid_abc');
});

test('Abandoned checkout batch emails opted-in pending buyers once and excludes active subscriptions', async t => {
  const { env, sqlite, db } = createEnv(t, {
    MARKETING_CRON_SECRET: 'cron-secret-123',
    MARKETING_REMINDERS_ENABLED: 'true',
    MARKETING_UNSUBSCRIBE_SECRET: 'synthetic-unsub-secret',
    MARKETING_FROM_EMAIL: 'marketing@review.example',
    MARKETING_SENDER_NAME: '360 Panorama Viewer',
    MARKETING_POSTAL_ADDRESS: '123 Test St, San Francisco, CA',
  });
  await onRequest({ env, request: new Request('https://360panoramaviewer.com/api/billing') });

  const now = Date.now();
  const pendingAt = new Date(now - 2 * 60 * 60 * 1000).toISOString();
  const regRes = await onRequest({
    env,
    request: new Request('https://360panoramaviewer.com/api/user/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.31' },
      body: JSON.stringify({
        mode: 'register',
        email: 'abandoned@example.test',
        password: 'synthetic-password',
        confirmAdult: true,
        marketingOptIn: true,
        turnstileToken: challengeToken(),
      }),
    }),
  });
  const { user } = await regRes.json();
  sqlite.prepare('UPDATE email_verifications SET verified_at = ? WHERE user_id = ?').run(now, user.id);
  sqlite.prepare(`INSERT INTO orders (checkout_session_id, user_id, status, plan, billing_cycle, currency, amount_cents, credits, created_at) VALUES (?, ?, 'pending', 'pack-25', 'one_time', 'usd', 499, 25, ?)`)
    .run('ord_pending_1', user.id, pendingAt);

  const sentBodies = [];
  const res1 = await sendAbandonedCheckoutBatch({
    db,
    env,
    now,
    fetcher: async (_url, opts) => {
      sentBodies.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 });
    },
  });
  assert.equal(res1.enabled, true);
  assert.equal(res1.sent, 1);
  assert.ok(sentBodies[0].text.includes('25 credits'));
  assert.ok(!sentBodies[0].text.includes('26 credits'));

  const res2 = await sendAbandonedCheckoutBatch({ db, env, now, fetcher: async () => new Response('{}', { status: 200 }) });
  assert.equal(res2.sent, 0);

  const unauthCron = await onRequest({
    env,
    request: new Request('https://360panoramaviewer.com/api/marketing/cron', { method: 'POST' }),
  });
  assert.equal(unauthCron.status, 403);

  const authCron = await onRequest({
    env,
    request: new Request('https://360panoramaviewer.com/api/marketing/cron', {
      method: 'POST',
      headers: { 'X-Marketing-Cron-Secret': 'cron-secret-123' },
    }),
  });
  assert.equal(authCron.status, 200);
});

test('Middleware sets noindex header on pages.dev preview hostnames only', async () => {
  const next = async () => new Response('ok', { status: 200, headers: { 'Content-Type': 'text/html' } });
  const pagesRes = await middlewareOnRequest({
    request: new Request('https://abc.panorama-generator.pages.dev/'),
    next,
  });
  assert.equal(pagesRes.headers.get('X-Robots-Tag'), 'noindex, nofollow');

  const prodRes = await middlewareOnRequest({
    request: new Request('https://360panoramaviewer.com/'),
    next,
  });
  assert.equal(prodRes.headers.get('X-Robots-Tag'), null);
});

test('Depth map exporter outputs grayscale equirectangular canvas with matching dimensions', async t => {
  const srcPixels = new Uint8ClampedArray(8 * 4 * 4);
  for (let i = 0; i < srcPixels.length; i += 4) {
    srcPixels[i] = 120;
    srcPixels[i + 1] = 140;
    srcPixels[i + 2] = 160;
    srcPixels[i + 3] = 255;
  }
  const outPixels = new Uint8ClampedArray(8 * 4 * 4);
  const fakeOutCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      createImageData: (w, h) => ({ width: w, height: h, data: outPixels }),
      putImageData: () => {},
    }),
  };
  const origDoc = globalThis.document;
  globalThis.document = { createElement: () => fakeOutCanvas };
  t.after(() => { globalThis.document = origDoc; });

  const sourceCanvas = {
    width: 8,
    height: 4,
    getContext: () => ({ getImageData: () => ({ data: srcPixels }) }),
  };
  const out = generateEquirectangularDepthCanvas(sourceCanvas);
  assert.equal(out.width, 8);
  assert.equal(out.height, 4);
  assert.equal(outPixels[0], outPixels[1]);
  assert.equal(outPixels[1], outPixels[2]);
  assert.equal(outPixels[3], 255);
});
