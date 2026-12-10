import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REFERRAL_CREDITS_EACH,
  REFERRAL_MONTHLY_CAP,
  referralCodeForUser,
  normalizeReferralCode,
  recordReferral,
  claimReferralReward,
  getReferralSummary,
  loadGrowthConfig,
  saveGrowthConfig,
} from '../server/referrals.mjs';

function createMockDb() {
  const users = new Map([
    ['usr_inviter1234', { id: 'usr_inviter1234', status: 'active', credits_balance: 3, credits_total: 3 }],
    ['usr_invitee1234', { id: 'usr_invitee1234', status: 'active', credits_balance: 3, credits_total: 3 }],
  ]);
  const referrals = new Map();
  const adminConfig = new Map();

  const db = {
    users,
    referrals,
    adminConfig,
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

test('referral code helpers validate format and strip usr_ prefix', () => {
  assert.equal(referralCodeForUser('usr_abcd1234efgh'), 'abcd1234efgh');
  assert.equal(referralCodeForUser('usr_guest_123'), '');
  assert.equal(normalizeReferralCode('usr_abcd1234efgh'), 'abcd1234efgh');
  assert.equal(normalizeReferralCode('bad!code'), '');
  assert.equal(normalizeReferralCode('short'), '');
});

test('recordReferral and claimReferralReward grant both users once and block self-referral', async () => {
  const db = createMockDb();
  const now = 1_700_000_000_000;

  assert.equal(await recordReferral(db, { inviteeId: 'usr_inviter1234', referralCode: 'inviter1234', now }), false);
  assert.equal(await recordReferral(db, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now }), true);
  assert.equal(await recordReferral(db, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now }), false);

  const first = await claimReferralReward(db, { inviteeId: 'usr_invitee1234', now });
  assert.equal(first.rewarded, true);
  assert.equal(first.credits, REFERRAL_CREDITS_EACH);
  assert.equal(db.users.get('usr_inviter1234').credits_balance, 3 + REFERRAL_CREDITS_EACH);
  assert.equal(db.users.get('usr_invitee1234').credits_balance, 3 + REFERRAL_CREDITS_EACH);

  // Idempotent: second claim does nothing
  const second = await claimReferralReward(db, { inviteeId: 'usr_invitee1234', now });
  assert.equal(second.rewarded, false);

  const summary = await getReferralSummary(db, 'usr_inviter1234', now);
  assert.equal(summary.invitedCount, 1);
  assert.equal(summary.creditsEarned, REFERRAL_CREDITS_EACH);
  assert.equal(summary.monthlyRemaining, REFERRAL_MONTHLY_CAP - 1);
});

test('claimReferralReward enforces monthly cap per inviter', async () => {
  const db = createMockDb();
  const now = 1_700_000_000_000;
  for (let i = 0; i < REFERRAL_MONTHLY_CAP; i++) {
    db.referrals.set(`usr_prev_${i}`, {
      invitee_id: `usr_prev_${i}`,
      inviter_id: 'usr_inviter1234',
      status: 'rewarded',
      credits_each: REFERRAL_CREDITS_EACH,
      created_at: now - 1000,
      rewarded_at: now - 1000,
    });
  }
  await recordReferral(db, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now });
  const capped = await claimReferralReward(db, { inviteeId: 'usr_invitee1234', now });
  assert.equal(capped.rewarded, false);
});

test('dynamic growth config toggles and custom credit amounts take effect immediately', async () => {
  const db = createMockDb();
  const now = 1_700_000_000_000;

  await saveGrowthConfig(db, { referralEnabled: false, referralCreditsEach: 5, referralMonthlyCap: 20, showcaseRewardEnabled: false, showcaseRewardCredits: 2 });
  const loaded = await loadGrowthConfig(db);
  assert.equal(loaded.referralEnabled, false);
  assert.equal(loaded.referralCreditsEach, 5);
  assert.equal(loaded.showcaseRewardEnabled, false);

  await recordReferral(db, { inviteeId: 'usr_invitee1234', referralCode: 'inviter1234', now });
  const disabledRes = await claimReferralReward(db, { inviteeId: 'usr_invitee1234', now });
  assert.equal(disabledRes.rewarded, false);

  await saveGrowthConfig(db, { referralEnabled: true, referralCreditsEach: 5, referralMonthlyCap: 20, showcaseRewardEnabled: true, showcaseRewardCredits: 2 });
  const enabledRes = await claimReferralReward(db, { inviteeId: 'usr_invitee1234', now });
  assert.equal(enabledRes.rewarded, true);
  assert.equal(enabledRes.credits, 5);
  assert.equal(db.users.get('usr_inviter1234').credits_balance, 8);
  assert.equal(db.users.get('usr_invitee1234').credits_balance, 8);
});
