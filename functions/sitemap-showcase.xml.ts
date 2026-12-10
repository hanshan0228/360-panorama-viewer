interface Env {
  DB?: D1Database;
}

const escapeXml = (value: string) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const origin = new URL(request.url).origin;
  let rows: Array<{ id: string; title: string; created_at: number }> = [];
  if (env.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT id, title, created_at
         FROM panorama_shares
         WHERE listed = 1 AND ready = 1 AND revoked_at IS NULL
         ORDER BY created_at DESC
         LIMIT 500`
      ).all<{ id: string; title: string; created_at: number }>();
      rows = res.results || [];
    } catch {
      rows = [];
    }
  }

  const urls = rows.map((row) => {
    const loc = `${origin}/s/${row.id}`;
    const imgLoc = `${origin}/api/shares/${row.id}/image`;
    const lastmod = Number.isFinite(Number(row.created_at))
      ? new Date(Number(row.created_at)).toISOString().split('T')[0]
      : new Date().toISOString().split('T')[0];
    const title = escapeXml((row.title || '360° Panorama').trim().slice(0, 120));
    return [
      '  <url>',
      `    <loc>${escapeXml(loc)}</loc>`,
      `    <lastmod>${lastmod}</lastmod>`,
      '    <changefreq>monthly</changefreq>',
      '    <priority>0.6</priority>',
      '    <image:image>',
      `      <image:loc>${escapeXml(imgLoc)}</image:loc>`,
      `      <image:title>${title}</image:title>`,
      '    </image:image>',
      '  </url>',
    ].join('\n');
  });

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...urls,
    '</urlset>',
  ].join('\n');

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
    },
  });
};
