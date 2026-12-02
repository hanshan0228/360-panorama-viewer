import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, __resetEdgeRateLimits } from '../functions/api/[[route]].ts';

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
      try { const results = statements.map(statement => statement.execute()); database.exec('COMMIT'); return results; }
      catch (error) { database.exec('ROLLBACK'); throw error; }
    },
  };
}

test('anonymous preview endpoint is disabled and requires account registration', async testContext => {
  const database = new DatabaseSync(':memory:');
  const db = sqliteD1(database);
  testContext.after(() => database.close());
  testContext.mock.method(globalThis, 'fetch', () => {
    assert.fail('Disabled /api/preview must never invoke upstream models');
  });

  const response = await onRequest({
    request: new Request('https://review.example/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' },
      body: JSON.stringify({ prompt: 'a quiet beach at sunset' }),
    }),
    env: { DB: db, GENERATION_ENABLED: 'true', FREE_TRIAL_ENABLED: 'true' },
  });
  const data = await response.json();
  assert.equal(response.status, 403);
  assert.equal(data.success, false);
  assert.equal(data.code, 'REGISTRATION_REQUIRED');
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM users').get().count, 0);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM risk_counters').get().count, 0);
});
