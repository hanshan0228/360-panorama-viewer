import { reviewPanorama, buildQualityRetryPrompt, DEFAULT_PANORAMA_REVIEW_MODEL } from '../../server/panoramaQuality.mjs';
import { WORK_STORAGE_LIMIT, R2_WORK_STORAGE_LIMIT, SHARE_STORAGE_LIMIT, ensureByteAccounting } from '../../server/storageBudget.mjs';
import { riskSchema, consumeLimit, sourceKey, acquireGeneration, readJsonLimited, GENERATION_WORKFLOW_TIMEOUT_MS } from '../../server/risk.mjs';
import { registrationAgeError, AGE_SCREEN_DENIED } from '../../src/utils/registrationAge.mjs';
import { emailVerificationSchema, verificationConfig, checkVerificationChallenge, createD1VerificationLedger, handleEmailVerification, sendVerificationEmail } from '../../server/emailVerification.mjs';
import { marketingSchema, marketingSendsSchema, consentStatement, handleUnsubscribe, sendReminderBatch, sendWelcomeEmail, sendLifecycleBatch, sendAbandonedCheckoutBatch } from '../../server/marketing.mjs';
import {
  handleWorksRequest,
  saveGeneratedWork,
  workSchema,
  runWorkStorageMaintenance,
  getWorkStorageStats,
  adminDeleteWork,
  readWorkOriginalStream,
} from '../../server/works.mjs';
import { handleShareRequest, shareSchema } from '../../server/shares.mjs';
import { referralSchemaStatements, normalizeReferralCode, recordReferral, claimReferralReward, getReferralSummary, getAdminGrowthOverview, saveGrowthConfig } from '../../server/referrals.mjs';
// Cloudflare Pages Functions - Edge Commercial Backend with D1 Persistence
import { handlePayPalRequest, createD1PayPalLedger, createPayPalApi, reconcilePayPalSubscription, paypalConfigured, paypalSchema, formatAdminBilling } from '../../server/paypal.mjs';
import { handleWaffoRequest, createD1WaffoLedger, waffoConfigured, resolveWaffoMode, enforceWaffoPromptSafety } from '../../server/waffo.mjs';
import { buildImageModelRequest, resolveFalImageResponse, estimateUpstreamCostUsd, isFalHostname, inspectImageResolution, supportsRequestedResolution, IMAGE_GENERATION_TIMEOUT_MS } from '../../src/utils/imageModelRequest.mjs';
import { modelCoolingDown, markModelFailure, clearModelFailure } from '../../server/modelHealth.mjs';
import {
  deleteQualityReviewPayload,
  enqueueQualityReview,
  getQualityReview,
  qualityReviewReservationStatement,
  qualityReviewSchema,
  saveQualityReviewPayload,
  settleQualityReview,
} from '../../server/qualityReview.mjs';

interface Env {
  DB?: D1Database;
  CF_PAGES?: string;
  CF_PAGES_BRANCH?: string;
  CF_PAGES_URL?: string;
  GENERATION_ENABLED?: string;
  PANORAMA_REVIEW_MODEL?: string;
  PANORAMA_REVIEW_BASE_URL?: string;
  PANORAMA_REVIEW_API_KEY?: string;
  ASYNC_QUALITY_REVIEWS?: string;
  FREE_TRIAL_ENABLED?: string;
  FREE_PREVIEW_DAILY_LIMIT?: string;
  APP_ORIGIN?: string;
  RESEND_API_KEY?: string;
  VERIFICATION_FROM_EMAIL?: string;
  MARKETING_UNSUBSCRIBE_SECRET?: string;
  MARKETING_CRON_SECRET?: string;
  MARKETING_REMINDERS_ENABLED?: string;
  MARKETING_FROM_EMAIL?: string;
  MARKETING_SENDER_NAME?: string;
  MARKETING_POSTAL_ADDRESS?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  MAX_DAILY_GENERATION_CREDITS?: string;
  MAX_DAILY_FREE_CREDITS?: string;
  MAX_CONCURRENT_GENERATIONS?: string;
  PANORAMA_SHARES?: KVNamespace;
  PANORAMA_WORKS_R2?: R2Bucket;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  PAYMENT_MODE?: string;
  PAYPAL_MODE?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_WEBHOOK_ID?: string;
  PAYPAL_PRO_MONTHLY_PLAN_ID?: string;
  PAYPAL_PRO_YEARLY_PLAN_ID?: string;
  PAYPAL_ENTERPRISE_MONTHLY_PLAN_ID?: string;
  PAYPAL_ENTERPRISE_YEARLY_PLAN_ID?: string;
  PAYPAL_RETURN_ORIGIN?: string;
  WAFFO_MERCHANT_ID?: string;
  WAFFO_PRIVATE_KEY?: string;
  WAFFO_MODE?: string;
  WAFFO_ENVIRONMENT?: string;
  WAFFO_API_BASE_URL?: string;
  WAFFO_WEBHOOK_PUBLIC_KEY?: string;
  WAFFO_RETURN_ORIGIN?: string;
  WAFFO_PRODUCT_ID?: string;
  WAFFO_ONETIME_PRODUCT_ID?: string;
  WAFFO_PRO_MONTHLY_PRODUCT_ID?: string;
  WAFFO_PRO_YEARLY_PRODUCT_ID?: string;
  WAFFO_ENTERPRISE_MONTHLY_PRODUCT_ID?: string;
  WAFFO_ENTERPRISE_YEARLY_PRODUCT_ID?: string;
  WAFFO_PACK_25_PRODUCT_ID?: string;
  WAFFO_PACK_100_PRODUCT_ID?: string;
  WAFFO_PACK_300_PRODUCT_ID?: string;
  WAFFO_PACK_1000_PRODUCT_ID?: string;
}

async function freeCredits(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT value FROM admin_config WHERE key = ?').bind('billing_config').first<{ value: string }>();
  let value: unknown;
  try {
    value = row ? JSON.parse(row.value)?.freeMonthlyCredits : undefined;
  } catch {
    return 8;
  }
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 8;
}

function jsonResponse(data: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}

// Password hashing with Web Crypto PBKDF2 (per-user salt, 100k iterations).
// Legacy single-round `sha256:` hashes stay verifiable and are upgraded on successful login.
const PBKDF2_ITERATIONS = 100000;
const CONFIG_CACHE_TTL = 60000;
const edgeConfigCache = new WeakMap<D1Database, {
  billing?: { raw: string; expiresAt: number };
  models?: { raw: string; expiresAt: number };
}>();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function pbkdf2Hex(password: string, salt: string, iterations: number): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

async function hashPasswordWithSalt(password: string, salt = crypto.randomUUID().replace(/-/g, '')): Promise<string> {
  const hex = await pbkdf2Hex(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2:${PBKDF2_ITERATIONS}:${salt}:${hex}`;
}

async function verifyHashedPassword(password: string, storedHash: string): Promise<boolean> {
  if (typeof password !== 'string' || password.length > 1024 || typeof storedHash !== 'string') return false;
  if (storedHash.startsWith('pbkdf2:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (!Number.isSafeInteger(iterations) || iterations < 10000 || !parts[2] || !/^[0-9a-f]{64}$/i.test(parts[3])) return false;
    const computed = await pbkdf2Hex(password, parts[2], iterations);
    return timingSafeEqualBytes(fromHex(computed), fromHex(parts[3]));
  }
  if (storedHash.startsWith('sha256:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3 || !/^[0-9a-f]{64}$/i.test(parts[2])) return false;
    const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${parts[1]}:${password}`));
    return timingSafeEqualBytes(new Uint8Array(hashBuf), fromHex(parts[2]));
  }
  return false;
}

function isLegacyPasswordHash(storedHash: unknown): boolean {
  return typeof storedHash === 'string' && storedHash.startsWith('sha256:');
}

// Per-isolate sliding-window counters for abuse-prone endpoints (best effort on the edge).
const edgeRateBuckets = new Map<string, number[]>();

// Test hook: the worker module is imported once per process, so tests must be able to
// clear counters between fixtures to avoid cross-test interference.
export function __resetEdgeRateLimits(): void {
  edgeRateBuckets.clear();
}

function rateLimitExceeded(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (edgeRateBuckets.get(key) || []).filter((time) => now - time < windowMs);
  edgeRateBuckets.set(key, hits);
  if (edgeRateBuckets.size > 10000) edgeRateBuckets.clear();
  return hits.length >= limit;
}

function recordRateHit(key: string): void {
  const hits = edgeRateBuckets.get(key) || [];
  hits.push(Date.now());
  edgeRateBuckets.set(key, hits);
}

function clearRateBucket(key: string): void {
  edgeRateBuckets.delete(key);
}

function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

const dbInitializations = new WeakMap<D1Database, Promise<void>>();
const dbMaintenance = new WeakMap<D1Database, { nextAt: number; pending: Promise<void> }>();

function ensureDbInitialized(db: D1Database): Promise<void> {
  let pending = dbInitializations.get(db);
  if (!pending) {
    pending = initializeDb(db).catch(error => {
      dbInitializations.delete(db);
      throw error;
    });
    dbInitializations.set(db, pending);
  }
  return pending;
}

function maintainDb(db: D1Database): Promise<void> {
  const now = Date.now();
  const previous = dbMaintenance.get(db);
  if (previous && previous.nextAt > now) return previous.pending;
  const pending = db.batch([
    db.prepare('DELETE FROM risk_counters WHERE key IN (SELECT key FROM risk_counters WHERE expires_at <= ? LIMIT 100)').bind(now),
    db.prepare('DELETE FROM user_sessions WHERE token IN (SELECT token FROM user_sessions WHERE expires_at <= ? LIMIT 100)').bind(now),
    db.prepare('DELETE FROM admin_sessions WHERE token IN (SELECT token FROM admin_sessions WHERE expires_at <= ? LIMIT 100)').bind(now),
  ]).then(() => {}).catch(error => {
    dbMaintenance.delete(db);
    throw error;
  });
  // ponytail: bounded cleanup runs once a minute per binding/isolate; use scheduled maintenance at higher traffic.
  dbMaintenance.set(db, { nextAt: now + 60000, pending });
  return pending;
}

async function initializeDb(db: D1Database): Promise<void> {
  await db.batch([
    ...paypalSchema.map((sql: string) => db.prepare(sql)),
    ...riskSchema.map((sql: string) => db.prepare(sql)),
    db.prepare(emailVerificationSchema),
    db.prepare(marketingSchema),
    db.prepare(marketingSendsSchema),
    db.prepare(workSchema),
    db.prepare(shareSchema),
    ...qualityReviewSchema.map((sql: string) => db.prepare(sql)),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        plan TEXT NOT NULL DEFAULT 'free',
        credits_balance INTEGER NOT NULL DEFAULT 0,
        credits_total INTEGER NOT NULL DEFAULT 0,
        api_calls_count INTEGER NOT NULL DEFAULT 0,
        actual_cost_usd REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        password_hash TEXT,
        created_at TEXT NOT NULL
      );
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admin_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `),
    db.prepare("UPDATE admin_config SET value = replace(value, '\"proMonthlyCredits\":1000', '\"proMonthlyCredits\":120') WHERE key = 'billing_config'"),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS orders (
        checkout_session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        plan TEXT NOT NULL,
        billing_cycle TEXT NOT NULL,
        currency TEXT NOT NULL DEFAULT 'usd',
        amount_cents INTEGER NOT NULL,
        credits INTEGER NOT NULL,
        country TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        abandon_reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'paid',
        checkout_session_id TEXT,
        created_at TEXT NOT NULL
      );
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        plan TEXT NOT NULL,
        billing_cycle TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS processed_events (
        event_id TEXT PRIMARY KEY,
        processed_at TEXT NOT NULL
      );
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS user_attribution (
        user_id TEXT PRIMARY KEY,
        first_landing TEXT NOT NULL DEFAULT '',
        first_referrer TEXT NOT NULL DEFAULT '',
        utm_source TEXT NOT NULL DEFAULT '',
        utm_medium TEXT NOT NULL DEFAULT '',
        utm_campaign TEXT NOT NULL DEFAULT '',
        utm_term TEXT NOT NULL DEFAULT '',
        utm_content TEXT NOT NULL DEFAULT '',
        click_id TEXT NOT NULL DEFAULT '',
        ga_client_id TEXT NOT NULL DEFAULT '',
        last_landing TEXT NOT NULL DEFAULT '',
        last_referrer TEXT NOT NULL DEFAULT '',
        first_seen_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
    `),
    db.prepare('CREATE INDEX IF NOT EXISTS user_sessions_expiry ON user_sessions(expires_at)'),
    ...referralSchemaStatements.map(sql => db.prepare(sql)),
  ]);

  const columns = await db.prepare('PRAGMA table_info(users)').all<{ name: string }>();
  if (!columns.results.some(column => column.name === 'password_hash')) {
    try {
      await db.prepare('ALTER TABLE users ADD COLUMN password_hash TEXT').run();
    } catch (error) {
      // Another isolate may have completed the same migration after our check.
      const current = await db.prepare('PRAGMA table_info(users)').all<{ name: string }>();
      if (!current.results.some(column => column.name === 'password_hash')) throw error;
    }
  }
  if (!columns.results.some(column => column.name === 'actual_cost_usd')) {
    try {
      await db.prepare('ALTER TABLE users ADD COLUMN actual_cost_usd REAL NOT NULL DEFAULT 0').run();
    } catch {
      // Another isolate may have completed the same migration concurrently.
    }
  }
  const orderColumns = await db.prepare('PRAGMA table_info(orders)').all<{ name: string }>();
  for (const col of ['country', 'source', 'abandon_reason']) {
    if (!orderColumns.results.some(column => column.name === col)) {
      try {
        await db.prepare(`ALTER TABLE orders ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`).run();
      } catch {
        // Another isolate may have completed the same migration concurrently.
      }
    }
  }
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname;

  // Handle CORS preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    });
  }

  try {
    // 1. Health Probe
    if (pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({
        status: 'online',
        server: 'cloudflare-pages-edge',
        databaseReady: Boolean(env.DB),
        paymentsReady: Boolean(env.DB) && (paypalConfigured(env) || waffoConfigured(env)),
        gateways: {
          stripeConfigured: Boolean(env.STRIPE_SECRET_KEY),
          stripeWebhookConfigured: Boolean(env.STRIPE_WEBHOOK_SECRET),
          paypalConfigured: paypalConfigured(env),
          paypalMode: env.PAYPAL_MODE || 'sandbox',
          waffoConfigured: waffoConfigured(env),
          waffoMode: resolveWaffoMode(env),
        },
      });
    }

    if (env.DB) {
      await ensureDbInitialized(env.DB);
      await maintainDb(env.DB);
    }

    if (pathname === '/api/site/homepage-panorama/meta' && request.method === 'GET') {
      if (!env.PANORAMA_SHARES) {
        return jsonResponse({ success: true, hasCustom: false, updatedAt: null, url: null });
      }
      const rawMeta = await env.PANORAMA_SHARES.get('site:homepage-panorama:meta', 'text');
      if (!rawMeta) {
        return jsonResponse({ success: true, hasCustom: false, updatedAt: null, url: null });
      }
      try {
        const meta = JSON.parse(rawMeta) as { updatedAt?: string; mimeType?: string; size?: number; width?: number; height?: number };
        const updatedAt = meta.updatedAt || null;
        return new Response(JSON.stringify({
          success: true,
          hasCustom: true,
          updatedAt,
          url: updatedAt ? `/api/site/homepage-panorama?v=${encodeURIComponent(updatedAt)}` : '/api/site/homepage-panorama',
          mimeType: meta.mimeType || 'image/webp',
          size: meta.size || 0,
          width: meta.width || 0,
          height: meta.height || 0,
        }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
          },
        });
      } catch {
        return jsonResponse({ success: true, hasCustom: false, updatedAt: null, url: null });
      }
    }

    if (pathname === '/api/site/homepage-panorama' && request.method === 'GET') {
      if (!env.PANORAMA_SHARES) return new Response('Not found', { status: 404 });
      const [rawMeta, imageBuffer] = await Promise.all([
        env.PANORAMA_SHARES.get('site:homepage-panorama:meta', 'text'),
        env.PANORAMA_SHARES.get('site:homepage-panorama:image', 'arrayBuffer'),
      ]);
      if (!rawMeta || !imageBuffer) return new Response('Not found', { status: 404 });
      let mimeType = 'image/webp';
      try {
        const parsed = JSON.parse(rawMeta) as { mimeType?: string };
        if (parsed.mimeType && /^image\/(webp|jpeg|png)$/.test(parsed.mimeType)) mimeType = parsed.mimeType;
      } catch {}
      return new Response(imageBuffer, {
        status: 200,
        headers: {
          'Content-Type': mimeType,
          'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    if (pathname === '/api/works' || pathname.startsWith('/api/works/')) {
      return handleWorksRequest({ request, db: env.DB, storage: env.PANORAMA_SHARES, r2: env.PANORAMA_WORKS_R2 });
    }

    if (pathname === '/api/shares' || pathname.startsWith('/api/shares/')) {
      return handleShareRequest({ request, db: env.DB, storage: env.PANORAMA_SHARES });
    }

    if (pathname.startsWith('/api/quality-reviews/') && request.method === 'GET') {
      if (!env.DB) return jsonResponse({ success: false, error: 'Database unavailable' }, 503);
      const result = await getQualityReview({ db: env.DB, request });
      if ('error' in result) return jsonResponse({ success: false, error: result.error }, result.status);
      return jsonResponse({ success: true, ...result });
    }

    if (pathname.startsWith('/api/paypal/')) {
      if (!env.DB) return jsonResponse({ error: 'Database unavailable' }, 503);
      const db = env.DB;
      return handlePayPalRequest({ request, env, ledger: createD1PayPalLedger(db),
        authenticate: async () => {
          const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
          const session = await db.prepare('SELECT user_id FROM user_sessions WHERE token = ? AND expires_at > ?')
            .bind(token, Date.now()).first<{ user_id: string }>();
          return session ? db.prepare('SELECT * FROM users WHERE id = ?').bind(session.user_id).first() : null;
        },
      });
    }

    if (pathname.startsWith('/api/waffo/')) {
      if (!env.DB) return jsonResponse({ error: 'Database unavailable' }, 503);
      const db = env.DB;
      return handleWaffoRequest({ request, env, ledger: createD1WaffoLedger(db),
        authenticate: async () => {
          const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
          const session = await db.prepare('SELECT user_id FROM user_sessions WHERE token = ? AND expires_at > ?')
            .bind(token, Date.now()).first<{ user_id: string }>();
          return session ? db.prepare('SELECT * FROM users WHERE id = ?').bind(session.user_id).first() : null;
        },
      });
    }

    if (pathname === '/api/checkout/abandon-feedback' && request.method === 'POST') {
      if (!env.DB) return jsonResponse({ success: false, error: 'Database unavailable' }, 503);
      const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
      const session = token
        ? await env.DB.prepare('SELECT user_id FROM user_sessions WHERE token = ? AND expires_at > ?')
            .bind(token, Date.now()).first<{ user_id: string }>()
        : null;
      if (!session?.user_id) return jsonResponse({ success: false, error: 'Unauthorized' }, 401);
      const body = await request.json().catch(() => ({})) as { orderId?: string; reason?: string };
      const reason = String(body.reason || '').trim().slice(0, 80);
      const orderId = String(body.orderId || '').trim().slice(0, 120);
      if (!reason) return jsonResponse({ success: false, error: 'Missing reason' }, 400);
      if (orderId) {
        await env.DB.prepare(
          `UPDATE orders
           SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END,
               abandon_reason = ?
           WHERE checkout_session_id = ? AND user_id = ? AND status IN ('pending', 'cancelled', 'failed', 'expired')`
        ).bind(reason, orderId, session.user_id).run();
      } else {
        const recent = await env.DB.prepare(
          `SELECT checkout_session_id FROM orders
           WHERE user_id = ? AND status IN ('pending', 'cancelled')
           ORDER BY created_at DESC LIMIT 1`
        ).bind(session.user_id).first<{ checkout_session_id: string }>();
        if (recent?.checkout_session_id) {
          await env.DB.prepare(
            `UPDATE orders
             SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END,
                 abandon_reason = ?
             WHERE checkout_session_id = ? AND user_id = ?`
          ).bind(reason, recent.checkout_session_id, session.user_id).run();
        }
      }
      return jsonResponse({ success: true });
    }

    // Public Pricing / Billing Rules Query
    if (pathname === '/api/billing' && request.method === 'GET') {
      const cache = env.DB ? edgeConfigCache.get(env.DB) : undefined;
      const now = Date.now();
      let billingRaw = cache?.billing && cache.billing.expiresAt > now ? cache.billing.raw : null;

      if (!billingRaw && env.DB) {
        try {
          const row = await Promise.race([
            env.DB.prepare('SELECT value FROM admin_config WHERE key = ?').bind('billing_config').first<{ value: string }>(),
            new Promise<null>(resolve => setTimeout(() => resolve(null), 2500)),
          ]);
          if (row?.value) {
            billingRaw = row.value;
            const existing = edgeConfigCache.get(env.DB) || {};
            existing.billing = { raw: billingRaw, expiresAt: now + CONFIG_CACHE_TTL };
            edgeConfigCache.set(env.DB, existing);
          }
        } catch {
          // fallback
        }
      }

      if (billingRaw) {
        try {
          const config = JSON.parse(billingRaw);
          if (config.proMonthlyCredits === 1000) config.proMonthlyCredits = 120;
          return jsonResponse(
            { success: true, config },
            200,
            'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
          );
        } catch {
          // fallback
        }
      }
      return jsonResponse({
        success: true,
        config: {
          freeMonthlyCredits: 8,
          proMonthlyPriceUsd: 9.9,
          proMonthlyCredits: 120,
          enterpriseCustomPricing: true,
          creditCostPer1K: 1,
          creditCostPer2K: 2,
          creditCostPer4K: 4,
        },
      }, 200, 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
    }

    // Public Models Query (sanitized - NEVER leak admin API keys)
    if (pathname === '/api/models' && request.method === 'GET') {
      const cache = env.DB ? edgeConfigCache.get(env.DB) : undefined;
      const now = Date.now();
      let modelsRaw = cache?.models && cache.models.expiresAt > now ? cache.models.raw : null;

      if (!modelsRaw && env.DB) {
        try {
          const row = await Promise.race([
            env.DB.prepare('SELECT value FROM admin_config WHERE key = ?').bind('models_config').first<{ value: string }>(),
            new Promise<null>(resolve => setTimeout(() => resolve(null), 2500)),
          ]);
          if (row?.value) {
            modelsRaw = row.value;
            const existing = edgeConfigCache.get(env.DB) || {};
            existing.models = { raw: modelsRaw, expiresAt: now + CONFIG_CACHE_TTL };
            edgeConfigCache.set(env.DB, existing);
          }
        } catch {}
      }

      if (modelsRaw) {
        try {
          const parsed = JSON.parse(modelsRaw);
          const rawEndpoints = Array.isArray(parsed) ? parsed : parsed.endpoints || [];
          // Strictly sanitize endpoints: only expose enabled models and strip secrets/upstream baseUrl
          const sanitized = rawEndpoints
            .filter((ep: any) => ep && ep.isEnabled !== false)
            .map((ep: any) => ({
              ...ep,
              baseUrl: '',
              apiKey: '',
              hasServerKey: Boolean(ep.apiKey && String(ep.apiKey).trim()),
            }));
          const routingConfig = Array.isArray(parsed) ? null : parsed.routingConfig || null;
          return jsonResponse(
            { success: true, endpoints: sanitized, routingConfig },
            200,
            'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
          );
        } catch {}
      }
      return jsonResponse({ success: true, endpoints: null, routingConfig: null }, 200, 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
    }

    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '');

    if (pathname === '/api/user/auth-config' && request.method === 'GET') {
      return jsonResponse({
        ...verificationConfig(env),
        googleAuthEnabled: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      });
    }
    if (pathname === '/api/auth/google/start' && request.method === 'GET') {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DB) {
        return Response.redirect(new URL('/#google-auth-error=unavailable', request.url).toString(), 302);
      }
      const origin = new URL(request.url).origin;
      const nonce = crypto.randomUUID().replace(/-/g, '');
      const exp = Date.now() + 10 * 60000;
      const payload = `${nonce}.${exp}`;
      const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(env.GOOGLE_CLIENT_SECRET),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
      const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
      const sig = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');
      const state = `${payload}.${sig}`;
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
      authUrl.searchParams.set('redirect_uri', `${origin}/api/auth/google/callback`);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('prompt', 'select_account');
      const secureFlag = origin.startsWith('https://') ? '; Secure' : '';
      const startParams = new URL(request.url).searchParams;
      const refCode = normalizeReferralCode(startParams.get('ref') || '');
      const rawAttr = (startParams.get('attr') || '').slice(0, 1500);
      const marketingOpt = startParams.get('marketing') === '1' ? '1' : '0';
      const headers = new Headers({ Location: authUrl.toString() });
      headers.append('Set-Cookie', `panorama_oauth_state=${nonce}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secureFlag}`);
      if (refCode) {
        headers.append('Set-Cookie', `panorama_oauth_ref=${refCode}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secureFlag}`);
      }
      if (rawAttr) {
        headers.append('Set-Cookie', `panorama_oauth_attr=${encodeURIComponent(rawAttr)}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secureFlag}`);
      }
      headers.append('Set-Cookie', `panorama_oauth_mkt=${marketingOpt}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secureFlag}`);
      return new Response(null, { status: 302, headers });
    }
    if (pathname === '/api/auth/google/callback' && request.method === 'GET') {
      const origin = new URL(request.url).origin;
      const clearCookie = `panorama_oauth_state=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${origin.startsWith('https://') ? '; Secure' : ''}`;
      const failRedirect = (reason: string) =>
        new Response(null, {
          status: 302,
          headers: { Location: `${origin}/#google-auth-error=${encodeURIComponent(reason)}`, 'Set-Cookie': clearCookie },
        });
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DB) return failRedirect('unavailable');
      const url = new URL(request.url);
      if (url.searchParams.get('error')) return failRedirect('cancelled');
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      const cookieHeader = request.headers.get('Cookie') || '';
      const cookieNonce = cookieHeader
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith('panorama_oauth_state='))
        ?.slice('panorama_oauth_state='.length);
      const cookieRef = normalizeReferralCode(
        cookieHeader
          .split(';')
          .map((c) => c.trim())
          .find((c) => c.startsWith('panorama_oauth_ref='))
          ?.slice('panorama_oauth_ref='.length) || ''
      );
      const rawCookieAttr = cookieHeader
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith('panorama_oauth_attr='))
        ?.slice('panorama_oauth_attr='.length) || '';
      let googleAttr: Record<string, any> = {};
      if (rawCookieAttr) {
        try {
          const parsed = JSON.parse(decodeURIComponent(rawCookieAttr));
          if (parsed && typeof parsed === 'object') googleAttr = parsed;
        } catch {}
      }
      const googleMarketingOptIn = cookieHeader
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith('panorama_oauth_mkt='))
        ?.slice('panorama_oauth_mkt='.length) === '1';
      const parts = state.split('.');
      if (!code || parts.length !== 3 || !cookieNonce || parts[0] !== cookieNonce) {
        return failRedirect('invalid_state');
      }
      const [nonce, expStr, sigHex] = parts;
      const exp = Number(expStr);
      if (!Number.isFinite(exp) || exp < Date.now()) return failRedirect('expired_state');
      const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(env.GOOGLE_CLIENT_SECRET),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
      const expectedBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${nonce}.${expStr}`));
      const expectedHex = Array.from(new Uint8Array(expectedBuf), (b) => b.toString(16).padStart(2, '0')).join('');
      const expectedBytes = new TextEncoder().encode(expectedHex);
      const sigBytes = new TextEncoder().encode(sigHex);
      if (!timingSafeEqualBytes(expectedBytes, sigBytes)) {
        return failRedirect('invalid_state');
      }

      try {
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: `${origin}/api/auth/google/callback`,
            grant_type: 'authorization_code',
          }),
          signal: AbortSignal.timeout(10000),
        });
        const tokenData: any = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenData.access_token) return failRedirect('token_exchange_failed');

        const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
          signal: AbortSignal.timeout(10000),
        });
        const userInfo: any = await userInfoRes.json().catch(() => ({}));
        const email = typeof userInfo.email === 'string' ? userInfo.email.trim().toLowerCase() : '';
        if (!email || !userInfo.email_verified) return failRedirect('email_unverified');

        const now = Date.now();
        const source = await sourceKey(request);
        const credits = await freeCredits(env.DB);
        const trialEnabled = env.FREE_TRIAL_ENABLED !== 'false';
        const dayEnd = now - (now % 86400000) + 86400000;
        let user: any = await env.DB.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').bind(email).first();
        if (user) {
          if (user.status !== 'active') return failRedirect('account_suspended');
          const verRow = await env.DB.prepare('SELECT verified_at, credits_granted FROM email_verifications WHERE user_id = ?').bind(user.id).first<{ verified_at?: number; credits_granted?: number }>();
          if (!verRow?.verified_at && user.credits_total === 0 && trialEnabled && credits > 0) {
            const grantId = crypto.randomUUID();
            await env.DB.batch([
              env.DB.prepare(
                `INSERT INTO email_verifications (user_id, email, source, eligible, verified_at, grant_id, credits_granted)
                 SELECT ?, ?, ?, 1, ?, ?, CASE
                   WHEN COALESCE((SELECT CASE WHEN expires_at <= ? THEN 0 ELSE used END FROM risk_counters WHERE key = 'trial-google-source:' || ?), 0) < 3
                   AND COALESCE((SELECT CASE WHEN expires_at <= ? THEN 0 ELSE used END FROM risk_counters WHERE key = 'trial-global'), 0) + ? <= 100
                   THEN ? ELSE 0 END
                 ON CONFLICT(user_id) DO UPDATE SET
                   verified_at = CASE WHEN email_verifications.verified_at = 0 THEN excluded.verified_at ELSE email_verifications.verified_at END,
                   grant_id = CASE WHEN email_verifications.verified_at = 0 THEN excluded.grant_id ELSE email_verifications.grant_id END,
                   credits_granted = CASE WHEN email_verifications.verified_at = 0 THEN excluded.credits_granted ELSE email_verifications.credits_granted END`
              ).bind(user.id, email, source, now, grantId, now, source, now, credits, credits),
              env.DB.prepare(
                `UPDATE users SET credits_balance = credits_balance + (SELECT credits_granted FROM email_verifications WHERE grant_id = ?),
                 credits_total = credits_total + (SELECT credits_granted FROM email_verifications WHERE grant_id = ?)
                 WHERE id = ?`
              ).bind(grantId, grantId, user.id),
              env.DB.prepare(
                `INSERT INTO risk_counters (key, used, expires_at)
                 SELECT 'trial-google-source:' || source, 1, ? FROM email_verifications WHERE grant_id = ? AND credits_granted > 0
                 ON CONFLICT(key) DO UPDATE SET used = CASE WHEN expires_at <= ? THEN 1 ELSE used + 1 END, expires_at = excluded.expires_at`
              ).bind(dayEnd, grantId, now),
              env.DB.prepare(
                `INSERT INTO risk_counters (key, used, expires_at)
                 SELECT 'trial-global', credits_granted, ? FROM email_verifications WHERE grant_id = ? AND credits_granted > 0
                 ON CONFLICT(key) DO UPDATE SET used = CASE WHEN expires_at <= ? THEN excluded.used ELSE used + excluded.used END,
                 expires_at = excluded.expires_at`
              ).bind(dayEnd, grantId, now),
            ]);
          } else {
            await env.DB.prepare(
              `INSERT INTO email_verifications (user_id, email, eligible, verified_at, credits_granted)
               VALUES (?, ?, 0, ?, 0)
               ON CONFLICT(user_id) DO UPDATE SET verified_at = CASE WHEN verified_at = 0 THEN excluded.verified_at ELSE verified_at END`
            ).bind(user.id, email, now).run();
          }
        } else {
          const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
          const displayName = (typeof userInfo.name === 'string' && userInfo.name.trim()) ? userInfo.name.trim().slice(0, 80) : email.split('@')[0];
          const randomPwdHash = `oauth_google_${crypto.randomUUID()}`;
          const createdAtIso = new Date(now).toISOString();
          const grantId = crypto.randomUUID();
          const gAttrStr = (key: string, max = 512) => typeof googleAttr[key] === 'string' ? googleAttr[key].slice(0, max) : '';

          await env.DB.batch([
            env.DB.prepare(
              `INSERT INTO users (id, email, password_hash, name, plan, credits_balance, credits_total, api_calls_count, status, created_at)
               VALUES (?, ?, ?, ?, 'free', 0, 0, 0, 'active', ?)`
            ).bind(userId, email, randomPwdHash, displayName, createdAtIso),
            env.DB.prepare(
              `INSERT INTO email_verifications (user_id, email, source, eligible, verified_at, grant_id, credits_granted)
               SELECT ?, ?, ?, 1, ?, ?, CASE
                 WHEN ? = 1 AND ? > 0
                 AND COALESCE((SELECT CASE WHEN expires_at <= ? THEN 0 ELSE used END FROM risk_counters WHERE key = 'trial-google-source:' || ?), 0) < 3
                 AND COALESCE((SELECT CASE WHEN expires_at <= ? THEN 0 ELSE used END FROM risk_counters WHERE key = 'trial-global'), 0) + ? <= 100
                 THEN ? ELSE 0 END`
            ).bind(userId, email, source, now, grantId, trialEnabled ? 1 : 0, credits, now, source, now, credits, credits),
            env.DB.prepare(
              `UPDATE users SET credits_balance = credits_balance + (SELECT credits_granted FROM email_verifications WHERE grant_id = ?),
               credits_total = credits_total + (SELECT credits_granted FROM email_verifications WHERE grant_id = ?)
               WHERE id = ?`
            ).bind(grantId, grantId, userId),
            env.DB.prepare(
              `INSERT INTO risk_counters (key, used, expires_at)
               SELECT 'trial-google-source:' || source, 1, ? FROM email_verifications WHERE grant_id = ? AND credits_granted > 0
               ON CONFLICT(key) DO UPDATE SET used = CASE WHEN expires_at <= ? THEN 1 ELSE used + 1 END, expires_at = excluded.expires_at`
            ).bind(dayEnd, grantId, now),
            env.DB.prepare(
              `INSERT INTO risk_counters (key, used, expires_at)
               SELECT 'trial-global', credits_granted, ? FROM email_verifications WHERE grant_id = ? AND credits_granted > 0
               ON CONFLICT(key) DO UPDATE SET used = CASE WHEN expires_at <= ? THEN excluded.used ELSE used + excluded.used END,
               expires_at = excluded.expires_at`
            ).bind(dayEnd, grantId, now),
            consentStatement(env.DB, { userId, email, optedIn: googleMarketingOptIn, now }),
            env.DB.prepare(`INSERT OR IGNORE INTO user_attribution
              (user_id, first_landing, first_referrer, utm_source, utm_medium, utm_campaign, utm_term, utm_content, click_id, ga_client_id, last_landing, last_referrer, first_seen_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
              .bind(
                userId,
                gAttrStr('firstLanding') || '/',
                gAttrStr('firstReferrer'),
                gAttrStr('utmSource', 128),
                gAttrStr('utmMedium', 128),
                gAttrStr('utmCampaign', 128),
                gAttrStr('utmTerm', 128),
                gAttrStr('utmContent', 128),
                gAttrStr('clickId', 256),
                gAttrStr('gaClientId', 128),
                gAttrStr('lastLanding') || gAttrStr('firstLanding') || '/',
                gAttrStr('lastReferrer'),
                gAttrStr('firstSeenAt', 64) || createdAtIso,
                createdAtIso,
              ),
          ]);
          if (cookieRef) {
            try {
              const recorded = await recordReferral(env.DB, { inviteeId: userId, referralCode: cookieRef, now });
              if (recorded) await claimReferralReward(env.DB, { inviteeId: userId, source, now });
            } catch { /* Referral reward must never block Google sign-in. */ }
          }
          if (googleMarketingOptIn) {
            const welcome = sendWelcomeEmail({ db: env.DB, env, userId });
            if (typeof context.waitUntil === 'function') context.waitUntil(welcome.catch(() => {}));
            else void welcome.catch(() => {});
          }
          user = { id: userId };
        }

        const sessionToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
        const expiresAt = now + 7 * 86400000;
        await env.DB.prepare('INSERT INTO user_sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
          .bind(sessionToken, user.id, expiresAt)
          .run();

        const redirectHeaders = new Headers({
          Location: `${origin}/#google-auth=${encodeURIComponent(sessionToken)}`,
        });
        redirectHeaders.append('Set-Cookie', clearCookie);
        const clearSecure = origin.startsWith('https://') ? '; Secure' : '';
        redirectHeaders.append('Set-Cookie', `panorama_oauth_ref=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${clearSecure}`);
        redirectHeaders.append('Set-Cookie', `panorama_oauth_attr=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${clearSecure}`);
        redirectHeaders.append('Set-Cookie', `panorama_oauth_mkt=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${clearSecure}`);
        return new Response(null, { status: 302, headers: redirectHeaders });
      } catch {
        return failRedirect('oauth_failed');
      }
    }
    if (pathname === '/api/user/guest' && request.method === 'POST') {
      return jsonResponse({ success: false, code: 'REGISTRATION_REQUIRED', error: 'Register and verify your email to receive starter credits.' }, 403);
    }
    if (pathname === '/api/marketing/unsubscribe') {
      if (!env.DB) return jsonResponse({ error: 'Database unavailable' }, 503);
      return handleUnsubscribe({ request, db: env.DB, env });
    }
    if (pathname === '/api/marketing/cron' && request.method === 'POST') {
      const expected = env.MARKETING_CRON_SECRET || '';
      const provided = request.headers.get('X-Marketing-Cron-Secret') || '';
      let mismatch = expected.length === 0 || expected.length !== provided.length ? 1 : 0;
      const len = Math.min(expected.length, provided.length);
      for (let i = 0; i < len; i += 1) {
        mismatch |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
      }
      if (mismatch !== 0) return jsonResponse({ error: 'Unauthorized' }, 403);
      if (!env.DB) return jsonResponse({ error: 'Database unavailable' }, 503);
      const [abandoned, reminders, lifecycle, storageMaintenance] = await Promise.allSettled([
        sendAbandonedCheckoutBatch({ db: env.DB, env }),
        sendReminderBatch({ db: env.DB, env }),
        sendLifecycleBatch({ db: env.DB, env }),
        runWorkStorageMaintenance({ db: env.DB, storage: env.PANORAMA_SHARES, r2: env.PANORAMA_WORKS_R2 }),
      ]);
      const format = (r: PromiseSettledResult<unknown>) =>
        r.status === 'fulfilled' ? r.value : { error: r.reason instanceof Error ? r.reason.message : 'failed' };
      return jsonResponse({
        success: true,
        abandoned: format(abandoned),
        reminders: format(reminders),
        lifecycle: format(lifecycle),
        storageMaintenance: format(storageMaintenance),
      });
    }
    if (pathname === '/api/user/verify-email' || pathname === '/api/user/send-verification') {
      if (!env.DB) return jsonResponse({ error: 'Database unavailable' }, 503);
      const db = env.DB;
      const response = await handleEmailVerification({ request, env, ledger: createD1VerificationLedger(db), source: await sourceKey(request),
        freeCredits: () => freeCredits(db),
        authenticate: async () => {
          const session = await db.prepare('SELECT user_id FROM user_sessions WHERE token = ? AND expires_at > ?')
            .bind(token, Date.now()).first<{ user_id: string }>();
          return session ? db.prepare('SELECT * FROM users WHERE id = ?').bind(session.user_id).first() : null;
        },
      });
      if (pathname === '/api/user/verify-email' && response.ok) {
        const result = await response.clone().json().catch(() => null) as { success?: boolean; userId?: string; creditsGranted?: number } | null;
        if (result?.success && result.userId) {
          if ((result.creditsGranted ?? 0) > 0) {
            const welcome = sendWelcomeEmail({ db, env, userId: result.userId });
            if (typeof context.waitUntil === 'function') context.waitUntil(welcome);
            else void welcome.catch(() => {});
          }
          try {
            const referral = await claimReferralReward(db, { inviteeId: result.userId, source: await sourceKey(request) });
            if (referral.rewarded) {
              return jsonResponse({ ...result, referralBonus: referral.credits });
            }
          } catch { /* Referral bonus failure must not break verification. */ }
        }
      }
      return response;
    }

    async function userHasPurchased(user: { id?: string; plan?: string }): Promise<boolean> {
      if (user.plan && user.plan !== 'free') return true;
      if (!user.id || !env.DB) return false;
      try {
        const paidOrder = await env.DB.prepare(
          "SELECT 1 AS ok FROM orders WHERE user_id = ? AND status IN ('paid', 'fulfilled', 'completed') LIMIT 1"
        )
          .bind(user.id)
          .first<{ ok: number }>();
        if (paidOrder) return true;
        const paidInvoice = await env.DB.prepare(
          "SELECT 1 AS ok FROM invoices WHERE user_id = ? AND status = 'paid' LIMIT 1"
        )
          .bind(user.id)
          .first<{ ok: number }>();
        return Boolean(paidInvoice);
      } catch {
        return false;
      }
    }

    // 2. User Authentication (Register / Login with Password Protection)
    if (pathname === '/api/user/auth' && request.method === 'POST') {
      const body = (await readJsonLimited(request, 16384)) as {
        email?: string;
        name?: string;
        password?: string;
        mode?: 'login' | 'register';
        turnstileToken?: string;
        birthDate?: string;
        confirmAdult?: boolean;
        marketingOptIn?: boolean;
        attribution?: Record<string, unknown>;
      };
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResponse({ success: false, error: 'Invalid JSON request.' }, 400);
      }
      const { email, name, password, mode } = body;
      if (password !== undefined && typeof password !== 'string') return jsonResponse({ success: false, error: 'Password must be a string' }, 400);
      if (mode !== undefined && mode !== 'login' && mode !== 'register') return jsonResponse({ success: false, error: 'Invalid authentication mode' }, 400);
      if (body.marketingOptIn !== undefined && typeof body.marketingOptIn !== 'boolean') return jsonResponse({ success: false, error: 'Marketing consent must be a boolean' }, 400);
      if (mode === 'register' && body.confirmAdult !== true) {
        const error = registrationAgeError(body.birthDate);
        if (error) return jsonResponse({ success: false, error }, error === AGE_SCREEN_DENIED ? 403 : 400);
      }
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return jsonResponse({ success: false, error: 'Valid email address is required' }, 400);
      }

      if (!env.DB) {
        return jsonResponse({ success: false, error: 'Database service unavailable' }, 503);
      }

      const authSource = await sourceKey(request);
      if (!await consumeLimit(env.DB, 'auth-global', 2000, 86400000) || !await consumeLimit(env.DB, 'auth-source:'+authSource, 30, 600000)) return jsonResponse({ error: 'Sign-in safety limit reached. Please retry later.' }, 429);
      const authIp = clientIp(request);
      const authFailKey = `authfail:${authIp}`;
      if (rateLimitExceeded(authFailKey, 10, 600000)) {
        return jsonResponse({ success: false, error: 'Too many failed sign-in attempts. Try again later.' }, 429);
      }

      let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?')
        .bind(email.toLowerCase())
        .first<{
          id: string;
          email: string;
          name: string;
          plan: string;
          credits_balance: number;
          credits_total: number;
          api_calls_count: number;
          status: string;
          password_hash?: string;
        }>();

      if (!user && mode === 'login') {
        recordRateHit(authFailKey);
        return jsonResponse({ success: false, error: 'Email or password is incorrect.' }, 401);
      }
      if (user && mode === 'register') return jsonResponse({ success: false, error: 'An account already exists for this email. Sign in instead.' }, 409);
      let verificationSent: boolean | undefined;
      if (user?.id.startsWith('usr_guest')) return jsonResponse({ error: 'Register a new account with your own email address.' }, 403);
      if (user) {
        // Existing user: strictly verify password if set; prevent unauthorized account claim if unset
        if (user.password_hash) {
          if (!password) {
            recordRateHit(authFailKey);
            return jsonResponse({ success: false, error: 'Enter your account password.' }, 401);
          }
          const valid = await verifyHashedPassword(password, user.password_hash);
          if (!valid) {
            recordRateHit(authFailKey);
            return jsonResponse({ success: false, error: 'Email or password is incorrect.' }, 401);
          }
          if (isLegacyPasswordHash(user.password_hash)) {
            // Opportunistic upgrade of pre-PBKDF2 hashes after a verified login.
            const upgraded = await hashPasswordWithSalt(password);
            await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(upgraded, user.id).run();
          }
          if (user.status !== 'active') {
            return jsonResponse({ success: false, error: 'This account is suspended.' }, 403);
          }
        } else {
          // Pre-created managed accounts without password cannot be claimed without explicit admin initialization
          recordRateHit(authFailKey);
          return jsonResponse({
            success: false,
            error: 'This managed account has no password yet. Contact your administrator.',
          }, 403);
        }
      } else {
        // Registration starts at zero; only email verification can grant starter credits.
        if (body.confirmAdult !== true) {
          const ageError = registrationAgeError(body.birthDate);
          if (ageError) return jsonResponse({ success: false, error: ageError }, ageError === AGE_SCREEN_DENIED ? 403 : 400);
        }
        if (rateLimitExceeded(`register:${authIp}`, 5, 3600000)) {
          return jsonResponse({ success: false, error: 'Too many new accounts from this address. Try again later.' }, 429);
        }
        if (typeof password !== 'string' || password.length < 6 || password.length > 1024) {
          return jsonResponse({ success: false, error: 'New accounts require a password between 6 and 1024 characters.' }, 400);
        }
        try { await checkVerificationChallenge(env, body.turnstileToken, 'register'); }
        catch (error: any) { return jsonResponse({ success: false, error: error.message }, error.status || 503); }
        const userId = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const displayName = typeof name === 'string' && name.trim() ? name.trim() : email.split('@')[0];
        const now = new Date().toISOString();
        const pwdHash = await hashPasswordWithSalt(password);
        const source = await sourceKey(request);
        if (!await consumeLimit(env.DB, 'register-create-global', 100, 86400000)
          || !await consumeLimit(env.DB, 'register-create:'+source, 5, 86400000)) {
          return jsonResponse({ success: false, error: 'Account creation safety limit reached. Try again later.' }, 429);
        }
        const credits = 0;

        const attr = body.attribution && typeof body.attribution === 'object' ? body.attribution : {};
        const attrStr = (key: string, max = 512) => typeof attr[key] === 'string' ? attr[key].slice(0, max) : '';

        await env.DB.batch([
          env.DB.prepare(`INSERT INTO users (id, email, name, plan, credits_balance, credits_total, api_calls_count, status, password_hash, created_at)
            VALUES (?, ?, ?, 'free', ?, ?, 0, 'active', ?, ?)`)
            .bind(userId, email.toLowerCase(), displayName, credits, credits, pwdHash, now),
          env.DB.prepare('INSERT INTO email_verifications (user_id,email,source,eligible) VALUES (?,?,?,1)')
            .bind(userId, email.toLowerCase(), source),
          consentStatement(env.DB, { userId, email: email.toLowerCase(), optedIn: body.marketingOptIn === true, now: Date.now() }),
          env.DB.prepare(`INSERT OR IGNORE INTO user_attribution
            (user_id, first_landing, first_referrer, utm_source, utm_medium, utm_campaign, utm_term, utm_content, click_id, ga_client_id, last_landing, last_referrer, first_seen_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .bind(
              userId,
              attrStr('firstLanding'),
              attrStr('firstReferrer'),
              attrStr('utmSource', 128),
              attrStr('utmMedium', 128),
              attrStr('utmCampaign', 128),
              attrStr('utmTerm', 128),
              attrStr('utmContent', 128),
              attrStr('clickId', 256),
              attrStr('gaClientId', 128),
              attrStr('lastLanding'),
              attrStr('lastReferrer'),
              attrStr('firstSeenAt', 64),
              now,
            ),
        ]);
        recordRateHit(`register:${authIp}`);
        const regRefCode = normalizeReferralCode(typeof body.referralCode === 'string' ? body.referralCode : attrStr('referralCode', 64));
        if (regRefCode) {
          try { await recordReferral(env.DB, { inviteeId: userId, referralCode: regRefCode }); } catch { /* Non-blocking. */ }
        }

        user = {
          id: userId,
          email: email.toLowerCase(),
          name: displayName,
          plan: 'free',
          credits_balance: credits,
          credits_total: credits,
          api_calls_count: 0,
          status: 'active',
        };
        try {
          await sendVerificationEmail({ ledger: createD1VerificationLedger(env.DB), user, source, env });
          verificationSent = true;
        } catch { verificationSent = false; }
      }

      clearRateBucket(authFailKey);
      const sessionToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
      const expiresAt = Date.now() + 7 * 86400000;
      await env.DB.prepare('INSERT INTO user_sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
        .bind(sessionToken, user.id, expiresAt)
        .run();

      return jsonResponse({
        success: true,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          plan: user.plan,
          creditsBalance: user.credits_balance,
          creditsTotal: user.credits_total,
          apiCallsCount: user.api_calls_count,
          status: user.status,
          emailVerified: Boolean((await createD1VerificationLedger(env.DB).state(user.id))?.verified_at),
          hasPurchased: await userHasPurchased(user),
        },
        token: sessionToken,
        ...(verificationSent === undefined ? {} : { verificationSent }),
      });
    }

    // 3. User Me Profile
    if (pathname === '/api/user/me' && request.method === 'GET') {
      if (!env.DB) return jsonResponse({ success: false, error: 'Database unavailable' }, 503);
      if (!token) return jsonResponse({ success: false, error: 'Unauthorized' }, 401);

      const session = await env.DB.prepare('SELECT user_id FROM user_sessions WHERE token = ? AND expires_at > ?')
        .bind(token, Date.now())
        .first<{ user_id: string }>();

      if (!session) return jsonResponse({ success: false, error: 'Invalid or expired session' }, 401);

      await createD1PayPalLedger(env.DB).syncAccess(session.user_id);

      const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?')
        .bind(session.user_id)
        .first<{
          id: string;
          email: string;
          name: string;
          plan: string;
          credits_balance: number;
          credits_total: number;
          api_calls_count: number;
          status: string;
        }>();

      if (!user) return jsonResponse({ success: false, error: 'User not found' }, 404);
      if (user.id.startsWith('usr_guest')) return jsonResponse({ error: 'Register and verify your email to continue.' }, 401);

      const referralStats = await getReferralSummary(env.DB, user.id).catch(() => null);
      return jsonResponse({
        success: true,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          plan: user.plan,
          creditsBalance: user.credits_balance,
          creditsTotal: user.credits_total,
          apiCallsCount: user.api_calls_count,
          status: user.status,
          emailVerified: Boolean((await createD1VerificationLedger(env.DB).state(user.id))?.verified_at),
          hasPurchased: await userHasPurchased(user),
          referralCode: referralStats?.code || '',
          referralStats: referralStats || undefined,
        },
      });
    }

    // 4. Server-Authoritative User Credit Deduction
    if (pathname === '/api/user/deduct-credits' && request.method === 'POST') {
      if (!env.DB) return jsonResponse({ success: false, error: 'Database unavailable' }, 503);
      if (!token) return jsonResponse({ success: false, error: 'Unauthorized' }, 401);

      const session = await env.DB.prepare('SELECT user_id FROM user_sessions WHERE token = ? AND expires_at > ?')
        .bind(token, Date.now())
        .first<{ user_id: string }>();

      if (!session) return jsonResponse({ success: false, error: 'Invalid or expired session' }, 401);

      const body = (await request.json().catch(() => ({}))) as { credits?: number };
      const credits = typeof body.credits === 'number' ? Math.floor(body.credits) : 0;
      if (credits <= 0) {
        return jsonResponse({ success: false, error: 'Invalid credits amount' }, 400);
      }

      const res = await env.DB.prepare(`
        UPDATE users
        SET credits_balance = credits_balance - ?, api_calls_count = api_calls_count + 1
        WHERE id = ? AND status = 'active' AND credits_balance >= ?
      `).bind(credits, session.user_id, credits).run();

      if (!res.meta.changes || res.meta.changes === 0) {
        return jsonResponse({ success: false, error: 'Insufficient credits or account unavailable. Generation cannot continue.' }, 400);
      }

      const updated = await env.DB.prepare('SELECT credits_balance FROM users WHERE id = ?')
        .bind(session.user_id)
        .first<{ credits_balance: number }>();

      return jsonResponse({
        success: true,
        remaining: updated?.credits_balance ?? 0,
      });
    }

    // 5. Admin Login with dual username and password credentials
    if (pathname === '/api/admin/login' && request.method === 'POST') {
      if (env.DB && !await consumeLimit(env.DB, 'admin-auth:'+await sourceKey(request), 10, 60000)) return jsonResponse({ error: 'Too many login attempts' }, 429);
      const adminIp = clientIp(request);
      const adminFailKey = `adminlogin:${adminIp}`;
      if (rateLimitExceeded(adminFailKey, 5, 60000)) {
        return jsonResponse({ error: 'Too many login attempts' }, 429);
      }

      const body = (await request.json().catch(() => ({}))) as { username?: string; password?: string };
      let expectedUser = (env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
      let expectedPass = (env.ADMIN_PASSWORD || '').trim();
      let storedPlainPass = false;

      // Check if custom credentials are saved in D1 admin_config
      if (env.DB) {
        const storedUser = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
          .bind('admin_username')
          .first<{ value: string }>();
        const storedPass = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
          .bind('admin_password')
          .first<{ value: string }>();

        if (storedUser?.value) expectedUser = storedUser.value.trim().toLowerCase();
        if (storedPass?.value) {
          expectedPass = storedPass.value.trim();
          // Values written before the hashing upgrade are still plaintext in the database.
          storedPlainPass = !expectedPass.startsWith('pbkdf2:') && !expectedPass.startsWith('sha256:');
        }
      }

      if (!expectedPass) return jsonResponse({ error: 'Administrator credentials are not configured' }, 503);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResponse({ error: 'Invalid JSON request.' }, 400);
      }

      const inputUser = (typeof body.username === 'string' ? body.username : '').trim().toLowerCase();
      const inputPass = (typeof body.password === 'string' ? body.password : '').trim();

      let passOk = false;
      if (expectedPass.startsWith('pbkdf2:') || expectedPass.startsWith('sha256:')) {
        passOk = await verifyHashedPassword(inputPass, expectedPass);
      } else {
        passOk = timingSafeEqualBytes(new TextEncoder().encode(inputPass), new TextEncoder().encode(expectedPass));
        // Upgrade a plaintext database value to a PBKDF2 hash after a verified login.
        if (passOk && storedPlainPass && env.DB) {
          const upgraded = await hashPasswordWithSalt(inputPass);
          await env.DB.prepare(`INSERT INTO admin_config (key, value) VALUES ('admin_password', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(upgraded).run();
        }
      }

      if (inputUser !== expectedUser || !passOk) {
        recordRateHit(adminFailKey);
        return jsonResponse({ error: '管理员账号或密码错误，请核对凭证。' }, 401);
      }
      clearRateBucket(adminFailKey);

      const adminToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
      const expiresAt = Date.now() + 3600000;
      if (env.DB) {
        await env.DB.prepare('INSERT INTO admin_sessions (token, expires_at) VALUES (?, ?)')
          .bind(adminToken, expiresAt)
          .run();
      }

      return jsonResponse({ success: true, token: adminToken });
    }

    // 6. Admin Protected Endpoints
    if (pathname.startsWith('/api/admin/')) {
      if (!env.DB) return jsonResponse({ error: 'Database unavailable' }, 503);

      const session = await env.DB.prepare('SELECT token FROM admin_sessions WHERE token = ? AND expires_at > ?')
        .bind(token, Date.now())
        .first();

      if (!session) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }

      const safeAll = async <T = any>(sql: string, ...binds: unknown[]): Promise<T[]> => {
        try {
          const res = await env.DB.prepare(sql).bind(...binds).all();
          return (res.results || []) as T[];
        } catch {
          return [];
        }
      };

      const safeFirst = async <T = any>(sql: string, ...binds: unknown[]): Promise<T | null> => {
        try {
          return (await env.DB.prepare(sql).bind(...binds).first()) as T | null;
        } catch {
          return null;
        }
      };

      const formatAdminUserSummary = (u: any, extras: {
        worksCount?: number;
        sharesCount?: number;
        emailVerified?: boolean;
        firstLanding?: string;
        utmSource?: string;
        lastActivityAt?: number | null;
      } = {}) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        plan: u.plan,
        creditsBalance: u.credits_balance,
        creditsTotal: u.credits_total,
        apiCallsCount: u.api_calls_count,
        actualCostUsd: Number(u.actual_cost_usd || 0),
        status: u.status,
        createdAt: u.created_at,
        ...extras,
      });

      if (pathname === '/api/admin/risk' && request.method === 'GET') {
        await env.DB.prepare(workSchema).run(); await ensureByteAccounting(env.DB, 'panorama_works', 67108864);
        await env.DB.prepare(shareSchema).run(); await ensureByteAccounting(env.DB, 'panorama_shares', 20971520);
        const works = await env.DB.prepare('SELECT COALESCE(SUM(stored_bytes),0) AS bytes FROM panorama_works').first();
        const shares = await env.DB.prepare('SELECT COALESCE(SUM(stored_bytes),0) AS bytes FROM panorama_shares').first();
        const counters = await env.DB.prepare("SELECT key,used,expires_at FROM risk_counters WHERE key IN ('trial-global','generation-all','generation-free','generation-attempts','generation-free-attempts','share-read-global','original-read-global') AND expires_at > ?").bind(Date.now()).all();
        const leases = await env.DB.prepare('SELECT COUNT(*) AS count FROM generation_leases WHERE expires_at > ?').bind(Date.now()).first();
        const worksLimit = env.PANORAMA_WORKS_R2 ? R2_WORK_STORAGE_LIMIT : WORK_STORAGE_LIMIT;
        return jsonResponse({ works: { ...works, limit: worksLimit, backend: env.PANORAMA_WORKS_R2 ? 'r2' : 'kv' }, shares: { ...shares, limit: SHARE_STORAGE_LIMIT }, counters: counters.results, leases,
          limits: { totalDailyCredits: env.MAX_DAILY_GENERATION_CREDITS ?? '1000', freeDailyCredits: env.MAX_DAILY_FREE_CREDITS ?? '100', concurrent: env.MAX_CONCURRENT_GENERATIONS ?? '4', enabled: env.GENERATION_ENABLED !== 'false', trialEnabled: env.FREE_TRIAL_ENABLED !== 'false' } });
      }

      if (pathname === '/api/admin/logout' && request.method === 'POST') {
        await env.DB.prepare('DELETE FROM admin_sessions WHERE token = ?').bind(token).run();
        return jsonResponse({ success: true });
      }

      if (pathname === '/api/admin/paypal/reconcile' && request.method === 'POST') {
        if (!paypalConfigured(env)) return jsonResponse({ success: false, error: 'PayPal is not configured.' }, 503);
        const body = (await request.json().catch(() => ({}))) as { paypalId?: string; userId?: string };
        const ledger = createD1PayPalLedger(env.DB);
        const api = createPayPalApi(env);
        const rows = body.paypalId
          ? await env.DB.prepare('SELECT id FROM paypal_subscriptions WHERE paypal_id = ?').bind(body.paypalId).all<{ id: string }>()
          : body.userId
            ? await env.DB.prepare('SELECT id FROM paypal_subscriptions WHERE user_id = ?').bind(body.userId).all<{ id: string }>()
            : await env.DB.prepare("SELECT id FROM paypal_subscriptions WHERE paypal_id IS NOT NULL AND status IN ('ACTIVE', 'SUSPENDED', 'APPROVED')").all<{ id: string }>();
        const results = [];
        for (const r of rows.results || []) {
          const local = await ledger.find(r.id);
          if (!local?.paypalId) continue;
          const remote = await api(`/v1/billing/subscriptions/${local.paypalId}`);
          await ledger.updateRemote(local.id, remote);
          const rec = await reconcilePayPalSubscription({ api, ledger, local, remote });
          const after = await ledger.find(local.id);
          results.push({ id: local.id, paypalId: local.paypalId, userId: local.userId, remoteStatus: remote.status, paidThroughBefore: local.paidThrough, paidThroughAfter: after?.paidThrough, ...rec });
        }
        return jsonResponse({ success: true, results });
      }

      if (pathname === '/api/admin/marketing/reminders' && request.method === 'POST') {
        const result = await sendReminderBatch({ db: env.DB, env });
        return jsonResponse({ success: true, ...result });
      }

      if (pathname === '/api/admin/marketing/lifecycle' && request.method === 'POST') {
        const result = await sendLifecycleBatch({ db: env.DB, env });
        return jsonResponse({ success: true, ...result });
      }

      if (pathname === '/api/admin/marketing/abandoned-checkout' && request.method === 'POST') {
        const result = await sendAbandonedCheckoutBatch({ db: env.DB, env });
        return jsonResponse({ success: true, ...result });
      }

      if (pathname === '/api/admin/marketing/stats' && request.method === 'GET') {
        const totalOptedIn = await env.DB.prepare('SELECT COUNT(*) AS count FROM marketing_consent WHERE opted_in = 1').first();
        const totalUnsubscribed = await env.DB.prepare('SELECT COUNT(*) AS count FROM marketing_consent WHERE unsubscribed_at IS NOT NULL').first();
        const totalClaimed = await env.DB.prepare('SELECT COUNT(*) AS count FROM marketing_consent WHERE reminder_claimed_at IS NOT NULL').first();
        const totalLifecycle = await env.DB.prepare("SELECT COUNT(*) AS count FROM marketing_sends WHERE kind = 'credits-empty'").first();
        const totalAbandoned = await env.DB.prepare("SELECT COUNT(*) AS count FROM marketing_sends WHERE kind = 'checkout-abandoned'").first();
        return jsonResponse({
          optedIn: (totalOptedIn as any)?.count || 0,
          unsubscribed: (totalUnsubscribed as any)?.count || 0,
          remindersSent: (totalClaimed as any)?.count || 0,
          lifecycleSent: (totalLifecycle as any)?.count || 0,
          abandonedCheckoutSent: (totalAbandoned as any)?.count || 0,
        });
      }

      // Fetch Store (Users, Subscriptions, Invoices)
      if (pathname === '/api/admin/store' && request.method === 'GET') {
        const usersResult = await env.DB.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 500').all();
        const subsResult = await env.DB.prepare('SELECT * FROM subscriptions ORDER BY created_at DESC LIMIT 200').all();
        const paypalResult = await env.DB.prepare('SELECT p.*, u.email AS user_email, u.name AS user_name FROM paypal_subscriptions p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC').all();
        const invsResult = await env.DB.prepare('SELECT i.*, u.email AS user_email FROM invoices i LEFT JOIN users u ON u.id = i.user_id ORDER BY i.created_at DESC LIMIT 200').all();
        const ordersRows = await safeAll('SELECT o.*, u.email AS user_email, u.name AS user_name FROM orders o LEFT JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC LIMIT 200');

        const [worksCounts, sharesCounts, verificationRows, attributionRows, consentRows] = await Promise.all([
          safeAll<{ owner_id: string; cnt: number }>('SELECT owner_id, COUNT(*) AS cnt FROM panorama_works WHERE ready = 1 AND deleted_at IS NULL GROUP BY owner_id'),
          safeAll<{ owner_id: string; cnt: number }>('SELECT owner_id, COUNT(*) AS cnt FROM panorama_shares WHERE ready = 1 AND revoked_at IS NULL GROUP BY owner_id'),
          safeAll<{ user_id: string; verified_at: number }>('SELECT user_id, verified_at FROM email_verifications'),
          safeAll<{ user_id: string; first_landing: string; utm_source: string }>('SELECT user_id, first_landing, utm_source FROM user_attribution'),
          safeAll<{ user_id: string; activity_at: number }>('SELECT user_id, activity_at FROM marketing_consent'),
        ]);

        const worksMap = new Map(worksCounts.map((r) => [r.owner_id, Number(r.cnt || 0)]));
        const sharesMap = new Map(sharesCounts.map((r) => [r.owner_id, Number(r.cnt || 0)]));
        const verifiedMap = new Map(verificationRows.map((r) => [r.user_id, Number(r.verified_at || 0) > 0]));
        const attrMap = new Map(attributionRows.map((r) => [r.user_id, r]));
        const activityMap = new Map(consentRows.map((r) => [r.user_id, r.activity_at || null]));

        const formattedUsers = (usersResult.results || []).map((u: any) => {
          const attr = attrMap.get(u.id);
          return formatAdminUserSummary(u, {
            worksCount: worksMap.get(u.id) || 0,
            sharesCount: sharesMap.get(u.id) || 0,
            emailVerified: verifiedMap.get(u.id) || false,
            firstLanding: attr?.first_landing || '',
            utmSource: attr?.utm_source || '',
            lastActivityAt: activityMap.get(u.id) ?? null,
          });
        });

        return jsonResponse({
          users: formattedUsers,
          ...formatAdminBilling({ users: usersResult.results || [], subscriptions: subsResult.results || [],
            paypalSubscriptions: paypalResult.results || [], invoices: invsResult.results || [], orders: ordersRows }),
        });
      }

      if (pathname === '/api/admin/users/detail' && request.method === 'GET') {
        const userId = (url.searchParams.get('userId') || '').trim();
        if (!userId) return jsonResponse({ success: false, error: 'Missing userId' }, 400);

        const targetUser = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
        if (!targetUser) return jsonResponse({ success: false, error: 'User not found' }, 404);

        const [attribution, verification, marketingConsent, marketingSends, orders, invoices, works, shares, reviews] = await Promise.all([
          safeFirst('SELECT * FROM user_attribution WHERE user_id = ?', userId),
          safeFirst('SELECT user_id, email, source, eligible, verified_at, credits_granted, grant_id, last_sent_at FROM email_verifications WHERE user_id = ?', userId),
          safeFirst('SELECT user_id, email, opted_in, consented_at, activity_at, unsubscribed_at, reminder_claimed_at FROM marketing_consent WHERE user_id = ?', userId),
          safeAll('SELECT kind, sent_at FROM marketing_sends WHERE user_id = ? ORDER BY sent_at DESC LIMIT 30', userId),
          safeAll('SELECT checkout_session_id, user_id, status, plan, billing_cycle, currency, amount_cents, credits, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', userId),
          safeAll('SELECT id, user_id, amount, currency, status, checkout_session_id, created_at FROM invoices WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', userId),
          safeAll('SELECT id, owner_id, prompt, model, resolution, width, height, mime, parts, created_at, ready, thumbnail, deleted_at FROM panorama_works WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50', userId),
          safeAll('SELECT id, owner_id, title, width, height, size, allow_download, listed, created_at, revoked_at, ready, thumbnail FROM panorama_shares WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50', userId),
          safeAll('SELECT id, owner_id, endpoint_id, prompt, status, cost, issues, explanation, review_model, refunded, created_at, completed_at FROM panorama_quality_reviews WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50', userId),
        ]);

        return jsonResponse({
          success: true,
          user: formatAdminUserSummary(targetUser, {
            worksCount: works.filter((w: any) => Number(w.ready) === 1 && !w.deleted_at).length,
            sharesCount: shares.filter((s: any) => Number(s.ready) === 1 && !s.revoked_at).length,
            emailVerified: Number(verification?.verified_at || 0) > 0,
            firstLanding: attribution?.first_landing || '',
            utmSource: attribution?.utm_source || '',
            lastActivityAt: marketingConsent?.activity_at ?? null,
          }),
          attribution,
          verification,
          marketing: {
            consent: marketingConsent,
            sends: marketingSends,
          },
          orders,
          invoices,
          works,
          shares,
          reviews,
        });
      }

      if (pathname === '/api/admin/works' && request.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const userId = (url.searchParams.get('userId') || '').trim();
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 40));
        const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);

        const workClauses: string[] = [];
        const workBinds: unknown[] = [];
        if (userId) {
          workClauses.push('w.owner_id = ?');
          workBinds.push(userId);
        }
        if (q) {
          const like = `%${q}%`;
          workClauses.push("(LOWER(COALESCE(u.email, '')) LIKE ? OR LOWER(COALESCE(u.name, '')) LIKE ? OR LOWER(COALESCE(w.prompt, '')) LIKE ? OR LOWER(COALESCE(w.model, '')) LIKE ?)");
          workBinds.push(like, like, like, like);
        }
        const workWhere = workClauses.length ? `WHERE ${workClauses.join(' AND ')}` : '';

        const shareClauses: string[] = [];
        const shareBinds: unknown[] = [];
        if (userId) {
          shareClauses.push('s.owner_id = ?');
          shareBinds.push(userId);
        }
        if (q) {
          const like = `%${q}%`;
          shareClauses.push("(LOWER(COALESCE(u.email, '')) LIKE ? OR LOWER(COALESCE(u.name, '')) LIKE ? OR LOWER(COALESCE(s.title, '')) LIKE ?)");
          shareBinds.push(like, like, like);
        }
        const shareWhere = shareClauses.length ? `WHERE ${shareClauses.join(' AND ')}` : '';

        const reviewClauses: string[] = [];
        const reviewBinds: unknown[] = [];
        if (userId) {
          reviewClauses.push('r.owner_id = ?');
          reviewBinds.push(userId);
        }
        if (q) {
          const like = `%${q}%`;
          reviewClauses.push("(LOWER(COALESCE(u.email, '')) LIKE ? OR LOWER(COALESCE(u.name, '')) LIKE ? OR LOWER(COALESCE(r.prompt, '')) LIKE ?)");
          reviewBinds.push(like, like, like);
        }
        const reviewWhere = reviewClauses.length ? `WHERE ${reviewClauses.join(' AND ')}` : '';

        const workStorage = await getWorkStorageStats({ db: env.DB, r2: env.PANORAMA_WORKS_R2 }).catch(() => null);
        const [countRow, works, shares, reviews, shareBytesRow, topOwners] = await Promise.all([
          safeFirst<{ total: number }>(
            `SELECT COUNT(*) AS total FROM panorama_works w LEFT JOIN users u ON u.id = w.owner_id ${workWhere}`,
            ...workBinds
          ),
          safeAll(
            `SELECT w.id, w.owner_id, u.email AS user_email, u.name AS user_name, w.prompt, w.model, w.resolution, w.width, w.height, w.mime, w.parts, w.created_at, w.ready, w.thumbnail, w.deleted_at, w.stored_bytes, w.storage_backend
             FROM panorama_works w LEFT JOIN users u ON u.id = w.owner_id ${workWhere}
             ORDER BY w.created_at DESC LIMIT ? OFFSET ?`,
            ...workBinds,
            limit,
            offset
          ),
          safeAll(
            `SELECT s.id, s.owner_id, u.email AS user_email, u.name AS user_name, s.title, s.width, s.height, s.size, s.allow_download, s.listed, s.created_at, s.revoked_at, s.ready, s.thumbnail
             FROM panorama_shares s LEFT JOIN users u ON u.id = s.owner_id ${shareWhere}
             ORDER BY s.created_at DESC LIMIT 40`,
            ...shareBinds
          ),
          safeAll(
            `SELECT r.id, r.owner_id, u.email AS user_email, u.name AS user_name, r.endpoint_id, r.prompt, r.status, r.cost, r.issues, r.explanation, r.review_model, r.refunded, r.created_at, r.completed_at
             FROM panorama_quality_reviews r LEFT JOIN users u ON u.id = r.owner_id ${reviewWhere}
             ORDER BY r.created_at DESC LIMIT 40`,
            ...reviewBinds
          ),
          safeFirst<{ bytes: number }>('SELECT COALESCE(SUM(stored_bytes), 0) AS bytes FROM panorama_shares'),
          safeAll<{ owner_id: string; user_email: string; plan: string; cnt: number; bytes: number }>(
            `SELECT w.owner_id, u.email AS user_email, u.plan, COUNT(*) AS cnt, COALESCE(SUM(w.stored_bytes), 0) AS bytes
             FROM panorama_works w LEFT JOIN users u ON u.id = w.owner_id
             WHERE w.stored_bytes > 0
             GROUP BY w.owner_id
             ORDER BY bytes DESC LIMIT 5`
          ),
        ]);

        const sharesUsedBytes = Number(shareBytesRow?.bytes || 0);
        return jsonResponse({
          success: true,
          totalWorks: Number(countRow?.total || 0),
          works,
          shares,
          reviews,
          storage: workStorage
            ? {
                ...workStorage,
                sharesUsedBytes,
                sharesLimitBytes: SHARE_STORAGE_LIMIT,
                sharesUsagePct: Math.min(100, Math.round((sharesUsedBytes / SHARE_STORAGE_LIMIT) * 1000) / 10),
                topOwners,
              }
            : null,
        });
      }

      if (pathname === '/api/admin/works/delete' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { id?: unknown };
        const id = typeof body?.id === 'string' ? body.id.trim() : '';
        const result = await adminDeleteWork({
          db: env.DB,
          storage: env.PANORAMA_SHARES,
          r2: env.PANORAMA_WORKS_R2,
          workId: id,
        });
        return jsonResponse(result, result.success ? 200 : (result.status || 400));
      }

      if (pathname === '/api/admin/works/cleanup' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { freeOlderThanDays?: unknown; maxDeletes?: unknown };
        const days = typeof body?.freeOlderThanDays === 'number' && Number.isFinite(body.freeOlderThanDays)
          ? Math.max(1, Math.min(365, Math.floor(body.freeOlderThanDays)))
          : 30;
        const maxDeletes = typeof body?.maxDeletes === 'number' && Number.isFinite(body.maxDeletes)
          ? Math.max(1, Math.min(100, Math.floor(body.maxDeletes)))
          : 40;
        const result = await runWorkStorageMaintenance({
          db: env.DB,
          storage: env.PANORAMA_SHARES,
          r2: env.PANORAMA_WORKS_R2,
          freeOlderThanDays: days,
          maxDeletes,
        });
        return jsonResponse({ success: true, ...result });
      }

      if (pathname === '/api/admin/works/image' && request.method === 'GET') {
        const id = (url.searchParams.get('id') || '').trim();
        if (!/^[a-f0-9]{32}$/.test(id)) {
          return jsonResponse({ error: 'Invalid work id' }, 400);
        }
        if (!env.PANORAMA_SHARES && !env.PANORAMA_WORKS_R2) {
          return jsonResponse({ error: 'Private cloud history is unavailable on this server.' }, 503);
        }
        await getWorkStorageStats({ db: env.DB, r2: env.PANORAMA_WORKS_R2 }).catch(() => null);
        const work = await safeFirst<{ id: string; mime: string; parts: number; ready: number; storage_backend?: string }>(
          'SELECT id, mime, parts, ready, storage_backend FROM panorama_works WHERE id = ? AND ready = 1',
          id
        );
        if (!work) {
          return jsonResponse({ error: 'Work not found' }, 404);
        }
        return readWorkOriginalStream({
          work,
          storage: env.PANORAMA_SHARES,
          r2: env.PANORAMA_WORKS_R2,
          extraHeaders: { 'Access-Control-Allow-Origin': '*' },
          missingKvStatus: 404,
        });
      }

      if (pathname === '/api/admin/works/thumbnail' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { id?: unknown; thumbnail?: unknown };
        const id = typeof body?.id === 'string' ? body.id.trim() : '';
        const thumbnail = typeof body?.thumbnail === 'string' ? body.thumbnail : '';
        const imageMatch = thumbnail.match(/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
        if (
          !/^[a-f0-9]{32}$/.test(id) ||
          !imageMatch ||
          imageMatch[1].length % 4 !== 0 ||
          thumbnail.length > 32 * 1024
        ) {
          return jsonResponse({ success: false, error: 'Invalid work thumbnail payload' }, 400);
        }
        const result = await env.DB.prepare(
          "UPDATE panorama_works SET thumbnail = ? WHERE id = ? AND ready = 1 AND (thumbnail IS NULL OR thumbnail = '')"
        )
          .bind(thumbnail, id)
          .run();
        return jsonResponse({
          success: true,
          id,
          updated: Boolean(result.meta?.changes),
        });
      }

      if (pathname === '/api/admin/shares/revoke' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { shareId?: unknown };
        const shareId = typeof body?.shareId === 'string' ? body.shareId.trim() : '';
        if (!shareId) {
          return jsonResponse({ success: false, error: 'Invalid shareId' }, 400);
        }
        const result = await env.DB.prepare(
          'UPDATE panorama_shares SET revoked_at = ?, listed = 0 WHERE id = ? AND revoked_at IS NULL'
        )
          .bind(Date.now(), shareId)
          .run();
        if (env.PANORAMA_SHARES) {
          try {
            await env.PANORAMA_SHARES.delete(`panorama:${shareId}`);
            await env.DB.prepare('UPDATE panorama_shares SET stored_bytes = 0 WHERE id = ? AND revoked_at IS NOT NULL')
              .bind(shareId)
              .run();
          } catch {
            // Keep stored_bytes reserved if KV delete failed.
          }
        }
        return jsonResponse({
          success: true,
          shareId,
          revoked: Boolean(result.meta?.changes),
        });
      }

      // D1 Write: Send Idempotent Transactional Service Notice (+ Optional Bonus Credits) to an Existing User
      if (pathname === '/api/admin/users/service-notice' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          userId?: unknown;
          subject?: unknown;
          text?: unknown;
          idempotencyKey?: unknown;
          bonusCredits?: unknown;
        };
        const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
        const subject = typeof body?.subject === 'string' ? body.subject.trim() : '';
        const text = typeof body?.text === 'string' ? body.text.trim() : '';
        const idempotencyKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
        const bonusCredits = typeof body?.bonusCredits === 'number' && Number.isSafeInteger(body.bonusCredits)
          ? body.bonusCredits
          : 0;

        if (!userId || !subject || subject.length > 200 || !text || text.length > 8000 || !/^[a-zA-Z0-9._:-]{6,120}$/.test(idempotencyKey)) {
          return jsonResponse({ success: false, error: 'Invalid service notice payload' }, 400);
        }
        if (bonusCredits < 0 || bonusCredits > 50) {
          return jsonResponse({ success: false, error: 'bonusCredits must be between 0 and 50' }, 400);
        }
        const fromEmail = (env.VERIFICATION_FROM_EMAIL || env.MARKETING_FROM_EMAIL || '').trim();
        if (!env.RESEND_API_KEY || !fromEmail) {
          return jsonResponse({ success: false, error: 'Email delivery service is not configured on this server.' }, 503);
        }
        const targetUser = await env.DB.prepare('SELECT id, email, name, status, credits_balance FROM users WHERE id = ?')
          .bind(userId)
          .first<{ id: string; email: string; name: string; status: string; credits_balance: number }>();
        if (!targetUser || !targetUser.email || targetUser.id.startsWith('usr_guest')) {
          return jsonResponse({ success: false, error: 'User not found' }, 404);
        }

        const eventId = `service-notice:${idempotencyKey}`;
        const claim = await env.DB.prepare(
          'INSERT OR IGNORE INTO processed_events (event_id, processed_at) VALUES (?, ?)'
        ).bind(eventId, new Date().toISOString()).run();
        if (!claim.meta?.changes) {
          return jsonResponse({
            success: true,
            alreadySent: true,
            userId: targetUser.id,
            email: targetUser.email,
            remainingCredits: targetUser.credits_balance,
          });
        }

        if (bonusCredits > 0) {
          await env.DB.prepare(
            'UPDATE users SET credits_balance = credits_balance + ?, credits_total = credits_total + ? WHERE id = ?'
          ).bind(bonusCredits, bonusCredits, targetUser.id).run();
        }

        try {
          const resendRes = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              'Content-Type': 'application/json',
              'Idempotency-Key': `service-notice/${idempotencyKey}`,
            },
            body: JSON.stringify({
              from: fromEmail,
              to: [targetUser.email],
              subject,
              text,
            }),
          });
          const resendBody = await resendRes.text();
          let resendJson: any = null;
          try { resendJson = JSON.parse(resendBody); } catch {}
          if (!resendRes.ok || !resendJson?.id) {
            if (resendRes.status >= 400 && resendRes.status < 500) {
              if (bonusCredits > 0) {
                await env.DB.prepare(
                  'UPDATE users SET credits_balance = MAX(0, credits_balance - ?), credits_total = MAX(0, credits_total - ?) WHERE id = ?'
                ).bind(bonusCredits, bonusCredits, targetUser.id).run();
              }
              await env.DB.prepare('DELETE FROM processed_events WHERE event_id = ?').bind(eventId).run();
            }
            return jsonResponse({
              success: false,
              error: `Resend HTTP ${resendRes.status}: ${resendBody.slice(0, 200)}`,
            }, 502);
          }
          const updated = await env.DB.prepare('SELECT credits_balance FROM users WHERE id = ?')
            .bind(targetUser.id)
            .first<{ credits_balance: number }>();
          return jsonResponse({
            success: true,
            alreadySent: false,
            userId: targetUser.id,
            email: targetUser.email,
            bonusCredits,
            remainingCredits: updated?.credits_balance ?? (targetUser.credits_balance + bonusCredits),
            resendId: resendJson.id,
          });
        } catch (err) {
          return jsonResponse({
            success: false,
            error: err instanceof Error ? err.message : 'Email delivery failed',
          }, 502);
        }
      }

      // D1 Write: Adjust User Credits
      if (pathname === '/api/admin/users/credits' && request.method === 'POST') {
        const { userId, delta } = (await request.json().catch(() => ({}))) as { userId?: string; delta?: number };
        if (!userId || typeof delta !== 'number' || isNaN(delta)) {
          return jsonResponse({ success: false, error: 'Invalid user or delta amount' }, 400);
        }
        await env.DB.prepare(`
          UPDATE users SET credits_balance = MAX(0, credits_balance + ?),
            credits_total = CASE WHEN ? > 0 THEN credits_total + ? ELSE credits_total END
          WHERE id = ?
        `).bind(delta, delta, delta, userId).run();

        const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<any>();
        if (!updated) return jsonResponse({ success: false, error: 'User not found' }, 404);
        return jsonResponse({
          success: true,
          user: {
            id: updated.id,
            email: updated.email,
            name: updated.name,
            plan: updated.plan,
            creditsBalance: updated.credits_balance,
            creditsTotal: updated.credits_total,
            apiCallsCount: updated.api_calls_count,
            status: updated.status,
            createdAt: updated.created_at,
          },
        });
      }

      // D1 Write: Update User Account Status (active / suspended)
      if (pathname === '/api/admin/users/status' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { userId?: string; status?: string };
        const userId = typeof body?.userId === 'string' ? body.userId : '';
        const status = typeof body?.status === 'string' ? body.status : '';
        if (!userId || !['active', 'suspended'].includes(status)) {
          return jsonResponse({ success: false, error: 'Invalid userId or status' }, 400);
        }
        if (status === 'suspended') {
          await env.DB.batch([
            env.DB.prepare('UPDATE users SET status = ? WHERE id = ?').bind(status, userId),
            env.DB.prepare('DELETE FROM user_sessions WHERE user_id = ?').bind(userId),
          ]);
        } else {
          await env.DB.prepare('UPDATE users SET status = ? WHERE id = ?').bind(status, userId).run();
        }
        return jsonResponse({ success: true, userId, status });
      }

      // D1 Write: Create Managed User
      if (pathname === '/api/admin/users/create' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as any;
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          return jsonResponse({ success: false, error: 'Invalid JSON request.' }, 400);
        }
        const { name, email, plan, credits, creditsBalance, password } = body;
        if (typeof email !== 'string' || !email.trim() || typeof name !== 'string' || !name.trim()) {
          return jsonResponse({ success: false, error: 'Name and email are required' }, 400);
        }
        const normalizedEmail = email.trim().toLowerCase();
        const existingUser = await env.DB.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').bind(normalizedEmail).first();
        if (existingUser) {
          return jsonResponse({ success: false, error: 'An account already exists for this email.' }, 409);
        }
        const userId = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const initCredits = typeof credits === 'number' ? credits : typeof creditsBalance === 'number' ? creditsBalance : 120;
        const now = new Date().toISOString();
        // Generate unique high-entropy initial password if not explicitly supplied
        const initialPwd = typeof password === 'string' && password.length >= 6
          ? password
          : 'Pano_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        const pwdHash = await hashPasswordWithSalt(initialPwd);

        await env.DB.prepare(`
          INSERT INTO users (id, email, name, plan, credits_balance, credits_total, api_calls_count, status, password_hash, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 0, 'active', ?, ?)
        `).bind(userId, email.toLowerCase(), name.trim(), plan || 'pro', initCredits, initCredits, pwdHash, now).run();

        return jsonResponse({
          success: true,
          user: {
            id: userId,
            email: email.toLowerCase(),
            name: name.trim(),
            plan: plan || 'pro',
            creditsBalance: initCredits,
            creditsTotal: initCredits,
            status: 'active',
            createdAt: now,
          },
          initialPassword: initialPwd,
        });
      }

      // Admin: Upload or Reset custom Homepage 360° Panorama
      if (pathname === '/api/admin/homepage-panorama' && request.method === 'POST') {
        if (!env.PANORAMA_SHARES) {
          return jsonResponse({ success: false, error: 'KV storage (PANORAMA_SHARES) is not bound' }, 503);
        }
        const body = (await request.json().catch(() => ({}))) as { dataUrl?: string; width?: number; height?: number };
        const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
        const match = dataUrl.match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
        if (!match) {
          return jsonResponse({ success: false, error: 'Invalid image format. Upload a PNG, JPEG, or WebP image.' }, 400);
        }
        const mimeType = match[1];
        const base64 = match[2];
        const estimatedBytes = Math.floor((base64.length * 3) / 4);
        if (estimatedBytes > 15 * 1024 * 1024) {
          return jsonResponse({ success: false, error: 'Image is too large (max 15 MB).' }, 413);
        }
        const binaryStr = atob(base64);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
        const updatedAt = new Date().toISOString();
        const meta = {
          updatedAt,
          mimeType,
          size: bytes.byteLength,
          width: Number.isFinite(body.width) ? Math.round(body.width as number) : 0,
          height: Number.isFinite(body.height) ? Math.round(body.height as number) : 0,
        };
        await Promise.all([
          env.PANORAMA_SHARES.put('site:homepage-panorama:image', bytes.buffer),
          env.PANORAMA_SHARES.put('site:homepage-panorama:meta', JSON.stringify(meta)),
        ]);
        return jsonResponse({
          success: true,
          hasCustom: true,
          ...meta,
          url: `/api/site/homepage-panorama?v=${encodeURIComponent(updatedAt)}`,
        });
      }

      if (pathname === '/api/admin/homepage-panorama' && request.method === 'DELETE') {
        if (env.PANORAMA_SHARES) {
          await Promise.all([
            env.PANORAMA_SHARES.delete('site:homepage-panorama:image'),
            env.PANORAMA_SHARES.delete('site:homepage-panorama:meta'),
          ]);
        }
        return jsonResponse({ success: true, hasCustom: false, updatedAt: null, url: null });
      }

      // D1 Write: Persist Billing Configuration
      if (pathname === '/api/admin/billing' && request.method === 'POST') {
        if (env.DB) edgeConfigCache.delete(env.DB);
        const body = (await request.json().catch(() => ({}))) as { config?: any };
        if (!body.config) {
          return jsonResponse({ success: false, error: 'Billing config required' }, 400);
        }
        if ('freeMonthlyCredits' in Object(body.config) && (!Number.isSafeInteger(body.config.freeMonthlyCredits) || body.config.freeMonthlyCredits < 0)) {
          return jsonResponse({ success: false, error: 'Free credits must be a non-negative safe integer' }, 400);
        }
        await env.DB.prepare(`
          INSERT INTO admin_config (key, value) VALUES ('billing_config', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).bind(JSON.stringify(body.config)).run();
        return jsonResponse({ success: true, config: body.config });
      }

      if (pathname === '/api/admin/growth' && request.method === 'GET') {
        const overview = await getAdminGrowthOverview(env.DB);
        return jsonResponse({ success: true, ...overview });
      }

      if (pathname === '/api/admin/growth' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { config?: unknown };
        if (!body.config || typeof body.config !== 'object') {
          return jsonResponse({ success: false, error: 'Growth config required' }, 400);
        }
        const config = await saveGrowthConfig(env.DB, body.config);
        return jsonResponse({ success: true, config });
      }

      if (pathname === '/api/admin/shares/feature' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { shareId?: string; featured?: boolean };
        const shareId = typeof body.shareId === 'string' ? body.shareId.trim() : '';
        if (!/^[a-f0-9]{32}$/.test(shareId) || typeof body.featured !== 'boolean') {
          return jsonResponse({ success: false, error: 'Valid shareId and featured boolean required' }, 400);
        }
        const cols = await env.DB.prepare('PRAGMA table_info(panorama_shares)').all<{ name: string }>();
        if (!cols.results.some(c => c.name === 'featured')) {
          try { await env.DB.prepare('ALTER TABLE panorama_shares ADD COLUMN featured INTEGER NOT NULL DEFAULT 0').run(); } catch {}
        }
        await env.DB.prepare('UPDATE panorama_shares SET featured = ? WHERE id = ?')
          .bind(body.featured ? 1 : 0, shareId).run();
        return jsonResponse({ success: true, shareId, featured: body.featured });
      }

      // D1 Read: Full Model Endpoints & Routing Strategy for authenticated Admin Console
      if (pathname === '/api/admin/models' && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
          .bind('models_config')
          .first<{ value: string }>();
        if (!row?.value) {
          return jsonResponse({ success: true, endpoints: null, routingConfig: null });
        }
        try {
          const parsed = JSON.parse(row.value);
          const rawEndpoints = Array.isArray(parsed) ? parsed : parsed.endpoints || [];
          const sanitized = rawEndpoints.map((ep: any) => ({
            ...ep,
            apiKey: '',
            hasServerKey: Boolean(ep.apiKey && String(ep.apiKey).trim()),
          }));
          const routingConfig = Array.isArray(parsed) ? null : parsed.routingConfig || null;
          return jsonResponse({ success: true, endpoints: sanitized, routingConfig });
        } catch {
          return jsonResponse({ success: true, endpoints: null, routingConfig: null });
        }
      }

      // D1 Write: Persist Model Endpoints & Routing Strategy (with secure apiKey preservation)
      if (pathname === '/api/admin/models' && request.method === 'POST') {
        if (env.DB) edgeConfigCache.delete(env.DB);
        const body = (await request.json().catch(() => ({}))) as any;
        const toSave = Array.isArray(body.endpoints)
          ? { endpoints: body.endpoints, routingConfig: body.routingConfig || null }
          : body;
        if (!Array.isArray(toSave.endpoints)) {
          return jsonResponse({ success: false, error: 'Endpoints array required' }, 400);
        }

        // 读取已有配置，安全合并历史密钥，防止前端脱敏的空字符串冲掉云端已存密钥
        let existingEndpoints: any[] = [];
        const existingRow = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
          .bind('models_config')
          .first<{ value: string }>();
        if (existingRow?.value) {
          try {
            const parsed = JSON.parse(existingRow.value);
            existingEndpoints = Array.isArray(parsed) ? parsed : parsed.endpoints || [];
          } catch {}
        }

        for (const newEp of toSave.endpoints) {
          const oldEp = existingEndpoints.find((o: any) => o.id === newEp.id);
          const hasNewKey = typeof newEp.apiKey === 'string' && newEp.apiKey.trim().length > 0;
          if (!hasNewKey && oldEp?.apiKey && typeof newEp.baseUrl === 'string' && typeof oldEp.baseUrl === 'string') {
            try {
              if (new URL(newEp.baseUrl).origin !== new URL(oldEp.baseUrl).origin) {
                return jsonResponse({ success: false, error: 'Changing baseUrl requires re-entering the API key.' }, 400);
              }
            } catch {
              return jsonResponse({ success: false, error: 'Invalid endpoint baseUrl.' }, 400);
            }
          }
        }

        const mergedEndpoints = toSave.endpoints.map((newEp: any) => {
          const oldEp = existingEndpoints.find((o: any) => o.id === newEp.id);
          const hasNewKey = typeof newEp.apiKey === 'string' && newEp.apiKey.trim().length > 0;
          return {
            ...newEp,
            apiKey: hasNewKey
              ? newEp.apiKey.trim()
              : oldEp && typeof oldEp.apiKey === 'string'
              ? oldEp.apiKey
              : '',
          };
        });
        toSave.endpoints = mergedEndpoints;

        await env.DB.prepare(`
          INSERT INTO admin_config (key, value) VALUES ('models_config', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).bind(JSON.stringify(toSave)).run();
        return jsonResponse({ success: true, count: toSave.endpoints.length });
      }

      if (pathname === '/api/admin/models/test' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { endpoint?: any };
        const submitted = body.endpoint;
        if (!submitted || typeof submitted !== 'object' || typeof submitted.baseUrl !== 'string'
          || typeof submitted.model !== 'string' || !submitted.model.trim()) {
          return jsonResponse({ success: false, error: 'A model endpoint with baseUrl and model is required.' }, 400);
        }
        const configRow = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
          .bind('models_config')
          .first<{ value: string }>();
        let savedEndpoints: any[] = [];
        if (configRow?.value) {
          try {
            const parsed = JSON.parse(configRow.value);
            savedEndpoints = Array.isArray(parsed) ? parsed : parsed.endpoints || [];
          } catch {}
        }
        const saved = submitted.id ? savedEndpoints.find((ep) => ep.id === submitted.id) : null;
        const submittedKey = String(submitted.apiKey || '').trim();
        if (!submittedKey && saved?.apiKey) {
          try {
            if (new URL(submitted.baseUrl).origin !== new URL(String(saved.baseUrl || '')).origin) {
              return jsonResponse({ success: false, error: 'Changing baseUrl requires re-entering the API key.' }, 400);
            }
          } catch {
            return jsonResponse({ success: false, error: 'Invalid model endpoint baseUrl.' }, 400);
          }
        }
        const endpoint = {
          ...saved,
          ...submitted,
          apiKey: submittedKey || String(saved?.apiKey || '').trim(),
        };
        if (!endpoint.apiKey) {
          return jsonResponse({ success: false, error: 'No API Key is saved for this endpoint. Enter one in the form first.' }, 400);
        }
        let upstreamRequest;
        try {
          upstreamRequest = buildImageModelRequest(endpoint, {
            prompt: 'One simple white cube on a plain gray background',
            resolution: '1K',
          });
        } catch (error) {
          return jsonResponse({ success: false, error: error instanceof Error ? error.message : 'Invalid model configuration' }, 400);
        }
        let upstreamRes: Response;
        let text = '';
        try {
          upstreamRes = await fetch(upstreamRequest.url, {
            method: 'POST',
            headers: upstreamRequest.headers,
            body: upstreamRequest.payload instanceof FormData
              ? upstreamRequest.payload
              : JSON.stringify(upstreamRequest.payload),
            signal: AbortSignal.timeout(IMAGE_GENERATION_TIMEOUT_MS),
          });
          text = await upstreamRes.text();
        } catch (error) {
          return jsonResponse({
            success: false,
            error: `Upstream fetch failed: ${error instanceof Error ? error.message : String(error)}`,
          }, 422);
        }
        let data: any = null;
        try { data = JSON.parse(text); } catch {}
        if (!upstreamRes.ok) {
          const detail = data?.error?.message || text.slice(0, 300) || `HTTP ${upstreamRes.status}`;
          return jsonResponse({ success: false, error: `Upstream HTTP ${upstreamRes.status}: ${detail}` }, 422);
        }
        let imageData = '';
        if (upstreamRequest.mode === 'google-interactions') {
          imageData = (data?.steps || []).flatMap((step: any) => step?.content || [])
            .find((part: any) => (part?.data || part?.uri) && (part?.type === 'image' || part?.mime_type?.startsWith('image/') || part?.data?.startsWith('data:image/')))
            ?.data?.replace(/^data:image\/[^;]+;base64,/, '') || '';
        } else if (upstreamRequest.mode === 'google-gemini') {
          imageData = data?.candidates?.flatMap((candidate: any) => candidate?.content?.parts || [])
            .find((part: any) => part?.inlineData?.data)?.inlineData.data || '';
        } else if (upstreamRequest.mode === 'google-imagen') {
          imageData = data?.predictions?.[0]?.bytesBase64Encoded || '';
        } else if (upstreamRequest.mode === 'chat') {
          const content = data?.choices?.[0]?.message?.content;
          if (typeof content === 'string') {
            imageData = content.match(/data:image\/[^;]+;base64,([A-Za-z0-9+/=]+)/)?.[1] || '';
          } else if (Array.isArray(content)) {
            imageData = content.find((part: any) => part?.type === 'image_url' || part?.type === 'image')
              ?.image_url?.url?.match(/^data:image\/[^;]+;base64,([A-Za-z0-9+/=]+)/)?.[1] || '';
          }
        } else if (upstreamRequest.mode === 'images') {
          imageData = data?.data?.[0]?.b64_json || '';
        } else if (upstreamRequest.mode === 'fal') {
          try {
            const falDataUrl = await resolveFalImageResponse({
              data,
              headers: upstreamRequest.headers,
              signal: AbortSignal.timeout(IMAGE_GENERATION_TIMEOUT_MS),
            });
            imageData = falDataUrl?.replace(/^data:image\/[^;]+;base64,/, '') || '';
          } catch (error) {
            return jsonResponse({ success: false, error: error instanceof Error ? error.message : 'fal.ai image resolution failed.' }, 422);
          }
        }
        if (!imageData) {
          return jsonResponse({ success: false, error: 'The model responded without a valid image.' }, 422);
        }
        return jsonResponse({ success: true, hasImage: true, imageKb: Math.floor(imageData.length * 3 / 4) / 1024 });
      }

      if (pathname === '/api/admin/models/test-connection' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { endpoint?: any };
        const submitted = body.endpoint;
        if (!submitted || typeof submitted !== 'object' || typeof submitted.baseUrl !== 'string') {
          return jsonResponse({ success: false, error: 'A model endpoint with baseUrl is required.' }, 400);
        }
        const configRow = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
          .bind('models_config')
          .first<{ value: string }>();
        let savedEndpoints: any[] = [];
        if (configRow?.value) {
          try {
            const parsed = JSON.parse(configRow.value);
            savedEndpoints = Array.isArray(parsed) ? parsed : parsed.endpoints || [];
          } catch {}
        }
        const saved = submitted.id ? savedEndpoints.find((ep) => ep.id === submitted.id) : null;
        const submittedKey = String(submitted.apiKey || '').trim();
        let parsedSubmittedUrl: URL;
        try {
          parsedSubmittedUrl = new URL(String(submitted.baseUrl || '').trim());
          if (!['https:', 'http:'].includes(parsedSubmittedUrl.protocol)) throw new Error('Invalid protocol');
        } catch {
          return jsonResponse({ success: false, error: 'A valid HTTP(S) baseUrl is required.' }, 400);
        }
        if (!submittedKey && saved?.apiKey) {
          try {
            if (parsedSubmittedUrl.origin !== new URL(String(saved.baseUrl || '')).origin) {
              return jsonResponse({ success: false, error: 'Changing baseUrl requires re-entering the API key.' }, 400);
            }
          } catch {
            return jsonResponse({ success: false, error: 'Changing baseUrl requires re-entering the API key.' }, 400);
          }
        }
        const endpoint = {
          ...saved,
          ...submitted,
          apiKey: submittedKey || String(saved?.apiKey || '').trim(),
        };
        const normalizedBase = (endpoint.baseUrl || '').replace(/\/+$/, '');
        let parsedBase: URL;
        try {
          parsedBase = new URL(normalizedBase);
          if (parsedBase.protocol !== 'https:' || parsedBase.username || parsedBase.password) {
            return jsonResponse({ success: false, error: 'Endpoint baseUrl must be a clean HTTPS URL.' }, 400);
          }
        } catch {
          return jsonResponse({ success: false, error: 'Invalid endpoint baseUrl.' }, 400);
        }
        const host = parsedBase.hostname.toLowerCase();
        const isGoogle = host === 'generativelanguage.googleapis.com' || host.endsWith('.googleapis.com');
        const isFal = isFalHostname(host);
        const apiKey = String(endpoint.apiKey || '').trim();

        if (isFal) {
          if (!apiKey) {
            return jsonResponse({
              success: false,
              error: 'The fal.ai endpoint requires a valid API Key.',
            }, 400);
          }
          try {
            const targetModel = String(endpoint.model || '').trim();
            const probeUrl = targetModel
              ? `https://api.fal.ai/v1/models?endpoint_id=${encodeURIComponent(targetModel)}&limit=1`
              : 'https://api.fal.ai/v1/models?limit=1';
            const upstreamRes = await fetch(probeUrl, {
              headers: { Authorization: `Key ${apiKey}` },
              signal: AbortSignal.timeout(30000),
            });
            const text = await upstreamRes.text();
            let data: any = null;
            try { data = JSON.parse(text); } catch {}
            if (!upstreamRes.ok) {
              const detail = data?.detail || data?.error?.message || text.slice(0, 160) || `HTTP ${upstreamRes.status}`;
              return jsonResponse({ success: false, error: `fal.ai HTTP ${upstreamRes.status}: ${detail}` }, 422);
            }
            const models: string[] = Array.isArray(data?.models)
              ? data.models.map((item: { endpoint_id?: string }) => String(item?.endpoint_id || '')).filter(Boolean)
              : [];
            return jsonResponse({
              success: true,
              models,
              message: targetModel && models.length === 0
                ? `Connected to fal.ai, but model "${targetModel}" was not found in the catalog.`
                : `Successfully connected to fal.ai!${targetModel ? ` Verified endpoint ${targetModel}.` : ''}`,
            });
          } catch (error) {
            return jsonResponse({
              success: false,
              error: `Unable to connect to fal.ai (${error instanceof Error ? error.message : String(error)}).`,
            }, 422);
          }
        }

        if (isGoogle) {
          if (!apiKey) {
            return jsonResponse({
              success: false,
              error: 'Google AI Studio direct mode requires an API Key. The saved server key is unavailable; enter one in the form first.',
            }, 400);
          }
          try {
            const googleModelsUrl = normalizedBase.endsWith('/v1beta')
              ? `${normalizedBase}/models?key=${encodeURIComponent(apiKey)}`
              : `${normalizedBase}/v1beta/models?key=${encodeURIComponent(apiKey)}`;
            const upstreamRes = await fetch(googleModelsUrl, {
              signal: AbortSignal.timeout(30000),
            });
            const text = await upstreamRes.text();
            let data: any = null;
            try { data = JSON.parse(text); } catch {}
            if (!upstreamRes.ok) {
              const detail = data?.error?.message || text.slice(0, 160) || `HTTP ${upstreamRes.status}`;
              return jsonResponse({ success: false, error: `Google AI Studio HTTP ${upstreamRes.status}: ${detail}` }, 422);
            }
            const models: string[] = Array.isArray(data?.models)
              ? data.models.map((model: { name?: string }) => String(model?.name || '').replace(/^models\//, '')).filter(Boolean)
              : [];
            return jsonResponse({
              success: true,
              models,
              message: `Successfully connected to Google AI Studio! Detected ${models.length} models.`,
            });
          } catch (error) {
            return jsonResponse({
              success: false,
              error: `Unable to connect to Google official endpoint (${error instanceof Error ? error.message : String(error)}).`,
            }, 422);
          }
        }

        const modelsEndpoint = normalizedBase.endsWith('/v1')
          ? `${normalizedBase}/models`
          : `${normalizedBase}/v1/models`;
        const headers: Record<string, string> = {};
        if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
        try {
          const upstreamRes = await fetch(modelsEndpoint, { headers, signal: AbortSignal.timeout(30000) });
          const text = await upstreamRes.text();
          let data: any = null;
          try { data = JSON.parse(text); } catch {}
          if (!upstreamRes.ok) {
            return jsonResponse({ success: false, error: `Proxy returned HTTP ${upstreamRes.status}: ${text.slice(0, 160)}` }, 422);
          }
          const models: string[] = Array.isArray(data?.data)
            ? data.data.map((model: { id?: string }) => String(model?.id || '')).filter(Boolean)
            : [];
          return jsonResponse({ success: true, models, message: `Connected! ${models.length} models detected.` });
        } catch (error) {
          return jsonResponse({
            success: false,
            error: `Cannot connect to ${normalizedBase}. (${error instanceof Error ? error.message : String(error)})`,
          }, 422);
        }
      }

      // D1 Write: Persist Admin Credentials (Username and Password)
      if (pathname === '/api/admin/credentials' && request.method === 'POST') {
        const { currentPassword, newUsername, newPassword } = (await request.json().catch(() => ({}))) as any;
        let expectedPass = (env.ADMIN_PASSWORD || '').trim();
        const storedPass = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
          .bind('admin_password')
          .first<{ value: string }>();
        if (storedPass?.value) expectedPass = storedPass.value.trim();

        if (!expectedPass) return jsonResponse({ success: false, error: 'Administrator credentials are not configured' }, 503);
        const currentOk = typeof currentPassword === 'string' && (
          expectedPass.startsWith('pbkdf2:') || expectedPass.startsWith('sha256:')
            ? await verifyHashedPassword(currentPassword.trim(), expectedPass)
            : currentPassword.trim() === expectedPass
        );
        if (!currentOk) {
          return jsonResponse({ success: false, error: '当前旧密码输入错误' }, 401);
        }
        if (typeof newPassword !== 'string' || newPassword.trim().length < 6 || newPassword.trim().length > 1024) {
          return jsonResponse({ success: false, error: '新密码不能少于 6 个字符' }, 400);
        }

        const writes = [
          env.DB.prepare(`
            INSERT INTO admin_config (key, value) VALUES ('admin_password', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
          `).bind(await hashPasswordWithSalt(newPassword.trim())),
        ];
        if (newUsername && typeof newUsername === 'string') {
          writes.push(
            env.DB.prepare(`
              INSERT INTO admin_config (key, value) VALUES ('admin_username', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value
            `).bind(newUsername.trim())
          );
        }
        writes.push(env.DB.prepare('DELETE FROM admin_sessions'));
        await env.DB.batch(writes);
        return jsonResponse({ success: true });
      }
    }

    // 7. Stripe Checkout Session Creation
    // Closed on the edge deployment: Stripe order fulfillment needs the signed webhook,
    // which is implemented on the Node server only. Do not re-enable this until a verified
    // /api/stripe/webhook exists here, or paid checkouts could never be fulfilled.
    if (pathname === '/api/stripe/create-checkout-session' && request.method === 'POST') {
      return jsonResponse({
        success: false,
        error: 'Stripe checkout is not available on this deployment. Use PayPal.',
      }, 503);
    }

    // Anonymous 1K preview is disabled: require account registration / Google sign-in.
    if (pathname === '/api/preview' && request.method === 'POST') {
      return jsonResponse({
        success: false,
        code: 'REGISTRATION_REQUIRED',
        error: 'Free anonymous previews are disabled. Create a free account or sign in with Google to receive starter credits.',
      }, 403);
    }

    // 8. Server-authoritative Generation Proxy (Protects admin API keys, bypasses CORS, serves all visitors)
    if (pathname === '/api/generate' && request.method === 'POST') {
      if (Number(request.headers.get('Content-Length')) > 24 * 1024 * 1024) return jsonResponse({ error: 'Generation input is too large.' }, 413);
      const body = (await readJsonLimited(request, 24 * 1024 * 1024)) as {
        prompt?: string;
        endpointId?: string;
        modelId?: string;
        referenceImages?: string[];
        resolution?: string;
      };
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResponse({ success: false, error: 'Invalid JSON request.' }, 400);
      }
      const { prompt, endpointId, modelId, referenceImages } = body;
      if (!prompt || typeof prompt !== 'string' || prompt.length > 10000) {
        return jsonResponse({ success: false, error: 'Prompt is required' }, 400);
      }

      if (!token) {
        return jsonResponse({
          success: false,
          error: 'Sign in to a registered account before generating a panorama.',
        }, 401);
      }

      if (!env.DB) {
        return jsonResponse({ success: false, error: 'Database service unavailable' }, 503);
      }

      const session = await env.DB.prepare('SELECT user_id FROM user_sessions WHERE token = ? AND expires_at > ?')
        .bind(token, Date.now())
        .first<{ user_id: string }>();

      if (!session) {
        return jsonResponse({ success: false, error: 'Your session has expired. Please sign in again.' }, 401);
      }

      const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?')
        .bind(session.user_id)
        .first<{
          id: string;
          status: string;
          credits_balance: number;
          plan: string;
        }>();

      if (!user) {
        return jsonResponse({ success: false, error: 'Account not found.' }, 404);
      }

      if (user.status !== 'active') {
        return jsonResponse({ success: false, error: 'This account is suspended and cannot generate images.' }, 403);
      }

      if (user.id.startsWith('usr_guest')) return jsonResponse({ success: false, code: 'REGISTRATION_REQUIRED', error: 'Register and verify your email before generating images.' }, 403);
      if (!['pro', 'enterprise'].includes(user.plan) && !(await createD1VerificationLedger(env.DB).state(user.id))?.verified_at) {
        return jsonResponse({ success: false, code: 'EMAIL_VERIFICATION_REQUIRED', error: 'Verify your email before generating images.' }, 403);
      }

      const resolution = body.resolution ?? '4K';
      const defaultCosts: Record<string, number> = { '1K': 1, '2K': 2, '4K': 4 };
      if (typeof resolution !== 'string' || !Object.hasOwn(defaultCosts, resolution)) {
        return jsonResponse({ success: false, error: 'Invalid resolution' }, 400);
      }
      const billingRow = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
        .bind('billing_config')
        .first<{ value: string }>();
      let billingConfig: Record<string, any> = {};
      if (billingRow?.value) {
        try { billingConfig = JSON.parse(billingRow.value) || {}; } catch { billingConfig = {}; }
      }
      const cost = billingConfig?.[`creditCostPer${resolution}`] ?? defaultCosts[resolution];
      if (!Number.isSafeInteger(cost) || cost <= 0) {
        return jsonResponse({ success: false, error: 'Generation credit rates are unavailable. Contact support.' }, 503);
      }
      if (user.credits_balance < cost) {
        return jsonResponse({
          success: false,
          error: `Insufficient credits. This generation costs ${cost} credits; ${user.credits_balance} are available. View plans to add credits.`,
        }, 400);
      }

      let endpoints: any[] = [];
      const row = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?')
        .bind('models_config')
        .first<{ value: string }>();
      if (row?.value) {
        try {
          const parsed = JSON.parse(row.value);
          endpoints = Array.isArray(parsed) ? parsed : parsed.endpoints || [];
        } catch {}
      }

      let targetEp: any = null;
      if (endpointId) {
        targetEp = endpoints.find((ep) => ep.id === endpointId);
        if (!targetEp) {
          return jsonResponse({ success: false, error: `Model endpoint [${endpointId}] was not found.` }, 400);
        }
        if (!targetEp.isEnabled) {
          return jsonResponse({ success: false, error: `Model endpoint [${targetEp.name || endpointId}] is disabled.` }, 400);
        }
      } else if (modelId) {
        targetEp = endpoints.find((ep) => (ep.id === modelId || ep.model === modelId) && ep.isEnabled);
      }

      if (!targetEp) {
        targetEp = endpoints.find((ep) => ep.isEnabled && ep.isDefault && supportsRequestedResolution(ep.maxResolution, resolution))
          || endpoints.find((ep) => ep.isEnabled && supportsRequestedResolution(ep.maxResolution, resolution))
          || endpoints.find((ep) => ep.isEnabled && ep.isDefault)
          || endpoints.find((ep) => ep.isEnabled);
      }

      if (!targetEp) {
        return jsonResponse({
          success: false,
          error: 'No image model is configured on this server. Please contact support.',
        }, 503);
      }

      const model = targetEp.model || 'gemini-3.1-flash-image';
      const cooling = await modelCoolingDown(env.PANORAMA_SHARES, targetEp);
      if (cooling) {
        return jsonResponse({
          success: false,
          code: 'MODEL_COOLING_DOWN',
          error: `${targetEp.name || model} recently timed out. It is skipped for a few minutes to avoid another long wait. No credits were charged.`,
        }, 503);
      }
      let upstreamRequest;
      try {
        upstreamRequest = buildImageModelRequest({ ...targetEp, model }, { prompt, referenceImages, resolution });
      } catch (error) {
        return jsonResponse({ success: false, error: error instanceof Error ? error.message : 'Invalid model configuration' }, 400);
      }

      const promptSafety = await enforceWaffoPromptSafety({ env, prompt });
      if (promptSafety) {
        return Response.json(promptSafety.body, {
          status: promptSafety.status,
          headers: {
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
            ...(promptSafety.retryAfter ? { 'Retry-After': promptSafety.retryAfter } : {}),
          },
        });
      }

      const safety = await acquireGeneration(env.DB, user, await sourceKey(request), cost, env);
      if (!safety.id) return jsonResponse({ success: false, error: safety.error }, 429);
      try {
        // Record an accepted generation attempt, including failures, to avoid premature reminders.
        await env.DB.prepare('UPDATE marketing_consent SET activity_at = ? WHERE user_id = ?').bind(Date.now(), user.id).run();
      } catch (error) {
        try {
          // If activity cannot be recorded, suppress marketing for this user and continue generation.
          await env.DB.prepare('UPDATE marketing_consent SET opted_in = 0 WHERE user_id = ?').bind(user.id).run();
        } catch {
          // Neither write succeeded, so proceeding could send a false inactivity reminder.
          await safety.release();
          throw error;
        }
      }
      const asyncQualityReviews = env.ASYNC_QUALITY_REVIEWS === 'true';
      if (asyncQualityReviews && !env.PANORAMA_SHARES) {
        await safety.release();
        return jsonResponse({ success: false, error: 'Quality review storage is unavailable.' }, 503);
      }
      const qualityReviewId = asyncQualityReviews
        ? crypto.randomUUID().replace(/-/g, '')
        : null;
      const debitStatement = env.DB.prepare(`
        UPDATE users SET credits_balance = credits_balance - ?
        WHERE id = ? AND status = 'active' AND credits_balance >= ?
      `).bind(cost, user.id, cost);
      let reservation;
      if (qualityReviewId) {
        const now = Date.now();
        const writes = await env.DB.batch([
          debitStatement,
          qualityReviewReservationStatement(env.DB, {
            id: qualityReviewId,
            ownerId: user.id,
            endpointId: targetEp.id,
            prompt,
            cost,
            now,
          }),
        ]);
        reservation = writes[0];
        if (reservation.meta.changes && !writes[1]?.meta.changes) {
          await env.DB.prepare('UPDATE users SET credits_balance = credits_balance + ? WHERE id = ?')
            .bind(cost, user.id).run();
          await safety.release();
          return jsonResponse({ success: false, error: 'Could not create the quality review reservation.' }, 503);
        }
      } else {
        reservation = await debitStatement.run();
      }
      if (!reservation.meta.changes) {
        await safety.release();
        return jsonResponse({ success: false, error: 'Insufficient credits or account unavailable. Generation cannot continue.' }, 400);
      }
      let completed = false;
      const ctrl = new AbortController();
      // Cloudflare returns 524 after about 100 seconds. Keep the edge workflow below that
      // ceiling so the client receives a structured result and refund instead of a bare 524.
      const onCloudflarePages = Boolean(env.CF_PAGES || env.CF_PAGES_BRANCH || env.CF_PAGES_URL);
      const workflowBudgetMs = onCloudflarePages
        ? Math.min(GENERATION_WORKFLOW_TIMEOUT_MS, 95_000)
        : GENERATION_WORKFLOW_TIMEOUT_MS;
      const workflowStarted = Date.now();
      const timer = setTimeout(() => ctrl.abort(), workflowBudgetMs);

      let currentImageReceived = false;
      let actualCostUsd = 0;
      try {
        const generationTiming = { upstreamWaitMs: 0, upstreamBodyMs: 0 };
        for (let attempts = 1; attempts <= 2; attempts++) {
          ctrl.signal.throwIfAborted();
          currentImageReceived = false;
          const { url: targetUrl, headers, payload, mode } = upstreamRequest;
          const isGoogleOfficial = mode.startsWith('google-');
          const isImagen = mode === 'google-imagen';
          const isChatMode = mode === 'chat';
          const upstreamStarted = Date.now();
          const generationSignal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(IMAGE_GENERATION_TIMEOUT_MS)]);
          const upstreamRes = await fetch(targetUrl, {
            method: 'POST',
            headers,
            body: payload instanceof FormData ? payload : JSON.stringify(payload),
            signal: generationSignal,
          });

          if (!upstreamRes.ok) {
            const errText = await upstreamRes.text();
            if ([408, 504, 524].includes(upstreamRes.status)) {
              await markModelFailure(env.PANORAMA_SHARES, targetEp, `http_${upstreamRes.status}`);
            }
            return jsonResponse({
              success: false,
              error: `Model endpoint returned HTTP ${upstreamRes.status}: ${errText.slice(0, 240)}`,
            }, 502);
          }

          const upstreamWaitMs = Date.now() - upstreamStarted;
          const data = (await upstreamRes.json()) as any;
          generationSignal.throwIfAborted();
          generationTiming.upstreamWaitMs += upstreamWaitMs;
          generationTiming.upstreamBodyMs += Date.now() - upstreamStarted - upstreamWaitMs;
          let imageUrl: string | null = null;

          if (isGoogleOfficial && isImagen) {
            if (data.predictions && data.predictions[0]?.bytesBase64Encoded) {
              imageUrl = `data:image/png;base64,${data.predictions[0].bytesBase64Encoded}`;
            }
          } else if (isGoogleOfficial && upstreamRequest.mode === 'google-interactions') {
            const interactionImage = (data?.steps || []).flatMap((step: any) => step?.content || [])
              .find((item: any) => (item?.data || item?.uri) && (item?.type === 'image' || item?.mime_type?.startsWith('image/') || item?.data?.startsWith('data:image/')));
            if (interactionImage?.data) {
              imageUrl = interactionImage.data.startsWith('data:image/')
                ? interactionImage.data
                : `data:${interactionImage.mime_type || 'image/png'};base64,${interactionImage.data}`;
            } else if (interactionImage?.uri) {
              imageUrl = interactionImage.uri;
            }
          } else if (isGoogleOfficial) {
            const parts = data.candidates?.[0]?.content?.parts || [];
            const part = parts.find((item: any) => item?.inlineData?.data);
            if (part?.inlineData?.data) {
              imageUrl = `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;
            } else {
              const text = parts.filter((item: any) => typeof item?.text === 'string')
                .map((item: any) => item.text).join('\n');
              const b64 = text.match(/data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/);
              imageUrl = b64 ? b64[0] : (text.match(/https?:\/\/[^\s"'<>]+\.(?:png|jpg|jpeg|webp)/i)?.[0] || null);
            }
          } else if (isChatMode) {
            const msg = data.choices?.[0]?.message;
            if (msg?.images && msg.images[0]?.image_url?.url) {
              imageUrl = msg.images[0].image_url.url;
            } else if (typeof msg?.content === 'string') {
              const b64 = msg.content.match(/data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/);
              imageUrl = b64 ? b64[0] : (msg.content.match(/https?:\/\/[^\s"'<>]+\.(?:png|jpg|jpeg|webp)/i)?.[0] || null);
            }
          } else if (mode === 'fal') {
            let falMetrics = { upscaled: false, upscaleMs: 0 };
            imageUrl = await resolveFalImageResponse({
              data,
              headers,
              signal: generationSignal,
              upscale: Boolean(upstreamRequest.upscale),
              upscaleScale: upstreamRequest.upscaleScale,
              upscaleFormat: upstreamRequest.upscaleFormat,
              onMetrics: (m) => { falMetrics = m; },
            });
            actualCostUsd += estimateUpstreamCostUsd({
              mode,
              model,
              resolution,
              upscaled: falMetrics.upscaled,
              upscaleMs: falMetrics.upscaleMs,
            });
          } else {
            const item = data.data?.[0];
            if (item?.b64_json) {
              imageUrl = item.b64_json.startsWith('data:image') ? item.b64_json : `data:image/png;base64,${item.b64_json}`;
            } else if (item?.url) {
              imageUrl = item.url;
            }
          }

          if (mode !== 'fal') {
            actualCostUsd += estimateUpstreamCostUsd({ mode, model, resolution });
          }

          if (!imageUrl) {
            return jsonResponse({ success: false, error: 'The model responded without a valid image.' }, 502);
          }
          currentImageReceived = true;

          const imageResolution = inspectImageResolution(imageUrl, resolution);
          console.info('[generation-quality]', JSON.stringify({ endpointId: targetEp.id, model, resolution, imageResolution }));
          await clearModelFailure(env.PANORAMA_SHARES, targetEp);

          // The vision review needs 20-45 s. Starting it with less budget than that only
          // burns the edge timeout and returns a late "review unavailable"; skip it early.
          if (!asyncQualityReviews && attempts === 1 && workflowBudgetMs - (Date.now() - workflowStarted) < 45_000) {
            completed = true;
            await env.DB.prepare('UPDATE users SET api_calls_count = api_calls_count + ?, actual_cost_usd = COALESCE(actual_cost_usd, 0) + ? WHERE id = ?')
              .bind(attempts, actualCostUsd, user.id).run();
            const updated = await env.DB.prepare('SELECT credits_balance FROM users WHERE id = ?')
              .bind(user.id)
              .first<{ credits_balance: number }>();
            const library = await saveGeneratedWork({ db: env.DB, storage: env.PANORAMA_SHARES, r2: env.PANORAMA_WORKS_R2, user, imageUrl, prompt, model, resolution }).catch(() => ({ saved: false, error: 'Cloud history could not save this image. Download it before leaving the page.' }));
            return jsonResponse({
              success: true,
              library,
              imageUrl,
              modelUsed: model,
              generationTiming,
              remainingCredits: updated?.credits_balance ?? Math.max(0, user.credits_balance - cost),
              creditsDeducted: cost,
              creditsRefunded: 0,
              imageResolution,
              quality: {
                status: 'unavailable',
                issues: [],
                explanation: 'Quality review skipped to return the image before the edge timeout.',
                reviewModel: 'skipped',
                attempts,
              },
            });
          }

          if (qualityReviewId) {
            const library = await saveGeneratedWork({
              db: env.DB,
              storage: env.PANORAMA_SHARES,
              r2: env.PANORAMA_WORKS_R2,
              user,
              imageUrl,
              prompt,
              model,
              resolution,
            }).catch(() => ({ saved: false, error: 'Cloud history could not save this image. Download it before leaving the page.' }));
            let payload;
            try {
              payload = await saveQualityReviewPayload(env.PANORAMA_SHARES, {
                id: qualityReviewId,
                imageUrl,
                referenceImages: referenceImages ?? [],
              });
              if (!await enqueueQualityReview(env.DB, { id: qualityReviewId, ...payload })) {
                throw new Error('Review job could not be queued');
              }
            } catch {
              if (payload?.keys) await deleteQualityReviewPayload(env.PANORAMA_SHARES, payload.keys);
              await settleQualityReview(env.DB, qualityReviewId, {
                status: 'unavailable',
                explanation: 'The quality review could not be queued because its image payload was unavailable.',
                reviewModel: 'skipped',
              });
              completed = true;
              await env.DB.prepare('UPDATE users SET api_calls_count = api_calls_count + ?, actual_cost_usd = COALESCE(actual_cost_usd, 0) + ? WHERE id = ?')
                .bind(attempts, actualCostUsd, user.id).run();
              const updated = await env.DB.prepare('SELECT credits_balance FROM users WHERE id = ?')
                .bind(user.id)
                .first<{ credits_balance: number }>();
              return jsonResponse({
                success: true,
                library,
                imageUrl,
                modelUsed: model,
                generationTiming,
                remainingCredits: updated?.credits_balance ?? Math.max(0, user.credits_balance - cost),
                creditsDeducted: cost,
                creditsRefunded: 0,
                imageResolution,
                quality: {
                  status: 'unavailable',
                  issues: [],
                  explanation: 'The image was kept because the quality review could not be queued.',
                  reviewModel: 'skipped',
                  attempts,
                },
              });
            }
            completed = true;
            await env.DB.prepare('UPDATE users SET api_calls_count = api_calls_count + ?, actual_cost_usd = COALESCE(actual_cost_usd, 0) + ? WHERE id = ?')
              .bind(attempts, actualCostUsd, user.id).run();
            const updated = await env.DB.prepare('SELECT credits_balance FROM users WHERE id = ?')
              .bind(user.id)
              .first<{ credits_balance: number }>();
            return jsonResponse({
              success: true,
              qualityReview: { id: qualityReviewId, status: 'pending' },
              library,
              imageUrl,
              modelUsed: model,
              generationTiming,
              remainingCredits: updated?.credits_balance ?? Math.max(0, user.credits_balance - cost),
              creditsDeducted: cost,
              creditsRefunded: 0,
              imageResolution,
            });
          }

          const quality = { ...await reviewPanorama({
            endpoint: {
              ...targetEp,
              baseUrl: env.PANORAMA_REVIEW_BASE_URL || targetEp.baseUrl,
              apiKey: env.PANORAMA_REVIEW_API_KEY || targetEp.apiKey,
            },
            model: env.PANORAMA_REVIEW_MODEL || DEFAULT_PANORAMA_REVIEW_MODEL,
            prompt,
            referenceImages: referenceImages ?? [],
            imageUrl,
            fetch: fetch,
            signal: ctrl.signal,
          }), attempts };
          if (quality.status === 'failed' && attempts === 1) {
            upstreamRequest = buildImageModelRequest({ ...targetEp, model }, {
              prompt: buildQualityRetryPrompt(prompt, quality.issues), referenceImages, resolution,
            });
            continue;
          }

          const creditsRefunded = quality.status === 'failed' ? cost : 0;
          if (creditsRefunded) {
            await env.DB.prepare('UPDATE users SET credits_balance = credits_balance + ? WHERE id = ?')
              .bind(creditsRefunded, user.id).run();
            completed = true;
          }

          await env.DB.prepare(`
            UPDATE users SET api_calls_count = api_calls_count + ?, actual_cost_usd = COALESCE(actual_cost_usd, 0) + ? WHERE id = ?
          `).bind(attempts, actualCostUsd, user.id).run();

          const updated = await env.DB.prepare('SELECT credits_balance FROM users WHERE id = ?')
            .bind(user.id)
            .first<{ credits_balance: number }>();

          completed = true;
          if (quality.status === 'failed') {
            return jsonResponse({
              success: false,
              code: 'GENERATION_QUALITY_REJECTED',
              error: 'The generated panorama did not pass quality review after two attempts. Your credits were returned. Please revise your prompt or reference images.',
              quality, creditsDeducted: 0, creditsRefunded: cost,
              remainingCredits: updated?.credits_balance ?? user.credits_balance,
            }, 422);
          }

          const library = await saveGeneratedWork({ db: env.DB, storage: env.PANORAMA_SHARES, r2: env.PANORAMA_WORKS_R2, user, imageUrl, prompt, model, resolution }).catch(() => ({ saved: false, error: 'Cloud history could not save this image. Download it before leaving the page.' }));
          return jsonResponse({
            success: true,
            library,
            imageUrl,
            modelUsed: model,
            generationTiming,
            remainingCredits: updated?.credits_balance ?? Math.max(0, user.credits_balance - cost),
            creditsDeducted: cost - creditsRefunded,
            creditsRefunded,
            imageResolution,
            quality,
          });
        }
      } catch (err: unknown) {
        console.error('[Cloudflare Edge Commercial API] Image model request failed:', err);
        if (!currentImageReceived && err instanceof Error && (ctrl.signal.aborted || err.name === 'TimeoutError' || err.name === 'AbortError')) {
          await markModelFailure(env.PANORAMA_SHARES, targetEp, ctrl.signal.aborted ? 'workflow_timeout' : 'timeout');
        }
        return jsonResponse({
          success: false,
          error: 'Image model request failed. Please try again.',
        }, 504);
      } finally {
        clearTimeout(timer);
        await safety.release().catch(() => console.error('[generation-safety] lease cleanup deferred to expiry'));
        if (!completed) {
          if (qualityReviewId) {
            await settleQualityReview(env.DB, qualityReviewId, {
              status: 'unavailable',
              explanation: 'Generation ended before the asynchronous quality review could be queued.',
              reviewModel: 'skipped',
              refund: true,
            }).catch(error => console.error('[generation-quality] async settlement failed', error));
          } else {
            await env.DB.prepare('UPDATE users SET credits_balance = credits_balance + ? WHERE id = ?')
              .bind(cost, user.id).run();
          }
        }
      }
    }

    // 9. AI Seam Repair (1 credit, rolls seam to center and inpaints via fal-ai/flux-pro/v1/fill)
    if (pathname === '/api/seam-repair' && request.method === 'POST') {
      if (!token) return jsonResponse({ success: false, error: 'Sign in to use AI seam repair.' }, 401);
      if (!env.DB) return jsonResponse({ success: false, error: 'Database service unavailable' }, 503);
      if (Number(request.headers.get('Content-Length')) > 24 * 1024 * 1024) return jsonResponse({ error: 'Input is too large.' }, 413);
      const body = (await readJsonLimited(request, 24 * 1024 * 1024)) as {
        imageUrl?: string;
        maskUrl?: string;
        prompt?: string;
      };
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResponse({ success: false, error: 'Invalid JSON request.' }, 400);
      }
      if (!body.imageUrl || !/^data:image\/(png|jpeg|webp);base64,/.test(body.imageUrl) || !body.maskUrl || !/^data:image\/png;base64,/.test(body.maskUrl)) {
        return jsonResponse({ success: false, error: 'Valid image and mask data URLs are required.' }, 400);
      }
      const session = await env.DB.prepare('SELECT user_id FROM user_sessions WHERE token = ? AND expires_at > ?')
        .bind(token, Date.now()).first<{ user_id: string }>();
      if (!session) return jsonResponse({ success: false, error: 'Your session has expired. Please sign in again.' }, 401);
      const user = await env.DB.prepare('SELECT id, status, credits_balance, plan FROM users WHERE id = ?')
        .bind(session.user_id).first<{ id: string; status: string; credits_balance: number; plan: string }>();
      if (!user || user.status !== 'active') return jsonResponse({ success: false, error: 'Account unavailable.' }, 403);
      if (!['pro', 'enterprise'].includes(user.plan) && !(await createD1VerificationLedger(env.DB).state(user.id))?.verified_at) {
        return jsonResponse({ success: false, code: 'EMAIL_VERIFICATION_REQUIRED', error: 'Verify your email before using AI seam repair.' }, 403);
      }

      const seamPrompt = String(body.prompt || '360 equirectangular panorama').slice(0, 600);
      const seamSafety = await enforceWaffoPromptSafety({ env, prompt: seamPrompt });
      if (seamSafety) {
        return Response.json(seamSafety.body, {
          status: seamSafety.status,
          headers: {
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
            ...(seamSafety.retryAfter ? { 'Retry-After': seamSafety.retryAfter } : {}),
          },
        });
      }

      let endpoints: any[] = [];
      const modelsRow = await env.DB.prepare('SELECT value FROM admin_config WHERE key = ?').bind('models_config').first<{ value: string }>();
      if (modelsRow?.value) {
        try {
          const parsed = JSON.parse(modelsRow.value);
          endpoints = Array.isArray(parsed) ? parsed : parsed.endpoints || [];
        } catch {}
      }
      const falEp = endpoints.find((ep) => {
        if (!ep?.isEnabled || !ep?.apiKey) return false;
        try { return isFalHostname(new URL(String(ep.baseUrl || '')).hostname); } catch { return false; }
      });
      if (!falEp) {
        return jsonResponse({ success: false, error: 'AI seam repair requires an enabled fal.ai endpoint in Admin Console.' }, 503);
      }

      const cost = 1;
      const safety = await acquireGeneration(env.DB, user, await sourceKey(request), cost, env);
      if (!safety.id) return jsonResponse({ success: false, error: safety.error }, 429);

      const debit = await env.DB.prepare('UPDATE users SET credits_balance = credits_balance - ? WHERE id = ? AND status = \'active\' AND credits_balance >= ?')
        .bind(cost, user.id, cost).run();
      if (!debit.meta.changes) {
        await safety.release().catch(() => {});
        return jsonResponse({ success: false, error: 'Insufficient credits. AI seam repair costs 1 credit.' }, 400);
      }

      let repaired = false;
      const onCloudflarePages = Boolean(env.CF_PAGES || env.CF_PAGES_BRANCH || env.CF_PAGES_URL);
      const workflowBudgetMs = onCloudflarePages
        ? Math.min(GENERATION_WORKFLOW_TIMEOUT_MS, 95_000)
        : GENERATION_WORKFLOW_TIMEOUT_MS;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), workflowBudgetMs);
      try {
        const headers = { 'Content-Type': 'application/json', Authorization: `Key ${String(falEp.apiKey).trim()}` };
        const fillRes = await fetch('https://fal.run/fal-ai/flux-pro/v1/fill', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            image_url: body.imageUrl,
            mask_url: body.maskUrl,
            prompt: `${seamPrompt}, seamless continuous horizon blending across the center`,
            output_format: 'png',
            safety_tolerance: 2,
          }),
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(IMAGE_GENERATION_TIMEOUT_MS)]),
        });
        if (!fillRes.ok) {
          const detail = await fillRes.text();
          return jsonResponse({ success: false, error: `Seam repair upstream HTTP ${fillRes.status}: ${detail.slice(0, 160)}` }, 502);
        }
        const fillData = await fillRes.json();
        const repairedUrl = await resolveFalImageResponse({
          data: fillData,
          headers,
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(IMAGE_GENERATION_TIMEOUT_MS)]),
        });
        if (!repairedUrl) {
          return jsonResponse({ success: false, error: 'Seam repair returned no image.' }, 502);
        }
        repaired = true;
        await env.DB.prepare('UPDATE users SET api_calls_count = api_calls_count + 1, actual_cost_usd = COALESCE(actual_cost_usd, 0) + 0.05 WHERE id = ?')
          .bind(user.id).run();
        const updated = await env.DB.prepare('SELECT credits_balance FROM users WHERE id = ?')
          .bind(user.id).first<{ credits_balance: number }>();
        return jsonResponse({
          success: true,
          imageUrl: repairedUrl,
          remainingCredits: updated?.credits_balance ?? Math.max(0, user.credits_balance - cost),
        });
      } catch (error) {
        return jsonResponse({ success: false, error: error instanceof Error ? error.message : 'Seam repair failed.' }, 502);
      } finally {
        clearTimeout(timer);
        await safety.release().catch(() => {});
        if (!repaired) {
          await env.DB.prepare('UPDATE users SET credits_balance = credits_balance + ? WHERE id = ?').bind(cost, user.id).run();
        }
      }
    }
    return jsonResponse({ error: 'Route not found' }, 404);
  } catch (err: unknown) {
    if (err instanceof RangeError) return jsonResponse({ error: 'Request body is too large.' }, 413);
    if (err instanceof SyntaxError) return jsonResponse({ error: 'Invalid JSON request.' }, 400);
    console.error('[Cloudflare Edge Commercial API]', err);
    return jsonResponse({
      error: 'Internal edge server error',
    }, 500);
  }
};
