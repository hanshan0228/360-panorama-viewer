import {
  WORK_STORAGE_LIMIT,
  R2_WORK_STORAGE_LIMIT,
  FREE_WORK_RETENTION_DAYS,
  STALE_RESERVATION_MS,
  FREE_EVICTION_MIN_AGE_MS,
  ensureByteAccounting,
} from './storageBudget.mjs';
import { initRisk, consumeLimit } from './risk.mjs';
import { inspectImageResolution } from '../src/utils/imageModelRequest.mjs';

const PART_SIZE = 4 * 1024 * 1024;
const MAX_DATA_URL = 64 * 1024 * 1024;
const MAX_THUMBNAIL_BODY = 32 * 1024;
const THUMBNAIL_STORAGE_LIMIT = 16 * 1024 * 1024;
const DAY_MS = 86_400_000;
const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow' };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });

export const workSchema = `CREATE TABLE IF NOT EXISTS panorama_works (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, prompt TEXT NOT NULL, model TEXT NOT NULL,
 resolution TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, mime TEXT NOT NULL,
 parts INTEGER NOT NULL, created_at INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0,
 deleted_at INTEGER, stored_bytes INTEGER NOT NULL DEFAULT 67108864, thumbnail TEXT,
 storage_backend TEXT NOT NULL DEFAULT 'kv'
)`;

const siteLimitFor = (r2) => (r2 ? R2_WORK_STORAGE_LIMIT : WORK_STORAGE_LIMIT);

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

async function init(db) {
  await db.prepare(workSchema).run();
  await ensureByteAccounting(db, 'panorama_works', 67108864);
  const columns = await db.prepare('PRAGMA table_info(panorama_works)').all();
  if (!columns.results.some(column => column.name === 'thumbnail')) {
    try { await db.prepare('ALTER TABLE panorama_works ADD COLUMN thumbnail TEXT').run(); }
    catch (error) {
      const current = await db.prepare('PRAGMA table_info(panorama_works)').all();
      if (!current.results.some(column => column.name === 'thumbnail')) throw error;
    }
  }
  if (!columns.results.some(column => column.name === 'storage_backend')) {
    try { await db.prepare("ALTER TABLE panorama_works ADD COLUMN storage_backend TEXT NOT NULL DEFAULT 'kv'").run(); }
    catch (error) {
      const current = await db.prepare('PRAGMA table_info(panorama_works)').all();
      if (!current.results.some(column => column.name === 'storage_backend')) throw error;
    }
  }
  await db.prepare('CREATE INDEX IF NOT EXISTS panorama_works_owner ON panorama_works(owner_id, created_at)').run();
}

const primary = db => (db.withSession ? db.withSession('first-primary') : db);

async function usersTableHasPlan(db) {
  try {
    const cols = await db.prepare('PRAGMA table_info(users)').all();
    return Boolean(cols.results?.some(c => c.name === 'plan'));
  } catch {
    return false;
  }
}

async function deleteWorkObjects(storage, r2, work) {
  const backend = work.storage_backend === 'r2' ? 'r2' : 'kv';
  if (backend === 'r2') {
    if (!r2) return false;
    try {
      await r2.delete(`work/${work.id}`);
      return true;
    } catch {
      return false;
    }
  }
  if (!storage) return false;
  const parts = Math.max(0, Number(work.parts) || 0);
  const cleaned = await Promise.allSettled(
    Array.from({ length: parts }, (_, i) => storage.delete(`work:${work.id}:${i}`))
  );
  return cleaned.every(result => result.status === 'fulfilled');
}

async function markRowDeletedWithEmptyThumb(db, workId, now) {
  try {
    await db.prepare('UPDATE panorama_works SET deleted_at = ?, thumbnail = NULL WHERE id = ? AND deleted_at IS NULL').bind(now, workId).run();
  } catch {
    await db.prepare("UPDATE panorama_works SET deleted_at = ?, thumbnail = '' WHERE id = ? AND deleted_at IS NULL").bind(now, workId).run();
  }
}

async function cleanupDeletedWork(db, storage, work, r2 = null) {
  const ok = await deleteWorkObjects(storage, r2, work);
  if (ok) {
    await db.prepare('UPDATE panorama_works SET stored_bytes = 0 WHERE id = ? AND deleted_at IS NOT NULL').bind(work.id).run();
  }
  return ok;
}

async function cleanupPendingTombstones(db, storage, { r2 = null, limit = 10 } = {}) {
  const pending = await db.prepare(
    'SELECT id, parts, stored_bytes, storage_backend FROM panorama_works WHERE deleted_at IS NOT NULL AND stored_bytes > 0 ORDER BY stored_bytes DESC LIMIT ?'
  ).bind(limit).all();
  let cleaned = 0;
  let bytesFreed = 0;
  for (const work of pending.results || []) {
    if (await cleanupDeletedWork(db, storage, work, r2)) {
      cleaned += 1;
      bytesFreed += Number(work.stored_bytes || 0);
    }
  }
  return { cleaned, bytesFreed };
}

async function cleanupStaleUnfinishedWorks(db, storage, { r2 = null, maxAgeMs = STALE_RESERVATION_MS, limit = 10, now = Date.now() } = {}) {
  const cutoff = now - maxAgeMs;
  const stale = await db.prepare(
    'SELECT id, parts, stored_bytes, storage_backend FROM panorama_works WHERE ready = 0 AND deleted_at IS NULL AND created_at < ? ORDER BY created_at ASC LIMIT ?'
  ).bind(cutoff, limit).all();
  let cleaned = 0;
  let bytesFreed = 0;
  for (const work of stale.results || []) {
    const claimed = await db.prepare(
      'UPDATE panorama_works SET deleted_at = ? WHERE id = ? AND ready = 0 AND deleted_at IS NULL'
    ).bind(now, work.id).run().catch(() => null);
    if (!claimed?.meta?.changes) continue;
    if (await cleanupDeletedWork(db, storage, work, r2)) {
      cleaned += 1;
      bytesFreed += Number(work.stored_bytes || 0);
    }
  }
  return { cleaned, bytesFreed };
}

async function evictFreeWorks(db, storage, {
  r2 = null,
  minAgeMs = FREE_WORK_RETENTION_DAYS * DAY_MS,
  targetBytes = Infinity,
  maxCount = 10,
  excludeOwnerId = null,
  now = Date.now(),
} = {}) {
  if (!(await usersTableHasPlan(db))) return { evicted: 0, bytesFreed: 0 };
  const cutoff = now - minAgeMs;
  const sql = excludeOwnerId
    ? `SELECT w.id, w.parts, w.stored_bytes, w.storage_backend
       FROM panorama_works w JOIN users u ON u.id = w.owner_id
       WHERE w.ready = 1 AND w.deleted_at IS NULL AND w.stored_bytes > 0
         AND u.plan = 'free' AND w.created_at < ? AND w.owner_id != ?
       ORDER BY w.created_at ASC LIMIT ?`
    : `SELECT w.id, w.parts, w.stored_bytes, w.storage_backend
       FROM panorama_works w JOIN users u ON u.id = w.owner_id
       WHERE w.ready = 1 AND w.deleted_at IS NULL AND w.stored_bytes > 0
         AND u.plan = 'free' AND w.created_at < ?
       ORDER BY w.created_at ASC LIMIT ?`;
  const rows = excludeOwnerId
    ? await db.prepare(sql).bind(cutoff, excludeOwnerId, maxCount).all()
    : await db.prepare(sql).bind(cutoff, maxCount).all();

  let evicted = 0;
  let bytesFreed = 0;
  for (const work of rows.results || []) {
    if (bytesFreed >= targetBytes) break;
    await markRowDeletedWithEmptyThumb(db, work.id, now);
    if (await cleanupDeletedWork(db, storage, work, r2)) {
      evicted += 1;
      bytesFreed += Number(work.stored_bytes || 0);
    }
  }
  return { evicted, bytesFreed };
}

export async function runWorkStorageMaintenance({
  db,
  storage,
  r2 = null,
  freeOlderThanDays = FREE_WORK_RETENTION_DAYS,
  highWatermarkRatio = 0.85,
  targetRatio = 0.75,
  maxDeletes = 20,
  now = Date.now(),
} = {}) {
  if (!db || (!storage && !r2)) {
    return { skipped: true, reason: 'storage_unavailable' };
  }
  db = primary(db);
  await init(db);

  const siteLimit = siteLimitFor(r2);
  let budget = Math.max(1, Number(maxDeletes) || 20);

  const tomb = await cleanupPendingTombstones(db, storage, { r2, limit: budget });
  budget = Math.max(0, budget - tomb.cleaned);

  const stale = budget > 0
    ? await cleanupStaleUnfinishedWorks(db, storage, { r2, limit: budget, now })
    : { cleaned: 0, bytesFreed: 0 };
  budget = Math.max(0, budget - stale.cleaned);

  const retentionDays = Math.max(1, Number(freeOlderThanDays) || FREE_WORK_RETENTION_DAYS);
  const expired = budget > 0
    ? await evictFreeWorks(db, storage, { r2, minAgeMs: retentionDays * DAY_MS, targetBytes: Infinity, maxCount: budget, now })
    : { evicted: 0, bytesFreed: 0 };
  budget = Math.max(0, budget - expired.evicted);

  let usedRow = await db.prepare('SELECT COALESCE(SUM(stored_bytes), 0) AS bytes FROM panorama_works').first();
  let usedBytes = Number(usedRow?.bytes || 0);

  let watermark = { evicted: 0, bytesFreed: 0 };
  if (budget > 0 && usedBytes > Math.floor(siteLimit * highWatermarkRatio)) {
    const needToFree = usedBytes - Math.floor(siteLimit * targetRatio);
    watermark = await evictFreeWorks(db, storage, {
      r2,
      minAgeMs: 7 * DAY_MS,
      targetBytes: needToFree,
      maxCount: budget,
      now,
    });
    usedRow = await db.prepare('SELECT COALESCE(SUM(stored_bytes), 0) AS bytes FROM panorama_works').first();
    usedBytes = Number(usedRow?.bytes || 0);
  }

  return {
    backend: r2 ? 'r2' : 'kv',
    tombstonesCleaned: tomb.cleaned,
    staleCleaned: stale.cleaned,
    expiredFreeCleaned: expired.evicted,
    watermarkEvicted: watermark.evicted,
    bytesFreed: tomb.bytesFreed + stale.bytesFreed + expired.bytesFreed + watermark.bytesFreed,
    usedBytesAfter: usedBytes,
    limitBytes: siteLimit,
  };
}

export async function getWorkStorageStats({ db, r2 = null, now = Date.now() }) {
  db = primary(db);
  await init(db);
  const siteLimit = siteLimitFor(r2);
  const summary = await db.prepare(`
    SELECT
      COALESCE(SUM(stored_bytes), 0) AS used_bytes,
      SUM(CASE WHEN ready = 1 AND deleted_at IS NULL THEN 1 ELSE 0 END) AS active_count,
      SUM(CASE WHEN ready = 0 AND deleted_at IS NULL THEN 1 ELSE 0 END) AS unready_count,
      COALESCE(SUM(CASE WHEN ready = 0 AND deleted_at IS NULL THEN stored_bytes ELSE 0 END), 0) AS unready_bytes,
      SUM(CASE WHEN deleted_at IS NOT NULL AND stored_bytes > 0 THEN 1 ELSE 0 END) AS tombstone_count,
      COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL AND stored_bytes > 0 THEN stored_bytes ELSE 0 END), 0) AS tombstone_bytes
    FROM panorama_works
  `).first();

  let reclaimableFree30dCount = 0;
  let reclaimableFree30dBytes = 0;
  if (await usersTableHasPlan(db)) {
    const free30d = await db.prepare(`
      SELECT COUNT(*) AS cnt, COALESCE(SUM(w.stored_bytes), 0) AS bytes
      FROM panorama_works w JOIN users u ON u.id = w.owner_id
      WHERE w.ready = 1 AND w.deleted_at IS NULL AND w.stored_bytes > 0
        AND u.plan = 'free' AND w.created_at < ?
    `).bind(now - FREE_WORK_RETENTION_DAYS * DAY_MS).first();
    reclaimableFree30dCount = Number(free30d?.cnt || 0);
    reclaimableFree30dBytes = Number(free30d?.bytes || 0);
  }

  const usedBytes = Number(summary?.used_bytes || 0);
  return {
    backend: r2 ? 'r2' : 'kv',
    usedBytes,
    limitBytes: siteLimit,
    usagePct: siteLimit > 0 ? Math.min(100, Math.round((usedBytes / siteLimit) * 1000) / 10) : 0,
    activeCount: Number(summary?.active_count || 0),
    unreadyCount: Number(summary?.unready_count || 0),
    unreadyBytes: Number(summary?.unready_bytes || 0),
    tombstoneCount: Number(summary?.tombstone_count || 0),
    tombstoneBytes: Number(summary?.tombstone_bytes || 0),
    reclaimableFree30dCount,
    reclaimableFree30dBytes,
  };
}

export async function adminDeleteWork({ db, storage, r2 = null, workId }) {
  if (!db || (!storage && !r2)) return { success: false, error: 'Storage unavailable', status: 503 };
  if (!/^[a-f0-9]{32}$/.test(String(workId || ''))) return { success: false, error: 'Invalid work id', status: 400 };
  db = primary(db);
  await init(db);
  const work = await db.prepare(
    'SELECT id, parts, stored_bytes, storage_backend, deleted_at FROM panorama_works WHERE id = ?'
  ).bind(workId).first();
  if (!work) return { success: false, error: 'Work not found', status: 404 };
  const now = Date.now();
  await markRowDeletedWithEmptyThumb(db, work.id, now);
  const physicalDeleted = await cleanupDeletedWork(db, storage, work, r2);
  return {
    success: true,
    id: work.id,
    physicalDeleted,
    bytesFreed: physicalDeleted ? Number(work.stored_bytes || 0) : 0,
  };
}

export async function readWorkOriginalStream({ work, storage, r2 = null, extraHeaders = {}, missingKvStatus = 503 }) {
  const safeMime = /^image\/(?:png|jpeg|webp)$/.test(String(work.mime || '')) ? work.mime : 'image/png';
  const responseHeaders = { ...headers, ...extraHeaders };

  if (work.storage_backend === 'r2') {
    if (!r2) return new Response(JSON.stringify({ error: 'R2 storage is unavailable on this server.' }), { status: 503, headers: responseHeaders });
    const obj = await r2.get(`work/${work.id}`);
    if (!obj) return new Response(JSON.stringify({ error: 'This original is no longer in cloud storage.' }), { status: 404, headers: responseHeaders });
    const buf = new Uint8Array(await obj.arrayBuffer());
    const b64 = bytesToBase64(buf);
    return new Response(JSON.stringify({ imageUrl: `data:${safeMime};base64,${b64}` }), { status: 200, headers: responseHeaders });
  }

  if (!storage) return new Response(JSON.stringify({ error: 'Private cloud history is unavailable on this server.' }), { status: 503, headers: responseHeaders });
  let first = await storage.get(`work:${work.id}:0`, 'text');
  if (!first) {
    const msg = missingKvStatus === 404
      ? 'Original image is no longer in KV storage.'
      : 'This original is still becoming available. Try again shortly.';
    return new Response(JSON.stringify({ error: msg }), { status: missingKvStatus, headers: responseHeaders });
  }
  let index = -1;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        if (index === -1) { controller.enqueue(encoder.encode(`{"imageUrl":"data:${safeMime};base64,`)); index = 0; return; }
        if (index >= work.parts) { controller.enqueue(encoder.encode('"}')); controller.close(); return; }
        const part = index === 0 ? first : await storage.get(`work:${work.id}:${index}`, 'text');
        if (!part) throw new Error('Image storage is still propagating');
        controller.enqueue(encoder.encode(part));
        first = null;
        index++;
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(stream, { headers: responseHeaders });
}

/** Save the exact model original privately. Storage failure must never discard a generated image. */
export async function saveGeneratedWork({ db, storage, r2 = null, user, imageUrl, prompt, model, resolution }) {
  if (!user?.id || user.id.startsWith('usr_guest')) return { saved: false, error: 'Guest results are not saved. Download this image; sign in to save future generations privately.' };
  if (!db || (!storage && !r2)) return { saved: false, error: 'Cloud history is unavailable. Download this image before leaving the page.' };
  if (typeof imageUrl !== 'string' || imageUrl.length > MAX_DATA_URL) return { saved: false, error: 'This original exceeds the 48 MB cloud limit. Download it before leaving the page.' };
  const match = imageUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  const dimensions = inspectImageResolution(imageUrl, resolution);
  if (!match || !dimensions.width || !dimensions.height || dimensions.width * dimensions.height > 64 * 1024 * 1024) return { saved: false, error: 'This model original cannot be archived automatically. Download it before leaving the page.' };

  const sourceDb = db;
  db = primary(db);
  const useR2 = Boolean(r2);
  const backend = useR2 ? 'r2' : 'kv';
  const siteLimit = siteLimitFor(r2);
  const id = crypto.randomUUID().replaceAll('-', '');
  const data = match[2];
  const binaryBytes = useR2 ? base64ToBytes(data) : null;
  const storedBytes = useR2 ? binaryBytes.byteLength : data.length;
  const parts = useR2 ? 1 : Math.ceil(data.length / PART_SIZE);
  const createdAt = Date.now();
  const keys = useR2 ? [`work/${id}`] : Array.from({ length: parts }, (_, i) => `work:${id}:${i}`);
  let reserved = false;

  try {
    await init(db);
    const personalLimit = user.plan && user.plan !== 'free' ? 512 * 1024 * 1024 : 128 * 1024 * 1024;
    const reserve = () => db.prepare(`INSERT INTO panorama_works (id,owner_id,prompt,model,resolution,width,height,mime,parts,created_at,stored_bytes,storage_backend)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE
      (SELECT COALESCE(SUM(stored_bytes),0) FROM panorama_works) + ? <= ? AND
      (SELECT COALESCE(SUM(stored_bytes),0) FROM panorama_works WHERE owner_id = ?) + ? <= ? AND
      (SELECT COUNT(*) FROM panorama_works WHERE owner_id = ? AND deleted_at IS NULL) < 50 AND
      EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'active')`)
      .bind(
        id, user.id, String(prompt || '').slice(0, 5000), String(model || '').slice(0, 200), resolution,
        dimensions.width, dimensions.height, match[1], parts, createdAt, storedBytes, backend,
        storedBytes, siteLimit, user.id, storedBytes, personalLimit, user.id, user.id
      ).run();

    const attemptReserve = async () => {
      try { return await reserve(); }
      catch (error) {
        // No storage writes have started. Only release a matching unfinished reservation;
        // an unavailable primary or an uncertain delete leaves it for reconciliation.
        try {
          const fresh = primary(sourceDb);
          const work = await fresh.prepare('SELECT owner_id, ready, deleted_at, created_at FROM panorama_works WHERE id = ?').bind(id).first();
          if (work?.owner_id === user.id && work.ready === 0 && work.deleted_at === null && work.created_at === createdAt) {
            await fresh.prepare('DELETE FROM panorama_works WHERE id = ? AND owner_id = ? AND ready = 0 AND deleted_at IS NULL AND created_at = ?').bind(id, user.id, createdAt).run();
          }
        } catch { /* Keep the reservation if reconciliation is uncertain. */ }
        throw error;
      }
    };

    let result = await attemptReserve();
    if (!result.meta.changes) {
      let freedAny = false;
      try {
        const tomb = await cleanupPendingTombstones(db, storage, { r2, limit: 10 });
        const stale = await cleanupStaleUnfinishedWorks(db, storage, { r2, limit: 5, now: createdAt });
        freedAny = tomb.cleaned > 0 || stale.cleaned > 0;
      } catch {
        console.error('[private-library] deferred cleanup failed');
      }
      if (freedAny) result = await attemptReserve();

      // If site capacity is still the bottleneck (not personal quota), evict oldest
      // free-tier works older than 1 hour so new users and paid users are never blocked.
      if (!result.meta.changes) {
        try {
          const usage = await db.prepare(`
            SELECT
              (SELECT COALESCE(SUM(stored_bytes), 0) FROM panorama_works) AS global_bytes,
              (SELECT COALESCE(SUM(stored_bytes), 0) FROM panorama_works WHERE owner_id = ?) AS personal_bytes,
              (SELECT COUNT(*) FROM panorama_works WHERE owner_id = ? AND deleted_at IS NULL) AS personal_count
          `).bind(user.id, user.id).first();
          const globalBytes = Number(usage?.global_bytes || 0);
          const personalBytes = Number(usage?.personal_bytes || 0);
          const personalCount = Number(usage?.personal_count || 0);
          const blockedByGlobal = globalBytes + storedBytes > siteLimit
            && personalBytes + storedBytes <= personalLimit
            && personalCount < 50;
          if (blockedByGlobal) {
            const needBytes = (globalBytes + storedBytes) - siteLimit;
            const evicted = await evictFreeWorks(db, storage, {
              r2,
              minAgeMs: FREE_EVICTION_MIN_AGE_MS,
              targetBytes: needBytes,
              maxCount: 10,
              excludeOwnerId: user.id,
              now: createdAt,
            });
            if (evicted.bytesFreed > 0) result = await attemptReserve();
          }
        } catch {
          console.error('[private-library] automatic free-tier eviction failed');
        }
      }
    }

    if (!result.meta.changes) return { saved: false, error: 'Cloud storage limit reached (personal capacity, 50 works, or site capacity). Download this image; free space in My works before saving more.' };
    reserved = true;

    if (useR2) {
      await r2.put(keys[0], binaryBytes, { httpMetadata: { contentType: match[1] } });
    } else {
      for (let i = 0; i < parts; i++) await storage.put(keys[i], data.slice(i * PART_SIZE, (i + 1) * PART_SIZE));
    }

    try {
      const completed = await db.prepare('UPDATE panorama_works SET ready = 1 WHERE id = ? AND ready = 0 AND deleted_at IS NULL').bind(id).run();
      if (!completed.meta.changes) return { saved: false, error: 'Cloud history could not save this image. Download it before leaving the page.' };
    } catch {
      let work;
      try { work = await primary(sourceDb).prepare('SELECT ready, deleted_at FROM panorama_works WHERE id = ?').bind(id).first(); }
      catch { /* Retain data when even the reconciliation read cannot be started. */ }
      if (work?.ready === 1 && work.deleted_at === null) return { saved: true, id };
      console.error('[private-library] save completion uncertain');
      return { saved: false, error: 'Cloud history could not confirm this image was saved. Download it before leaving the page.' };
    }
    return { saved: true, id };
  } catch {
    if (reserved) {
      const claimed = await db.prepare('UPDATE panorama_works SET deleted_at = ? WHERE id = ? AND ready = 0 AND deleted_at IS NULL').bind(Date.now(), id).run().catch(() => null);
      if (claimed?.meta.changes) {
        const cleaned = await deleteWorkObjects(storage, r2, { id, parts, storage_backend: backend });
        if (cleaned) await db.prepare('DELETE FROM panorama_works WHERE id = ? AND ready = 0 AND deleted_at IS NOT NULL').bind(id).run().catch(() => {});
      }
    }
    console.error('[private-library] save failed');
    return { saved: false, error: 'Cloud history could not save this image. Download it before leaving the page.' };
  }
}

export async function handleWorksRequest({ request, db, storage, r2 = null }) {
  if (!db || (!storage && !r2)) return json({ error: 'Private cloud history is unavailable on this server.' }, 503);
  db = primary(db);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const user = token ? await db.prepare('SELECT u.id, u.status FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?').bind(token, Date.now()).first() : null;
  if (!user) return json({ error: 'Sign in to view your private works.' }, 401);
  if (user.status !== 'active' || user.id.startsWith('usr_guest')) return json({ error: 'Sign in with an active permanent account to save and view private works. Guest results are not saved.' }, 403);
  await init(db);
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  const match = path.match(/^\/api\/works(?:\/([a-f0-9]{32})(?:\/(original|thumbnail))?)?$/);
  if (!match) return json({ error: 'Work not found' }, 404);
  const [, id, asset] = match;
  if (!id && request.method === 'GET') {
    const rows = await db.prepare('SELECT id,prompt,model,resolution,width,height,mime,created_at,thumbnail FROM panorama_works WHERE owner_id = ? AND ready = 1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50').bind(user.id).all();
    return json({ works: rows.results });
  }
  const work = id ? await db.prepare('SELECT * FROM panorama_works WHERE id = ? AND owner_id = ? AND ready = 1 AND deleted_at IS NULL').bind(id, user.id).first() : null;
  if (!work) return json({ error: 'Work not found' }, 404);
  if (request.method === 'POST' && asset === 'thumbnail') {
    if (Number(request.headers.get('Content-Length')) > MAX_THUMBNAIL_BODY) return json({ error: 'Thumbnail request is too large.' }, 413);
    let body = '', size = 0;
    try {
      const reader = request.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder('utf-8', { fatal: true });
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_THUMBNAIL_BODY) { await reader.cancel().catch(() => {}); return json({ error: 'Thumbnail request is too large.' }, 413); }
          body += decoder.decode(value, { stream: true });
        }
        body += decoder.decode();
      }
      const { thumbnail } = JSON.parse(body);
      const image = typeof thumbnail === 'string' && thumbnail.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!image || image[2].length % 4 !== 0) return json({ error: 'Invalid thumbnail image.' }, 400);
      const bytes = atob(image[2]);
      const signature = image[1] === 'image/png' ? bytes.startsWith('\x89PNG\r\n\x1a\n')
        : image[1] === 'image/jpeg' ? bytes.startsWith('\xff\xd8')
        : bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP';
      const { width, height } = inspectImageResolution(thumbnail, '1K');
      if (!signature || btoa(bytes) !== image[2] || !width || !height || width > 512 || height > 512) return json({ error: 'Invalid thumbnail image or dimensions (maximum 512 × 512).' }, 400);
      const result = await db.prepare(`UPDATE panorama_works SET thumbnail = ?
        WHERE id = ? AND owner_id = ? AND ready = 1 AND deleted_at IS NULL AND (thumbnail IS NULL OR thumbnail = '')
        AND (SELECT COALESCE(SUM(length(CAST(thumbnail AS BLOB))), 0) FROM panorama_works) + ? <= ?`)
        .bind(thumbnail, id, user.id, thumbnail.length, THUMBNAIL_STORAGE_LIMIT).run();
      if (result.meta.changes) return json({ success: true });
      const current = await db.prepare('SELECT thumbnail FROM panorama_works WHERE id = ? AND owner_id = ? AND ready = 1 AND deleted_at IS NULL').bind(id, user.id).first();
      if (!current) return json({ error: 'Work not found' }, 404);
      return json({ error: current.thumbnail ? 'Thumbnail already exists.' : 'Thumbnail storage limit reached.' }, 409);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof TypeError || error?.name === 'InvalidCharacterError') return json({ error: 'Invalid thumbnail request.' }, 400);
      console.error('[private-library] thumbnail save failed');
      return json({ error: 'Thumbnail could not be saved.' }, 503);
    }
  }
  if (request.method === 'GET' && asset === 'original') {
    await initRisk(db);
    if (!await consumeLimit(db, 'original-read:'+user.id, 40, 86400000) || !await consumeLimit(db, 'original-read-global', 1000, 86400000)) return json({ error: 'Daily image transfer safety limit reached. Try again tomorrow.' }, 429);
    return readWorkOriginalStream({ work, storage, r2 });
  }
  if (request.method === 'POST' && !asset) {
    if (Number(request.headers.get('Content-Length')) > 128) return json({ error: 'Invalid request' }, 400);
    await markRowDeletedWithEmptyThumb(db, id, Date.now());
    await cleanupDeletedWork(db, storage, work, r2);
    return json({ success: true });
  }
  return json({ error: 'Method not allowed' }, 405);
}
