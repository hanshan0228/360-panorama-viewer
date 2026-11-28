/**
 * Commercial Backend API Client
 *
 * Provides bridge to server-side commercial microservice:
 * - Probes server health status
 * - Creates official Stripe Checkout Sessions
 * - Reports offline/unready state without implying a successful payment
 */

export interface BackendHealthStatus {
  isOnline: boolean;
  stripeConfigured: boolean;
  paypalConfigured: boolean;
  paypalMode?: string;
  waffoConfigured?: boolean;
  waffoMode?: string;
}

export interface WaffoConfig {
  enabled: boolean;
  mode: string;
  plans: Record<'pro' | 'enterprise', Record<'monthly' | 'yearly', { amountCents: number; credits: number }>>;
  oneTimePacks?: Record<string, OneTimePack>;
  subscriptionsConfigured?: boolean;
  packsConfigured?: boolean;
}

export async function waffoRequest<Result>(route: string, body?: unknown, sessionToken?: string | null): Promise<Result> {
  const currentToken = localStorage.getItem('panorama_server_user_token');
  if (sessionToken !== undefined && currentToken !== sessionToken) throw new Error('Account changed. Close and reopen checkout.');
  const token = sessionToken === undefined ? currentToken : sessionToken;
  const response = await fetch(`/api/waffo/${route}`, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(45000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Waffo request failed');
  return data as Result;
}

export interface PayPalSubscription {
  id: string;
  paypalId: string | null;
  plan: 'pro' | 'enterprise';
  billingCycle: 'monthly' | 'yearly';
  amountCents: number;
  status: string;
  paidThrough: string;
  approvalUrl: string;
}

export interface OneTimePack {
  id: string;
  name: string;
  amountCents: number;
  credits: number;
  popular?: boolean;
}

export interface PayPalConfig {
  enabled: boolean;
  mode: string;
  plans: Record<'pro' | 'enterprise', Record<'monthly' | 'yearly', { amountCents: number; credits: number }>>;
  oneTimePacks?: Record<string, OneTimePack>;
}

export async function paypalRequest<Result>(route: string, body?: unknown, sessionToken?: string | null): Promise<Result> {
  const currentToken = localStorage.getItem('panorama_server_user_token');
  if (sessionToken !== undefined && currentToken !== sessionToken) throw new Error('Account changed. Close and reopen checkout.');
  const token = sessionToken === undefined ? currentToken : sessionToken;
  const response = await fetch(`/api/paypal/${route}`, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(45000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'PayPal request failed');
  return data as Result;
}

export interface PreviewGenerationResult {
  success: boolean;
  code?: string;
  error?: string;
  imageUrl?: string;
  modelUsed?: string;
  imageResolution?: { width: number | null; height: number | null; status: string };
}

/**
 * One free 1K preview per visitor network per week. Never charges credits; the
 * server refuses as soon as the allowance or daily budget is used up.
 */
export async function requestAnonymousPreview(prompt: string, referenceImages: string[] = []): Promise<PreviewGenerationResult> {
  const response = await fetch('/api/preview', {
    method: 'POST',
    signal: AbortSignal.timeout(75000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, referenceImages: referenceImages.filter((image) => image.startsWith('data:image/')).slice(0, 3) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && !data.error) throw new Error('Preview generation is temporarily unavailable.');
  return data as PreviewGenerationResult;
}

let cachedHealth: BackendHealthStatus | null = null;
let lastProbeTime = 0;

/**
 * Checks if the Node.js commercial backend service is running on /api
 */
export async function probeBackendHealth(): Promise<BackendHealthStatus> {
  const now = Date.now();
  // Cache probe result for 10 seconds to avoid excessive network traffic
  if (cachedHealth && now - lastProbeTime < 10000) {
    return cachedHealth;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      signal: controller.signal,
    });

    if (res.ok) {
      const data = await res.json();
      cachedHealth = {
        isOnline: true,
        stripeConfigured: Boolean(data.gateways?.stripeConfigured),
        paypalConfigured: Boolean(data.gateways?.paypalConfigured),
        paypalMode: data.gateways?.paypalMode,
        waffoConfigured: Boolean(data.gateways?.waffoConfigured),
        waffoMode: data.gateways?.waffoMode,
      };
      lastProbeTime = now;
      return cachedHealth;
    }
  } catch {
    // Connectivity probe only: callers must not grant payment rights on failure.
  } finally {
    clearTimeout(timer);
  }

  cachedHealth = {
    isOnline: false,
    stripeConfigured: false,
    paypalConfigured: false,
  };
  lastProbeTime = now;
  return cachedHealth;
}

/**
 * Requests official Stripe Checkout session from backend
 */
export async function createServerStripeCheckout(params: {
  plan: 'pro' | 'enterprise';
  billingCycle: 'monthly' | 'yearly';
  userId?: string;
  userEmail?: string;
}): Promise<{ success: boolean; checkoutUrl?: string; error?: string }> {
  try {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('panorama_server_user_token') : null;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const res = await fetch('/api/stripe/create-checkout-session', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });

    const data = await res.json();
    if (res.ok && data.checkoutUrl) {
      return { success: true, checkoutUrl: data.checkoutUrl };
    }
    return { success: false, error: data.error || 'Failed to create Stripe checkout session' };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Network error reaching payment server',
    };
  }
}

/**
 * Registers or authenticates a user on the commercial backend
 */
export async function authServerUser(
  email: string,
  name?: string,
  password?: string,
  options: { mode?: 'login' | 'register'; signal?: AbortSignal; turnstileToken?: string; birthDate?: string; confirmAdult?: boolean; marketingOptIn?: boolean } = {}
): Promise<{ success: boolean; user?: any; token?: string; error?: string; verificationSent?: boolean }> {
  try {
    const res = await fetch('/api/user/auth', {
      method: 'POST',
      signal: options.signal,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email,
        name,
        password,
        mode: options.mode,
        turnstileToken: options.turnstileToken,
        birthDate: options.birthDate,
        confirmAdult: options.confirmAdult,
        marketingOptIn: options.marketingOptIn,
        attribution: options.mode === 'register' && typeof localStorage !== 'undefined'
          ? (() => { try { const raw = localStorage.getItem('panorama_attribution_v1'); return raw ? JSON.parse(raw) : undefined; } catch { return undefined; } })()
          : undefined,
      }),
    });

    const data = await res.json();
    options.signal?.throwIfAborted();
    if (res.ok && data.success) {
      if (data.token && typeof localStorage !== 'undefined') {
        localStorage.setItem('panorama_server_user_token', data.token);
      }
      return data;
    }
    return { success: false, error: data.error || 'Authentication failed' };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Network error reaching auth service',
    };
  }
}

export interface AuthConfiguration { registrationAvailable: boolean; turnstileSiteKey: string; googleAuthEnabled?: boolean; }

export async function fetchAuthConfiguration(signal: AbortSignal): Promise<AuthConfiguration> {
  const response = await fetch('/api/user/auth-config', { signal });
  if (!response.ok) throw new Error('Account verification is temporarily unavailable. Please try again later.');
  return response.json();
}

export async function emailVerificationRequest(body: { token: string } | { turnstileToken: string }, signal: AbortSignal): Promise<{ userId?: string; creditsGranted?: number; alreadyVerified?: boolean }> {
  const token = localStorage.getItem('panorama_server_user_token');
  const response = await fetch('/api/user/' + ('token' in body ? 'verify-email' : 'send-verification'), {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  signal.throwIfAborted();
  if (!response.ok) throw new Error(result.error || 'Verification is temporarily unavailable. Please try again later.');
  return result;
}

/**
 * Fetches current verified user profile from commercial backend
 */
export async function fetchServerUser(token?: string): Promise<{
  success: boolean;
  user?: any;
  error?: string;
  status?: number;
}> {
  try {
    const authToken =
      token ||
      (typeof localStorage !== 'undefined'
        ? localStorage.getItem('panorama_server_user_token')
        : null);
    if (!authToken) return { success: false, error: 'No active session token' };

    const res = await fetch('/api/user/me', {
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    });

    if (res.ok) {
      const data = await res.json();
      return { ...data, status: res.status };
    }
    const data = await res.json().catch(() => ({}));
    return { success: false, status: res.status, error: data.error || 'Unable to check user profile' };
  } catch {
    return { success: false, error: 'Network error checking user profile' };
  }
}

/**
 * Publicly fetches active billing configuration from server if available
 */
export async function fetchPublicBillingConfig(): Promise<any | null> {
  try {
    const res = await fetch('/api/billing', { signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const data = await res.json();
      if (data.success && data.config) return data.config;
    }
  } catch {
    // fallback
  }
  return null;
}

function getAdminHeaders(): Record<string, string> {
  const token = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('panorama_admin_server_token') : null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export async function adminAdjustUserCreditsServer(userId: string, delta: number): Promise<boolean> {
  try {
    const res = await fetch('/api/admin/users/credits', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify({ userId, delta }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function adminUpdateUserStatusServer(userId: string, status: 'active' | 'suspended'): Promise<boolean> {
  try {
    const res = await fetch('/api/admin/users/status', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify({ userId, status }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function adminCreateUserServer(userData: { name: string; email: string; plan?: string; credits?: number; password?: string }): Promise<any | null> {
  try {
    const res = await fetch('/api/admin/users/create', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify(userData),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.user) {
        return {
          user: data.user,
          initialPassword: data.initialPassword,
        };
      }
    }
  } catch {
    // fallback
  }
  return null;
}

export async function adminSaveBillingConfigServer(config: any): Promise<boolean> {
  try {
    const res = await fetch('/api/admin/billing', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify({ config }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function adminUpdateCredentialsServer(currentPassword: string, newUsername?: string, newPassword?: string): Promise<{ success: boolean; error?: string; requiresLogin?: boolean }> {
  try {
    const res = await fetch('/api/admin/credentials', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify({ currentPassword, newUsername, newPassword }),
    });
    const data = await res.json();
    return { success: res.ok && data.success === true, error: data.error, requiresLogin: res.status === 401 };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

/**
 * Deducts credits from currently authenticated cloud user via server-authoritative API
 */
export async function deductServerUserCredits(credits: number): Promise<{ success: boolean; remaining?: number; error?: string }> {
  try {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('panorama_server_user_token') : null;
    if (!token) return { success: false, error: 'No active session token' };

    const res = await fetch('/api/user/deduct-credits', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ credits }),
    });

    const data = await res.json();
    return { success: res.ok && data.success, remaining: data.remaining, error: data.error };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

/**
 * Persists configured AI model endpoints and routing strategy to server database
 */
export async function adminSaveModelsConfigServer(payload: { endpoints: any[]; routingConfig?: any } | any[]): Promise<boolean> {
  try {
    const body = Array.isArray(payload) ? { endpoints: payload } : payload;
    const res = await fetch('/api/admin/models', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function adminTestModelServer(endpoint: any): Promise<{ hasImage?: boolean; imageKb?: number; error?: string }> {
  const res = await fetch('/api/admin/models/test', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ endpoint }),
    signal: AbortSignal.timeout(180000),
  });
  const data = await res.json().catch(() => ({}));
  return { ...data, error: data.error || (!res.ok ? `Model test failed [HTTP ${res.status}]` : undefined) };
}

export async function adminTestModelConnectionServer(endpoint: any): Promise<{
  success: boolean;
  models?: string[];
  message: string;
}> {
  const res = await fetch('/api/admin/models/test-connection', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ endpoint }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { success: false, message: data.error || `Connection test failed [HTTP ${res.status}]` };
  }
  return {
    success: Boolean(data.success),
    models: Array.isArray(data.models) ? data.models : undefined,
    message: data.message || (data.success ? 'Connected.' : 'Connection failed.'),
  };
}

/**
 * Fetches marketing opt-in and campaign send counts for the admin dashboard
 */
export async function adminFetchMarketingStats(): Promise<{
  optedIn: number;
  unsubscribed: number;
  remindersSent: number;
  lifecycleSent: number;
  abandonedCheckoutSent: number;
} | null> {
  try {
    const res = await fetch('/api/admin/marketing/stats', { headers: getAdminHeaders() });
    if (res.ok) return await res.json();
  } catch {
    // fallback
  }
  return null;
}

export async function adminTriggerMarketing(
  kind: 'abandoned-checkout' | 'lifecycle' | 'reminders'
): Promise<{ success: boolean; sent?: number; enabled?: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/admin/marketing/${kind}`, {
      method: 'POST',
      headers: getAdminHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: res.ok && Boolean(data.success),
      sent: data.sent,
      enabled: data.enabled,
      error: data.error,
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

/**
 * Publicly fetches active AI models and routing configuration from server
 */
export async function fetchPublicModelsConfig(): Promise<{ endpoints: any[] | null; routingConfig: any | null } | null> {
  try {
    const res = await fetch('/api/models', { signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const data = await res.json();
      if (data.success) {
        return {
          endpoints: Array.isArray(data.endpoints) ? data.endpoints : null,
          routingConfig: data.routingConfig || null,
        };
      }
    }
  } catch {
    // fallback
  }
  return null;
}
