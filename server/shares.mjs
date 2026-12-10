import { SHARE_STORAGE_LIMIT, ensureByteAccounting } from './storageBudget.mjs';
import { initRisk, consumeLimit, sourceKey, readJsonLimited } from './risk.mjs';
import { loadGrowthConfig, isDisposableEmail, SHOWCASE_GLOBAL_DAILY_CREDITS_CAP } from './referrals.mjs';
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_THUMBNAIL_BODY = 32 * 1024;
const initializedShareDbs = new WeakSet();
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Access-Control-Allow-Origin': '*',
};
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json', ...extra } });
export const shareSchema = `CREATE TABLE IF NOT EXISTS panorama_shares (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL, width INTEGER NOT NULL,
  height INTEGER NOT NULL, size INTEGER NOT NULL, allow_download INTEGER NOT NULL,
  listed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, revoked_at INTEGER, ready INTEGER NOT NULL DEFAULT 0,
  stored_bytes INTEGER NOT NULL DEFAULT 20971520, thumbnail TEXT
)`;

// Idempotent migration: share tables created before listed/thumbnail columns keep working.
export async function ensureShareColumns(db) {
  const columns = await db.prepare('PRAGMA table_info(panorama_shares)').all();
  for (const [name, ddl] of [
    ['listed', 'ALTER TABLE panorama_shares ADD COLUMN listed INTEGER NOT NULL DEFAULT 0'],
    ['thumbnail', 'ALTER TABLE panorama_shares ADD COLUMN thumbnail TEXT'],
    ['content_hash', 'ALTER TABLE panorama_shares ADD COLUMN content_hash TEXT'],
    ['views', 'ALTER TABLE panorama_shares ADD COLUMN views INTEGER NOT NULL DEFAULT 0'],
    ['featured', 'ALTER TABLE panorama_shares ADD COLUMN featured INTEGER NOT NULL DEFAULT 0'],
  ]) {
    if (columns.results.some(column => column.name === name)) continue;
    try { await db.prepare(ddl).run(); }
    catch (error) {
      const current = await db.prepare('PRAGMA table_info(panorama_shares)').all();
      if (!current.results.some(column => column.name === name)) throw error;
    }
  }
}

function decodeThumbnailDataUrl(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/^data:(image\/(?:jpeg|webp|png));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.length ? { mime: match[1], bytes } : null;
  } catch {
    return null;
  }
}

async function ensureShareDbReady(rawDb, db) {
  if (initializedShareDbs.has(rawDb)) return;
  await db.prepare(shareSchema).run();
  await ensureByteAccounting(db, 'panorama_shares', MAX_BYTES);
  await ensureShareColumns(db);
  await db.prepare('CREATE INDEX IF NOT EXISTS panorama_shares_owner ON panorama_shares(owner_id, created_at)').run();
  await initRisk(db);
  initializedShareDbs.add(rawDb);
}

async function readLimited(request, maximum) {
  if (Number(request.headers.get('Content-Length')) > maximum) throw new RangeError('Upload is too large');
  const reader = request.body?.getReader();
  if (!reader) throw new TypeError('Request body is required');
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maximum) { await reader.cancel(); throw new RangeError('Upload is too large'); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}

export function inspectSharedPng(bytes) {
  if (bytes.length < 45) throw new TypeError('Upload a valid PNG panorama');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw new TypeError('Upload a valid PNG panorama');
  const width = view.getUint32(16), height = view.getUint32(20);
  if (width < 2 || height < 1 || width !== height * 2 || width > 16384 || width * height > 64 * 1024 * 1024) throw new TypeError('Share a 2:1 panorama up to 64 megapixels');
  // Check chunk bounds and require image data and an end marker; SVG/HTML are never served as images.
  let offset = 8, hasData = false, ended = false;
  while (offset + 12 <= bytes.length) {
    const size = view.getUint32(offset), type = view.getUint32(offset + 4);
    if (size > bytes.length - offset - 12) throw new TypeError('Truncated PNG');
    if (type === 0x49444154) hasData = true;
    offset += size + 12;
    if (type === 0x49454e44) { ended = size === 0 && offset === bytes.length; break; }
  }
  if (!hasData || !ended) throw new TypeError('Incomplete PNG');
  return { width, height };
}

export function inspectSharedImage(bytes, contentType) {
  if (contentType === 'image/png') return inspectSharedPng(bytes);
  if (contentType !== 'image/jpeg' || bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) throw new TypeError('Upload a complete PNG or JPEG panorama');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2, width = 0, height = 0;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset++] !== 0xff) throw new TypeError('Invalid JPEG marker');
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) throw new TypeError('Truncated JPEG');
    const size = view.getUint16(offset);
    if (size < 2 || size > bytes.length - offset) throw new TypeError('Truncated JPEG');
    if (marker === 0xda) {
      if (!width || !height || size < 6 || offset + size >= bytes.length - 2) throw new TypeError('Invalid JPEG scan');
      if (width !== height * 2 || width > 16384 || width * height > 64 * 1024 * 1024) throw new TypeError('Share a 2:1 panorama up to 64 megapixels');
      return { width, height };
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (size < 8) throw new TypeError('Invalid JPEG dimensions');
      height = view.getUint16(offset + 3); width = view.getUint16(offset + 5);
    }
    offset += size;
  }
  throw new TypeError('Incomplete JPEG');
}

async function sha256Hex(bytes) {
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

async function maybeGrantShowcaseReward(db, { userId, source = '', contentHash = '' }) {
  try {
    const config = await loadGrowthConfig(db);
    if (!config.showcaseRewardEnabled || config.showcaseRewardCredits <= 0) return 0;
    const uRow = await db.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first().catch(() => null);
    if (isDisposableEmail(uRow?.email || '')) return 0;
    const ver = await db.prepare('SELECT verified_at FROM email_verifications WHERE user_id = ?').bind(userId).first();
    if (!ver?.verified_at) return 0;
    const bonus = config.showcaseRewardCredits;
    if (contentHash) {
      const hashOk = await consumeLimit(db, 'showcase-hash:' + contentHash, 1, 365 * 86400000);
      if (!hashOk) return 0;
    }
    if (source) {
      const sourceOk = await consumeLimit(db, 'showcase-source:' + source, 1, 86400000);
      if (!sourceOk) return 0;
    }
    const userOk = await consumeLimit(db, 'showcase-reward:' + userId, 1, 86400000);
    if (!userOk) return 0;
    const globalOk = await consumeLimit(db, 'showcase-global', SHOWCASE_GLOBAL_DAILY_CREDITS_CAP, 86400000, bonus);
    if (!globalOk) return 0;
    const res = await db.prepare("UPDATE users SET credits_balance = credits_balance + ?, credits_total = credits_total + ? WHERE id = ? AND status = 'active'")
      .bind(bonus, bonus, userId).run();
    return res?.meta?.changes ? bonus : 0;
  } catch {
    return 0;
  }
}

export async function handleShareRequest({ request, db, storage }) {
  if (!db || !storage) return json({ error: 'Panorama sharing is not available on this server yet.' }, 503);
  const rawDb = db;
  // Always read access/revocation from the primary database; KV holds immutable image bytes only.
  db = db.withSession ? db.withSession('first-primary') : db;
  await ensureShareDbReady(rawDb, db);
  const url = new URL(request.url);
  const match = url.pathname.replace(/\/+$/, '').match(/^\/api\/shares(?:\/([a-f0-9]{32})(?:\/(image|download|thumbnail))?)?$/);
  if (!match) return json({ error: 'Share not found' }, 404);
  const [, id, media] = match;
  const method = request.method;
  if (id && (method === 'GET' || method === 'HEAD')) {
    const selectCols = media === 'thumbnail'
      ? 'id, title, width, height, allow_download, listed, views, featured, created_at, thumbnail'
      : 'id, title, width, height, allow_download, listed, views, featured, created_at';
    const row = await db.prepare(`SELECT ${selectCols} FROM panorama_shares WHERE id = ? AND revoked_at IS NULL AND ready = 1`).bind(id).first();
    if (!row) return json({ error: 'This panorama link is unavailable or has been revoked.' }, 404);
    if (!media) {
      let views = Number(row.views || 0);
      if (method === 'GET') {
        try {
          await db.prepare('UPDATE panorama_shares SET views = views + 1 WHERE id = ?').bind(id).run();
          views += 1;
        } catch { /* Non-fatal view increment. */ }
      }
      const sharePayload = { share: { id: row.id, title: row.title, width: row.width, height: row.height, allowDownload: !!row.allow_download, listed: !!row.listed, views, featured: !!row.featured, createdAt: row.created_at } };
      return method === 'HEAD'
        ? new Response(null, { status: 200, headers: { ...headers, 'Content-Type': 'application/json' } })
        : json(sharePayload);
    }
    if (media === 'download' && !row.allow_download) return json({ error: 'The author has disabled the download button.' }, 403);
    if (media === 'thumbnail') {
      const thumb = decodeThumbnailDataUrl(row.thumbnail);
      if (thumb) {
        const ext = thumb.mime === 'image/jpeg' ? 'jpg' : thumb.mime === 'image/webp' ? 'webp' : 'png';
        const robots = row.listed ? 'index, follow' : 'noindex, nofollow';
        return new Response(method === 'HEAD' ? null : thumb.bytes, {
          headers: { ...headers, 'X-Robots-Tag': robots, 'Content-Type': thumb.mime, 'Content-Disposition': `inline; filename="panorama-${id}-thumb.${ext}"` },
        });
      }
    }
    if (method === 'GET') {
      const source = await sourceKey(request);
      const [ipOk, globalOk] = await Promise.all([
        consumeLimit(db, 'share-read:' + source, 120, 3600000),
        consumeLimit(db, 'share-read-global', 3000, 86400000),
      ]);
      if (!ipOk || !globalOk) return json({ error: 'Image transfer safety limit reached. Please try later.' }, 429);
    }
    const image = await storage.getWithMetadata(`panorama:${id}`, 'stream');
    if (!image.value) return json({ error: 'This image is still becoming available. Please try again shortly.' }, 503, { 'Retry-After': '5' });
    const mime = image.metadata?.contentType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const mediaRobots = media === 'image' && row.listed ? 'index, follow' : 'noindex, nofollow';
    if (method === 'HEAD') {
      await image.value.cancel?.().catch?.(() => {});
      return new Response(null, { status: 200, headers: { ...headers, 'X-Robots-Tag': mediaRobots, 'Content-Type': mime,
        'Content-Disposition': `${media === 'download' ? 'attachment' : 'inline'}; filename="panorama-${id}.${mime === 'image/jpeg' ? 'jpg' : 'png'}"` } });
    }
    return new Response(image.value, { headers: { ...headers, 'X-Robots-Tag': mediaRobots, 'Content-Type': mime,
      'Content-Disposition': `${media === 'download' ? 'attachment' : 'inline'}; filename="panorama-${id}.${mime === 'image/jpeg' ? 'jpg' : 'png'}"` } });
  }
  // Anonymous showcase feed: only shares whose owner opted into public listing.
  if (!id && method === 'GET' && url.searchParams.get('public') === '1') {
    if (!await consumeLimit(db, 'share-listing:' + await sourceKey(request), 60, 3600000)) return json({ error: 'Too many showcase requests. Please try again later.' }, 429);
    const rows = await db.prepare('SELECT id, title, width, height, views, featured, created_at FROM panorama_shares WHERE listed = 1 AND ready = 1 AND revoked_at IS NULL ORDER BY featured DESC, created_at DESC LIMIT 200').all();
    return json({ shares: rows.results.map(row => ({ id: row.id, title: row.title, width: row.width, height: row.height, views: Number(row.views || 0), featured: !!row.featured, createdAt: row.created_at })) });
  }
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const user = token ? await db.prepare(`SELECT u.id, u.status FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?`).bind(token, Date.now()).first() : null;
  if (!user) return json({ error: 'Sign in to manage shared panoramas.' }, 401);
  if (user.status !== 'active' || user.id.startsWith('usr_guest')) return json({ error: 'Sign in with a permanent, active account to share panoramas.' }, 403);
  if (!id && method === 'GET') {
    const rows = await db.prepare('SELECT id, title, width, height, allow_download, listed, created_at, revoked_at FROM panorama_shares WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50').bind(user.id).all();
    return json({ shares: rows.results.map(row => ({ id: row.id, title: row.title, width: row.width, height: row.height, allowDownload: !!row.allow_download, listed: !!row.listed, createdAt: row.created_at, revoked: row.revoked_at !== null })) });
  }
  try {
    if (!id && method === 'POST') {
      const contentType = request.headers.get('Content-Type')?.split(';')[0];
      if (!['image/png', 'image/jpeg'].includes(contentType)) return json({ error: 'Upload a PNG or JPEG panorama.' }, 415);
      const title = (url.searchParams.get('title') || 'Untitled panorama').trim();
      if (!title || title.length > 100) return json({ error: 'Use a title between 1 and 100 characters.' }, 400);
      const bytes = await readLimited(request, MAX_BYTES);
      const { width, height } = inspectSharedImage(bytes, contentType);
      const contentHash = await sha256Hex(bytes);
      const shareId = crypto.randomUUID().replaceAll('-', '');
      const createdAt = Date.now(), allowDownload = url.searchParams.get('allowDownload') !== '0';
      const listed = url.searchParams.get('listed') === '1';
      const reserved = await db.prepare(`INSERT INTO panorama_shares (id, owner_id, title, width, height, size, allow_download, listed, created_at, stored_bytes, content_hash)
        SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE
        (SELECT COALESCE(SUM(stored_bytes),0) FROM panorama_shares) + ? <= ? AND
        (SELECT COALESCE(SUM(stored_bytes),0) FROM panorama_shares WHERE owner_id = ?) + ? <= 104857600 AND
        (SELECT COUNT(*) FROM panorama_shares WHERE owner_id = ? AND revoked_at IS NULL) < 10 AND
        (SELECT COUNT(*) FROM panorama_shares WHERE owner_id = ? AND created_at > ?) < 5`)
        .bind(shareId, user.id, title, width, height, bytes.length, allowDownload ? 1 : 0, listed ? 1 : 0, createdAt, bytes.length, contentHash, bytes.length, SHARE_STORAGE_LIMIT, user.id, bytes.length, user.id, user.id, createdAt - 86400000).run();
      if (!reserved.meta.changes) return json({ error: 'Sharing limit reached: personal or site storage capacity, 10 active links, or 5 new links per day.' }, 429);
      try {
        await storage.put(`panorama:${shareId}`, bytes, { metadata: { contentType } });
        await db.prepare('UPDATE panorama_shares SET ready = 1 WHERE id = ?').bind(shareId).run();
      } catch (error) {
        await db.prepare('UPDATE panorama_shares SET revoked_at = ? WHERE id = ?').bind(Date.now(), shareId).run();
        try { await storage.delete(`panorama:${shareId}`); await db.prepare('DELETE FROM panorama_shares WHERE id = ?').bind(shareId).run(); } catch { /* Retain capacity for unconfirmed physical cleanup. */ }
        throw error;
      }
      const showcaseBonusCredits = listed
        ? await maybeGrantShowcaseReward(db, { userId: user.id, source: await sourceKey(request), contentHash })
        : 0;
      return json({ share: { id: shareId, title, width, height, allowDownload, listed, createdAt }, showcaseBonusCredits }, 201);
    }
    if (id && media === 'thumbnail' && method === 'POST') {
      const row = await db.prepare('SELECT owner_id FROM panorama_shares WHERE id = ? AND revoked_at IS NULL AND ready = 1').bind(id).first();
      if (!row || row.owner_id !== user.id) return json({ error: 'Share not found' }, 404);
      let body;
      try { body = await readJsonLimited(request, MAX_THUMBNAIL_BODY); }
      catch (err) {
        if (err instanceof RangeError) return json({ error: 'Thumbnail is too large.' }, 413);
        return json({ error: 'Invalid thumbnail payload.' }, 400);
      }
      const thumbnail = typeof body?.thumbnail === 'string' ? body.thumbnail : '';
      if (thumbnail.length > MAX_THUMBNAIL_BODY || !decodeThumbnailDataUrl(thumbnail)) {
        return json({ error: 'Thumbnail must be a compact base64 JPEG, WebP, or PNG image.' }, 400);
      }
      await db.prepare('UPDATE panorama_shares SET thumbnail = ? WHERE id = ? AND owner_id = ?').bind(thumbnail, id, user.id).run();
      return json({ success: true });
    }
    if (id && !media && method === 'POST') {
      const row = await db.prepare('SELECT owner_id, listed, content_hash FROM panorama_shares WHERE id = ? AND revoked_at IS NULL AND ready = 1').bind(id).first();
      if (!row || row.owner_id !== user.id) return json({ error: 'Share not found' }, 404);
      const body = JSON.parse(new TextDecoder().decode(await readLimited(request, 1024)));
      if (body.action === 'revoke') {
        await db.prepare('UPDATE panorama_shares SET revoked_at = ? WHERE id = ? AND owner_id = ?').bind(Date.now(), id, user.id).run();
        // Revocation is enforced by D1 even while KV deletion propagates to other locations.
        try { await storage.delete(`panorama:${id}`); await db.prepare('UPDATE panorama_shares SET stored_bytes = 0 WHERE id = ?').bind(id).run(); } catch { /* Retain capacity for unconfirmed physical cleanup. */ }
        return json({ success: true });
      }
      const updates = [];
      if (typeof body.allowDownload === 'boolean') updates.push(['allow_download', body.allowDownload ? 1 : 0]);
      if (typeof body.listed === 'boolean') updates.push(['listed', body.listed ? 1 : 0]);
      if (!updates.length) return json({ error: 'Specify download permission, showcase listing, or revoke the link.' }, 400);
      for (const [column, value] of updates) await db.prepare(`UPDATE panorama_shares SET ${column} = ? WHERE id = ? AND owner_id = ?`).bind(value, id, user.id).run();
      const showcaseBonusCredits = body.listed === true && !row.listed
        ? await maybeGrantShowcaseReward(db, { userId: user.id, source: await sourceKey(request), contentHash: row.content_hash || '' })
        : 0;
      return json({ success: true, showcaseBonusCredits });
    }
    return json({ error: 'Method not allowed' }, 405);
  } catch (error) {
    if (error instanceof RangeError) return json({ error: 'Share images up to 20 MB.' }, 413);
    if (error instanceof TypeError || error instanceof SyntaxError) return json({ error: 'Invalid share request. Use a complete 2:1 PNG or JPEG image.' }, 400);
    console.error('[panorama-share] storage operation failed');
    return json({ error: 'The panorama could not be saved. Please try again.' }, 503);
  }
}
