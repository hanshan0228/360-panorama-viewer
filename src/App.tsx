import { lazy, Suspense, useState, useRef, useEffect, type MouseEvent as ReactMouseEvent } from 'react';
import './studio.css';
import { LANGUAGES, useLanguage, useTranslation } from './utils/i18n';
import { shellTranslations } from './utils/shellTranslations';
import { generatorMessages } from './utils/generatorTranslations';
import {
  Compass,
  Sparkles,
  Eye,
  Box,
  Globe2,
  CreditCard,
  Code2,
  Zap,
  Activity,
  ChevronDown,
  Coins,
  Wand2,
  ImagePlus,
  ShieldCheck,
  Sun,
  Gamepad2,
  Camera,
  Film,
  Pickaxe,
  Gift,
  Images,
} from 'lucide-react';
import type { ActiveTab, StylePresetId, ManagedUser } from './types/panorama';
import { MetadataInjectorModal } from './components/commercial/MetadataInjectorModal';
import { CheckoutModal } from './components/commercial/CheckoutModal';
import { UserAuthModal } from './components/commercial/UserAuthModal';
import { EarnCreditsModal } from './components/commercial/EarnCreditsModal';
import { UpgradePrompt } from './components/commercial/UpgradePrompt';
import { track, trackPurchaseOnce, setAnalyticsUserId, trackPostHogPageView, getStoredReferralCode } from './utils/analytics';
import {
  getCurrentUser,
  DEFAULT_GUEST_USER,
  setCurrentUserId,
  getStoredManagedUsers,
  saveStoredManagedUsers,
  getStoredModelEndpoints,
  saveStoredModelEndpoints,
  saveStoredRoutingConfig,
  getStoredBillingConfig,
  saveStoredBillingConfig,
  DEFAULT_BILLING_CONFIG,
} from './utils/adminStorage';
import samplePanoramaUrl from './assets/coastal-cover.webp';
import { fetchServerUser, fetchPublicModelsConfig, fetchPublicBillingConfig, fetchHomepagePanoramaMeta, paypalRequest, waffoRequest, submitCheckoutAbandonFeedback, type WaffoConfig } from './utils/commercialApi';

const AdminTab = lazy(() => import('./components/AdminTab').then(module => ({ default: module.AdminTab })));
const EmbedViewer = lazy(() => import('./components/commercial/EmbedViewer').then(module => ({ default: module.EmbedViewer })));
// The studio and viewer pull in three.js and the ZIP/image pipelines. Loading them on
// demand keeps static landing pages from paying for a 3D engine they may never open.
const GeneratorTab = lazy(() => import('./components/GeneratorTab').then(module => ({ default: module.GeneratorTab })));
const ViewerTab = lazy(() => import('./components/ViewerTab').then(module => ({ default: module.ViewerTab })));
const PricingTab = lazy(() => import('./components/PricingTab').then(module => ({ default: module.PricingTab })));
const AiHdriGeneratorPage = lazy(() => import('./components/landing/AiHdriGeneratorPage').then(module => ({ default: module.AiHdriGeneratorPage })));
const HdriViewerPage = lazy(() => import('./components/landing/HdriViewerPage').then(module => ({ default: module.HdriViewerPage })));
const SkyboxGeneratorPage = lazy(() => import('./components/landing/SkyboxGeneratorPage').then(module => ({ default: module.SkyboxGeneratorPage })));
const PhotoTo360Page = lazy(() => import('./components/landing/PhotoTo360Page').then(module => ({ default: module.PhotoTo360Page })));
const CubemapGeneratorPage = lazy(() => import('./components/landing/CubemapGeneratorPage').then(module => ({ default: module.CubemapGeneratorPage })));
const MetadataInjectorPage = lazy(() => import('./components/landing/MetadataInjectorPage').then(module => ({ default: module.MetadataInjectorPage })));
const PhotoToVideoPage = lazy(() => import('./components/landing/PhotoToVideoPage').then(module => ({ default: module.PhotoToVideoPage })));
const ShowcasePage = lazy(() => import('./components/landing/ShowcasePage').then(module => ({ default: module.ShowcasePage })));
const PhotoToGlobePage = lazy(() => import('./components/landing/PhotoToGlobePage').then(module => ({ default: module.PhotoToGlobePage })));
const CubemapToEquirectPage = lazy(() => import('./components/landing/CubemapToEquirectPage').then(module => ({ default: module.CubemapToEquirectPage })));
const TextToPanoramaPage = lazy(() => import('./components/landing/TextToPanoramaPage').then(module => ({ default: module.TextToPanoramaPage })));
const DevelopersPage = lazy(() => import('./components/landing/DevelopersPage').then(module => ({ default: module.DevelopersPage })));

const GUIDE_LANGUAGES = [
  { code: 'zh', name: '简体中文' },
  { code: 'es', name: 'Español' },
  { code: 'de', name: 'Deutsch' },
  { code: 'ja', name: '日本語' },
];
const canonicalRoutes: Partial<Record<ActiveTab, string>> = {
  viewer: '/360-panorama-viewer',
  cubemap: '/cubemap-generator',
  'landing-cubemap': '/cubemap-generator',
  globe: '/photo-to-globe',
  'landing-hdri': '/ai-hdri-generator',
  'landing-skybox': '/skybox-generator',
  'landing-photo360': '/photo-to-360-converter',
  'landing-metadata': '/360-metadata-injector',
  'landing-video': '/360-photo-to-video',
  'landing-cube2eq': '/cubemap-to-equirectangular',
  'landing-hdri-viewer': '/hdri-viewer',
  'landing-text2pano': '/text-to-panorama-ai',
  developers: '/developers',
  showcase: '/showcase',
  pricing: '/pricing',
};

function getInitialTabFromLocation(pathOverride?: string): ActiveTab {
  if (typeof window === 'undefined') return 'generator';
  const path = (pathOverride ?? window.location.pathname).toLowerCase();
  const hash = pathOverride ? '' : window.location.hash.toLowerCase();

  if (path.includes('ai-hdri-generator') || hash.includes('ai-hdri-generator')) return 'landing-hdri';
  if (path.includes('hdri-viewer') || hash.includes('hdri-viewer') || path.includes('hdri-to-cubemap')) return 'landing-hdri-viewer';
  if (path.includes('skybox-generator') || hash.includes('skybox-generator')) return 'landing-skybox';
  if (path.includes('photo-to-360-converter') || hash.includes('photo-to-360-converter')) return 'landing-photo360';
  if (path.includes('cubemap-generator') || hash.includes('cubemap-generator') || path.includes('minecraft-panorama-maker') || hash.includes('minecraft-panorama-maker')) return 'landing-cubemap';
  if (path.includes('360-metadata-injector') || hash.includes('360-metadata-injector')) return 'landing-metadata';
  if (path.includes('360-photo-to-video') || hash.includes('360-photo-to-video') || path.includes('360-product-video-generator')) return 'landing-video';
  if (path.includes('cubemap-to-equirectangular') || hash.includes('cubemap-to-equirectangular')) return 'landing-cube2eq';
  if (path.includes('text-to-panorama') || hash.includes('text-to-panorama')) return 'landing-text2pano';
  if (path.includes('developers') || hash.includes('developers')) return 'developers';
  if (path.includes('360-image-maker') || hash.includes('360-image-maker')) return 'generator';
  if (path.includes('viewer') || hash.includes('viewer')) return 'viewer';
  if (path.includes('cubemap') || hash.includes('cubemap')) return 'landing-cubemap';
  if (path.includes('globe') || hash.includes('globe')) return 'globe';
  if (path.includes('pricing') || hash.includes('pricing')) return 'pricing';
  if (path.includes('showcase') || hash.includes('showcase')) return 'showcase';
  if (path.includes('admin') || hash.includes('admin')) return 'admin';
  return 'generator';
}

export function App() {
  const [lang, setLanguage] = useLanguage();
  const t = useTranslation(shellTranslations);
  const tRef = useRef(t);
  tRef.current = t;
  const tg = useTranslation(generatorMessages);
  const paymentReturnRef = useRef<{ paypalOrder: string | null; token: string | null; waffoCheckout: string | null; orderId: string | null } | null>(null);
  const withLanguage = (path: string) => {
    const url = new URL(path, window.location.origin);
    if (lang !== 'en') url.searchParams.set('lang', lang);
    return url.pathname + url.search + url.hash;
  };
  const [activeTab, setActiveTab] = useState<ActiveTab>(getInitialTabFromLocation);
  const [generatorVisited, setGeneratorVisited] = useState(activeTab === 'generator');
  const [isWorksOpen, setIsWorksOpen] = useState(false);
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname);
  const normalizedPath = currentPath.replace(/\/+$/, '') || '/';
  const languageGuidePath = ({
    '/': '/',
    '/360-panorama-viewer': '/360-panorama-viewer/',
    '/photo-to-globe': '/photo-to-globe/',
    '/cubemap-generator': '/cubemap-generator/',
    '/photo-to-360-converter': '/photo-to-360-converter/',
  } as Record<string, string | undefined>)[normalizedPath];
  const [isToolsDropdownOpen, setIsToolsDropdownOpen] = useState(false);
  const [generatorInputMode, setGeneratorInputMode] = useState<'text' | 'image'>('text');
  const [isMetadataModalOpen, setIsMetadataModalOpen] = useState(false);
  const [studioPresetPrompt, setStudioPresetPrompt] = useState<string | undefined>(() => {
    if (typeof window === 'undefined' || !window.location?.search) return undefined;
    const p = new URLSearchParams(window.location.search).get('prompt');
    return p && p.trim() ? p.trim().slice(0, 2000) : undefined;
  });
  const [studioPresetStyle, setStudioPresetStyle] = useState<StylePresetId | undefined>(undefined);
  const toolsDropdownRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Active user and modal states
  const [currentUser, setCurrentUser] = useState(() => getCurrentUser());
  const [homepageCoverUrl, setHomepageCoverUrl] = useState<string>(samplePanoramaUrl);
  const [currentPanoramaUrl, setCurrentPanoramaUrl] = useState<string>(() => {
    const panoFromQuery = new URLSearchParams(window.location.search).get('pano');
    return panoFromQuery && (panoFromQuery.startsWith('http://') || panoFromQuery.startsWith('https://')) ? panoFromQuery : samplePanoramaUrl;
  });

  useEffect(() => {
    let active = true;
    const applyCoverUrl = (nextUrl: string) => {
      setHomepageCoverUrl(nextUrl);
      setCurrentPanoramaUrl((prev) => {
        const isDefault = prev === samplePanoramaUrl || prev.startsWith('/api/site/homepage-panorama');
        return isDefault ? nextUrl : prev;
      });
    };
    fetchHomepagePanoramaMeta().then((meta) => {
      if (!active || !meta) return;
      if (meta.hasCustom && meta.url) applyCoverUrl(meta.url);
    });
    const onHomepageUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ url?: string | null }>).detail;
      applyCoverUrl(detail?.url || samplePanoramaUrl);
    };
    window.addEventListener('panorama-homepage-updated', onHomepageUpdated);
    return () => {
      active = false;
      window.removeEventListener('panorama-homepage-updated', onHomepageUpdated);
    };
  }, []);
  const panoramaOwner = useRef<string | null>(null);
  const [viewerSession, setViewerSession] = useState(0);
  const [billingConfig, setBillingConfig] = useState(getStoredBillingConfig);
  const [isCheckoutModalOpen, setIsCheckoutModalOpen] = useState(() => new URLSearchParams(window.location.search).has('paypal'));
  const [isEarnModalOpen, setIsEarnModalOpen] = useState(false);
  const [dismissedPromoBar, setDismissedPromoBar] = useState(false);
  const [inboundReferralCode] = useState(() => getStoredReferralCode());
  const [verificationToken, setVerificationToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('verify-email') || '');
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(() => Boolean(new URLSearchParams(window.location.hash.slice(1)).get('verify-email')));
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authNotice, setAuthNotice] = useState<'login' | 'register' | ''>('');
  const [authModalNotice, setAuthModalNotice] = useState('');
  const [paymentNotice, setPaymentNotice] = useState<{ type: 'success' | 'error' | 'info'; message: string; showAbandonFeedback?: boolean; orderId?: string | null } | null>(null);
  const [checkoutSelection, setCheckoutSelection] = useState<{ plan: 'pro' | 'enterprise'; cycle: 'monthly' | 'yearly' }>({ plan: 'pro', cycle: 'monthly' });
  const [pendingCheckout, setPendingCheckout] = useState<typeof checkoutSelection | null>(null);
  const [pendingPack, setPendingPack] = useState<{ packId: string; gateway?: 'waffo' | 'paypal' } | null>(null);
  const [globalUpgradeFeature, setGlobalUpgradeFeature] = useState<string | null>(null);

  const updateCurrentUser = (user: ManagedUser) => {
    const users = getStoredManagedUsers();
    const existingIdx = users.findIndex(entry => entry.id === user.id);
    if (existingIdx !== -1) users[existingIdx] = user;
    else users.unshift(user);
    saveStoredManagedUsers(users);
    if (user.id === 'usr_guest') {
      try { localStorage.setItem('panorama_guest_user_data', JSON.stringify(user)); } catch {}
    }
    setCurrentUserId(user.id);
    setCurrentUser(user);
    if (typeof setAnalyticsUserId === 'function') setAnalyticsUserId(user.id);
  };

  const savePendingAuthIntent = (intent: {
    pendingCheckout?: typeof checkoutSelection | null;
    pendingPack?: { packId: string; gateway?: 'waffo' | 'paypal' } | null;
    returnPath?: string;
  }) => {
    if (typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.setItem('panorama_pending_auth_intent', JSON.stringify(intent));
    } catch {}
  };

  const clearPendingAuthIntent = () => {
    if (typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.removeItem('panorama_pending_auth_intent');
    } catch {}
  };

  const handleChoosePlan = (plan: 'pro' | 'enterprise', cycle: 'monthly' | 'yearly') => {
    const selection = { plan, cycle };
    if (currentUser.id === 'usr_guest' || currentUser.id.startsWith('usr_guest_') || !localStorage.getItem('panorama_server_user_token')) {
      setAuthMode('register');
      setPendingCheckout(selection);
      if (typeof setPendingPack === 'function') setPendingPack(null);
      if (typeof savePendingAuthIntent === 'function') {
        savePendingAuthIntent({
          pendingCheckout: selection,
          pendingPack: null,
          returnPath: typeof window !== 'undefined' ? window.location.pathname : '/',
        });
      }
      setIsCheckoutModalOpen(false);
      setIsAuthModalOpen(true);
      return;
    }
    setCheckoutSelection(selection);
    setIsCheckoutModalOpen(true);
  };

  const handleChoosePack = (packId: string, gateway?: 'waffo' | 'paypal') => {
    if (currentUser.id === 'usr_guest' || currentUser.id.startsWith('usr_guest_') || !localStorage.getItem('panorama_server_user_token')) {
      setAuthMode('register');
      if (typeof setPendingPack === 'function') setPendingPack({ packId, gateway });
      if (typeof setPendingCheckout === 'function') setPendingCheckout(null);
      if (typeof savePendingAuthIntent === 'function') {
        savePendingAuthIntent({
          pendingCheckout: null,
          pendingPack: { packId, gateway },
          returnPath: typeof window !== 'undefined' ? window.location.pathname : '/',
        });
      }
      setIsCheckoutModalOpen(false);
      setIsAuthModalOpen(true);
      return;
    }
    handleBuyPackDirect(packId, gateway);
  };

  const packCheckoutInFlightRef = useRef(false);
  const handleBuyPackDirect = async (packId: string, gateway?: 'waffo' | 'paypal') => {
    if (packCheckoutInFlightRef.current) return;
    packCheckoutInFlightRef.current = true;
    try {
      let useWaffo = gateway === 'waffo';
      if (!gateway) {
        const waffoCfg = await waffoRequest<WaffoConfig>('config').catch(() => null);
        useWaffo = Boolean(waffoCfg?.enabled && waffoCfg?.packsConfigured);
      }
      const sourcePath = typeof window !== 'undefined' ? window.location.pathname : '';
      if (useWaffo) {
        const result = await waffoRequest<{ success: boolean; checkoutUrl: string }>('create-order', { packId, source: sourcePath });
        if (result.checkoutUrl) {
          window.location.assign(result.checkoutUrl);
          return;
        }
      }
      const result = await paypalRequest<{ success: boolean; approvalUrl: string; orderId: string }>('create-order', { packId, source: sourcePath });
      if (result.approvalUrl) {
        window.location.assign(result.approvalUrl);
        return;
      }
      packCheckoutInFlightRef.current = false;
      setPaymentNotice({
        type: 'error',
        message: 'Checkout did not return a payment URL. Please try again.',
      });
    } catch (err) {
      packCheckoutInFlightRef.current = false;
      setPaymentNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to start checkout',
      });
    }
  };

  const handleAuthSuccess = (user: ManagedUser, action?: 'login' | 'register') => {
    updateCurrentUser(user);
    if (action) setAuthNotice(action);
    if (typeof window !== 'undefined' && typeof (window as any).gtag === 'function') {
      if (action === 'register') (window as any).gtag('event', 'sign_up', { method: 'email' });
      else if (action === 'login') (window as any).gtag('event', 'login', { method: 'email' });
    }
    if (typeof sessionStorage !== 'undefined') {
      try { sessionStorage.removeItem('panorama_pending_auth_intent'); } catch {}
    }
    if (typeof pendingPack !== 'undefined' && pendingPack && !user.id.startsWith('usr_guest')) {
      const pack = pendingPack;
      if (typeof setPendingPack === 'function') setPendingPack(null);
      if (typeof handleBuyPackDirect === 'function') handleBuyPackDirect(pack.packId, pack.gateway);
      return;
    }
    if (pendingCheckout && !user.id.startsWith('usr_guest')) {
      setCheckoutSelection(pendingCheckout);
      setPendingCheckout(null);
      setIsCheckoutModalOpen(true);
    }
  };

  const handleCloseAuth = () => {
    setVerificationToken('');
    setAuthModalNotice('');
    setIsAuthModalOpen(false);
    setPendingCheckout(null);
    if (typeof setPendingPack === 'function') setPendingPack(null);
    if (typeof clearPendingAuthIntent === 'function') clearPendingAuthIntent();
  };

  useEffect(() => {
    let active = true;
    let userRequest = 0;
    const refreshUser = () => {
      setCurrentUser(getCurrentUser());
      setBillingConfig(getStoredBillingConfig());
    };
    refreshUser();
    // 启动时从云端同步管理员配置的公共模型端点与调度策略（管理员已登录时保留完整本地端点供后台编辑）
    const hasAdminSession = typeof sessionStorage !== 'undefined' && Boolean(sessionStorage.getItem('panorama_admin_server_token'));
    if (!hasAdminSession) {
      fetchPublicModelsConfig().then((cloudModels) => {
        if (active && cloudModels && Array.isArray(cloudModels.endpoints)) {
          const localEndpoints = getStoredModelEndpoints();
          const mergedEndpoints = cloudModels.endpoints.map((cloudEp: any) => {
            const localEp = localEndpoints.find((ep) => ep.id === cloudEp.id);
            return {
              ...cloudEp,
              ...(localEp?.baseUrl ? { baseUrl: localEp.baseUrl } : {}),
              ...(localEp?.apiKey ? { apiKey: localEp.apiKey } : {}),
            };
          });
          saveStoredModelEndpoints(mergedEndpoints);
          if (cloudModels.routingConfig) {
            saveStoredRoutingConfig(cloudModels.routingConfig);
          }
        }
      });
    }

    fetchPublicBillingConfig().then(config => {
      if (!active || !config) return;
      const merged = { ...DEFAULT_BILLING_CONFIG, ...config };
      saveStoredBillingConfig(merged);
      setBillingConfig(merged);
    });

    const applyUser = (u: any) => {
      const managed: ManagedUser = {
        id: u.id,
        name: u.name,
        email: u.email,
        plan: u.plan,
        creditsBalance: u.creditsBalance ?? u.credits_balance ?? 0,
        creditsTotal: u.creditsTotal ?? u.credits_total ?? 0,
        emailVerified: u.emailVerified === true,
        hasPurchased: typeof u.hasPurchased === 'boolean' ? u.hasPurchased : undefined,
        referralCode: typeof u.referralCode === 'string' ? u.referralCode : undefined,
        referralStats: u.referralStats && typeof u.referralStats === 'object' ? u.referralStats : undefined,
        status: u.status || 'active',
        joinedAt: u.createdAt || new Date().toISOString().split('T')[0],
        lastActiveAt: 'Just now',
        apiCallsCount: u.apiCallsCount || 0,
      };
      updateCurrentUser(managed);
    };

    const refreshPaymentUser = () => {
      const token = localStorage.getItem('panorama_server_user_token');
      if (!token) return;
      const request = ++userRequest;
      const userId = getCurrentUser().id;
      fetchServerUser(token).then(result => {
        if (active && request === userRequest && getCurrentUser().id === userId && localStorage.getItem('panorama_server_user_token') === token && result.success && result.user) applyUser(result.user);
      });
    };
    window.addEventListener('panorama-payment-updated', refreshPaymentUser);
    window.addEventListener('panorama-user-refresh', refreshPaymentUser);

    const initializeGuest = () => {
      applyUser({ ...DEFAULT_GUEST_USER });
    };

    const synchronizeSession = () => {
      const token = localStorage.getItem('panorama_server_user_token');
      const request = ++userRequest;
      const userId = getCurrentUser().id;
      if (!token) {
        initializeGuest();
        return;
      }
      fetchServerUser(token).then((res) => {
        if (!active || request !== userRequest || getCurrentUser().id !== userId || localStorage.getItem('panorama_server_user_token') !== token) return;
        if (res.success && res.user) {
          applyUser(res.user);
        } else if (res.status === 401 || res.status === 404) {
          if (typeof localStorage !== 'undefined') localStorage.removeItem('panorama_server_user_token');
          window.dispatchEvent(new Event('panorama-session-changed'));
        }
      });
    };
    const handleSessionChange = () => {
      setIsWorksOpen(false);
      if (panoramaOwner.current && panoramaOwner.current !== localStorage.getItem('panorama_server_user_token')) {
        panoramaOwner.current = null;
        setCurrentPanoramaUrl(samplePanoramaUrl);
        setViewerSession(value => value + 1);
      }
      refreshUser();
      synchronizeSession();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'panorama_server_user_token' || event.key === null) handleSessionChange();
    };
    synchronizeSession();
    window.addEventListener('panorama-session-changed', handleSessionChange);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', refreshUser);
    const handleOpenAuth = (e?: Event) => {
      const custom = e as CustomEvent<{ mode?: 'login' | 'register'; notice?: string }> | undefined;
      setAuthMode(custom?.detail?.mode || 'login');
      setAuthModalNotice(custom?.detail?.notice || '');
      setIsAuthModalOpen(true);
    };
    const handleOpenEarn = () => setIsEarnModalOpen(true);
    const handleOpenPackCheckout = (e?: Event) => {
      const custom = e as CustomEvent<{ packId?: string; notice?: string }> | undefined;
      if (custom?.detail?.notice) setAuthModalNotice(custom.detail.notice);
      handleChoosePack(custom?.detail?.packId || 'pack-25');
    };
    const handleOpenUpgrade = (e?: Event) => {
      const custom = e as CustomEvent<{ feature?: string }> | undefined;
      setGlobalUpgradeFeature(custom?.detail?.feature || 'Pro Exports');
    };
    window.addEventListener('panorama-open-auth', handleOpenAuth);
    window.addEventListener('panorama-open-earn', handleOpenEarn);
    window.addEventListener('panorama-open-pack-checkout', handleOpenPackCheckout);
    window.addEventListener('panorama-open-upgrade', handleOpenUpgrade);
    return () => {
      active = false;
      window.removeEventListener('panorama-payment-updated', refreshPaymentUser);
      window.removeEventListener('panorama-user-refresh', refreshPaymentUser);
      window.removeEventListener('panorama-session-changed', handleSessionChange);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', refreshUser);
      window.removeEventListener('panorama-open-auth', handleOpenAuth);
      window.removeEventListener('panorama-open-earn', handleOpenEarn);
      window.removeEventListener('panorama-open-pack-checkout', handleOpenPackCheckout);
      window.removeEventListener('panorama-open-upgrade', handleOpenUpgrade);
    };
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!paymentReturnRef.current) {
      if (!window.location?.search) return;
      const params = new URLSearchParams(window.location.search);
      const paypalOrder = params.get('paypal_order');
      const token = params.get('token');
      const waffoCheckout = params.get('waffo_checkout');
      const orderId = params.get('order_id') || token;
      if (!paypalOrder && !waffoCheckout) return;
      paymentReturnRef.current = { paypalOrder, token, waffoCheckout, orderId };
      const cleanParams = new URLSearchParams(window.location.search);
      cleanParams.delete('paypal_order');
      cleanParams.delete('token');
      cleanParams.delete('PayerID');
      cleanParams.delete('waffo_checkout');
      cleanParams.delete('order_id');
      const remainingSearch = cleanParams.toString();
      const newUrl = window.location.pathname + (remainingSearch ? `?${remainingSearch}` : '') + (window.location.hash || '');
      window.history.replaceState({}, '', newUrl);
    }
    const { paypalOrder, token, waffoCheckout, orderId } = paymentReturnRef.current;
    if (paypalOrder === 'return' && token) {
      let active = true;
      setPaymentNotice({ type: 'info', message: tRef.current('Confirming your PayPal payment...') });
      paypalRequest<{ success: boolean; creditsAdded?: number; amountCents?: number; plan?: string; orderId?: string; alreadyFulfilled?: boolean }>('capture-order', { orderId: token })
        .then(result => {
          if (!active) return;
          if (result.success) {
            const credits = result.creditsAdded ?? 25;
            trackPurchaseOnce(token, {
              transaction_id: result.orderId ?? token,
              value: (result.amountCents ?? 0) / 100,
              currency: 'USD',
              item_id: result.plan ?? 'one-time-pack',
              credits,
            });
            setPaymentNotice({
              type: 'success',
              message: tRef.current('Payment successful! {credits} credits have been added to your account.').replace('{credits}', () => String(credits)),
            });
            window.dispatchEvent(new Event('panorama-payment-updated'));
            fetchServerUser().then(res => {
              if (res.success && res.user) updateCurrentUser(res.user);
            });
          }
        })
        .catch(err => {
          if (!active) return;
          setPaymentNotice({
            type: 'error',
            message: err instanceof Error ? err.message : tRef.current('Failed to complete PayPal order.'),
          });
        });
      return () => { active = false; };
    } else if (paypalOrder === 'cancelled') {
      track('checkout_abandoned', { gateway: 'paypal', order_id: orderId || '' });
      setPaymentNotice({
        type: 'error',
        message: tRef.current('PayPal payment was cancelled. No charges were made.'),
        showAbandonFeedback: true,
        orderId,
      });
    } else if (waffoCheckout === 'return') {
      let active = true;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const beforeCredits = getCurrentUser().creditsBalance;
      setPaymentNotice({ type: 'info', message: tRef.current('Confirming your Waffo payment...') });
      const pollUser = (attempt = 0) => {
        Promise.all([
          fetchServerUser(),
          orderId
            ? waffoRequest<{ success: boolean; order?: { orderId: string; status: string; plan: string; billingCycle: string; amountCents: number; credits: number } }>(`order?order_id=${encodeURIComponent(orderId)}`).catch(() => null)
            : Promise.resolve(null),
        ]).then(([res, orderRes]) => {
          if (!active) return;
          const confirmedOrder = orderRes?.success && orderRes.order?.status === 'fulfilled' ? orderRes.order : null;
          if (res.success && res.user) {
            const nextCredits = res.user.creditsBalance ?? res.user.credits_balance ?? 0;
            updateCurrentUser(res.user);
            if (confirmedOrder || nextCredits > beforeCredits || res.user.plan !== 'free') {
              if (confirmedOrder) {
                trackPurchaseOnce(confirmedOrder.orderId, {
                  transaction_id: confirmedOrder.orderId,
                  value: confirmedOrder.amountCents / 100,
                  currency: 'USD',
                  item_id: confirmedOrder.plan,
                  cycle: confirmedOrder.billingCycle,
                  credits: confirmedOrder.credits,
                });
              }
              window.dispatchEvent(new Event('panorama-payment-updated'));
              const creditsAdded = confirmedOrder?.credits ?? Math.max(0, nextCredits - beforeCredits);
              setPaymentNotice({
                type: 'success',
                message: creditsAdded > 0
                  ? tRef.current('Payment successful! {credits} credits have been added to your account.').replace('{credits}', () => String(creditsAdded))
                  : tRef.current('Payment received! Your account balance has been refreshed.'),
              });
              return;
            }
            if (attempt >= 4) {
              setPaymentNotice({
                type: 'info',
                message: tRef.current('Your payment is still processing. Refresh shortly to see updated credits.'),
              });
              return;
            }
          }
          if (attempt < 4) {
            timer = setTimeout(() => pollUser(attempt + 1), 1500);
          } else {
            setPaymentNotice({
              type: 'info',
              message: tRef.current('Your payment is still processing. Refresh shortly to see updated credits.'),
            });
          }
        }).catch(() => {});
      };
      pollUser(0);
      return () => {
        active = false;
        if (timer) clearTimeout(timer);
      };
    } else if (waffoCheckout === 'cancelled') {
      track('checkout_abandoned', { gateway: 'waffo', order_id: orderId || '' });
      setPaymentNotice({
        type: 'error',
        message: tRef.current('Payment was cancelled. No charges were made.'),
        showAbandonFeedback: true,
        orderId,
      });
    }
  }, []);
  useEffect(() => {
    if (verificationToken) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, [verificationToken]);

  // Dynamic SEO metadata synchronization across active tabs & landing pages
  useEffect(() => {
    const tabSeoMap: Record<ActiveTab, { title: string; desc: string }> = {
      generator: {
        title: 'AI 360° Panorama Generator — Text to 360 & Free Viewer',
        desc: 'View 360° photos locally for free, with no upload or signup. Generate panoramas from text or reference photos using AI credits.',
      },
      viewer: {
        title: '360 Panorama Viewer — Free Online 360° Photo Viewer',
        desc: 'Free online 360° panorama viewer for DJI, Insta360, and Ricoh Theta equirectangular photos. WebGL Little Planet & VR mode — 100% private, no upload.',
      },
      cubemap: {
        title: 'Free Cubemap Generator — Panorama to 6 Faces Online',
        desc: 'Convert a 2:1 panorama to six PNG cube faces online. Free local cubemap generator with sample panoramas, ZIP export and Unity skybox setup. No signup.',
      },
      globe: {
        title: 'Map to Globe — Free 3D Globe Maker (MapToGlobe, No Upload)',
        desc: 'Wrap 2D world maps, fantasy charts, and photos onto an interactive 3D globe. Free MapToGlobe alternative — no upload, no watermark, instant PNG export.',
      },
      pricing: {
        title: 'Pricing — AI 360° Panorama Credits | 360 Panorama Viewer',
        desc: 'Credit packs from $4.99 up to 1,000 credits, and subscriptions from $9.90/month for AI 360° panorama generation. Viewing and local converters stay free.',
      },
      showcase: {
        title: '360 Panorama Showcase — Real 360° Photos & Skyboxes',
        desc: 'Explore public 360° panoramas, VR skyboxes, and HDRI environment maps shared by creators. Open any scene in our free interactive WebGL panorama viewer.',
      },
      admin: {
        title: 'Admin Console | 360 Panorama Viewer',
        desc: 'Model endpoint routing, usage quotas, and system administration console for 360 Panorama Viewer.',
      },
      'landing-hdri': {
        title: 'AI HDRI Generator — 360° HDRI for Blender & Unreal',
        desc: 'Generate 360° panoramas and skyboxes with AI. Export equirectangular images as Radiance .HDR for Blender; 8-bit sources retain their original dynamic range.',
      },
      'landing-skybox': {
        title: 'AI Skybox Generator — 360° Skyboxes for Unity & Unreal',
        desc: 'Generate seamless 360° equirectangular skyboxes with AI. Instant 6-sided cubemap slicing and 2:1 export for Unity, Unreal Engine, and Blender.',
      },
      'landing-photo360': {
        title: 'Photo to 360 Converter — Free Equirectangular AI',
        desc: 'Convert standard 2D photos and architectural renders into immersive 360° equirectangular panoramas with generative AI. Seamless 360° wrap, no camera needed.',
      },
      'landing-cubemap': {
        title: 'Free Cubemap Generator — Panorama to 6 Faces Online',
        desc: 'Convert a 2:1 panorama to six PNG cube faces online. Free local cubemap generator with sample panoramas, ZIP export and Unity skybox setup. No signup.',
      },
      'landing-metadata': {
        title: '360 Photo Metadata Injector — Facebook & Street View',
        desc: 'Inject official Google PhotoSphere XMP and EXIF metadata into 360° photos directly in your browser. Fix flat panorama uploads on Facebook and Street View.',
      },
      'landing-video': {
        title: '360 Photo to Video Generator — Turn Panoramas to Videos',
        desc: 'Convert any 360° equirectangular photo into a smooth rotating MP4 video. Perfect for TikTok, Instagram Reels, YouTube Shorts, and 360 product showcases.',
      },
      'landing-cube2eq': {
        title: 'Cubemap to Equirectangular Converter — Free 360° Maker',
        desc: 'Convert 6 cube faces back into a seamless 2:1 equirectangular 360° panorama. Exact inverse ray casting, 4K PNG export, free and 100% browser-based.',
      },
      'landing-hdri-viewer': {
        title: 'HDRI Viewer Online — Free .HDR Viewer & Cubemap Export',
        desc: 'Open and inspect 32-bit Radiance .HDR environment maps online. Exposure controls, Little Planet preview, and 6-face cubemap export in your browser.',
      },
      'landing-text2pano': {
        title: 'Text to Panorama AI — Free 360° Prompt Generator Online',
        desc: 'Type a prompt and generate seamless 2:1 equirectangular 360° panoramas with AI. Free text to panorama maker with prompt presets and cubemap slicing.',
      },
      developers: {
        title: 'Developers Guide — 360° Panorama Embed & Free API',
        desc: 'Embed interactive 360° panoramas with one iframe line, or use our free REST JSON API to generate, publish, and load equirectangular images. No SDK needed.',
      },
    };

    // Special override if current pathname is 360-image-maker
    const isImageMakerPath = currentPath.includes('360-image-maker');

    const routeSeoMap: Record<string, { title: string; desc: string; slug: string }> = {
      '/minecraft-panorama-maker/': {
        title: 'Minecraft Panorama Maker — Free Title Screen Pack',
        desc: 'Convert any 360° panorama into a Minecraft title screen resource pack (panorama_0.png to 5.png). Free, client-side, instant ZIP export.',
        slug: 'minecraft-panorama-maker/',
      },
      '/hdri-to-cubemap/': {
        title: 'HDRI to Cubemap Converter — Convert .HDR to 6 PNG Faces',
        desc: 'Decode a Radiance .hdr panorama, adjust exposure, and export six tone-mapped PNG cube faces as a ZIP. Free, local processing. OpenEXR is not supported.',
        slug: 'hdri-to-cubemap/',
      },
      '/360-product-video-generator/': {
        title: '360 Panorama Showcase Video Generator — Free Browser Export',
        desc: 'Turn a 2:1 panorama into a panning showcase video for a store, portfolio or social feed. Free local MP4 or WebM export, depending on browser support.',
        slug: '360-product-video-generator/',
      },
      '/fantasy-map-to-globe/': {
        title: 'Fantasy Map to Globe — Free D&D World Map Sphere Maker',
        desc: 'Wrap a fantasy world map or D&D campaign map onto a 3D globe in the browser. Free, no upload, no signup, and no MapToGlobe watermark.',
        slug: 'fantasy-map-to-globe/',
      },
    };
    const routeSeo = routeSeoMap[`${currentPath.replace(/\/$/, '')}/`];
    const target = routeSeo ?? (isImageMakerPath
      ? {
          title: '360 Image Maker — Free AI 360° Image Creator Online',
          desc: 'Create seamless 360° equirectangular panoramas and VR images with AI. Online 360 image maker with WebGL 3D preview and up to 4K equirectangular export.',
        }
      : tabSeoMap[activeTab] || tabSeoMap.generator);

    document.title = target.title;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', target.desc);
    }
    for (const selector of ['meta[name="title"]', 'meta[property="og:title"]', 'meta[name="twitter:title"]']) {
      document.querySelector(selector)?.setAttribute('content', target.title);
    }
    for (const selector of ['meta[property="og:description"]', 'meta[name="twitter:description"]']) {
      document.querySelector(selector)?.setAttribute('content', target.desc);
    }

    const pageSchema = document.querySelector('script[type="application/ld+json"]');
    if (pageSchema) {
      const pageSlug = `${currentPath.replace(/\/+$/, '')}/`;
      const expectedSlug = routeSeo
        ? `/${routeSeo.slug}`
        : isImageMakerPath
          ? '/360-image-maker/'
          : activeTab === 'generator'
            ? '/'
            : canonicalRoutes[activeTab]
              ? `${canonicalRoutes[activeTab]}/`
              : '';
      const isInitialRoute = expectedSlug === '/' ? pageSlug === '/' : pageSlug === expectedSlug;
      if (!isInitialRoute) pageSchema.remove();
    }

    const canonicalLink = document.querySelector('link[rel="canonical"]');
    if (canonicalLink) {
      const slugMap: Partial<Record<ActiveTab, string>> = {
        'landing-hdri': 'ai-hdri-generator/',
        'landing-skybox': 'skybox-generator/',
        'landing-photo360': 'photo-to-360-converter/',
        'landing-cubemap': 'cubemap-generator/',
        cubemap: 'cubemap-generator/',
        'landing-metadata': '360-metadata-injector/',
        'landing-video': '360-photo-to-video/',
        'landing-cube2eq': 'cubemap-to-equirectangular/',
        'landing-hdri-viewer': 'hdri-viewer/',
        'landing-text2pano': 'text-to-panorama-ai/',
        developers: 'developers/',
        viewer: '360-panorama-viewer/',
        globe: 'photo-to-globe/',
        showcase: 'showcase/',
        pricing: 'pricing/',
      };
      let slug = slugMap[activeTab] || '';
      if (isImageMakerPath) {
        slug = '360-image-maker/';
      }
      const canonicalUrl = `https://360panoramaviewer.com/${routeSeo?.slug ?? slug}`;
      canonicalLink.setAttribute('href', canonicalUrl);
      document.querySelector('meta[property="og:url"]')?.setAttribute('content', canonicalUrl);
      document.querySelector('meta[name="twitter:url"]')?.setAttribute('content', canonicalUrl);
    }

    if (typeof window !== 'undefined' && typeof trackPostHogPageView === 'function') {
      trackPostHogPageView(window.location.origin + window.location.pathname);
    }
    if (typeof window !== 'undefined' && typeof (window as any).gtag === 'function') {
      (window as any).gtag('event', 'page_view', {
        page_title: document.title,
        page_location: window.location.origin + window.location.pathname,
        page_path: window.location.pathname,
      });
    }
  }, [activeTab, currentPath]);

  // Synchronize history & popstate for browser back/forward buttons
  useEffect(() => {
    const handlePopState = () => {
      const tab = getInitialTabFromLocation();
      if (tab === 'generator') setGeneratorVisited(true);
      else setIsWorksOpen(false);
      setActiveTab(tab);
      setCurrentPath(window.location.pathname);
      const token = new URLSearchParams(window.location.hash.slice(1)).get('verify-email');
      if (token) { setVerificationToken(token); setIsAuthModalOpen(true); }
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
    };
  }, []);

  useEffect(() => {
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    const googleToken = hashParams.get('google-auth');
    const googleError = hashParams.get('google-auth-error');
    if (!googleToken && !googleError) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (googleError) {
      Promise.resolve().then(() => {
        setPaymentNotice({
          type: 'info',
          message:
            googleError === 'cancelled'
              ? t('Google sign-in was cancelled.')
              : t('Google sign-in could not be completed. Please try again or use email sign-in.'),
        });
        setIsAuthModalOpen(true);
      });
      return;
    }
    if (googleToken) {
      let savedIntent: {
        pendingCheckout?: { plan: 'pro' | 'enterprise'; cycle: 'monthly' | 'yearly' } | null;
        pendingPack?: { packId: string; gateway?: 'waffo' | 'paypal' } | null;
        returnPath?: string;
      } | null = null;
      if (typeof sessionStorage !== 'undefined') {
        try {
          const raw = sessionStorage.getItem('panorama_pending_auth_intent');
          if (raw) savedIntent = JSON.parse(raw);
        } catch {}
      }
      try { localStorage.setItem('panorama_server_user_token', googleToken); } catch {}
      fetchServerUser(googleToken).then((res) => {
        if (res.success && res.user) {
          handleAuthSuccess(res.user);
          setIsAuthModalOpen(false);
          track('auth_login_google_success');
          if (
            savedIntent?.returnPath &&
            savedIntent.returnPath.startsWith('/') &&
            !savedIntent.returnPath.startsWith('//') &&
            savedIntent.returnPath !== window.location.pathname
          ) {
            navigateTo(getInitialTabFromLocation(savedIntent.returnPath), savedIntent.returnPath);
          }
          if (!String(res.user.id || '').startsWith('usr_guest')) {
            if (savedIntent?.pendingPack) {
              handleBuyPackDirect(savedIntent.pendingPack.packId, savedIntent.pendingPack.gateway);
            } else if (savedIntent?.pendingCheckout) {
              setCheckoutSelection(savedIntent.pendingCheckout);
              setIsCheckoutModalOpen(true);
            }
          }
        }
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const resetPackCheckout = () => { packCheckoutInFlightRef.current = false; };
    window.addEventListener('pageshow', resetPackCheckout);
    return () => window.removeEventListener('pageshow', resetPackCheckout);
  }, []);

  const navigateTo = (tab: ActiveTab, pushPath?: string) => {
    if (tab === 'cubemap') tab = 'landing-cubemap';
    if (tab === 'generator') setGeneratorVisited(true);
    else setIsWorksOpen(false);
    setActiveTab(tab);
    setIsToolsDropdownOpen(false);
    if (typeof window !== 'undefined' && window.scrollY > 0) {
      window.scrollTo(0, 0);
    }

    const targetPath = pushPath || (() => {
      switch (tab) {
        case 'landing-hdri': return '/ai-hdri-generator/';
        case 'landing-skybox': return '/skybox-generator/';
        case 'landing-photo360': return '/photo-to-360-converter/';
        case 'landing-cubemap': return '/cubemap-generator/';
        case 'landing-metadata': return '/360-metadata-injector/';
        case 'landing-video': return '/360-photo-to-video/';
        case 'landing-cube2eq': return '/cubemap-to-equirectangular/';
        case 'landing-hdri-viewer': return '/hdri-viewer/';
        case 'landing-text2pano': return '/text-to-panorama-ai/';
        case 'developers': return '/developers/';
        case 'generator': return '/';
        case 'viewer': return '/360-panorama-viewer/';
        case 'globe': return '/photo-to-globe/';
        case 'pricing': return '/pricing/';
        case 'showcase': return '/showcase/';
        case 'admin': return '/#admin';
        default: return '/';
      }
    })();

    const targetUrl = new URL(targetPath, window.location.origin);
    if (lang !== 'en') targetUrl.searchParams.set('lang', lang);
    const localizedPath = targetUrl.pathname + targetUrl.search + targetUrl.hash;
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== localizedPath) {
      if (targetUrl.pathname !== window.location.pathname) {
        document.querySelector('script[type="application/ld+json"]')?.remove();
      }
      window.history.pushState(null, '', localizedPath);
    }
    if (typeof setCurrentPath === 'function') {
      setCurrentPath(window.location.pathname);
    }
  };

  const handleRouteLink = (event: ReactMouseEvent<HTMLAnchorElement>, tab: ActiveTab, path: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateTo(tab, path);
  };

  // Close dropdown on outside click or escape
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (toolsDropdownRef.current && !toolsDropdownRef.current.contains(e.target as Node)) {
        setIsToolsDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsToolsDropdownOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const handleMouseEnterTools = () => {
    // 仅在真实桌面鼠标 hover 环境下触发，杜绝移动端 tap 产生的虚假 mouseenter 导致菜单取反闪退
    if (typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches) {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setIsToolsDropdownOpen(true);
    }
  };

  const handleMouseLeaveTools = () => {
    closeTimerRef.current = setTimeout(() => {
      setIsToolsDropdownOpen(false);
    }, 180);
  };

  const handleSelectTextTo360 = () => {
    setGeneratorInputMode('text');
    navigateTo('generator', '/360-image-maker/');
    setTimeout(() => {
      const el = document.getElementById('prompt-input');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        (el as HTMLTextAreaElement).focus();
      }
    }, 60);
  };

  const handleSelectImageToPano = () => {
    setGeneratorInputMode('image');
    navigateTo('generator', '/360-image-maker/');
    setTimeout(() => {
      const el = document.getElementById('reference-uploader') || document.getElementById('studio-generator-workbench');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('ring-2', 'ring-cyan-400');
        setTimeout(() => {
          el.classList.remove('ring-2', 'ring-cyan-400');
        }, 1200);
      }
    }, 60);
  };

  const handleSelectViewer = () => {
    navigateTo('viewer', '/360-panorama-viewer/');
  };

  const handleSelectCubemap = () => {
    navigateTo('landing-cubemap', '/cubemap-generator/');
  };

  const handleSelectGlobe = () => {
    navigateTo('globe', '/photo-to-globe/');
  };

  const isEmbedMode = typeof window !== 'undefined' && (
    window.location.search.includes('embed=true') || window.location.hash.includes('embed')
  );

  if (isEmbedMode) {
    return (
      <Suspense fallback={null}>
        <EmbedViewer textureUrl={currentPanoramaUrl} autoRotate={new URLSearchParams(window.location.search).get('autorotate') === '1'} />
      </Suspense>
    );
  }

  return (
    <div className={`min-h-screen bg-[#040c1a] text-sky-100 flex flex-col relative overflow-x-clip bg-grid-cyber selection:bg-cyan-500/30 selection:text-white ${activeTab !== 'admin' ? 'studio-shell' : ''}`}>
      {/* Dynamic Ambient Aurora Glows */}
      <div aria-hidden="true" className="studio-ambient fixed inset-0 pointer-events-none overflow-hidden z-0 will-change-transform">
        <div
          className="absolute -top-32 left-1/4 w-[750px] h-[750px] bg-cyan-500/20 rounded-full blur-[120px]"
        />
        <div
          className="absolute top-1/3 -right-24 w-[600px] h-[600px] bg-blue-600/20 rounded-full blur-[130px]"
        />
        <div
          className="absolute -bottom-24 left-1/3 w-[650px] h-[650px] bg-teal-400/16 rounded-full blur-[120px]"
        />
      </div>

      {activeTab !== 'admin' && (
        <a className="studio-skip-link" href="#studio-main" onClick={(event) => {
          event.preventDefault();
          document.getElementById('studio-main')?.focus();
        }}>{t("Skip to workspace")}</a>
      )}
      {/* Top Navigation Bar — only show referral banner to referred guests */}
      {(currentUser.referralStats?.enabled ?? true) && !dismissedPromoBar && currentUser.id.startsWith('usr_guest') && Boolean(inboundReferralCode) && (
        <div className="relative z-50 bg-gradient-to-r from-emerald-950 via-[#052936] to-cyan-950 border-b border-emerald-400/35 px-3 sm:px-4 py-1.5 sm:py-2 text-xs text-emerald-100">
          <div className="max-w-7xl mx-auto flex items-center justify-center gap-2 sm:gap-3 pr-7 text-center">
            <span className="inline-flex items-center gap-1.5 font-semibold min-w-0">
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
              </span>
              <Gift className="w-3.5 h-3.5 text-emerald-300 shrink-0 hidden sm:inline" />
              {currentUser.id.startsWith('usr_guest') && inboundReferralCode ? (
                <>
                  <span className="sm:hidden truncate">
                    {t("Friend gift: +{credits} free AI credits")
                      .replace("{credits}", () => String(currentUser.referralStats?.rewardPerInvite ?? 3))}
                  </span>
                  <span className="hidden sm:inline">
                    {t("Your friend gifted you +{credits} bonus AI credits! Create a free account & verify your email to claim.")
                      .replace("{credits}", () => String(currentUser.referralStats?.rewardPerInvite ?? 3))}
                  </span>
                </>
              ) : (
                <>
                  <span className="sm:hidden truncate">
                    {t("+{credits} free credits per friend")
                      .replace("{credits}", () => String(currentUser.referralStats?.rewardPerInvite ?? 3))}
                  </span>
                  <span className="hidden sm:inline">
                    {t("Free Credits: Invite a friend for +{credits} credits each · Publish to Showcase for +1 credit/day")
                      .replace("{credits}", () => String(currentUser.referralStats?.rewardPerInvite ?? 3))}
                  </span>
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                if (currentUser.id.startsWith('usr_guest') && inboundReferralCode) {
                  track('referral_banner_claim_click', { ref: inboundReferralCode });
                  setAuthMode('register');
                  setAuthModalNotice('');
                  setIsAuthModalOpen(true);
                } else {
                  track('earn_credits_button_click', { location: 'top_announcement_bar' });
                  setIsEarnModalOpen(true);
                }
              }}
              className="px-2.5 sm:px-3 py-1 rounded-full bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-[11px] cursor-pointer transition-all shadow-sm shrink-0 whitespace-nowrap"
            >
              {currentUser.id.startsWith('usr_guest') && inboundReferralCode
                ? t("Claim +{credits} →").replace("{credits}", () => String(currentUser.referralStats?.rewardPerInvite ?? 3))
                : <><span className="sm:hidden">{t("Earn →")}</span><span className="hidden sm:inline">{t("Get Free Credits →")}</span></>}
            </button>
          </div>
          <button
            type="button"
            aria-label={t("Dismiss")}
            onClick={() => setDismissedPromoBar(true)}
            className="absolute right-1.5 sm:right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-emerald-300/70 hover:text-white cursor-pointer text-sm leading-none"
          >
            ×
          </button>
        </div>
      )}

      <header className="sticky top-0 z-50 bg-[#040e22]/90 backdrop-blur-2xl border-b border-cyan-500/20 shadow-[0_4px_35px_rgba(0,242,254,0.12)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 relative z-10">
          {/* Logo & Brand */}
          <a
            href={withLanguage("/")}
            onClick={(event) => handleRouteLink(event, 'generator', '/')}
            aria-label={t("360 Panorama Viewer home")}
            aria-current={activeTab === 'generator' && currentPath === '/' ? 'page' : undefined}
            className="studio-brand flex items-center gap-3 cursor-pointer group shrink-0"
          >
            <div className="relative p-2.5 bg-gradient-to-tr from-cyan-400 via-teal-400 to-blue-600 rounded-2xl text-slate-950 shadow-lg shadow-cyan-500/30 group-hover:shadow-cyan-400/60 group-hover:scale-105 transition-all duration-300">
              <Compass className="w-5 h-5 transition-transform duration-500 group-hover:rotate-45 font-bold" />
              <div className="absolute inset-0 rounded-2xl bg-white/25 opacity-0 group-hover:opacity-100 transition-opacity" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-black text-base tracking-tight bg-gradient-to-r from-white via-cyan-100 to-cyan-400 bg-clip-text text-transparent">
                  360 Panorama
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 bg-cyan-400/15 border border-cyan-400/40 text-cyan-300 rounded-md font-bold tracking-wider shadow-sm">
                  VIEWER
                </span>
              </div>
              <div className="text-[10px] text-cyan-300/70 hidden sm:flex items-center gap-1.5 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse shadow-[0_0_8px_#00F2FE]" />
                <span>{t("AI 360° Generator, Free Viewer & VR Skybox")}</span>
              </div>
            </div>
          </a>

          {/* Navigation Links with Tools Dropdown */}
          <nav aria-label={t("Main navigation")} className="flex items-center gap-1 bg-[#06152d]/90 border border-cyan-500/25 p-1.5 rounded-2xl backdrop-blur-xl shadow-inner overflow-visible">
            {/* Tools Mega Dropdown */}
            <div
              ref={toolsDropdownRef}
              className="relative"
              onMouseEnter={handleMouseEnterTools}
              onMouseLeave={handleMouseLeaveTools}
            >
              <button
                type="button"
                aria-expanded={isToolsDropdownOpen}
                aria-controls="studio-tools-menu"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setIsToolsDropdownOpen(false);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setIsToolsDropdownOpen((prev) => !prev);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer border ${
                  isToolsDropdownOpen
                    ? 'bg-cyan-500/20 text-white border-cyan-400/40 shadow-sm'
                    : 'text-cyan-200/80 hover:text-white hover:bg-cyan-500/10 border-transparent'
                }`}
              >
                <span>{t("Tools")}</span>
                <ChevronDown
                  className={`w-3 h-3 text-cyan-400 transition-transform duration-200 ${
                    isToolsDropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {/* Tools Dropdown Card with zero-gap hitbox */}
              {isToolsDropdownOpen && (
                <div id="studio-tools-menu" onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setIsToolsDropdownOpen(false);
                    toolsDropdownRef.current?.querySelector('button')?.focus();
                  }
                }} className="absolute top-full left-0 pt-2 w-[340px] sm:w-[600px] z-50">
                  {/* Invisible Bridge above panel to prevent hover flickering */}
                  <div className="absolute -top-2 left-0 right-0 h-4 pointer-events-auto" />
                  <div className="bg-[#020b18]/95 border border-cyan-400/35 rounded-2xl p-4 shadow-2xl backdrop-blur-2xl animate-in fade-in zoom-in-95 duration-150 grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Col 1: Studio & Direct Tools */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] uppercase font-bold tracking-wider text-cyan-400/70 px-2 pb-1 flex items-center justify-between border-b border-cyan-500/15">
                        <span>{t("AI Studio Creators")}</span>
                        <span className="text-[9px] font-mono text-cyan-500">{t("Interactive")}</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleSelectTextTo360}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-cyan-500/15 text-cyan-400 group-hover:bg-cyan-500/30 group-hover:text-cyan-200 transition-colors">
                          <Wand2 className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs text-white group-hover:text-cyan-200 transition-colors">
                            {t("AI Text to 360 Panorama")}
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Generate from prompt")}</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={handleSelectImageToPano}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-teal-500/15 text-teal-400 group-hover:bg-teal-500/30 group-hover:text-teal-200 transition-colors">
                          <ImagePlus className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs text-white group-hover:text-teal-200 transition-colors">
                            {t("AI Image to 360 Pano")}
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Steer with up to 3 photos")}</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={handleSelectViewer}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-teal-500/15 text-teal-400 group-hover:bg-teal-500/30 group-hover:text-teal-200 transition-colors">
                          <Eye className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs text-white group-hover:text-teal-200 transition-colors">
                            {t("360° VR WebGL Viewer")}
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Inspect, cardboard VR, radar")}</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={handleSelectCubemap}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-cyan-500/15 text-cyan-400 group-hover:bg-cyan-500/30 group-hover:text-cyan-200 transition-colors">
                          <Box className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs text-white group-hover:text-cyan-200 transition-colors">
                            {t("Cubemap 6-Sided Slicer")}
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Export ZIP for game engines")}</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={handleSelectGlobe}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 group-hover:bg-emerald-500/30 group-hover:text-emerald-200 transition-colors">
                          <Globe2 className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs text-white group-hover:text-emerald-200 transition-colors">
                            {t("3D Planetary Globe")}
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Orbital sphere projection")}</div>
                        </div>
                      </button>
                    </div>

                    {/* Col 2: Programmatic Tools & Sub-Pages */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] uppercase font-bold tracking-wider text-cyan-400/70 px-2 pb-1 flex items-center justify-between border-b border-cyan-500/15">
                        <span>{t("Specialized Tools")}</span>
                        <span className="text-[9px] font-mono text-teal-400">{t("Create & Convert")}</span>
                      </div>
                      <a
                        href={withLanguage("/ai-hdri-generator/")}
                        onClick={(event) => handleRouteLink(event, 'landing-hdri', '/ai-hdri-generator/')}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-amber-500/15 text-amber-400 group-hover:bg-amber-500/30 group-hover:text-amber-200 transition-colors">
                          <Sun className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs flex items-center gap-1.5 text-white group-hover:text-amber-200 transition-colors">
                            <span>{t("AI HDRI Generator")}</span>
                            <span className="text-[9px] px-1 py-0.2 bg-amber-400/20 text-amber-300 rounded font-mono font-bold">
                              Blender
                            </span>
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Radiance .HDR environments")}</div>
                        </div>
                      </a>

                      <a
                        href={withLanguage("/skybox-generator/")}
                        onClick={(event) => handleRouteLink(event, 'landing-skybox', '/skybox-generator/')}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-indigo-500/15 text-indigo-400 group-hover:bg-indigo-500/30 group-hover:text-indigo-200 transition-colors">
                          <Gamepad2 className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs flex items-center gap-1.5 text-white group-hover:text-indigo-200 transition-colors">
                            <span>{t("AI Skybox Generator")}</span>
                            <span className="text-[9px] px-1 py-0.2 bg-indigo-400/20 text-indigo-300 rounded font-mono font-bold">
                              VR &bull; Unity
                            </span>
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Panoramic game environments")}</div>
                        </div>
                      </a>

                      <a
                        href={withLanguage("/photo-to-360-converter/")}
                        onClick={(event) => handleRouteLink(event, 'landing-photo360', '/photo-to-360-converter/')}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-teal-500/15 text-teal-400 group-hover:bg-teal-500/30 group-hover:text-teal-200 transition-colors">
                          <Camera className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs flex items-center gap-1.5 text-white group-hover:text-teal-200 transition-colors">
                            <span>{t("Photo to 360 Converter")}</span>
                            <span className="text-[9px] px-1 py-0.2 bg-teal-400/20 text-teal-300 rounded font-mono font-bold">
                              {t("2D to 360")}
                            </span>
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Spatial expansion from photos")}</div>
                        </div>
                      </a>

                      <a
                        href={withLanguage("/cubemap-generator/")}
                        onClick={(event) => handleRouteLink(event, 'landing-cubemap', '/cubemap-generator/')}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-cyan-500/15 text-cyan-400 group-hover:bg-cyan-500/30 group-hover:text-cyan-200 transition-colors">
                          <Box className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs flex items-center gap-1.5 text-white group-hover:text-cyan-200 transition-colors">
                            <span>{t("Cubemap 6-Face Slicer")}</span>
                            <span className="text-[9px] px-1 py-0.2 bg-cyan-400/20 text-cyan-300 rounded font-mono font-bold">
                              ZIP
                            </span>
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Batch 6 cube face packaging")}</div>
                        </div>
                      </a>

                      <a
                        href={withLanguage("/minecraft-panorama-maker/")}
                        onClick={(event) => handleRouteLink(event, 'landing-cubemap', '/minecraft-panorama-maker/')}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 group-hover:bg-emerald-500/30 group-hover:text-emerald-200 transition-colors">
                          <Pickaxe className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs flex items-center gap-1.5 text-white group-hover:text-emerald-200 transition-colors">
                            <span>{t("Minecraft Panorama Maker")}</span>
                            <span className="text-[9px] px-1 py-0.2 bg-emerald-400/20 text-emerald-300 rounded font-mono font-bold">
                              PACK
                            </span>
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("Custom title screen resource pack")}</div>
                        </div>
                      </a>

                      <a
                        href={withLanguage("/360-metadata-injector/")}
                        onClick={(event) => handleRouteLink(event, 'landing-metadata', '/360-metadata-injector/')}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-blue-500/15 text-blue-400 group-hover:bg-blue-500/30 group-hover:text-blue-200 transition-colors">
                          <ShieldCheck className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs flex items-center gap-1.5 text-white group-hover:text-blue-200 transition-colors">
                            <span>{t("360° Metadata Injector")}</span>
                            <span className="text-[9px] px-1 py-0.2 bg-blue-400/25 text-blue-300 rounded font-mono font-bold">
                              XMP
                            </span>
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("PhotoSphere Facebook tagger")}</div>
                        </div>
                      </a>

                      <a
                        href={withLanguage("/360-photo-to-video/")}
                        onClick={(event) => handleRouteLink(event, 'landing-video', '/360-photo-to-video/')}
                        className="w-full px-2.5 py-1.5 rounded-xl hover:bg-cyan-950/80 hover:border hover:border-cyan-500/30 text-left flex items-center gap-2.5 text-xs text-white transition-all cursor-pointer group"
                      >
                        <div className="p-1.5 rounded-lg bg-purple-500/15 text-purple-400 group-hover:bg-purple-500/30 group-hover:text-purple-200 transition-colors">
                          <Film className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <div className="font-semibold text-xs flex items-center gap-1.5 text-white group-hover:text-purple-200 transition-colors">
                            <span>{t("360° Photo to Video")}</span>
                            <span className="text-[9px] px-1 py-0.2 bg-purple-400/25 text-purple-300 rounded font-mono font-bold">
                              MP4
                            </span>
                          </div>
                          <div className="text-[10px] text-cyan-300/60">{t("TikTok & YouTube rotation animator")}</div>
                        </div>
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <a
              href={withLanguage("/360-image-maker/")}
              aria-label={t("Studio")}
              aria-current={activeTab === 'generator' && currentPath !== '/' ? 'page' : undefined}
              onClick={(event) => handleRouteLink(event, 'generator', '/360-image-maker/')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer ${
                activeTab === 'generator' && currentPath !== '/'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/35 font-extrabold'
                  : 'text-cyan-200/70 hover:text-white hover:bg-cyan-500/10'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-cyan-300 fill-current" />
              <span>{t("AI Studio")}</span>
              <span className="text-[9px] px-1 py-0.2 bg-cyan-400/25 border border-cyan-400/40 text-cyan-300 rounded font-mono font-bold tracking-wide">
                AI
              </span>
            </a>

            <a
              href={withLanguage("/360-panorama-viewer/")}
              aria-current={activeTab === 'viewer' ? 'page' : undefined}
              onClick={(event) => handleRouteLink(event, 'viewer', '/360-panorama-viewer/')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer ${
                activeTab === 'viewer'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/35 font-extrabold'
                  : 'text-cyan-200/70 hover:text-white hover:bg-cyan-500/10'
              }`}
            >
              <Eye className="w-3.5 h-3.5 text-teal-300" />
              <span>{t("360° Viewer")}</span>
              <span className="text-[9px] px-1 py-0.2 bg-teal-400/25 text-teal-300 rounded font-mono font-bold">
                {t("FREE")}
              </span>
            </a>

            <a
              href={withLanguage("/showcase/")}
              aria-current={activeTab === 'showcase' ? 'page' : undefined}
              onClick={(event) => handleRouteLink(event, 'showcase', '/showcase/')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer ${
                activeTab === 'showcase'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/35 font-extrabold'
                  : 'text-cyan-200/70 hover:text-white hover:bg-cyan-500/10'
              }`}
            >
              <Images className="w-3.5 h-3.5 text-cyan-300" />
              <span>{t("Showcase")}</span>
            </a>

            <a
              href={withLanguage("/photo-to-globe/")}
              onClick={(event) => handleRouteLink(event, 'globe', '/photo-to-globe/')}
              className={`studio-secondary-nav px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer ${
                activeTab === 'globe'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/35 font-extrabold'
                  : 'text-cyan-200/70 hover:text-white hover:bg-cyan-500/10'
              }`}
            >
              <Globe2 className="w-3.5 h-3.5 text-teal-300" />
              <span>{t("3D Globe")}</span>
            </a>

            <a
              href={withLanguage("/pricing/")}
              onClick={(event) => handleRouteLink(event, 'pricing', '/pricing/')}
              className={`studio-secondary-nav px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer ${
                activeTab === 'pricing'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/35 font-extrabold'
                  : 'text-cyan-200/70 hover:text-white hover:bg-cyan-500/10'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5 text-cyan-300" />
              <span>{t("Pricing")}</span>
            </a>
          </nav>

          {/* Right Action Trigger, Active Account Status & Checkout */}
          <div className="studio-account-actions flex items-center gap-2 sm:gap-2.5">
            <label className="flex items-center text-xs text-cyan-100">
              <span className="sr-only">{t('Language')}</span>
              <select
                aria-label={t('Language')}
                data-testid="interface-language"
                value={lang}
                onChange={event => setLanguage(event.target.value as typeof lang)}
                className="min-h-11 max-w-28 rounded-lg border border-cyan-500/30 bg-[#06152d] px-1.5 text-xs text-cyan-100"
              >
                {LANGUAGES.map(language => <option key={language.code} value={language.code} lang={language.code}>{language.name}</option>)}
              </select>
            </label>
            {currentUser.id.startsWith('usr_guest') ? <>
              <button type="button" onClick={() => { setAuthMode('login'); setAuthNotice(''); setAuthModalNotice(''); setIsAuthModalOpen(true); }} className="text-xs font-bold text-cyan-100 cursor-pointer">{t("Sign in")}</button>
              <button type="button" onClick={() => { setAuthMode('register'); setAuthNotice(''); setAuthModalNotice(''); setIsAuthModalOpen(true); }} className="studio-register px-3 py-2 rounded-xl bg-cyan-300 text-slate-950 text-xs font-bold cursor-pointer">{t("Create account")}</button>
            </> : <><button type="button" onClick={() => { if (!localStorage.getItem('panorama_server_user_token')) return; navigateTo('generator', '/360-image-maker/'); setIsWorksOpen(true); }} className="min-h-11 rounded-xl border border-cyan-400/50 bg-cyan-950/60 px-3 text-xs font-bold text-cyan-100 hover:bg-cyan-900/60">{tg('My works')}</button><button
              type="button"
              onClick={() => { setAuthNotice(''); setIsAuthModalOpen(true); }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-950/60 border border-cyan-500/30 text-cyan-300 text-xs font-mono font-bold hover:bg-cyan-900/60 transition-colors cursor-pointer"
              title={`${currentUser.name} — ${t('Sign in, create an account, or view your profile')}`}
              aria-label={t('Open your account, {credits} credits available').replace('{credits}', String(currentUser.creditsBalance))}
            >
              <Coins className="w-3.5 h-3.5 text-amber-400" />
              <span>{currentUser.creditsBalance}<span className="sr-only sm:not-sr-only"> {t("Credits")}</span></span>
              <span className="text-[10px] px-1.5 py-0.2 bg-cyan-500/20 rounded text-cyan-200 uppercase font-bold">
                {t(currentUser.plan === 'free' ? 'Free' : currentUser.plan === 'pro' ? 'Pro' : 'Enterprise')}
              </span>
            </button></>}

            <button
              type="button"
              onClick={() => currentUser.plan === 'free' ? navigateTo('pricing') : handleChoosePlan(currentUser.plan, 'monthly')}
              className="flex shimmer-btn px-3 sm:px-4 py-2 bg-gradient-to-r from-cyan-400 via-teal-300 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 text-xs font-extrabold rounded-xl shadow-lg shadow-cyan-400/35 hover:shadow-cyan-400/60 hover:scale-105 active:scale-95 transition-all items-center gap-1.5 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 fill-current" />
              <span className="hidden sm:inline">{t(currentUser.plan === 'free' ? 'View plans' : 'Manage plan')}</span>
              <span className="sm:hidden">{t(currentUser.plan === 'free' ? 'Plans' : 'Manage')}</span>
            </button>
          </div>
        </div>
      </header>

      {authNotice && <div role="status" className="mx-auto max-w-5xl w-full px-4 pt-4 text-sm text-cyan-100 flex justify-between gap-3"><span>{authNotice === 'register' ? <>
        {t('Account created. Verify your email to receive starter credits.')}
      </> : t('You are signed in. Welcome back.')}</span><button type="button" aria-label={t("Dismiss account notice")} onClick={() => setAuthNotice('')} className="underline">{t("Dismiss")}</button></div>}

      {!authNotice && !currentUser.id.startsWith('usr_guest') && currentUser.plan === 'free' && currentUser.emailVerified === false && (
        <div role="status" className="mx-auto max-w-5xl w-full px-4 pt-4">
          <div className="p-3 rounded-2xl border border-amber-400/35 bg-amber-950/35 text-sm text-amber-100 flex flex-wrap items-center justify-between gap-3">
            <span>
              {t("Verify your email to claim {credits} free starter credits and start generating.").replace("{credits}", () => String(billingConfig.freeMonthlyCredits))}
            </span>
            <button
              type="button"
              onClick={() => { setAuthNotice(''); setIsAuthModalOpen(true); }}
              className="px-3 py-1 rounded-xl bg-amber-300 hover:bg-amber-200 text-slate-950 text-xs font-bold cursor-pointer"
            >
              {t("Verify or resend email")}
            </button>
          </div>
        </div>
      )}

      {paymentNotice && (
        <div role="status" className={`mx-auto max-w-5xl w-full px-4 pt-4 text-sm flex flex-col gap-2 ${paymentNotice.type === 'error' ? 'text-red-200 bg-red-950/40 border border-red-500/30' : paymentNotice.type === 'info' ? 'text-cyan-200 bg-cyan-950/40 border border-cyan-500/30' : 'text-emerald-200 bg-emerald-950/40 border border-emerald-500/30'} p-3 rounded-2xl`}>
          <div className="flex justify-between gap-3">
            <span>{paymentNotice.message}</span>
            <button type="button" aria-label={t("Dismiss account notice")} onClick={() => setPaymentNotice(null)} className="underline shrink-0">{t("Dismiss")}</button>
          </div>
          {paymentNotice.showAbandonFeedback && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-red-500/20 text-xs">
              <span className="text-red-200/80">What happened?</span>
              {[
                ['payment_method_unavailable', 'Payment method not supported'],
                ['card_declined', 'Card declined / failed'],
                ['price_too_high', 'Price too high'],
                ['just_browsing', 'Just checking'],
              ].map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => {
                    track('checkout_abandon_reason', { reason: code, order_id: paymentNotice.orderId || '' });
                    void submitCheckoutAbandonFeedback(label, paymentNotice.orderId);
                    setPaymentNotice({ type: 'info', message: 'Thanks for your feedback!' });
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-900/70 hover:bg-slate-800 border border-red-400/30 text-slate-100 transition-colors"
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main App Canvas / Tab Container */}
      <main id="studio-main" tabIndex={-1} className="flex-1 min-h-[100svh] max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 relative z-10 animate-in fade-in duration-200">
        <Suspense fallback={<div role="status" className="min-h-[100svh] py-20 text-center text-cyan-400 font-mono text-xs">{t("Loading view...")}</div>}>
        {(generatorVisited || activeTab === 'generator') && <div hidden={activeTab !== 'generator'}>
          <GeneratorTab
            isViewerHomepage={currentPath === '/'}
            imageMakerMode={currentPath.replace(/\/$/, '') === '/360-image-maker'}
            currentUser={currentUser}
            billingConfig={billingConfig}
            onUserChange={user => {
              if (user.id === getCurrentUser().id) updateCurrentUser(user);
            }}
            currentPanoramaUrl={currentPanoramaUrl}
            homepageCoverUrl={homepageCoverUrl}
            onPanoramaChange={(url, owner) => {
              if (owner !== undefined) panoramaOwner.current = owner;
              setCurrentPanoramaUrl(url);
            }}
            getPanoramaOwner={() => panoramaOwner.current}
            onNavigateTab={navigateTo}
            onChoosePlan={handleChoosePlan}
            onChoosePack={handleChoosePack}
            externalInputMode={generatorInputMode}
            onInputModeChange={setGeneratorInputMode}
            externalPrompt={studioPresetPrompt}
            externalStyle={studioPresetStyle}
            isWorksOpen={isWorksOpen}
            onWorksOpenChange={setIsWorksOpen}
            isActive={activeTab === 'generator'}
          />
        </div>}
        {activeTab === 'viewer' && (
          <ViewerTab
            key={viewerSession}
            currentPanoramaUrl={currentPanoramaUrl}
            onPanoramaChange={setCurrentPanoramaUrl}
            onNavigateTab={navigateTo}
          />
        )}
        {activeTab === 'globe' && (
          <PhotoToGlobePage
            key={currentPath}
            fantasyMode={currentPath.replace(/\/$/, '') === '/fantasy-map-to-globe'}
            currentPanoramaUrl={currentPanoramaUrl}
            onNavigateTab={navigateTo}
            onLaunchStudio={(presetPrompt) => {
              if (presetPrompt) setStudioPresetPrompt(presetPrompt);
              setGeneratorInputMode('text');
              navigateTo('generator', '/360-image-maker/');
            }}
          />
        )}
        {activeTab === 'pricing' && <PricingTab currentUser={currentUser} billingConfig={billingConfig} onChoosePlan={handleChoosePlan} onOpenStudio={() => navigateTo('generator')} onChoosePack={handleChoosePack} />}
        {activeTab === 'admin' && <AdminTab />}
        {activeTab === 'showcase' && (
          <ShowcasePage
            onOpenStudio={() => navigateTo('generator', '/360-image-maker/')}
            onOpenViewer={() => navigateTo('viewer', '/360-panorama-viewer/')}
            onOpenInStudio={(url, prompt, style) => {
              if (url) setCurrentPanoramaUrl(url);
              if (prompt) setStudioPresetPrompt(prompt);
              setStudioPresetStyle(style);
              navigateTo('generator', '/360-image-maker/');
            }}
          />
        )}

        {/* Programmatic SEO Sub-Landing Pages */}
        {activeTab === 'landing-cube2eq' && (
          <CubemapToEquirectPage
            onNavigateTab={navigateTo}
            onPanoramaChange={setCurrentPanoramaUrl}
            onLaunchStudio={() => navigateTo('generator', '/360-image-maker/')}
          />
        )}
        {activeTab === 'landing-hdri-viewer' && (
          <HdriViewerPage
            cubemapMode={currentPath.replace(/\/$/, '') === '/hdri-to-cubemap'}
            onNavigateTab={navigateTo}
            onPanoramaChange={setCurrentPanoramaUrl}
            onLaunchStudio={() => navigateTo('generator', '/360-image-maker/')}
          />
        )}
        {activeTab === 'landing-text2pano' && (
          <TextToPanoramaPage
            onUsePrompt={(prompt, style) => {
              setStudioPresetPrompt(prompt);
              setStudioPresetStyle(style);
              setGeneratorInputMode('text');
              navigateTo('generator', '/360-image-maker/');
            }}
            onNavigateTab={navigateTo}
            onLaunchStudio={() => navigateTo('generator', '/360-image-maker/')}
          />
        )}
        {activeTab === 'developers' && (
          <DevelopersPage onNavigateTab={navigateTo} />
        )}
        {activeTab === 'landing-hdri' && (
          <AiHdriGeneratorPage
            onLaunchStudio={(presetPrompt) => {
              if (presetPrompt) setStudioPresetPrompt(presetPrompt);
              setStudioPresetStyle('nature');
              setGeneratorInputMode('text');
              navigateTo('generator', '/360-image-maker/');
            }}
            onOpenCubemap={() => navigateTo('cubemap', '/cubemap-generator/')}
          />
        )}
        {activeTab === 'landing-skybox' && (
          <SkyboxGeneratorPage
            onLaunchStudio={(presetPrompt) => {
              if (presetPrompt) setStudioPresetPrompt(presetPrompt);
              setStudioPresetStyle('space');
              setGeneratorInputMode('text');
              navigateTo('generator', '/360-image-maker/');
            }}
            onOpenCubemap={() => navigateTo('cubemap', '/cubemap-generator/')}
          />
        )}
        {activeTab === 'landing-photo360' && (
          <PhotoTo360Page
            onLaunchImageToPano={() => {
              navigateTo('generator', '/360-image-maker/');
              setGeneratorInputMode('image');
              setTimeout(() => {
                const el = document.getElementById('reference-uploader') || document.getElementById('studio-generator-workbench');
                if (el) {
                  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
              }, 100);
            }}
            onOpenViewer={() => navigateTo('viewer', '/360-panorama-viewer/')}
          />
        )}
        {activeTab === 'landing-cubemap' && (
          <CubemapGeneratorPage
            key={currentPath}
            minecraftMode={currentPath.replace(/\/$/, '') === '/minecraft-panorama-maker'}
            onLaunchStudio={() => navigateTo('generator', '/360-image-maker/')}
            currentPanoramaUrl={currentPanoramaUrl}
            onPanoramaChange={setCurrentPanoramaUrl}
          />
        )}
        {activeTab === 'landing-metadata' && (
          <MetadataInjectorPage
            onLaunchStudio={() => navigateTo('generator', '/360-image-maker/')}
          />
        )}
        {activeTab === 'landing-video' && (
          <PhotoToVideoPage
            key={currentPath}
            showcaseMode={currentPath.replace(/\/$/, '') === '/360-product-video-generator'}
            onLaunchStudio={() => navigateTo('generator', '/360-image-maker/')}
            currentPanoramaUrl={currentPanoramaUrl}
            onPanoramaChange={setCurrentPanoramaUrl}
          />
        )}
        </Suspense>
      </main>

      {/* =========================================================================
          MULTI-COLUMN FOOTER
      ========================================================================= */}
      <footer className="border-t border-cyan-500/20 bg-[#020814]/95 backdrop-blur-2xl py-12 mt-16 text-xs text-cyan-200/70 relative z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-8 pb-10 border-b border-cyan-500/15">
            {/* Col 1: Brand & Bio */}
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-gradient-to-tr from-cyan-400 to-blue-600 rounded-xl text-slate-950 font-bold shadow-md shadow-cyan-500/25">
                  <Compass className="w-4 h-4" />
                </div>
                <span className="text-white font-extrabold text-base tracking-tight">360 Panorama Viewer</span>
              </div>
              <p className="text-xs text-cyan-200/70 leading-relaxed">
                {t("Free 360° panorama viewer and AI studio: inspect equirectangular photos in real-time WebGL, or generate seamless 2:1 panoramas, cubemap slices, and 4K HDR environments.")}
              </p>
              <div className="flex items-center gap-2 pt-1 text-[11px] text-cyan-400">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-400" />
                <span>{t("Commercial Usage Rights Available on All Paid Plans")}</span>
              </div>
            </div>

            {/* Col 2: Studio Tools */}
            <div className="space-y-3">
              <h4 className="text-white font-bold text-xs uppercase tracking-wider">{t("Studio Creators")}</h4>
              <ul className="space-y-2 text-xs">
                <li>
                  <a
                    href={withLanguage("/360-image-maker/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('generator', '/360-image-maker/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("360 Image Maker & Creator")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-cyan-400/20 text-cyan-300">AI</span>
                  </a>
                </li>
                <li>
                  <button type="button" onClick={() => navigateTo('generator', '/360-image-maker/')} className="hover:text-cyan-300 transition-colors cursor-pointer">
                    {t("Text to 360 Panorama")}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => { setGeneratorInputMode('image'); navigateTo('generator', '/360-image-maker/'); }} className="hover:text-cyan-300 transition-colors cursor-pointer">
                    {t("Image to 360 (Reference Mode)")}
                  </button>
                </li>
                <li>
                  <a
                    href={withLanguage("/360-panorama-viewer/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('viewer', '/360-panorama-viewer/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("360° WebGL Panorama Viewer")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-teal-400/20 text-teal-300">{t("FREE")}</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/showcase/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('showcase', '/showcase/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("360° Panorama Showcase")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-teal-400/20 text-teal-300">{t("NEW")}</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/photo-to-globe/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('globe', '/photo-to-globe/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("Map to 3D Globe Maker")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-cyan-400/20 text-cyan-300">WEBGL</span>
                  </a>
                </li>
              </ul>
            </div>

            {/* Col 3: Programmatic SEO Matrix */}
            <div className="space-y-3">
              <h4 className="text-white font-bold text-xs uppercase tracking-wider">{t("Specialized AI Tools")}</h4>
              <ul className="space-y-2 text-xs">
                <li>
                  <a
                    href={withLanguage("/ai-hdri-generator/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-hdri', '/ai-hdri-generator/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("AI HDRI Generator")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-amber-400/20 text-amber-300">3D</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/skybox-generator/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-skybox', '/skybox-generator/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("AI Skybox Generator")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-indigo-400/20 text-indigo-300">VR</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/photo-to-360-converter/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-photo360', '/photo-to-360-converter/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("Photo to 360 Converter")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-teal-400/20 text-teal-300">2D</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/minecraft-panorama-maker/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-cubemap', '/minecraft-panorama-maker/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("Minecraft Panorama Maker")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-emerald-400/20 text-emerald-300">MC</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/cubemap-generator/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-cubemap', '/cubemap-generator/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("Cubemap 6-Face Slicer")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-cyan-400/20 text-cyan-300">ZIP</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/360-metadata-injector/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-metadata', '/360-metadata-injector/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("360° Metadata Injector")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-blue-400/20 text-blue-300">XMP</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/360-photo-to-video/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-video', '/360-photo-to-video/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("360° Photo to Video")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-purple-400/20 text-purple-300">MP4</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/360-product-video-generator/")}
                    onClick={(e) => handleRouteLink(e, 'landing-video', '/360-product-video-generator/')}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("Panorama Showcase Video")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-emerald-400/20 text-emerald-300">{t("SHOP")}</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/hdri-to-cubemap/")}
                    onClick={(e) => handleRouteLink(e, 'landing-hdri-viewer', '/hdri-to-cubemap/')}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("HDRI to Cubemap")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-teal-400/20 text-teal-300">HDR</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/cubemap-to-equirectangular/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-cube2eq', '/cubemap-to-equirectangular/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("Cubemap to Equirectangular")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-teal-400/20 text-teal-300">2:1</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/text-to-panorama-ai/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-text2pano', '/text-to-panorama-ai/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("Text to Panorama AI")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-cyan-400/20 text-cyan-300">{t("PROMPT")}</span>
                  </a>
                </li>
                <li>
                  <a
                    href={withLanguage("/hdri-viewer/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('landing-hdri-viewer', '/hdri-viewer/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("HDRI Viewer & Cube Export")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-amber-400/20 text-amber-300">.HDR</span>
                  </a>
                </li>
              </ul>
            </div>

            {/* Col 4: Converters & Engine Formats */}
            <div className="space-y-3">
              <h4 className="text-white font-bold text-xs uppercase tracking-wider">{t("Engine Formats")}</h4>
              <ul className="space-y-2 text-xs">
                <li>
                  <button type="button" onClick={() => navigateTo('cubemap', '/cubemap-generator/')} className="hover:text-cyan-300 transition-colors cursor-pointer">
                    {t("Unity Skybox Export (ZIP)")}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigateTo('landing-hdri', '/ai-hdri-generator/')} className="hover:text-cyan-300 transition-colors cursor-pointer">
                    {t("Radiance .HDR Container")}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigateTo('landing-skybox', '/skybox-generator/')} className="hover:text-cyan-300 transition-colors cursor-pointer">
                    Unreal Engine HDRIBackdrop
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setIsMetadataModalOpen(true)}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center gap-1.5 text-cyan-200/90"
                  >
                    <span>PhotoSphere Facebook XMP</span>
                    <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 font-bold">
                      EXIF
                    </span>
                  </button>
                </li>
              </ul>
            </div>

            {/* Col 5: Company & Legal */}
            <div className="space-y-3">
              <h4 className="text-white font-bold text-xs uppercase tracking-wider">{t("Company & Legal")}</h4>
              <ul className="space-y-2 text-xs">
                <li>
                  <a href={withLanguage("/blog/")} className="hover:text-cyan-300 transition-colors">{t("360 Panorama Guides & Fixes")}</a>
                </li>
                <li>
                  <button type="button" onClick={() => navigateTo('pricing', '/pricing/')} className="hover:text-cyan-300 transition-colors cursor-pointer">
                    {t("Pricing & API Plans")}
                  </button>
                </li>
                <li>
                  <a
                    href={withLanguage("/developers/")}
                    onClick={(e) => { e.preventDefault(); navigateTo('developers', '/developers/'); }}
                    className="hover:text-cyan-300 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>{t("Developer Docs: Embed & API")}</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-emerald-400/20 text-emerald-300">JSON</span>
                  </a>
                </li>
                <li>
                  <a href="/skybox-ai-alternative/" className="hover:text-cyan-300 transition-colors">Skybox AI Alternative</a>
                </li>
                <li>
                  <a href="/terms/" className="hover:text-cyan-300 transition-colors">{t("Terms of Service")}</a>
                </li>
                <li>
                  <a href="/privacy/" className="hover:text-cyan-300 transition-colors">{t("Privacy Policy")}</a>
                </li>
                <li>
                  <a href="/about/" className="hover:text-cyan-300 transition-colors">{t("About & Open Source")}</a>
                </li>
                <li>
                  <a href="https://github.com/hanshan0228/360-panorama-viewer" target="_blank" rel="noopener" className="hover:text-cyan-300 transition-colors">{t("Open Source on GitHub")}</a>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => navigateTo('admin', '/#admin')}
                    className="text-cyan-500 hover:text-cyan-300 text-[11px] transition-colors cursor-pointer"
                  >
                    Admin Console
                  </button>
                </li>
              </ul>
            </div>
          </div>

          {languageGuidePath && (
            <nav aria-label="Language guides" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-cyan-200/80">
              <span>{t("Read this guide in:")}</span>
              {GUIDE_LANGUAGES.map(language => (
                <a key={language.code} lang={language.code} hrefLang={language.code} href={`/${language.code}${languageGuidePath}`} className="hover:text-white underline">
                  {language.name}
                </a>
              ))}
            </nav>
          )}

          {/* Bottom Bar */}
          <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-[11px] text-cyan-400/60">
            <div>
              {t("© 2026 360 Panorama Viewer. All rights reserved. 2:1 Equirectangular Standard.")}
              {' · '}<a href="/about/" className="underline text-cyan-200">{t("About & Open Source")}</a>
              {' · '}<a href="https://github.com/hanshan0228/360-panorama-viewer" target="_blank" rel="noopener" className="underline text-cyan-200">GitHub</a>
              {' · '}<a href="/copyright/" className="underline text-cyan-200">Copyright / DMCA</a>
              {' · '}<a href="mailto:support@360panoramaviewer.com" className="underline text-cyan-200">support@360panoramaviewer.com</a>
            </div>

            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-950/60 border border-cyan-500/30 text-cyan-300">
                <Activity className="w-3 h-3 text-teal-400" />
                <span>{t("Local viewing · No upload")}</span>
              </span>
              <div className="flex items-center gap-1 text-cyan-300">
                <Code2 className="w-3.5 h-3.5 text-cyan-400" />
                <span>Three.js • WebGL 2.0</span>
              </div>
            </div>
          </div>
        </div>
      </footer>

      {/* Global 360° Metadata Injector Modal */}
      <MetadataInjectorModal
        isOpen={isMetadataModalOpen}
        onClose={() => setIsMetadataModalOpen(false)}
      />

      {/* Global Upgrade Prompt Modal (Viewer & Video Pro Export Gates) */}
      <UpgradePrompt
        isOpen={globalUpgradeFeature !== null}
        onClose={() => setGlobalUpgradeFeature(null)}
        costPer2K={billingConfig.creditCostPer2K}
        proPriceCents={Math.round(billingConfig.proMonthlyPriceUsd * 100)}
        proCredits={billingConfig.proMonthlyCredits}
        hasPurchasedBefore={Boolean(currentUser.hasPurchased || currentUser.plan !== 'free')}
        upgradeFeature={globalUpgradeFeature}
        onBuyPack={() => handleChoosePack('pack-25')}
        onSubscribe={() => handleChoosePlan('pro', 'monthly')}
        onSeePlans={() => { setGlobalUpgradeFeature(null); navigateTo('pricing', '/pricing/'); }}
      />

      {/* Global Commercial Checkout Modal */}
      <CheckoutModal
        isOpen={isCheckoutModalOpen}
        onClose={() => setIsCheckoutModalOpen(false)}
        currentUser={currentUser}
        initialPlan={checkoutSelection.plan}
        initialCycle={checkoutSelection.cycle}
        onSignIn={() => handleChoosePlan(checkoutSelection.plan, checkoutSelection.cycle)}
      />

      {/* Global Earn Free Credits (Referral + Showcase) Modal */}
      <EarnCreditsModal
        isOpen={isEarnModalOpen}
        onClose={() => setIsEarnModalOpen(false)}
        currentUser={currentUser}
        onOpenAuth={() => {
          setAuthMode('register');
          setAuthModalNotice('');
          setIsAuthModalOpen(true);
        }}
        onOpenStudioShare={() => {
          navigateTo('generator', '/360-image-maker/');
          setTimeout(() => window.dispatchEvent(new CustomEvent('panorama-open-share')), 120);
        }}
      />

      {/* Global User Authentication (Sign In / Register / Profile) Modal */}
      <UserAuthModal
        key={`${isAuthModalOpen}-${authMode}`}
        isOpen={isAuthModalOpen}
        initialMode={authMode}
        initialNotice={authModalNotice}
        onClose={handleCloseAuth}
        currentUser={currentUser}
        verificationToken={verificationToken}
        onVerificationComplete={(creditsGranted) => {
          setVerificationToken('');
          window.dispatchEvent(new Event('panorama-user-refresh'));
          if (creditsGranted > 0) {
            try {
              sessionStorage.setItem('panorama_first_generation', '1');
            } catch {}
            setIsAuthModalOpen(false);
            navigateTo('generator', '/360-image-maker/');
            window.dispatchEvent(new Event('panorama-first-generation'));
          }
        }}
        trialCredits={billingConfig.freeMonthlyCredits}
        continueToCheckout={Boolean(pendingCheckout || pendingPack)}
        checkoutIntent={pendingPack ? { packId: pendingPack.packId } : pendingCheckout}
        onAuthSuccess={handleAuthSuccess}
        onOpenWorks={() => {
          if (!localStorage.getItem('panorama_server_user_token')) return;
          handleCloseAuth();
          navigateTo('generator', '/360-image-maker/');
          setIsWorksOpen(true);
        }}
      />
    </div>
  );
}

export default App;
