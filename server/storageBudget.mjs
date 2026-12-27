export const WORK_STORAGE_LIMIT = 768 * 1024 * 1024;
export const R2_WORK_STORAGE_LIMIT = 9 * 1024 * 1024 * 1024;
export const SHARE_STORAGE_LIMIT = 128 * 1024 * 1024;
export const FREE_WORK_RETENTION_DAYS = 30;
export const STALE_RESERVATION_MS = 30 * 60 * 1000;
export const FREE_EVICTION_MIN_AGE_MS = 60 * 60 * 1000;
// ponytail: sum byte reservations while the KV library is capped below 1 GiB.
// When PANORAMA_WORKS_R2 is bound, originals store as native binary in R2 up to 9 GiB.
export async function ensureByteAccounting(db, table, legacyBytes) {
 if (!['panorama_works','panorama_shares'].includes(table)) throw new Error('Invalid storage table');
 const columns = await db.prepare(`PRAGMA table_info(${table})`).all();
 if (!columns.results.some(column => column.name === 'stored_bytes')) {
   try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN stored_bytes INTEGER NOT NULL DEFAULT ${legacyBytes}`).run(); }
   catch (error) {
     const current = await db.prepare(`PRAGMA table_info(${table})`).all();
     if (!current.results.some(column => column.name === 'stored_bytes')) throw error;
   }
 }
}
