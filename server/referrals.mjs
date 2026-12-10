import { consumeLimit } from './risk.mjs';

export const REFERRAL_CREDITS_EACH = 3;
export const REFERRAL_MONTHLY_CAP = 10;
export const REFERRAL_GLOBAL_DAILY_CREDITS_CAP = 150;
export const REFERRAL_SOURCE_DAILY_CAP = 2;
export const SHOWCASE_GLOBAL_DAILY_CREDITS_CAP = 50;

export const DEFAULT_GROWTH_CONFIG = {
  referralEnabled: true,
  referralCreditsEach: REFERRAL_CREDITS_EACH,
  referralMonthlyCap: REFERRAL_MONTHLY_CAP,
  showcaseRewardEnabled: true,
  showcaseRewardCredits: 1,
};
const THIRTY_DAYS_MS = 30 * 86400000;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.org', 'guerrillamail.net',
  'guerrillamail.biz', 'guerrillamailblock.com', 'sharklasers.com', 'grr.la',
  '10minutemail.com', '10minutemail.net', 'tempmail.com', 'temp-mail.org',
  'temp-mail.io', 'yopmail.com', 'yopmail.fr', 'yopmail.net', 'throwawaymail.com',
  'trashmail.com', 'trashmail.net', 'maildrop.cc', 'getnada.com', 'nada.email',
  'dispostable.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com',
  'emailondeck.com', 'burnermail.io', 'mailnesia.com', 'tempail.com',
  'tempr.email', 'dropmail.me', 'harakirimail.com', 'getairmail.com',
  'incognitomail.org', 'mailcatch.com', 'spamgourmet.com', 'mytemp.email',
  'tempmailo.com', 'moakt.com', 'moakt.ws', 'linshi-email.com', 'bccto.me',
  'chacuo.net', '027168.com', 'tmpmail.org', 'tmpmail.net', 'emailfake.com',
  'crazymailing.com', 'mail7.io', 'inboxbear.com', 'tempinbox.com',
]);

export function canonicalEmail(email) {
  if (typeof email !== 'string') return '';
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return '';
  let local = trimmed.slice(0, at);
  let domain = trimmed.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  const plus = local.indexOf('+');
  if (plus !== -1) local = local.slice(0, plus);
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return local ? `${local}@${domain}` : '';
}

export function isDisposableEmail(email) {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return false;
  const domain = trimmed.slice(at + 1);
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

export const referralSchemaStatements = [
  `CREATE TABLE IF NOT EXISTS referrals (
    invitee_id TEXT PRIMARY KEY,
    inviter_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    credits_each INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    rewarded_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS referrals_inviter_idx ON referrals(inviter_id, rewarded_at)`,
];

function clampInt(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

export function sanitizeGrowthConfig(input) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    referralEnabled: typeof src.referralEnabled === 'boolean' ? src.referralEnabled : DEFAULT_GROWTH_CONFIG.referralEnabled,
    referralCreditsEach: clampInt(src.referralCreditsEach, DEFAULT_GROWTH_CONFIG.referralCreditsEach, 0, 50),
    referralMonthlyCap: clampInt(src.referralMonthlyCap, DEFAULT_GROWTH_CONFIG.referralMonthlyCap, 0, 500),
    showcaseRewardEnabled: typeof src.showcaseRewardEnabled === 'boolean' ? src.showcaseRewardEnabled : DEFAULT_GROWTH_CONFIG.showcaseRewardEnabled,
    showcaseRewardCredits: clampInt(src.showcaseRewardCredits, DEFAULT_GROWTH_CONFIG.showcaseRewardCredits, 0, 20),
  };
}

export async function loadGrowthConfig(db) {
  if (!db) return { ...DEFAULT_GROWTH_CONFIG };
  try {
    const row = await db.prepare("SELECT value FROM admin_config WHERE key = 'growth_config'").first();
    if (!row?.value) return { ...DEFAULT_GROWTH_CONFIG };
    return sanitizeGrowthConfig(JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_GROWTH_CONFIG };
  }
}

export async function saveGrowthConfig(db, input) {
  const config = sanitizeGrowthConfig(input);
  await db.prepare(
    `INSERT INTO admin_config (key, value) VALUES ('growth_config', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).bind(JSON.stringify(config)).run();
  return config;
}

export function referralCodeForUser(userId) {
  if (typeof userId !== 'string' || !userId || userId.startsWith('usr_guest')) return '';
  return userId.startsWith('usr_') ? userId.slice(4) : userId;
}

export function normalizeReferralCode(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/^usr_/, '');
  return /^[a-zA-Z0-9_-]{8,32}$/.test(cleaned) ? cleaned : '';
}

export async function recordReferral(db, { inviteeId, referralCode, now = Date.now() }) {
  if (!db || !inviteeId || inviteeId.startsWith('usr_guest')) return false;
  const code = normalizeReferralCode(referralCode);
  if (!code) return false;
  const inviterId = `usr_${code}`;
  if (inviterId === inviteeId) return false;
  const inviter = await db.prepare("SELECT id FROM users WHERE id = ? AND status = 'active'")
    .bind(inviterId).first();
  if (!inviter) return false;
  const res = await db.prepare(
    `INSERT OR IGNORE INTO referrals (invitee_id, inviter_id, status, credits_each, created_at)
     VALUES (?, ?, 'pending', 0, ?)`
  ).bind(inviteeId, inviterId, now).run();
  return Boolean(res?.meta?.changes);
}

async function markReferralBlocked(db, inviteeId) {
  try {
    await db.prepare("UPDATE referrals SET status = 'blocked' WHERE invitee_id = ? AND status = 'pending'")
      .bind(inviteeId).run();
  } catch { /* non-fatal */ }
}

export async function claimReferralReward(db, { inviteeId, source = '', now = Date.now() }) {
  if (!db || !inviteeId || inviteeId.startsWith('usr_guest')) return { rewarded: false, credits: 0 };
  const config = await loadGrowthConfig(db);
  if (!config.referralEnabled || config.referralCreditsEach <= 0 || config.referralMonthlyCap <= 0) {
    return { rewarded: false, credits: 0 };
  }
  const row = await db.prepare(
    "SELECT inviter_id FROM referrals WHERE invitee_id = ? AND status = 'pending'"
  ).bind(inviteeId).first();
  if (!row?.inviter_id || row.inviter_id === inviteeId) return { rewarded: false, credits: 0 };

  // Anti-abuse 1 & 2: block disposable emails, Gmail/+alias self-referrals, and same-IP alt accounts
  const [inviterUser, inviteeUser, inviterVer, inviteeVer] = await Promise.all([
    db.prepare('SELECT email, status FROM users WHERE id = ?').bind(row.inviter_id).first(),
    db.prepare('SELECT email, status FROM users WHERE id = ?').bind(inviteeId).first(),
    db.prepare('SELECT source FROM email_verifications WHERE user_id = ?').bind(row.inviter_id).first().catch(() => null),
    db.prepare('SELECT source FROM email_verifications WHERE user_id = ?').bind(inviteeId).first().catch(() => null),
  ]);
  if (!inviterUser || inviterUser.status !== 'active' || !inviteeUser || inviteeUser.status !== 'active') {
    await markReferralBlocked(db, inviteeId);
    return { rewarded: false, credits: 0, blocked: 'inactive_account' };
  }
  if (isDisposableEmail(inviterUser.email) || isDisposableEmail(inviteeUser.email)) {
    await markReferralBlocked(db, inviteeId);
    return { rewarded: false, credits: 0, blocked: 'disposable_email' };
  }
  const inviterCanon = canonicalEmail(inviterUser.email);
  const inviteeCanon = canonicalEmail(inviteeUser.email);
  if (inviterCanon && inviteeCanon && inviterCanon === inviteeCanon) {
    await markReferralBlocked(db, inviteeId);
    return { rewarded: false, credits: 0, blocked: 'alias_self_referral' };
  }
  const inviterSource = inviterVer?.source || '';
  const inviteeSource = source || inviteeVer?.source || '';
  if (inviterSource && inviteeSource && inviterSource === inviteeSource) {
    await markReferralBlocked(db, inviteeId);
    return { rewarded: false, credits: 0, blocked: 'same_source' };
  }

  // Anti-abuse 3: per-source daily cap & global daily credit circuit breaker
  if (inviteeSource) {
    const sourceOk = await consumeLimit(db, `referral-source:${inviteeSource}`, REFERRAL_SOURCE_DAILY_CAP, 86400000);
    if (!sourceOk) {
      await markReferralBlocked(db, inviteeId);
      return { rewarded: false, credits: 0, blocked: 'source_daily_cap' };
    }
  }
  const totalGrant = config.referralCreditsEach * 2;
  const globalOk = await consumeLimit(db, 'referral-global', REFERRAL_GLOBAL_DAILY_CREDITS_CAP, 86400000, totalGrant);
  if (!globalOk) {
    return { rewarded: false, credits: 0, blocked: 'global_daily_cap' };
  }

  const since = now - THIRTY_DAYS_MS;
  const claim = await db.prepare(
    `UPDATE referrals
     SET status = 'rewarded', credits_each = ?, rewarded_at = ?
     WHERE invitee_id = ? AND status = 'pending'
       AND (SELECT COUNT(*) FROM referrals WHERE inviter_id = ? AND status = 'rewarded' AND rewarded_at > ?) < ?`
  ).bind(config.referralCreditsEach, now, inviteeId, row.inviter_id, since, config.referralMonthlyCap).run();

  if (!claim?.meta?.changes) return { rewarded: false, credits: 0 };

  await db.batch([
    db.prepare("UPDATE users SET credits_balance = credits_balance + ?, credits_total = credits_total + ? WHERE id = ? AND status = 'active'")
      .bind(config.referralCreditsEach, config.referralCreditsEach, row.inviter_id),
    db.prepare("UPDATE users SET credits_balance = credits_balance + ?, credits_total = credits_total + ? WHERE id = ? AND status = 'active'")
      .bind(config.referralCreditsEach, config.referralCreditsEach, inviteeId),
  ]);
  return { rewarded: true, credits: config.referralCreditsEach, inviterId: row.inviter_id };
}

export async function getReferralSummary(db, userId, now = Date.now()) {
  const config = await loadGrowthConfig(db);
  const code = referralCodeForUser(userId);
  if (!db || !code) {
    return {
      enabled: config.referralEnabled,
      code: '',
      invitedCount: 0,
      creditsEarned: 0,
      monthlyRemaining: config.referralMonthlyCap,
      monthlyCap: config.referralMonthlyCap,
      rewardPerInvite: config.referralCreditsEach,
    };
  }
  const since = now - THIRTY_DAYS_MS;
  const [totals, monthly] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(credits_each), 0) AS earned FROM referrals WHERE inviter_id = ? AND status = 'rewarded'")
      .bind(userId).first(),
    db.prepare("SELECT COUNT(*) AS cnt FROM referrals WHERE inviter_id = ? AND status = 'rewarded' AND rewarded_at > ?")
      .bind(userId, since).first(),
  ]);
  const monthlyUsed = Number(monthly?.cnt || 0);
  return {
    enabled: config.referralEnabled,
    code,
    invitedCount: Number(totals?.cnt || 0),
    creditsEarned: Number(totals?.earned || 0),
    monthlyRemaining: Math.max(0, config.referralMonthlyCap - monthlyUsed),
    monthlyCap: config.referralMonthlyCap,
    rewardPerInvite: config.referralCreditsEach,
  };
}

export async function getAdminGrowthOverview(db, now = Date.now()) {
  const config = await loadGrowthConfig(db);
  const since = now - THIRTY_DAYS_MS;
  const safeFirst = async (sql, ...args) => {
    try { return await db.prepare(sql).bind(...args).first(); } catch { return null; }
  };
  const safeAll = async (sql, ...args) => {
    try { return (await db.prepare(sql).bind(...args).all())?.results || []; } catch { return []; }
  };

  const [totals, monthly, listedShares, topInviters, recentReferrals, publicShares] = await Promise.all([
    safeFirst(`SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN status = 'rewarded' THEN 1 ELSE 0 END) AS rewarded,
      SUM(CASE WHEN status = 'blocked' THEN 1 ELSE 0 END) AS blocked,
      COALESCE(SUM(CASE WHEN status = 'rewarded' THEN credits_each * 2 ELSE 0 END), 0) AS total_credits_granted
      FROM referrals`),
    safeFirst("SELECT COUNT(*) AS cnt FROM referrals WHERE status = 'rewarded' AND rewarded_at > ?", since),
    safeFirst('SELECT COUNT(*) AS cnt FROM panorama_shares WHERE listed = 1 AND ready = 1 AND revoked_at IS NULL'),
    safeAll(
      `SELECT r.inviter_id AS userId, u.email, u.name, u.credits_balance AS creditsBalance,
        COUNT(*) AS totalInvited,
        SUM(CASE WHEN r.status = 'rewarded' THEN 1 ELSE 0 END) AS rewardedCount,
        COALESCE(SUM(CASE WHEN r.status = 'rewarded' THEN r.credits_each ELSE 0 END), 0) AS creditsEarned,
        MAX(r.created_at) AS lastInviteAt
       FROM referrals r
       LEFT JOIN users u ON u.id = r.inviter_id
       GROUP BY r.inviter_id
       ORDER BY rewardedCount DESC, totalInvited DESC
       LIMIT 15`
    ),
    safeAll(
      `SELECT r.invitee_id AS inviteeId, r.inviter_id AS inviterId, r.status, r.credits_each AS creditsEach,
        r.created_at AS createdAt, r.rewarded_at AS rewardedAt,
        inviter.email AS inviterEmail, invitee.email AS inviteeEmail
       FROM referrals r
       LEFT JOIN users inviter ON inviter.id = r.inviter_id
       LEFT JOIN users invitee ON invitee.id = r.invitee_id
       ORDER BY r.created_at DESC
       LIMIT 30`
    ),
    safeAll(
      `SELECT s.id, s.title, s.width, s.height, s.created_at AS createdAt,
        COALESCE(s.views, 0) AS views, COALESCE(s.featured, 0) AS featured, u.email AS ownerEmail
       FROM panorama_shares s
       LEFT JOIN users u ON u.id = s.owner_id
       WHERE s.listed = 1 AND s.ready = 1 AND s.revoked_at IS NULL
       ORDER BY featured DESC, s.created_at DESC
       LIMIT 30`
    ),
  ]);

  return {
    config,
    stats: {
      totalReferrals: Number(totals?.total || 0),
      rewardedReferrals: Number(totals?.rewarded || 0),
      blockedReferrals: Number(totals?.blocked || 0),
      rewardedLast30d: Number(monthly?.cnt || 0),
      totalCreditsGranted: Number(totals?.total_credits_granted || 0),
      publicShowcaseCount: Number(listedShares?.cnt || 0),
    },
    topInviters,
    recentReferrals,
    publicShares: publicShares.map(s => ({ ...s, views: Number(s.views || 0), featured: Boolean(s.featured) })),
  };
}
