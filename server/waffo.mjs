// Waffo Pancake (waffo.ai) Global MoR payment gateway integration.
// Uses Web Crypto API (crypto.subtle) so it runs identically on Cloudflare Pages Functions and Node.js 20+.

import { paypalCatalog, paypalOneTimePacks } from './paypal.mjs';

export const DEFAULT_WAFFO_API_BASE_URL = 'https://api.waffo.ai';

export const WAFFO_TEST_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxnmRY6yMMA3lVqmAU6ZG
b1sjL/+r/z6E+ZjkXaDAKiqOhk9rpazni0bNsGXwmftTPk9jy2wn+j6JHODD/WH/
SCnSfvKkLIjy4Hk7BuCgB174C0ydan7J+KgXLkOwgCAxxB68t2tezldwo74ZpXgn
F49opzMvQ9prEwIAWOE+kV9iK6gx/AckSMtHIHpUesoPDkldpmFHlB2qpf1vsFTZ
5kD6DmGl+2GIVK01aChy2lk8pLv0yUMu18v44sLkO5M44TkGPJD9qG09wrvVG2wp
OTVCn1n5pP8P+HRLcgzbUB3OlZVfdFurn6EZwtyL4ZD9kdkQ4EZE/9inKcp3c1h4
xwIDAQAB
-----END PUBLIC KEY-----`;

export const WAFFO_PROD_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAz+xApdTIb4ua+DgZKQ54
iBsD82ybyhGCLRETONW4Jgbb3A8DUM1LqBk6r/CmTOCHqLalTQHNigvP3R5zkDNX
iRJz6gA4MJ/+8K0+mnEE2RISQzN+Qu65TNd6svb+INm/kMaftY4uIXr6y6kchtTJ
dwnQhcKdAL2v7h7IFnkVelQsKxDdb2PqX8xX/qwd01iXvMcpCCaXovUwZsxH2QN5
ZKBTseJivbhUeyJCco4fdUyxOMHe2ybCVhyvim2uxAl1nkvL5L8RCWMCAV55LLo0
9OhmLahz/DYNu13YLVP6dvIT09ZFBYU6Owj1NxdinTynlJCFS9VYwBgmftosSE1U
dwIDAQAB
-----END PUBLIC KEY-----`;

const DEFAULT_WEBHOOK_TOLERANCE_MS = 45 * 60 * 1000;
const DEFAULT_WEBHOOK_FUTURE_TOLERANCE_MS = 60 * 1000;

function base64ToUint8Array(b64) {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function encodeDerLength(len) {
  if (len < 128) return new Uint8Array([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function wrapPkcs1InPkcs8(pkcs1Der) {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const rsaAlgId = new Uint8Array([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  ]);
  const octLen = encodeDerLength(pkcs1Der.length);
  const innerLen = version.length + rsaAlgId.length + 1 + octLen.length + pkcs1Der.length;
  const seqLen = encodeDerLength(innerLen);

  const out = new Uint8Array(1 + seqLen.length + innerLen);
  let offset = 0;
  out[offset++] = 0x30;
  out.set(seqLen, offset);
  offset += seqLen.length;
  out.set(version, offset);
  offset += version.length;
  out.set(rsaAlgId, offset);
  offset += rsaAlgId.length;
  out[offset++] = 0x04;
  out.set(octLen, offset);
  offset += octLen.length;
  out.set(pkcs1Der, offset);
  return out;
}

function extractPemDer(raw, kind) {
  if (!raw || !String(raw).trim()) {
    throw new Error(`Waffo ${kind} key is empty`);
  }
  const normalized = String(raw).replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
  const isPkcs1Priv = normalized.includes('BEGIN RSA PRIVATE KEY');
  const base64 = normalized
    .replace(/-----BEGIN (?:RSA )?(?:PRIVATE|PUBLIC) KEY-----/g, '')
    .replace(/-----END (?:RSA )?(?:PRIVATE|PUBLIC) KEY-----/g, '')
    .replace(/\s+/g, '');

  if (!base64 || !/^[A-Za-z0-9+/]+=*$/.test(base64)) {
    throw new Error(`Invalid Waffo ${kind} key format`);
  }
  const der = base64ToUint8Array(base64);
  if (kind === 'private' && isPkcs1Priv) {
    return wrapPkcs1InPkcs8(der);
  }
  return der;
}

export async function signWaffoRequest(method, requestPath, timestamp, bodyStr, privateKeyRaw) {
  const encoder = new TextEncoder();
  const bodyDigest = await crypto.subtle.digest('SHA-256', encoder.encode(bodyStr));
  const bodyHashB64 = uint8ArrayToBase64(new Uint8Array(bodyDigest));
  const canonical = `${method}\n${requestPath}\n${timestamp}\n${bodyHashB64}`;

  const pkcs8Der = extractPemDer(privateKeyRaw, 'private');
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8Der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const sigBuf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, encoder.encode(canonical));
  return uint8ArrayToBase64(new Uint8Array(sigBuf));
}

function parseSignatureHeader(header) {
  let t = '';
  let v1 = '';
  for (const pair of String(header || '').split(',')) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim();
    const value = pair.slice(eqIdx + 1).trim();
    if (key === 't') t = value;
    else if (key === 'v1') v1 = value;
  }
  return { t, v1 };
}

async function verifyRsaSha256(signatureInput, sigBase64, publicKeyRaw) {
  try {
    const spkiDer = extractPemDer(publicKeyRaw, 'public');
    const cryptoKey = await crypto.subtle.importKey(
      'spki',
      spkiDer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = base64ToUint8Array(sigBase64);
    const inputBytes = new TextEncoder().encode(signatureInput);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sigBytes, inputBytes);
  } catch {
    return false;
  }
}

export function resolveWaffoMode(env = {}) {
  const explicit = String(env.WAFFO_MODE || env.WAFFO_ENVIRONMENT || '').toLowerCase();
  if (explicit === 'prod' || explicit === 'production' || explicit === 'live') return 'prod';
  if (explicit === 'test' || explicit === 'sandbox') return 'test';
  if (String(env.PAYMENT_MODE || '').toLowerCase() === 'live') return 'prod';
  return 'test';
}

export function resolveWaffoProducts(env = {}) {
  const genericOneTime = (env.WAFFO_ONETIME_PRODUCT_ID || env.WAFFO_PRODUCT_ID || '').trim();
  return {
    subscriptions: {
      pro: {
        monthly: (env.WAFFO_PRO_MONTHLY_PRODUCT_ID || '').trim(),
        yearly: (env.WAFFO_PRO_YEARLY_PRODUCT_ID || '').trim(),
      },
      enterprise: {
        monthly: (env.WAFFO_ENTERPRISE_MONTHLY_PRODUCT_ID || '').trim(),
        yearly: (env.WAFFO_ENTERPRISE_YEARLY_PRODUCT_ID || '').trim(),
      },
    },
    packs: {
      'pack-25': (env.WAFFO_PACK_25_PRODUCT_ID || '').trim(),
      'pack-100': (env.WAFFO_PACK_100_PRODUCT_ID || '').trim(),
      'pack-300': (env.WAFFO_PACK_300_PRODUCT_ID || '').trim(),
      'pack-1000': (env.WAFFO_PACK_1000_PRODUCT_ID || '').trim(),
    },
    genericOneTime,
  };
}

export function waffoConfigured(env = {}) {
  if (!env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY) return false;
  const products = resolveWaffoProducts(env);
  const hasSubscription = Boolean(
    products.subscriptions.pro.monthly ||
      products.subscriptions.pro.yearly ||
      products.subscriptions.enterprise.monthly ||
      products.subscriptions.enterprise.yearly
  );
  const hasPack = Boolean(
    products.genericOneTime ||
      products.packs['pack-25'] ||
      products.packs['pack-100'] ||
      products.packs['pack-300'] ||
      products.packs['pack-1000']
  );
  return hasSubscription || hasPack;
}

export function isAllowedWaffoCheckoutUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (
      u.protocol === 'https:' &&
      (u.hostname === 'waffo.ai' ||
        u.hostname.endsWith('.waffo.ai') ||
        u.hostname === 'waffo.com' ||
        u.hostname.endsWith('.waffo.com'))
    );
  } catch {
    return false;
  }
}

export async function verifyWaffoWebhook(rawBody, signatureHeader, options = {}) {
  if (!signatureHeader) {
    return { valid: false, error: 'Missing X-Waffo-Signature header' };
  }
  const { t, v1 } = parseSignatureHeader(signatureHeader);
  if (!t || !v1) {
    return { valid: false, error: 'Malformed X-Waffo-Signature header' };
  }

  const toleranceMs = options.toleranceMs ?? DEFAULT_WEBHOOK_TOLERANCE_MS;
  if (toleranceMs > 0) {
    const timestampMs = Number(t);
    if (!Number.isFinite(timestampMs)) {
      return { valid: false, error: 'Invalid timestamp in X-Waffo-Signature header' };
    }
    const futureToleranceMs = options.futureToleranceMs ?? DEFAULT_WEBHOOK_FUTURE_TOLERANCE_MS;
    const ageMs = Date.now() - timestampMs;
    if (ageMs > toleranceMs || ageMs < -futureToleranceMs) {
      return { valid: false, error: 'Webhook timestamp outside tolerance window' };
    }
  }

  const signatureInput = `${t}.${rawBody}`;
  const envMode = options.environment === 'prod' ? 'prod' : options.environment === 'test' ? 'test' : null;
  const customKey = String(options.publicKey || '').trim();

  let verified = false;
  if (customKey) {
    verified = await verifyRsaSha256(signatureInput, v1, customKey);
  } else if (envMode === 'prod') {
    verified = await verifyRsaSha256(signatureInput, v1, WAFFO_PROD_PUBLIC_KEY);
  } else if (envMode === 'test') {
    verified = await verifyRsaSha256(signatureInput, v1, WAFFO_TEST_PUBLIC_KEY);
  } else {
    verified =
      (await verifyRsaSha256(signatureInput, v1, WAFFO_PROD_PUBLIC_KEY)) ||
      (await verifyRsaSha256(signatureInput, v1, WAFFO_TEST_PUBLIC_KEY));
  }

  if (!verified) {
    return { valid: false, error: 'Invalid Waffo webhook signature' };
  }

  try {
    return { valid: true, event: JSON.parse(rawBody) };
  } catch {
    return { valid: false, error: 'Invalid JSON webhook body' };
  }
}

function parseAmountCents(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function evaluateWaffoEvent(event, order, user, expectedMode) {
  if (!event || typeof event.id !== 'string' || typeof event.eventType !== 'string' || !event.data) {
    return { action: 'reject', reason: 'Malformed Waffo event payload' };
  }
  if (expectedMode && event.mode !== expectedMode) {
    return { action: 'reject', reason: `Mode mismatch: expected ${expectedMode}, got ${event.mode}` };
  }
  const data = event.data;
  if (!order || !user) {
    return { action: 'reject', reason: 'Payment does not match a local order or user' };
  }
  if (String(data.currency || '').toLowerCase() !== String(order.currency || '').toLowerCase()) {
    return { action: 'reject', reason: 'Currency mismatch' };
  }
  if (!Number.isSafeInteger(order.amountCents) || order.amountCents <= 0 || !Number.isSafeInteger(order.credits) || order.credits <= 0) {
    return { action: 'reject', reason: 'Invalid local order totals' };
  }

  const eventType = event.eventType;
  if (eventType === 'subscription.canceled') {
    return { action: 'cancel_subscription', subscriptionId: data.orderId || order.checkoutSessionId };
  }
  if (eventType === 'refund.succeeded') {
    return { action: 'refund_invoice', orderId: order.checkoutSessionId, subscriptionId: data.orderId || order.checkoutSessionId };
  }
  const failEvents = ['order.failed', 'order.expired', 'order.canceled', 'order.cancelled', 'payment.failed', 'checkout.session.expired', 'subscription.payment_failed'];
  if (failEvents.includes(eventType)) {
    const status = eventType.includes('expired') ? 'expired' : eventType.includes('cancel') ? 'cancelled' : 'failed';
    const reason = String(data.failureReason || data.declineReason || data.errorMessage || data.errorCode || data.paymentStatus || eventType).trim().slice(0, 80);
    return { action: 'mark_order_failed', orderId: order.checkoutSessionId, status, reason };
  }
  if (user.status !== 'active') {
    return { action: 'reject', reason: 'Payment does not match an active local order or user' };
  }

  const paymentEvents = ['order.completed', 'subscription.activated', 'subscription.payment_succeeded'];
  if (!paymentEvents.includes(eventType)) {
    return { action: 'ignore' };
  }

  if ((eventType === 'order.completed' || eventType === 'subscription.payment_succeeded') && data.paymentStatus && data.paymentStatus !== 'succeeded') {
    return { action: 'reject', reason: `Unexpected paymentStatus: ${data.paymentStatus}` };
  }
  if (eventType === 'subscription.activated' && data.orderStatus && !['active', 'completed'].includes(data.orderStatus)) {
    return { action: 'reject', reason: `Unexpected orderStatus: ${data.orderStatus}` };
  }

  const breakdown = eventType === 'subscription.activated' ? data.planPrice || data.listPrice : data.listPrice || data.planPrice;
  const subtotalCents = parseAmountCents(breakdown?.subtotal);
  const discountCents = parseAmountCents(breakdown?.discountAmount) || 0;
  const totalCents = parseAmountCents(breakdown?.total ?? data.chargedAmount ?? data.amount);

  if (totalCents === null || totalCents < 0) {
    return { action: 'reject', reason: 'Missing or invalid event amount' };
  }
  if (discountCents === 0) {
    if (subtotalCents !== null && subtotalCents !== order.amountCents) {
      return { action: 'reject', reason: `Subtotal mismatch: expected ${order.amountCents}, got ${subtotalCents}` };
    }
    if (subtotalCents === null && totalCents < order.amountCents) {
      return { action: 'reject', reason: `Amount below expected order total: ${totalCents} < ${order.amountCents}` };
    }
  }

  const isSubscription = order.billingCycle !== 'one-time' && eventType.startsWith('subscription.');
  const subscriptionId = data.orderId || order.checkoutSessionId;
  const amountDollars = totalCents / 100;

  if (order.status === 'pending') {
    return {
      action: 'fulfill_order',
      isSubscription,
      subscriptionId,
      amountDollars,
      paymentId: data.paymentId || event.eventId || event.id,
    };
  }

  if (order.status === 'fulfilled') {
    if (eventType === 'subscription.activated' && order.billingCycle !== 'one-time') {
      return { action: 'activate_subscription_only', subscriptionId, amountDollars };
    }
    if (eventType === 'subscription.payment_succeeded' && order.billingCycle !== 'one-time' && typeof data.periodNumber === 'number' && data.periodNumber > 1) {
      const renewalKey = data.paymentId ? `waffo_pay:${data.paymentId}` : `waffo_period:${subscriptionId}:${data.periodNumber}`;
      return { action: 'renew_subscription', renewalKey, subscriptionId, amountDollars };
    }
    return { action: 'idempotent' };
  }

  return { action: 'reject', reason: `Order status ${order.status} cannot be fulfilled` };
}

async function postSignedWaffo({ env, requestPath, payload, idempotencyKey, fetchImpl = fetch }) {
  const apiBaseUrl = (env.WAFFO_API_BASE_URL || DEFAULT_WAFFO_API_BASE_URL).replace(/\/+$/, '');
  const bodyStr = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await signWaffoRequest('POST', requestPath, timestamp, bodyStr, env.WAFFO_PRIVATE_KEY);

  const headers = {
    'Content-Type': 'application/json',
    'X-Merchant-Id': String(env.WAFFO_MERCHANT_ID).trim(),
    'X-Timestamp': timestamp,
    'X-Signature': signature,
  };
  if (idempotencyKey) headers['X-Idempotency-Key'] = idempotencyKey;

  const response = await fetchImpl(`${apiBaseUrl}${requestPath}`, {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers,
    body: bodyStr,
  });

  const envelope = await response.json().catch(() => null);
  return { response, envelope };
}

function extractWaffoErrorMessage(envelope, status) {
  return (
    envelope?.errors?.[0]?.message ||
    envelope?.error?.message ||
    (typeof envelope?.error === 'string' ? envelope.error : '') ||
    envelope?.message ||
    envelope?.msg ||
    `Waffo API failed (${status})`
  );
}

async function callWaffoCreateSession({ env, productId, localOrderId, user, origin, priceSnapshot, fetchImpl }) {
  const payload = {
    productId,
    currency: 'USD',
    orderMerchantExternalId: localOrderId,
    successUrl: `${origin}/?waffo_checkout=return&order_id=${encodeURIComponent(localOrderId)}`,
    cancelUrl: `${origin}/?waffo_checkout=cancelled&order_id=${encodeURIComponent(localOrderId)}`,
    metadata: {
      localOrderId,
      userId: String(user.id),
    },
  };
  if (user.email && !String(user.email).endsWith('@guest.panoramagenerator.ai')) {
    payload.buyerEmail = user.email;
  }
  if (priceSnapshot) {
    payload.priceSnapshot = priceSnapshot;
  }

  const { response, envelope } = await postSignedWaffo({
    env,
    requestPath: '/v1/actions/checkout/create-session',
    payload,
    idempotencyKey: localOrderId,
    fetchImpl,
  });

  if (!response.ok || !envelope || (Array.isArray(envelope.errors) && envelope.errors.length > 0)) {
    throw new Error(extractWaffoErrorMessage(envelope, response.status));
  }
  const session = envelope.data;
  if (!session?.checkoutUrl || !isAllowedWaffoCheckoutUrl(session.checkoutUrl)) {
    throw new Error('Waffo did not return a valid checkout URL');
  }
  return session;
}

/** Pre-generation prompt safety screen via Waffo Content Safety API (`allow` is the sole pass signal). */
export async function scanWaffoPrompt({ env, prompt, locale, semantic = 'enforce', fetchImpl = fetch }) {
  const payload = { prompt: String(prompt || '').slice(0, 10000), semantic };
  if (locale && ['en', 'zh', 'ja'].includes(locale)) payload.locale = locale;

  const { response, envelope } = await postSignedWaffo({
    env,
    requestPath: '/v1/actions/verification/scan-prompt',
    payload,
    fetchImpl,
  });

  const retryAfter = response.headers?.get?.('Retry-After') || '';
  if (response.status === 429) {
    return { allowed: false, action: 'review', status: 429, reasonCode: 'rate_limited', retryAfter };
  }
  if (!response.ok || !envelope?.data || (Array.isArray(envelope.errors) && envelope.errors.length > 0)) {
    return {
      allowed: false,
      action: 'review',
      status: 503,
      reasonCode: 'service_degraded',
      detail: extractWaffoErrorMessage(envelope, response.status),
      retryAfter,
    };
  }

  const verdict = envelope.data;
  if (verdict.action === 'allow') {
    return { allowed: true, action: 'allow', reasonCode: verdict.reasonCode || 'allowed', requestId: verdict.requestId || '' };
  }
  if (verdict.action === 'block') {
    return {
      allowed: false,
      action: 'block',
      status: 400,
      reasonCode: verdict.reasonCode || 'restricted_content',
      requestId: verdict.requestId || '',
    };
  }
  return {
    allowed: false,
    action: 'review',
    status: 503,
    reasonCode: verdict.reasonCode || 'review_required',
    requestId: verdict.requestId || '',
    retryAfter,
  };
}

/** Returns null if generation may proceed, or `{ status, body, retryAfter }` to abort before deducting credits. */
export async function enforceWaffoPromptSafety({ env, prompt, locale, fetchImpl = fetch }) {
  if (!waffoConfigured(env)) return null;
  try {
    const result = await scanWaffoPrompt({ env, prompt, locale, fetchImpl });
    if (result.allowed) return null;
    if (result.action === 'block') {
      return {
        status: 400,
        body: {
          success: false,
          code: 'PROMPT_BLOCKED',
          error: 'Prompt violates our content safety policy and cannot be generated. No credits were charged.',
        },
        retryAfter: '',
      };
    }
    return {
      status: result.status === 429 ? 429 : 503,
      body: {
        success: false,
        code: 'CONTENT_SAFETY_REVIEW',
        error: 'Content safety verification requires a brief retry before generating. Please try again shortly. No credits were charged.',
      },
      retryAfter: result.retryAfter || '',
    };
  } catch {
    // Only explicit `allow` from scan-prompt may proceed per Waffo AIGC compliance requirements.
    return {
      status: 503,
      body: {
        success: false,
        code: 'CONTENT_SAFETY_REVIEW',
        error: 'Content safety verification is temporarily unavailable. Please try again shortly. No credits were charged.',
      },
      retryAfter: '',
    };
  }
}

const reply = (data, status = 200) => Response.json(data, {
  status,
  headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
});

export async function handleWaffoRequest({ request, env, ledger, authenticate, fetchImpl = fetch }) {
  const url = new URL(request.url);
  const pathname = url.pathname;

  try {
    if (pathname === '/api/waffo/config' && request.method === 'GET') {
      const billing = await ledger.billing();
      const products = resolveWaffoProducts(env);
      return reply({
        success: true,
        enabled: waffoConfigured(env),
        mode: resolveWaffoMode(env),
        plans: paypalCatalog(env, billing),
        oneTimePacks: paypalOneTimePacks(billing),
        subscriptionsConfigured: Boolean(
          products.subscriptions.pro.monthly ||
            products.subscriptions.pro.yearly ||
            products.subscriptions.enterprise.monthly ||
            products.subscriptions.enterprise.yearly
        ),
        packsConfigured: Boolean(
          products.genericOneTime ||
            products.packs['pack-25'] ||
            products.packs['pack-100'] ||
            products.packs['pack-300'] ||
            products.packs['pack-1000']
        ),
      });
    }

    if (pathname === '/api/waffo/webhook' && request.method === 'POST') {
      const raw = await request.text();
      if (raw.length > 1024 * 1024) return reply({ error: 'Payload too large' }, 413);
      const mode = resolveWaffoMode(env);
      const verified = await verifyWaffoWebhook(raw, request.headers.get('x-waffo-signature'), {
        environment: mode,
        publicKey: env.WAFFO_WEBHOOK_PUBLIC_KEY,
      });
      if (!verified.valid) {
        return reply({ error: verified.error || 'Invalid Waffo signature' }, 400);
      }

      const event = verified.event;
      const eventKey = `waffo_evt:${event.id}`;
      if (await ledger.hasProcessedEvent(eventKey)) {
        return reply({ received: true, idempotent: true });
      }

      const data = event.data || {};
      const localOrderId = data.orderMerchantExternalId || data.orderMetadata?.localOrderId || '';
      const order = localOrderId ? await ledger.findOrder(localOrderId) : null;
      const user = order ? await ledger.findUser(order.userId) : null;

      const decision = evaluateWaffoEvent(event, order, user, mode);
      if (decision.action === 'reject') {
        return reply({ error: decision.reason || 'Webhook validation failed' }, 400);
      }
      if (decision.action === 'ignore' || decision.action === 'idempotent') {
        await ledger.markEventProcessed(eventKey);
        return reply({ received: true, [decision.action]: true });
      }

      await ledger.applyDecision(eventKey, order, decision);
      return reply({ received: true });
    }

    if (!waffoConfigured(env)) {
      return reply({ error: 'Waffo payments are not configured on this server' }, 503);
    }

    const user = await authenticate();
    if (!user) return reply({ error: 'Please log in before continuing' }, 401);
    if (!user.password_hash || user.id.startsWith('usr_guest_') || user.id.startsWith('usr_guest')) {
      return reply({ error: 'Please register or log in with a permanent account before purchasing' }, 403);
    }
    if (user.status !== 'active') {
      return reply({ error: 'This account is suspended and cannot make purchases' }, 403);
    }

    const origin = env.WAFFO_RETURN_ORIGIN || env.APP_ORIGIN || url.origin;
    const products = resolveWaffoProducts(env);

    if (pathname === '/api/waffo/order' && request.method === 'GET') {
      const orderId = (url.searchParams.get('order_id') || '').trim();
      if (!orderId || orderId.length > 128) {
        return reply({ error: 'Invalid order ID' }, 400);
      }
      const order = await ledger.findOrder(orderId);
      if (!order || order.userId !== user.id) {
        return reply({ error: 'Order not found' }, 404);
      }
      return reply({
        success: true,
        order: {
          orderId: order.checkoutSessionId,
          status: order.status,
          plan: order.plan,
          billingCycle: order.billingCycle,
          amountCents: order.amountCents,
          credits: order.credits,
        },
      });
    }

    if (pathname === '/api/waffo/create-order' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const packs = paypalOneTimePacks(await ledger.billing());
      const pack = packs[body.packId];
      if (!pack || !Number.isSafeInteger(pack.amountCents) || pack.amountCents <= 0 || !Number.isSafeInteger(pack.credits) || pack.credits <= 0) {
        return reply({ error: 'Invalid credit pack selection' }, 400);
      }

      const specificProductId = products.packs[pack.id];
      const productId = specificProductId || products.genericOneTime;
      if (!productId) {
        return reply({ error: `Waffo Product ID is not configured for ${pack.id}` }, 503);
      }

      const localOrderId = `waffo_ord_${crypto.randomUUID().replace(/-/g, '')}`;
      const priceSnapshot = !specificProductId
        ? { amount: (pack.amountCents / 100).toFixed(2), taxCategory: 'digital_goods' }
        : undefined;

      const session = await callWaffoCreateSession({
        env,
        productId,
        localOrderId,
        user,
        origin,
        priceSnapshot,
        fetchImpl,
      });

      const reqCountry = String(request.cf?.country || request.headers.get('cf-ipcountry') || '').trim().toUpperCase().slice(0, 8);
      const reqSource = String(body.source || (() => { try { return new URL(request.headers.get('referer') || '').pathname; } catch { return ''; } })()).trim().slice(0, 64);

      await ledger.insertOrder({
        checkoutSessionId: localOrderId,
        userId: user.id,
        status: 'pending',
        plan: pack.id,
        billingCycle: 'one-time',
        currency: 'usd',
        amountCents: pack.amountCents,
        credits: pack.credits,
        country: reqCountry,
        source: reqSource,
        abandonReason: '',
        createdAt: new Date().toISOString(),
      });

      return reply({
        success: true,
        orderId: localOrderId,
        sessionId: session.sessionId,
        checkoutUrl: session.checkoutUrl,
      });
    }

    if (pathname === '/api/waffo/create-subscription' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (!['pro', 'enterprise'].includes(body.plan) || !['monthly', 'yearly'].includes(body.billingCycle)) {
        return reply({ error: 'Invalid plan or billing cycle' }, 400);
      }

      const offer = paypalCatalog(env, await ledger.billing())[body.plan][body.billingCycle];
      const productId = products.subscriptions[body.plan]?.[body.billingCycle];
      if (!productId) {
        return reply({ error: `Waffo Product ID is not configured for ${body.plan} ${body.billingCycle}` }, 503);
      }

      const localOrderId = `waffo_sub_${crypto.randomUUID().replace(/-/g, '')}`;
      const session = await callWaffoCreateSession({
        env,
        productId,
        localOrderId,
        user,
        origin,
        fetchImpl,
      });

      const reqCountry = String(request.cf?.country || request.headers.get('cf-ipcountry') || '').trim().toUpperCase().slice(0, 8);
      const reqSource = String(body.source || (() => { try { return new URL(request.headers.get('referer') || '').pathname; } catch { return ''; } })()).trim().slice(0, 64);

      await ledger.insertOrder({
        checkoutSessionId: localOrderId,
        userId: user.id,
        status: 'pending',
        plan: body.plan,
        billingCycle: body.billingCycle,
        currency: 'usd',
        amountCents: offer.amountCents,
        credits: offer.credits,
        country: reqCountry,
        source: reqSource,
        abandonReason: '',
        createdAt: new Date().toISOString(),
      });

      return reply({
        success: true,
        orderId: localOrderId,
        sessionId: session.sessionId,
        checkoutUrl: session.checkoutUrl,
      });
    }

    return reply({ error: 'Route not found' }, 404);
  } catch (error) {
    if (error instanceof SyntaxError) return reply({ error: 'Invalid JSON' }, 400);
    if (pathname === '/api/waffo/webhook') {
      return reply({ error: 'Temporary webhook processing error' }, 500);
    }
    return reply({ error: error instanceof Error && error.message ? error.message : 'Waffo request failed' }, 422);
  }
}

export function createD1WaffoLedger(db) {
  return {
    async billing() {
      const row = await db.prepare("SELECT value FROM admin_config WHERE key = 'billing_config'").first();
      return row ? JSON.parse(row.value) : {};
    },
    async hasProcessedEvent(eventKey) {
      return Boolean(await db.prepare('SELECT event_id FROM processed_events WHERE event_id = ?').bind(eventKey).first());
    },
    async markEventProcessed(eventKey) {
      await db.prepare('INSERT OR IGNORE INTO processed_events (event_id, processed_at) VALUES (?, ?)')
        .bind(eventKey, new Date().toISOString())
        .run();
    },
    async findOrder(orderId) {
      const row = await db.prepare(
        `SELECT checkout_session_id AS checkoutSessionId, user_id AS userId, status, plan, billing_cycle AS billingCycle, currency, amount_cents AS amountCents, credits, created_at AS createdAt
         FROM orders WHERE checkout_session_id = ?`
      ).bind(orderId).first();
      return row || null;
    },
    async findUser(userId) {
      return (await db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first()) || null;
    },
    insertOrder: async (row) => {
      try {
        return await db.prepare(
          `INSERT INTO orders (checkout_session_id, user_id, status, plan, billing_cycle, currency, amount_cents, credits, country, source, abandon_reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          row.checkoutSessionId,
          row.userId,
          row.status,
          row.plan,
          row.billingCycle,
          row.currency,
          row.amountCents,
          row.credits,
          row.country || '',
          row.source || '',
          row.abandonReason || '',
          row.createdAt
        ).run();
      } catch (err) {
        if (!String(err?.message || err).toLowerCase().includes('no such column')) throw err;
        return db.prepare(
          `INSERT INTO orders (checkout_session_id, user_id, status, plan, billing_cycle, currency, amount_cents, credits, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          row.checkoutSessionId,
          row.userId,
          row.status,
          row.plan,
          row.billingCycle,
          row.currency,
          row.amountCents,
          row.credits,
          row.createdAt
        ).run();
      }
    },
    async applyDecision(eventKey, order, decision) {
      const now = new Date().toISOString();
      const statements = [
        db.prepare('INSERT INTO processed_events (event_id, processed_at) VALUES (?, ?)').bind(eventKey, now),
      ];

      if (decision.action === 'fulfill_order') {
        const invoiceId = `waffo:${order.checkoutSessionId}:${decision.paymentId}`;
        if (order.billingCycle === 'one-time') {
          statements.push(
            db.prepare(
              `UPDATE users SET credits_balance = credits_balance + ?, credits_total = credits_total + ?
               WHERE id = ? AND status = 'active'
                 AND EXISTS (SELECT 1 FROM orders WHERE checkout_session_id = ? AND status = 'pending')`
            ).bind(order.credits, order.credits, order.userId, order.checkoutSessionId)
          );
        } else {
          statements.push(
            db.prepare(
              `UPDATE users SET plan = ?, credits_balance = credits_balance + ?, credits_total = credits_total + ?
               WHERE id = ? AND status = 'active'
                 AND EXISTS (SELECT 1 FROM orders WHERE checkout_session_id = ? AND status = 'pending')`
            ).bind(order.plan, order.credits, order.credits, order.userId, order.checkoutSessionId),
            db.prepare(
              `INSERT INTO subscriptions (id, user_id, plan, billing_cycle, amount, currency, status, created_at)
               SELECT ?, ?, ?, ?, ?, 'USD', 'active', ? FROM orders
               WHERE checkout_session_id = ? AND status = 'pending'
               ON CONFLICT(id) DO UPDATE SET status = 'active', plan = excluded.plan, billing_cycle = excluded.billing_cycle, amount = excluded.amount`
            ).bind(decision.subscriptionId, order.userId, order.plan, order.billingCycle, decision.amountDollars, now, order.checkoutSessionId)
          );
        }
        statements.push(
          db.prepare(
            `INSERT INTO invoices (id, user_id, amount, currency, status, checkout_session_id, created_at)
             SELECT ?, ?, ?, 'USD', 'paid', ?, ? FROM orders
             WHERE checkout_session_id = ? AND status = 'pending'
             ON CONFLICT(id) DO NOTHING`
          ).bind(invoiceId, order.userId, decision.amountDollars, order.checkoutSessionId, now, order.checkoutSessionId),
          db.prepare(`UPDATE orders SET status = 'fulfilled' WHERE checkout_session_id = ? AND status = 'pending'`)
            .bind(order.checkoutSessionId)
        );
      } else if (decision.action === 'activate_subscription_only') {
        statements.push(
          db.prepare(
            `INSERT INTO subscriptions (id, user_id, plan, billing_cycle, amount, currency, status, created_at)
             VALUES (?, ?, ?, ?, ?, 'USD', 'active', ?)
             ON CONFLICT(id) DO UPDATE SET status = 'active', plan = excluded.plan, billing_cycle = excluded.billing_cycle, amount = excluded.amount`
          ).bind(decision.subscriptionId, order.userId, order.plan, order.billingCycle, decision.amountDollars, now)
        );
      } else if (decision.action === 'renew_subscription') {
        if (await db.prepare('SELECT event_id FROM processed_events WHERE event_id = ?').bind(decision.renewalKey).first()) {
          await db.prepare('INSERT OR IGNORE INTO processed_events (event_id, processed_at) VALUES (?, ?)').bind(eventKey, now).run();
          return;
        }
        const invoiceId = `waffo:${decision.renewalKey}`;
        statements.push(
          db.prepare('INSERT INTO processed_events (event_id, processed_at) VALUES (?, ?)').bind(decision.renewalKey, now),
          db.prepare(
            `UPDATE users SET plan = ?, credits_balance = credits_balance + ?, credits_total = credits_total + ?
             WHERE id = ? AND status = 'active'`
          ).bind(order.plan, order.credits, order.credits, order.userId),
          db.prepare(
            `INSERT INTO invoices (id, user_id, amount, currency, status, checkout_session_id, created_at)
             VALUES (?, ?, ?, 'USD', 'paid', ?, ?) ON CONFLICT(id) DO NOTHING`
          ).bind(invoiceId, order.userId, decision.amountDollars, order.checkoutSessionId, now)
        );
      } else if (decision.action === 'cancel_subscription') {
        statements.push(
          db.prepare('UPDATE subscriptions SET status = ? WHERE id = ?').bind('canceled', decision.subscriptionId),
          db.prepare(
            `UPDATE users SET plan = CASE
               WHEN EXISTS (SELECT 1 FROM subscriptions WHERE user_id = users.id AND status = 'active' AND plan = 'enterprise')
                 OR EXISTS (SELECT 1 FROM paypal_subscriptions WHERE user_id = users.id AND paid_through > ? AND plan = 'enterprise') THEN 'enterprise'
               WHEN EXISTS (SELECT 1 FROM subscriptions WHERE user_id = users.id AND status = 'active')
                 OR EXISTS (SELECT 1 FROM paypal_subscriptions WHERE user_id = users.id AND paid_through > ?) THEN 'pro'
               ELSE 'free' END
             WHERE id = ?`
          ).bind(now, now, order.userId)
        );
      } else if (decision.action === 'refund_invoice') {
        statements.push(
          db.prepare('UPDATE invoices SET status = ? WHERE checkout_session_id = ?').bind('refunded', decision.orderId),
          db.prepare(`UPDATE orders SET status = 'refunded' WHERE checkout_session_id = ? AND status != 'pending'`).bind(decision.orderId)
        );
        if (order.billingCycle !== 'one-time') {
          statements.push(
            db.prepare('UPDATE subscriptions SET status = ? WHERE id = ?').bind('canceled', decision.subscriptionId || decision.orderId),
            db.prepare(
              `UPDATE users SET plan = CASE
                 WHEN EXISTS (SELECT 1 FROM subscriptions WHERE user_id = users.id AND status = 'active' AND plan = 'enterprise')
                   OR EXISTS (SELECT 1 FROM paypal_subscriptions WHERE user_id = users.id AND paid_through > ? AND plan = 'enterprise') THEN 'enterprise'
                 WHEN EXISTS (SELECT 1 FROM subscriptions WHERE user_id = users.id AND status = 'active')
                   OR EXISTS (SELECT 1 FROM paypal_subscriptions WHERE user_id = users.id AND paid_through > ?) THEN 'pro'
                 ELSE 'free' END
               WHERE id = ?`
            ).bind(now, now, order.userId)
          );
        }
      } else if (decision.action === 'mark_order_failed') {
        statements.push(
          db.prepare(
            `UPDATE orders SET status = ?, abandon_reason = ? WHERE checkout_session_id = ? AND status = 'pending'`
          ).bind(decision.status, decision.reason || '', decision.orderId)
        );
      }

      await db.batch(statements);
    },
  };
}

export function createJsonWaffoLedger(read, write) {
  const change = (callback) => {
    const store = read();
    const result = callback(store);
    write(store);
    return result;
  };
  return {
    billing: async () => read().billing_config || {},
    hasProcessedEvent: async (eventKey) => Boolean((read().processedEventIds || []).includes(eventKey)),
    markEventProcessed: async (eventKey) =>
      change((store) => {
        store.processedEventIds ||= [];
        if (!store.processedEventIds.includes(eventKey)) {
          store.processedEventIds.push(eventKey);
        }
      }),
    findOrder: async (orderId) => {
      const row = (read().orders || []).find((o) => (o.checkoutSessionId ?? o.checkout_session_id) === orderId);
      if (!row) return null;
      return {
        checkoutSessionId: row.checkoutSessionId ?? row.checkout_session_id,
        userId: row.userId ?? row.user_id,
        status: row.status,
        plan: row.plan,
        billingCycle: row.billingCycle ?? row.billing_cycle,
        currency: row.currency,
        amountCents: row.amountCents ?? row.amount_cents,
        credits: row.credits,
        createdAt: row.createdAt ?? row.created_at,
      };
    },
    findUser: async (userId) => (read().users || []).find((u) => u.id === userId) || null,
    insertOrder: async (order) =>
      change((store) => {
        store.orders ||= [];
        store.orders.push(order);
      }),
    applyDecision: async (eventKey, order, decision) =>
      change((store) => {
        store.processedEventIds ||= [];
        store.users ||= [];
        store.orders ||= [];
        store.invoices ||= [];
        store.subscriptions ||= [];

        if (store.processedEventIds.includes(eventKey)) return;
        store.processedEventIds.push(eventKey);

        const now = new Date().toISOString();
        const user = store.users.find((u) => u.id === order.userId);
        if (!user) throw new Error('Account unavailable');
        if (user.status !== 'active' && !['cancel_subscription', 'refund_invoice', 'mark_order_failed'].includes(decision.action)) {
          throw new Error('Account unavailable');
        }

        if (decision.action === 'fulfill_order') {
          const localOrder = store.orders.find((o) => (o.checkoutSessionId ?? o.checkout_session_id) === order.checkoutSessionId);
          if (!localOrder || localOrder.status !== 'pending') return;
          localOrder.status = 'fulfilled';
          user.creditsBalance = (user.creditsBalance || 0) + order.credits;
          user.creditsTotal = (user.creditsTotal || 0) + order.credits;
          if (order.billingCycle !== 'one-time') {
            user.plan = order.plan;
            const subIdx = store.subscriptions.findIndex((s) => s.id === decision.subscriptionId);
            const subRow = {
              id: decision.subscriptionId,
              userId: user.id,
              plan: order.plan,
              billingCycle: order.billingCycle,
              amount: decision.amountDollars,
              currency: 'USD',
              status: 'active',
              createdAt: now,
            };
            if (subIdx !== -1) store.subscriptions[subIdx] = subRow;
            else store.subscriptions.unshift(subRow);
          }
          const invoiceId = `waffo:${order.checkoutSessionId}:${decision.paymentId}`;
          if (!store.invoices.some((inv) => inv.id === invoiceId)) {
            store.invoices.unshift({
              id: invoiceId,
              userId: user.id,
              amount: decision.amountDollars,
              currency: 'USD',
              status: 'paid',
              checkoutSessionId: order.checkoutSessionId,
              createdAt: now,
            });
          }
        } else if (decision.action === 'activate_subscription_only') {
          const subIdx = store.subscriptions.findIndex((s) => s.id === decision.subscriptionId);
          const subRow = {
            id: decision.subscriptionId,
            userId: user.id,
            plan: order.plan,
            billingCycle: order.billingCycle,
            amount: decision.amountDollars,
            currency: 'USD',
            status: 'active',
            createdAt: now,
          };
          if (subIdx !== -1) store.subscriptions[subIdx] = subRow;
          else store.subscriptions.unshift(subRow);
        } else if (decision.action === 'renew_subscription') {
          if (store.processedEventIds.includes(decision.renewalKey)) return;
          store.processedEventIds.push(decision.renewalKey);
          user.plan = order.plan;
          user.creditsBalance = (user.creditsBalance || 0) + order.credits;
          user.creditsTotal = (user.creditsTotal || 0) + order.credits;
          const invoiceId = `waffo:${decision.renewalKey}`;
          if (!store.invoices.some((inv) => inv.id === invoiceId)) {
            store.invoices.unshift({
              id: invoiceId,
              userId: user.id,
              amount: decision.amountDollars,
              currency: 'USD',
              status: 'paid',
              checkoutSessionId: order.checkoutSessionId,
              createdAt: now,
            });
          }
        } else if (decision.action === 'cancel_subscription') {
          for (const sub of store.subscriptions) {
            if (sub.id === decision.subscriptionId) sub.status = 'canceled';
          }
          const activeSubs = store.subscriptions.filter((s) => s.userId === user.id && s.status === 'active');
          user.plan = activeSubs.some((s) => s.plan === 'enterprise') ? 'enterprise' : activeSubs.length ? 'pro' : 'free';
        } else if (decision.action === 'refund_invoice') {
          for (const inv of store.invoices) {
            if ((inv.checkoutSessionId ?? inv.checkout_session_id) === decision.orderId) {
              inv.status = 'refunded';
            }
          }
          const localOrder = store.orders.find((o) => (o.checkoutSessionId ?? o.checkout_session_id) === decision.orderId);
          if (localOrder && localOrder.status !== 'pending') localOrder.status = 'refunded';
          if (order.billingCycle !== 'one-time') {
            for (const sub of store.subscriptions) {
              if (sub.id === (decision.subscriptionId || decision.orderId)) sub.status = 'canceled';
            }
            const activeSubs = store.subscriptions.filter((s) => s.userId === user.id && s.status === 'active');
            user.plan = activeSubs.some((s) => s.plan === 'enterprise') ? 'enterprise' : activeSubs.length ? 'pro' : 'free';
          }
        } else if (decision.action === 'mark_order_failed') {
          const localOrder = store.orders.find((o) => (o.checkoutSessionId ?? o.checkout_session_id) === decision.orderId);
          if (localOrder && localOrder.status === 'pending') {
            localOrder.status = decision.status;
            localOrder.abandonReason = decision.reason || '';
          }
        }
      }),
  };
}
