import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REFERRAL_CREDITS_EACH,
  REFERRAL_MONTHLY_CAP,
  canonicalEmail,
  isDisposableEmail,
  referralCodeForUser,
  normalizeReferralCode,
  recordReferral,
  claimReferralReward,
  getReferralSummary,
  loadGrowthConfig,
  saveGrowthConfig,
} from '../server/referrals.mjs';

function createMockDb(overrides = {}) {
  const users = new Map(overrides.users || [
    ['usr_inviter1234', { id: 'usr_inviter1234', email: 'alice@example.com', status: 'active', credits_balance: 3, credits_total: 3 }],
    ['usr_invitee1234', { id: 'usr_invitee1234', email: 'bob@example.com', status: 'active', credits_balance: 3, credits_total: 3 }],
  ]);
  const verifications = new Map(overrides.verifications || [
    ['usr_inviter1234', { user_id: 'usr_inviter1234', source: 'ip_alice', verified_at: 1_700_000_000_000 }],
    ['usr_invitee1234', { user_id: 'usr_invitee1234', source: 'ip_bob', verified_at: 1_700_000_000_000 }],
  ]);
  const referrals = new Map();
  const adminConfig = new Map();
  const riskCounters = new Map();

  const db = {
    users,
    verifications,
    referrals,
    adminConfig,
    riskCounters,
    prepare(sql) {
      const makeHandlers = (args) => ({
        async first() {
          if (sql.includes("SELECT value FROM admin_config WHERE key = 'growth_config'")) {
            const val = adminConfig.get('growth_config');
            return val !== undefined ? { value: val } : null;
          }
          if (sql.includes("SELECT id FROM users WHERE id = ? AND status = 'active'")) {
            const u = users.get(args[0]);
            return u && u.status === 'active' ? { id: u.id } : null;
          }
          if (sql.includes('SELECT email, status FROM users WHERE id = ?')) {
            const u = users.get(args[0]);
            return u ? { email: u.email, status: u.status } : null;
          }
          if (sql.includes('SELECT source FROM email_verifications WHERE user_id = ?')) {
            const v = verifications.get(args[0]);
            return v ? { source: v.source } : null;
          }
          if (sql.includes("SELECT inviter_id FROM referrals WHERE invitee_id = ? AND status = 'pending'")) {
            const r = referrals.get(args[0]);
            return r && r.status === 'pending' ? { inviter_id: r.inviter_id } : null;
          }
          if (sql.includes('COALESCE(SUM(credits_each), 0) AS earned')) {
            let cnt = 0; let earned = 0;
            for (const r of referrals.values()) {
              if (r.inviter_id === args[0] && r.status === 'rewarded') { cnt++; earned += r.credits_each; }
            }
            return { cnt, earned };
          }
          if (sql.includes('AND rewarded_at > ?')) {
            let cnt = 0;
            for (const r of referrals.values()) {
              if (r.inviter_id === args[0] && r.status === 'rewarded' && r.rewarded_at > args[1]) cnt++;
            }
            return { cnt };
          }
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO risk_counters')) {
            // consumeLimit(db, key, limit, windowMs, amount):
            // INSERT INTO risk_counters(key,used,expires_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE ... WHERE ...
            const [key, amount, expiresAt, nowCheck, , , , limit] = args;
            const cur = riskCounters.get(key);
            if (!cur || cur.expires_at <= nowCheck) {
              if (amount > limit) return { meta: { changes: 0 } };
              riskCounters.set(key, { used: amount, expires_at: expiresAt });
              return { meta: { changes: 1 } };
            }
            if (cur.used + amount > limit) return { meta: { changes: 0 } };
            cur.used += amount;
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO admin_config (key, value) VALUES ('growth_config'")) {
            adminConfig.set('growth_config', args[0]);
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT OR IGNORE INTO referrals')) {
            const [invitee_id, inviter_id, created_at] = args;
            if (referrals.has(invitee_id)) return { meta: { changes: 0 } };
            referrals.set(invitee_id, { invitee_id, inviter_id, status: 'pending', credits_each: 0, created_at, rewarded_at: null });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("UPDATE referrals SET status = 'blocked'")) {
            const row = referrals.get(args[0]);
            if (row && row.status === 'pending') {
              row.status = 'blocked';
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes("UPDATE referrals\n     SET status = 'rewarded'")) {
            const [credits_each, rewarded_at, invitee_id, inviter_id, since, cap] = args;
            const row = referrals.get(invitee_id);
            if (!row || row.status !== 'pending') return { meta: { changes: 0 } };
            let monthlyCount = 0;
            for (const r of referrals.values()) {
              if (r.inviter_id === inviter_id && r.status === 'rewarded' && r.rewarded_at > since) monthlyCount++;
            }
            if (monthlyCount >= cap) return { meta: { changes: 0 } };
            row.status = 'rewarded';
            row.credits_each = credits_each;
            row.rewarded_at = rewarded_at;
            return { meta: { changes: 1 } };
          }
          if (sql.includes('UPDATE users SET credits_balance = credits_balance + ?')) {
            const [delta1, delta2, id] = args;
            const u = users.get(id);
            if (!u || u.status !== 'active') return { meta: { changes: 0 } };
            u.credits_balance += delta1;
            u.credits_total += delta2;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
      });
      return {
        ...makeHandlers([]),
        bind(...args) { return makeHandlers(args); },
      };
    },
    async batch(statements) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  };
  return db;
}

test('email canonicalization, disposable detection, and referral code helpers work accurately', () => {
  assert.equal(canonicalEmail('A.B.C+test@gmail.com'), 'abc@gmail.com');
  assert.equal(canonicalEmail('abc@googlemail.com'), 'abc@gmail.com');
  assert.equal(canonicalEmail('user+promo@outlook.com'), 'user@outlook.com');
  assert.equal(isDisposableEmail('spam@mailinator.com'), true);
  assert.equal(isDisposableEmail('temp@yopmail.com'), true);
  assert.equal(isDisposableEmail('real@gmail.com'), false);
  assert.equal(referralCodeForUser('usr_abcd1234efgh'), 'abcd1234efgh');
  assert.equal(referralCodeForUser('usr_guest_123'), '');
  assert.equal(normalizeReferralCode('usr_abcd1234efgh'), 'abcd1234efgh');
  assert.equal(normalizeReferralCode('bad!code'), '');
});

test('recordReferral and claimReferralReward grant both users once and block self-referral', async () => {
  const db = createMockDb();
  const now = 1_700_000_000_000;

  assert.equal(await recordReferral(db, { inviteeId: 'usr_inviter1234', referralCode: 'inviter1234', now }), false);
  assert.equal(await recordReferral(db, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now }), true);
  assert.equal(await recordReferral(db, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now }), false);

  const first = await claimReferralReward(db, { inviteeId: 'usr_invitee1234', source: 'ip_bob', now });
  assert.equal(first.rewarded, true);
  assert.equal(first.credits, REFERRAL_CREDITS_EACH);
  assert.equal(db.users.get('usr_inviter1234').credits_balance, 3 + REFERRAL_CREDITS_EACH);
  assert.equal(db.users.get('usr_invitee1234').credits_balance, 3 + REFERRAL_CREDITS_EACH);

  const second = await claimReferralReward(db, { inviteeId: 'usr_invitee1234', source: 'ip_bob', now });
  assert.equal(second.rewarded, false);

  const summary = await getReferralSummary(db, 'usr_inviter1234', now);
  assert.equal(summary.invitedCount, 1);
  assert.equal(summary.creditsEarned, REFERRAL_CREDITS_EACH);
  assert.equal(summary.monthlyRemaining, REFERRAL_MONTHLY_CAP - 1);
});

test('anti-abuse blocks same-IP alt accounts, Gmail alias self-referrals, and disposable emails', async () => {
  const now = 1_700_000_000_000;

  // 1. Same IP source
  const dbSameIp = createMockDb({
    verifications: [
      ['usr_inviter1234', { user_id: 'usr_inviter1234', source: 'ip_same', verified_at: now }],
      ['usr_invitee1234', { user_id: 'usr_invitee1234', source: 'ip_same', verified_at: now }],
    ],
  });
  await recordReferral(dbSameIp, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now });
  const sameIpRes = await claimReferralReward(dbSameIp, { inviteeId: 'usr_invitee1234', source: 'ip_same', now });
  assert.equal(sameIpRes.rewarded, false);
  assert.equal(sameIpRes.blocked, 'same_source');
  assert.equal(dbSameIp.referrals.get('usr_invitee1234').status, 'blocked');

  // 2. Gmail +alias / dot variant
  const dbAlias = createMockDb({
    users: [
      ['usr_inviter1234', { id: 'usr_inviter1234', email: 'john.doe@gmail.com', status: 'active', credits_balance: 3, credits_total: 3 }],
      ['usr_invitee1234', { id: 'usr_invitee1234', email: 'johndoe+alt1@gmail.com', status: 'active', credits_balance: 3, credits_total: 3 }],
    ],
  });
  await recordReferral(dbAlias, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now });
  const aliasRes = await claimReferralReward(dbAlias, { inviteeId: 'usr_invitee1234', source: 'ip_bob', now });
  assert.equal(aliasRes.rewarded, false);
  assert.equal(aliasRes.blocked, 'alias_self_referral');

  // 3. Disposable email
  const dbDisp = createMockDb({
    users: [
      ['usr_inviter1234', { id: 'usr_inviter1234', email: 'alice@example.com', status: 'active', credits_balance: 3, credits_total: 3 }],
      ['usr_invitee1234', { id: 'usr_invitee1234', email: 'bot123@mailinator.com', status: 'active', credits_balance: 3, credits_total: 3 }],
    ],
  });
  await recordReferral(dbDisp, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now });
  const dispRes = await claimReferralReward(dbDisp, { inviteeId: 'usr_invitee1234', source: 'ip_bob', now });
  assert.equal(dispRes.rewarded, false);
  assert.equal(dispRes.blocked, 'disposable_email');
});

test('claimReferralReward enforces monthly cap and dynamic growth config', async () => {
  const db = createMockDb();
  const now = 1_700_000_000_000;
  await saveGrowthConfig(db, { referralEnabled: false, referralCreditsEach: 5, referralMonthlyCap: 20, showcaseRewardEnabled: false, showcaseRewardCredits: 2 });
  assert.equal((await loadGrowthConfig(db)).referralEnabled, false);

  await recordReferral(db, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now });
  assert.equal((await claimReferralReward(db, { inviteeId: 'usr_invitee1234', source: 'ip_bob', now })).rewarded, false);

  await saveGrowthConfig(db, { referralEnabled: true, referralCreditsEach: 5, referralMonthlyCap: 20, showcaseRewardEnabled: true, showcaseRewardCredits: 2 });
  const res = await claimReferralReward(db, { inviteeId: 'usr_invitee1234', source: 'ip_bob', now });
  assert.equal(res.rewarded, true);
  assert.equal(res.credits, 5);
  assert.equal(db.users.get('usr_inviter1234').credits_balance, 8);
});
