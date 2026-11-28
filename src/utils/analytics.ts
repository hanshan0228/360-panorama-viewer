type EventParams = Record<string, unknown>;

export interface AttributionData {
  firstLanding: string;
  firstReferrer: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent: string;
  clickId: string;
  gaClientId: string;
  lastLanding: string;
  lastReferrer: string;
  firstSeenAt: string;
}

const ATTRIBUTION_KEY = 'panorama_attribution_v1';

function gtag() {
  if (typeof window === 'undefined') return undefined;
  const fn = (window as any).gtag;
  return typeof fn === 'function' ? fn : undefined;
}

function readGaClientId(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)_ga=GA\d+\.\d+\.(\d+\.\d+)/);
  return match ? match[1] : '';
}

function externalReferrer(): string {
  if (typeof document === 'undefined' || typeof window === 'undefined') return '';
  const ref = document.referrer || '';
  if (!ref) return '';
  try {
    return new URL(ref).hostname === window.location.hostname ? '' : ref.slice(0, 512);
  } catch {
    return '';
  }
}

/**
 * Captures first-touch and latest external attribution into localStorage.
 * Safe to call repeatedly; never throws or blocks page rendering.
 */
export function captureAttribution(): AttributionData | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const params = new URLSearchParams(window.location.search);
    const currentLanding = (window.location.pathname + window.location.search).slice(0, 512);
    const currentReferrer = externalReferrer();
    const utmSource = (params.get('utm_source') || '').slice(0, 128);
    const utmMedium = (params.get('utm_medium') || '').slice(0, 128);
    const utmCampaign = (params.get('utm_campaign') || '').slice(0, 128);
    const utmTerm = (params.get('utm_term') || '').slice(0, 128);
    const utmContent = (params.get('utm_content') || '').slice(0, 128);
    const clickId = (params.get('gclid') || params.get('fbclid') || params.get('msclkid') || params.get('ttclid') || '').slice(0, 256);
    const gaClientId = readGaClientId();

    let stored: Partial<AttributionData> = {};
    const raw = localStorage.getItem(ATTRIBUTION_KEY);
    if (raw) stored = JSON.parse(raw) || {};

    const hasCampaignSignal = Boolean(currentReferrer || utmSource || utmMedium || utmCampaign || clickId);
    const next: AttributionData = {
      firstLanding: stored.firstLanding || currentLanding,
      firstReferrer: stored.firstReferrer ?? currentReferrer,
      utmSource: stored.utmSource || utmSource,
      utmMedium: stored.utmMedium || utmMedium,
      utmCampaign: stored.utmCampaign || utmCampaign,
      utmTerm: stored.utmTerm || utmTerm,
      utmContent: stored.utmContent || utmContent,
      clickId: stored.clickId || clickId,
      gaClientId: gaClientId || stored.gaClientId || '',
      lastLanding: hasCampaignSignal ? currentLanding : (stored.lastLanding || currentLanding),
      lastReferrer: currentReferrer || stored.lastReferrer || '',
      firstSeenAt: stored.firstSeenAt || new Date().toISOString(),
    };

    localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(next));
    return next;
  } catch {
    return undefined;
  }
}

export function getAttribution(): AttributionData | undefined {
  return captureAttribution();
}

/**
 * Binds GA4 User-ID for cross-session attribution.
 */
export function setAnalyticsUserId(userId?: string) {
  const valid = userId && !userId.startsWith('usr_guest') ? userId : null;
  const fn = gtag();
  if (!fn) return;
  try {
    fn('set', { user_id: valid });
  } catch {
    // Analytics must never break auth flows.
  }
}

if (typeof window !== 'undefined') {
  captureAttribution();
}

export function track(event: string, params?: EventParams) {
  const fn = gtag();
  if (!fn) return;
  try {
    fn('event', event, params);
  } catch {
    // Analytics must never break checkout or generation.
  }
}

/**
 * Fires `purchase` at most once per key. Used after the server confirms money
 * changed hands, so a page refresh or a second PayPal return cannot double-count.
 */
export function trackPurchaseOnce(key: string, params: EventParams) {
  if (!gtag() || !key) return;
  const storageKey = `panorama_ga_purchase:${key}`;
  try {
    if (localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, '1');
  } catch {
    return;
  }
  track('purchase', params);
}
