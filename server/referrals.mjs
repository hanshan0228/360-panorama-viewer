export const REFERRAL_CREDITS_EACH = 3;
export const REFERRAL_MONTHLY_CAP = 10;
const THIRTY_DAYS_MS = 30 * 86400000;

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

export async function claimReferralReward(db, { inviteeId, now = Date.now() }) {
  if (!db || !inviteeId || inviteeId.startsWith('usr_guest')) return { rewarded: false, credits: 0 };
  const row = await db.prepare(
    "SELECT inviter_id FROM referrals WHERE invitee_id = ? AND status = 'pending'"
  ).bind(inviteeId).first();
  if (!row?.inviter_id || row.inviter_id === inviteeId) return { rewarded: false, credits: 0 };

  const since = now - THIRTY_DAYS_MS;
  const claim = await db.prepare(
    `UPDATE referrals
     SET status = 'rewarded', credits_each = ?, rewarded_at = ?
     WHERE invitee_id = ? AND status = 'pending'
       AND (SELECT COUNT(*) FROM referrals WHERE inviter_id = ? AND status = 'rewarded' AND rewarded_at > ?) < ?`
  ).bind(REFERRAL_CREDITS_EACH, now, inviteeId, row.inviter_id, since, REFERRAL_MONTHLY_CAP).run();

  if (!claim?.meta?.changes) return { rewarded: false, credits: 0 };

  await db.batch([
    db.prepare('UPDATE users SET credits_balance = credits_balance + ?, credits_total = credits_total + ? WHERE id = ? AND status = \'active\'')
      .bind(REFERRAL_CREDITS_EACH, REFERRAL_CREDITS_EACH, row.inviter_id),
    db.prepare('UPDATE users SET credits_balance = credits_balance + ?, credits_total = credits_total + ? WHERE id = ? AND status = \'active\'')
      .bind(REFERRAL_CREDITS_EACH, REFERRAL_CREDITS_EACH, inviteeId),
  ]);
  return { rewarded: true, credits: REFERRAL_CREDITS_EACH, inviterId: row.inviter_id };
}

export async function getReferralSummary(db, userId, now = Date.now()) {
  const code = referralCodeForUser(userId);
  if (!db || !code) {
    return { code: '', invitedCount: 0, creditsEarned: 0, monthlyRemaining: REFERRAL_MONTHLY_CAP, rewardPerInvite: REFERRAL_CREDITS_EACH };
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
    code,
    invitedCount: Number(totals?.cnt || 0),
    creditsEarned: Number(totals?.earned || 0),
    monthlyRemaining: Math.max(0, REFERRAL_MONTHLY_CAP - monthlyUsed),
    rewardPerInvite: REFERRAL_CREDITS_EACH,
  };
}
