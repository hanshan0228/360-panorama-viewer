export const onRequest: PagesFunction = async (context) => {
  const response = await context.next();
  const url = new URL(context.request.url);
  const hostname = url.hostname.toLowerCase();
  const existingRobots = (response.headers.get('X-Robots-Tag') || '').toLowerCase();
  const robotsTag = hostname.endsWith('.pages.dev')
    ? 'noindex, nofollow'
    : url.searchParams.has('lang') && !existingRobots.includes('nofollow')
      ? 'noindex, follow'
      : null;
  if (!robotsTag) return response;
  const headers = new Headers(response.headers);
  headers.set('X-Robots-Tag', robotsTag);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
