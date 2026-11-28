const DEFAULT_CRON_URL = 'https://360panoramaviewer.com/api/marketing/cron';

export default {
  scheduled(_controller, env, ctx) {
    if (!env.MARKETING_CRON_SECRET) {
      console.error('[marketing-worker] MARKETING_CRON_SECRET is not configured');
      return;
    }
    const url = env.MARKETING_CRON_URL || DEFAULT_CRON_URL;
    ctx.waitUntil(
      fetch(url, {
        method: 'POST',
        headers: { 'X-Marketing-Cron-Secret': env.MARKETING_CRON_SECRET },
      })
        .then(async res => {
          const body = await res.text();
          if (!res.ok) {
            console.error('[marketing-worker] cron failed', res.status, body.slice(0, 300));
            return;
          }
          console.log('[marketing-worker] cron ok', body);
        })
        .catch(err => {
          console.error('[marketing-worker] fetch error', err?.message || 'unknown');
        }),
    );
  },
};
