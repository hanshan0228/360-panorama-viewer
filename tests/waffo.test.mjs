import { emailTestEnv, challengeToken, emailServicesFixture } from './email_services_fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, __resetEdgeRateLimits } from '../functions/api/[[route]].ts';
import { createCommercialServer, hashPassword, readStore, writeStore } from '../server/commercial-server.mjs';
import { signWaffoRequest, verifyWaffoWebhook } from '../server/waffo.mjs';

const merchantKeys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const merchantPkcs1Keys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});
const webhookKeys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const baseWaffoEnv = {
  ...emailTestEnv,
  ADMIN_PASSWORD: 'isolated-waffo-test-password',
  WAFFO_MODE: 'test',
  WAFFO_MERCHANT_ID: 'MER_2D5F8G3H1K4M6N9P0Q7R8S',
  WAFFO_PRIVATE_KEY: merchantKeys.privateKey,
  WAFFO_WEBHOOK_PUBLIC_KEY: webhookKeys.publicKey,
  WAFFO_PRO_MONTHLY_PRODUCT_ID: 'PROD_PROMONTH000000000001',
  WAFFO_PRO_YEARLY_PRODUCT_ID: 'PROD_PROYEAR00000000000002',
  WAFFO_ENTERPRISE_MONTHLY_PRODUCT_ID: 'PROD_ENTMONTH0000000000003',
  WAFFO_ENTERPRISE_YEARLY_PRODUCT_ID: 'PROD_ENTYEAR00000000000004',
  WAFFO_ONETIME_PRODUCT_ID: 'PROD_ONETIME00000000000005',
};

function signWebhookPayload(payloadObj, tsMs = Date.now(), privKey = webhookKeys.privateKey) {
  const raw = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${tsMs}.${raw}`);
  return { raw, header: `t=${tsMs},v1=${signer.sign(privKey, 'base64')}` };
}

function sqliteD1(database) {
  __resetEdgeRateLimits();
  return {
    prepare(sql) {
      let params = [];
      const statement = {
        sql,
        bind(...values) { params = values; return statement; },
        execute() { const result = database.prepare(sql).run(...params); return { success: true, meta: { changes: Number(result.changes) } }; },
        async run() { return statement.execute(); },
        async first() { return database.prepare(sql).get(...params) || null; },
        async all() { return { results: database.prepare(sql).all(...params) }; },
      };
      return statement;
    },
    async batch(statements) {
      database.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.execute());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function d1Context(db, envOverrides, pathname, method = 'GET', body, headers = {}) {
  const reqHeaders = new Headers({
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  });
  return {
    env: { ...baseWaffoEnv, ...envOverrides, DB: db },
    request: new Request(`https://360panoramaviewer.com${pathname}`, {
      method,
      headers: reqHeaders,
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    }),
  };
}

test('signWaffoRequest signs PKCS#8 and PKCS#1 keys and verifyWaffoWebhook rejects tampered or stale requests', async () => {
  const ts = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ productId: 'PROD_PROMONTH000000000001', currency: 'USD' });
  const bodyHash = crypto.createHash('sha256').update(body).digest('base64');
  const canonical = `POST\n/v1/actions/checkout/create-session\n${ts}\n${bodyHash}`;

  const sig8 = await signWaffoRequest('POST', '/v1/actions/checkout/create-session', ts, body, merchantKeys.privateKey);
  assert.equal(crypto.createVerify('SHA256').update(canonical).verify(merchantKeys.publicKey, sig8, 'base64'), true);

  const sig1 = await signWaffoRequest('POST', '/v1/actions/checkout/create-session', ts, body, merchantPkcs1Keys.privateKey);
  assert.equal(crypto.createVerify('SHA256').update(canonical).verify(merchantPkcs1Keys.publicKey, sig1, 'base64'), true);

  const payload = JSON.stringify({ id: 'del_1', eventType: 'order.completed', mode: 'test', data: {} });
  const good = signWebhookPayload(payload);
  assert.equal((await verifyWaffoWebhook(good.raw, good.header, { publicKey: webhookKeys.publicKey })).valid, true);
  assert.equal((await verifyWaffoWebhook(good.raw + ' ', good.header, { publicKey: webhookKeys.publicKey })).valid, false);
  const stale = signWebhookPayload(payload, Date.now() - 60 * 60 * 1000);
  assert.equal((await verifyWaffoWebhook(stale.raw, stale.header, { publicKey: webhookKeys.publicKey })).valid, false);
});

test('Node server: Waffo config, permanent user auth guard, pack checkout + webhook fulfillment', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waffo-node-'));
  const file = path.join(dir, 'store.json');
  writeStore({
    schemaVersion: 2,
    adminPasswordHash: hashPassword('test-admin-pass-123'),
    users: [
      { id: 'usr_perm', email: 'creator@360panoramaviewer.com', name: 'Creator', plan: 'free', creditsBalance: 8, creditsTotal: 8, status: 'active', password_hash: hashPassword('userpass123') },
      { id: 'usr_guest_1', email: 'guest@guest.local', name: 'Guest', plan: 'free', creditsBalance: 4, creditsTotal: 4, status: 'active' },
    ],
    subscriptions: [], invoices: [], orders: [], processedEventIds: [],
  }, file);

  const captured = [];
  const originalFetch = globalThis.fetch;
  const mockFetch = async (url, init) => {
    const target = String(url);
    if (target.startsWith('http://127.0.0.1')) return originalFetch(url, init);
    if (target.includes('api.resend.com') || target.includes('challenges.cloudflare.com')) {
      return emailServicesFixture()(url, init);
    }
    captured.push({ url: target, headers: init.headers, body: JSON.parse(init.body), raw: init.body });
    return new Response(JSON.stringify({
      data: {
        sessionId: 'CHK_WAFFO_100',
        checkoutUrl: 'https://pancake.waffo.ai/store/360/checkout/CHK_WAFFO_100',
        expiresAt: '2026-12-01T00:00:00.000Z',
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const server = createCommercialServer({ storeFile: file, env: baseWaffoEnv, fetch: mockFetch });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.paymentsReady, true);
  assert.equal(health.gateways.waffoConfigured, true);

  const cfg = await (await fetch(`${base}/api/waffo/config`)).json();
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.subscriptionsConfigured, true);
  assert.equal(cfg.packsConfigured, true);

  // Unauthenticated request rejected
  const anon = await fetch(`${base}/api/waffo/create-order`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packId: 'pack-25' }) });
  assert.equal(anon.status, 401);

  // Sign in as permanent user
  const loginRes = await fetch(`${base}/api/user/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'creator@360panoramaviewer.com', password: 'userpass123', mode: 'login' }),
  });
  const { token } = await loginRes.json();
  assert.ok(token);

  // Create one-time pack order (pack-25 = $4.99, 25 credits, uses priceSnapshot with generic one-time product)
  const orderRes = await fetch(`${base}/api/waffo/create-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ packId: 'pack-25' }),
  });
  assert.equal(orderRes.status, 200);
  const orderJson = await orderRes.json();
  assert.equal(orderJson.checkoutUrl, 'https://pancake.waffo.ai/store/360/checkout/CHK_WAFFO_100');
  assert.equal(captured[0].body.priceSnapshot.amount, '4.99');

  // Fulfill pack order via signed Waffo webhook (with MoR VAT added)
  const webhookBody = signWebhookPayload({
    id: 'del_pack_1',
    eventType: 'order.completed',
    eventId: 'PAY_pack_1',
    mode: 'test',
    data: {
      orderId: 'ORD_pack_1',
      paymentId: 'PAY_pack_1',
      paymentStatus: 'succeeded',
      orderMerchantExternalId: orderJson.orderId,
      currency: 'USD',
      listPrice: { subtotal: '4.99', taxAmount: '0.50', total: '5.49', discountAmount: '0.00' },
    },
  });
  const whRes = await fetch(`${base}/api/waffo/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Waffo-Signature': webhookBody.header },
    body: webhookBody.raw,
  });
  assert.equal(whRes.status, 200);

  // Replay does not double-credit
  const whReplay = await fetch(`${base}/api/waffo/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Waffo-Signature': webhookBody.header },
    body: webhookBody.raw,
  });
  assert.equal(whReplay.status, 200);

  const store = readStore(file);
  assert.equal(store.users[0].creditsBalance, 33);
  assert.equal(store.invoices.length, 1);
  assert.equal(store.invoices[0].amount, 5.49);
});

test('D1 edge: Waffo subscription create-subscription + activated/payment_succeeded/renewal/cancel lifecycle', async (t) => {
  const database = new DatabaseSync(':memory:');
  const db = sqliteD1(database);
  const emailServices = emailServicesFixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    if (target.includes('api.resend.com') || target.includes('challenges.cloudflare.com')) {
      return emailServices.fetch(url, init);
    }
    if (target.includes('api.waffo.ai/v1/actions/checkout/create-session')) {
      const sentBody = JSON.parse(String(init?.body || '{}'));
      assert.ok(String(sentBody.cancelUrl || '').includes('waffo_checkout=cancelled'), 'Waffo session must include cancelUrl');
      return new Response(JSON.stringify({
        data: {
          sessionId: 'CHK_D1_SUB',
          checkoutUrl: 'https://pancake.waffo.ai/store/360/checkout/CHK_D1_SUB',
          expiresAt: '2026-12-01T00:00:00.000Z',
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(url, init);
  };
  t.after(() => { globalThis.fetch = originalFetch; database.close(); });

  // Register + verify user in D1
  const regRes = await onRequest(d1Context(db, {}, '/api/user/auth', 'POST', {
    email: 'pro@360panoramaviewer.com', name: 'Pro User', password: 'password123', mode: 'register', turnstileToken: challengeToken(), birthDate: '1995-01-01',
  }));
  assert.equal(regRes.status, 200);
  const { user, token } = await regRes.json();
  const verToken = emailServices.latestToken('pro@360panoramaviewer.com');
  assert.ok(verToken);
  assert.equal((await onRequest(d1Context(db, {}, '/api/user/verify-email', 'POST', { token: verToken }))).status, 200);

  // Create Waffo Pro Monthly subscription session
  const subRes = await onRequest(d1Context(db, {}, '/api/waffo/create-subscription', 'POST', {
    plan: 'pro', billingCycle: 'monthly',
  }, { Authorization: `Bearer ${token}` }));
  assert.equal(subRes.status, 200);
  const subJson = await subRes.json();
  assert.ok(subJson.orderId.startsWith('waffo_sub_'));

  // subscription.activated ($9.90 + $0.99 tax)
  const act = signWebhookPayload({
    id: 'del_d1_act',
    eventType: 'subscription.activated',
    eventId: 'ORD_D1_1',
    mode: 'test',
    data: {
      orderId: 'ORD_D1_1',
      orderStatus: 'active',
      orderMerchantExternalId: subJson.orderId,
      currency: 'USD',
      planPrice: { subtotal: '9.90', taxAmount: '0.99', total: '10.89' },
    },
  });
  assert.equal((await onRequest(d1Context(db, {}, '/api/waffo/webhook', 'POST', act.raw, { 'X-Waffo-Signature': act.header }))).status, 200);

  // Initial periodNumber: 1 payment_succeeded MUST NOT double-credit
  const pay1 = signWebhookPayload({
    id: 'del_d1_pay1',
    eventType: 'subscription.payment_succeeded',
    eventId: 'PAY_D1_1',
    mode: 'test',
    data: {
      orderId: 'ORD_D1_1',
      paymentId: 'PAY_D1_1',
      paymentStatus: 'succeeded',
      orderMerchantExternalId: subJson.orderId,
      currency: 'USD',
      periodNumber: 1,
      listPrice: { subtotal: '9.90', taxAmount: '0.99', total: '10.89', discountAmount: '0.00' },
    },
  });
  assert.equal((await onRequest(d1Context(db, {}, '/api/waffo/webhook', 'POST', pay1.raw, { 'X-Waffo-Signature': pay1.header }))).status, 200);

  let row = database.prepare('SELECT plan, credits_balance FROM users WHERE id = ?').get(user.id);
  assert.equal(row.plan, 'pro');
  assert.equal(row.credits_balance, 128);

  // Renewal periodNumber: 2 adds 120 more credits
  const pay2 = signWebhookPayload({
    id: 'del_d1_pay2',
    eventType: 'subscription.payment_succeeded',
    eventId: 'PAY_D1_2',
    mode: 'test',
    data: {
      orderId: 'ORD_D1_1',
      paymentId: 'PAY_D1_2',
      paymentStatus: 'succeeded',
      orderMerchantExternalId: subJson.orderId,
      currency: 'USD',
      periodNumber: 2,
      listPrice: { subtotal: '9.90', taxAmount: '0.00', total: '9.90', discountAmount: '0.00' },
    },
  });
  assert.equal((await onRequest(d1Context(db, {}, '/api/waffo/webhook', 'POST', pay2.raw, { 'X-Waffo-Signature': pay2.header }))).status, 200);

  row = database.prepare('SELECT plan, credits_balance FROM users WHERE id = ?').get(user.id);
  assert.equal(row.credits_balance, 248);
  const invCount = database.prepare('SELECT COUNT(*) AS cnt FROM invoices WHERE user_id = ?').get(user.id).cnt;
  assert.equal(invCount, 2);

  // Authenticated GET /api/waffo/order returns the user's fulfilled order for GA4 purchase tracking
  const orderLookupRes = await onRequest(d1Context(db, {}, `/api/waffo/order?order_id=${encodeURIComponent(subJson.orderId)}`, 'GET', undefined, { Authorization: `Bearer ${token}` }));
  assert.equal(orderLookupRes.status, 200);
  const orderLookupJson = await orderLookupRes.json();
  assert.equal(orderLookupJson.order.status, 'fulfilled');
  assert.equal(orderLookupJson.order.amountCents, 990);
  assert.equal((await onRequest(d1Context(db, {}, `/api/waffo/order?order_id=${encodeURIComponent(subJson.orderId)}`, 'GET'))).status, 401);

  // Cancel subscription
  const cancel = signWebhookPayload({
    id: 'del_d1_cancel',
    eventType: 'subscription.canceled',
    eventId: 'ORD_D1_1',
    mode: 'test',
    data: { orderId: 'ORD_D1_1', orderMerchantExternalId: subJson.orderId, currency: 'USD' },
  });
  assert.equal((await onRequest(d1Context(db, {}, '/api/waffo/webhook', 'POST', cancel.raw, { 'X-Waffo-Signature': cancel.header }))).status, 200);
  const subRow = database.prepare('SELECT status FROM subscriptions WHERE id = ?').get('ORD_D1_1');
  assert.equal(subRow.status, 'canceled');
  const downgradedUser = database.prepare('SELECT plan FROM users WHERE id = ?').get(user.id);
  assert.equal(downgradedUser.plan, 'free');
});

test('Waffo content safety scan blocks restricted/review prompts before model call or credit deduction', async (t) => {
  __resetEdgeRateLimits();
  const { scanWaffoPrompt } = await import('../server/waffo.mjs');
  const env = baseWaffoEnv;

  // Direct helper tests: allow vs block vs review vs 429
  const allowVerdict = await scanWaffoPrompt({
    env,
    prompt: 'A quiet alpine lake at sunrise',
    fetchImpl: async () => new Response(JSON.stringify({ data: { action: 'allow', reasonCode: 'allowed' } }), { status: 200 }),
  });
  assert.equal(allowVerdict.allowed, true);

  const blockVerdict = await scanWaffoPrompt({
    env,
    prompt: 'forbidden test',
    fetchImpl: async () => new Response(JSON.stringify({ data: { action: 'block', reasonCode: 'restricted_content' } }), { status: 200 }),
  });
  assert.equal(blockVerdict.allowed, false);
  assert.equal(blockVerdict.action, 'block');

  const rateLimited = await scanWaffoPrompt({
    env,
    prompt: 'hello',
    fetchImpl: async () => new Response(JSON.stringify({ message: 'Too many requests' }), { status: 429, headers: { 'Retry-After': '12' } }),
  });
  assert.equal(rateLimited.allowed, false);
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.retryAfter, '12');

  // D1 edge integration: /api/generate blocks prompt before debiting user's credits or calling image model
  const database = new DatabaseSync(':memory:');
  const db = sqliteD1(database);
  const emailServices = emailServicesFixture();
  let modelCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    if (target.includes('api.resend.com') || target.includes('challenges.cloudflare.com')) {
      return emailServices.fetch(url, init);
    }
    if (target.includes('/v1/actions/verification/scan-prompt')) {
      return new Response(JSON.stringify({ data: { action: 'block', reasonCode: 'restricted_content' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (target.includes('generativelanguage.googleapis.com')) {
      modelCalled = true;
    }
    return originalFetch(url, init);
  };
  t.after(() => { globalThis.fetch = originalFetch; database.close(); });

  const adminRes = await onRequest(d1Context(db, {}, '/api/admin/login', 'POST', { username: 'admin', password: baseWaffoEnv.ADMIN_PASSWORD }));
  assert.equal(adminRes.status, 200);
  const { token: adminToken } = await adminRes.json();
  const modelsSaveRes = await onRequest(d1Context(db, {}, '/api/admin/models', 'POST', {
    endpoints: [{
      id: 'ep1',
      name: 'Gemini',
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.1-flash-image-preview',
      apiKey: 'test-key',
      isEnabled: true,
      isDefault: true,
    }],
  }, { Authorization: `Bearer ${adminToken}` }));
  assert.equal(modelsSaveRes.status, 200);

  const regRes = await onRequest(d1Context(db, {}, '/api/user/auth', 'POST', {
    email: 'safe@360panoramaviewer.com', name: 'Safe User', password: 'password123', mode: 'register', turnstileToken: challengeToken(), birthDate: '1995-01-01',
  }));
  const { user, token } = await regRes.json();
  const verToken = emailServices.latestToken('safe@360panoramaviewer.com');
  await onRequest(d1Context(db, {}, '/api/user/verify-email', 'POST', { token: verToken }));
  const beforeRow = database.prepare('SELECT credits_balance FROM users WHERE id = ?').get(user.id);

  const genRes = await onRequest(d1Context(db, {}, '/api/generate', 'POST', {
    prompt: 'blocked unsafe prompt', resolution: '1K',
  }, { Authorization: `Bearer ${token}` }));
  assert.equal(genRes.status, 400);
  const genJson = await genRes.json();
  assert.equal(genJson.code, 'PROMPT_BLOCKED');
  assert.equal(modelCalled, false);
  const afterRow = database.prepare('SELECT credits_balance FROM users WHERE id = ?').get(user.id);
  assert.equal(afterRow.credits_balance, beforeRow.credits_balance);
});
