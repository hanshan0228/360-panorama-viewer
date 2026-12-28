import { useState, useEffect, useRef } from 'react';
import {
  Server,
  Users,
  CreditCard,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  Power,
  Search,
  Filter,
  Coins,
  DollarSign,
  Activity,
  Layers,
  Save,
  TrendingUp,
  Receipt,
  UserCheck,
  Radio,
  Wifi,
  Calendar,
  AlertCircle,
  Key,
  Shield,
  HelpCircle,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  LogOut,
  ShieldAlert,
  GitBranch,
  ArrowRightLeft,
  Shuffle,
  Mail,
  ExternalLink,
  Gift,
  Image as ImageIcon,
  Upload,
  RotateCcw,
} from 'lucide-react';
import { HeroPanorama } from './HeroPanorama';
import coastalCover from '../assets/coastal-cover.webp';
import type {
  ModelEndpointConfig,
  ModelRoutingConfig,
  ManagedUser,
  SystemBillingConfig,
  UserPlanTier,
  SubscriptionRecord,
  InvoiceRecord,
  PaymentGatewayConfig,
} from '../types/panorama';
import {
  getStoredModelEndpoints,
  saveStoredModelEndpoints,
  getStoredRoutingConfig,
  saveStoredRoutingConfig,
  getStoredManagedUsers,
  saveStoredManagedUsers,
  getStoredBillingConfig,
  saveStoredBillingConfig,
  getStoredSubscriptions,
  saveStoredSubscriptions,
  getStoredInvoices,
  getCurrentUser,
  setCurrentUserId,
  getStoredPaymentConfig,
  saveStoredPaymentConfig,
  isAdminSessionValid,
  setAdminSession,
  verifyAdminPassword,
  verifyAdminCredentials,
  setStoredAdminPassword,
  markAdminServerMode,
  getStoredAdminUsername,
  setStoredAdminUsername,
  DEFAULT_ADMIN_PASSWORD,
  DEFAULT_ADMIN_USERNAME,
  DEFAULT_MODEL_ENDPOINTS,
} from '../utils/adminStorage';
import { testProxyConnection } from '../utils/geminiClient';
import { renderWorkThumbnailDataUrl } from '../utils/workThumbnail';
import {
  probeBackendHealth,
  type BackendHealthStatus,
  adminAdjustUserCreditsServer,
  adminUpdateUserStatusServer,
  adminCreateUserServer,
  adminSaveBillingConfigServer,
  adminFetchModelsConfigServer,
  adminSaveModelsConfigServer,
  adminTestModelServer,
  adminTestModelConnectionServer,
  adminUpdateCredentialsServer,
  adminFetchMarketingStats,
  adminTriggerMarketing,
  adminFetchGrowthOverview,
  adminSaveGrowthConfig,
  adminToggleShareFeatured,
  type AdminGrowthConfig,
  type AdminGrowthOverview,
  fetchPublicBillingConfig,
  adminFetchUserDetailServer,
  adminFetchWorksOverviewServer,
  adminFetchWorkOriginalServer,
  adminSaveWorkThumbnailServer,
  adminRevokeShareServer,
  adminDeleteWorkServer,
  adminCleanupWorksStorageServer,
  type AdminUserDetail,
  type AdminWorksOverview,
  fetchHomepagePanoramaMeta,
  adminUploadHomepagePanorama,
  adminResetHomepagePanorama,
  type HomepagePanoramaMeta,
} from '../utils/commercialApi';

export function AdminTab() {
  // Session Authentication Guard
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => isAdminSessionValid());
  const [loginUsernameInput, setLoginUsernameInput] = useState(() => getStoredAdminUsername() || 'admin');
  const [loginPasswordInput, setLoginPasswordInput] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginErrorMsg, setLoginErrorMsg] = useState<string | null>(null);

  // Active sub navigation
  const [activeSubSection, setActiveSubSection] = useState<
    'models' | 'users' | 'activity' | 'subscriptions' | 'payments' | 'billing' | 'growth' | 'homepage' | 'security'
  >('models');

  // Homepage 360° Panorama state
  const [homepageMeta, setHomepageMeta] = useState<HomepagePanoramaMeta | null>(null);
  const [homepageLoading, setHomepageLoading] = useState(false);
  const [homepageSaving, setHomepageSaving] = useState(false);
  const [homepageResetting, setHomepageResetting] = useState(false);
  const [homepagePending, setHomepagePending] = useState<{
    dataUrl: string;
    width: number;
    height: number;
    sizeBytes: number;
    is2to1: boolean;
  } | null>(null);
  const [homepageMsg, setHomepageMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isAuthenticated || activeSubSection !== 'homepage') return;
    let active = true;
    setHomepageLoading(true);
    fetchHomepagePanoramaMeta()
      .then((meta) => {
        if (active) setHomepageMeta(meta);
      })
      .finally(() => {
        if (active) setHomepageLoading(false);
      });
    return () => { active = false; };
  }, [isAuthenticated, activeSubSection]);

  const handleSelectHomepageFile = (file: File) => {
    setHomepageMsg(null);
    if (!file.type.startsWith('image/')) {
      setHomepageMsg({ type: 'error', text: '请选择 JPG、PNG 或 WebP 格式的全景图片。' });
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const origW = img.naturalWidth || img.width;
        const origH = img.naturalHeight || img.height;
        const maxW = 4096;
        const maxH = 2048;
        const scale = Math.min(1, maxW / origW, maxH / origH);
        const targetW = Math.max(2, Math.round(origW * scale));
        const targetH = Math.max(1, Math.round(origH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);
        let dataUrl = canvas.toDataURL('image/webp', 0.9);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        }
        const b64 = dataUrl.split(',')[1] || '';
        const sizeBytes = Math.floor((b64.length * 3) / 4);
        const is2to1 = Math.abs(targetW / targetH - 2) < 0.12;
        setHomepagePending({ dataUrl, width: targetW, height: targetH, sizeBytes, is2to1 });
      } catch {
        setHomepageMsg({ type: 'error', text: '图片读取失败，请更换有效图片重试。' });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setHomepageMsg({ type: 'error', text: '无法解码该图片，请上传标准 JPG / PNG / WebP。' });
    };
    img.src = objectUrl;
  };

  const handleSaveHomepagePanorama = async () => {
    if (!homepagePending || homepageSaving) return;
    setHomepageSaving(true);
    setHomepageMsg(null);
    try {
      const res = await adminUploadHomepagePanorama(
        homepagePending.dataUrl,
        homepagePending.width,
        homepagePending.height
      );
      if (!res.success || !res.meta) {
        setHomepageMsg({ type: 'error', text: `保存失败：${res.error || '请确认已登录服务端管理员账号'}` });
        return;
      }
      setHomepageMeta(res.meta);
      setHomepagePending(null);
      window.dispatchEvent(new CustomEvent('panorama-homepage-updated', { detail: { url: res.meta.url } }));
      setHomepageMsg({ type: 'success', text: '首页全景图已更新并立即生效！' });
    } finally {
      setHomepageSaving(false);
    }
  };

  const handleResetHomepagePanorama = async () => {
    if (homepageResetting) return;
    setHomepageResetting(true);
    setHomepageMsg(null);
    try {
      const res = await adminResetHomepagePanorama();
      if (!res.success) {
        setHomepageMsg({ type: 'error', text: `恢复失败：${res.error || '请确认已登录服务端管理员账号'}` });
        return;
      }
      setHomepageMeta({ hasCustom: false, updatedAt: null, url: null });
      setHomepagePending(null);
      window.dispatchEvent(new CustomEvent('panorama-homepage-updated', { detail: { url: null } }));
      setHomepageMsg({ type: 'success', text: '已恢复为内置默认首页全景图。' });
    } finally {
      setHomepageResetting(false);
    }
  };

  // Current session user
  const [currentSessionUser, setCurrentSessionUser] = useState<ManagedUser>(() => getCurrentUser());

  // 1. Models & Routing State
  const [endpoints, setEndpoints] = useState<ModelEndpointConfig[]>(() => getStoredModelEndpoints());
  const [routingConfig, setRoutingConfig] = useState<ModelRoutingConfig>(() => getStoredRoutingConfig());
  const modelSaveInProgress = useRef(false);
  const [editingEndpoint, setEditingEndpoint] = useState<ModelEndpointConfig | null>(null);
  const [isAddingEndpoint, setIsAddingEndpoint] = useState(false);
  const [testingEndpointId, setTestingEndpointId] = useState<string | null>(null);
  const [endpointPingResults, setEndpointPingResults] = useState<
    Record<string, { success: boolean; latency: number; message: string }>
  >({});

  // 2. Users State
  const [users, setUsers] = useState<ManagedUser[]>(() => getStoredManagedUsers());
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userPlanFilter, setUserPlanFilter] = useState<'all' | UserPlanTier>('all');
  const [editingUserCredits, setEditingUserCredits] = useState<{ id: string; amount: number } | null>(null);
  const [isAddingUser, setIsAddingUser] = useState(false);
  const [newUserForm, setNewUserForm] = useState<{
    name: string;
    email: string;
    plan: UserPlanTier;
    credits: number;
    password?: string;
  }>({
    name: '',
    email: '',
    plan: 'pro',
    credits: 120,
    password: '',
  });

  // 3. Subscriptions, Invoices & Checkout Orders State
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>(() => sessionStorage.getItem('panorama_admin_server_token') ? [] : getStoredSubscriptions());
  const [invoices, setInvoices] = useState<InvoiceRecord[]>(() => sessionStorage.getItem('panorama_admin_server_token') ? [] : getStoredInvoices());
  const [checkoutOrders, setCheckoutOrders] = useState<Array<{
    id: string;
    userId: string;
    userEmail: string;
    userName: string;
    status: string;
    plan: string;
    billingCycle: string;
    amount: number;
    currency: string;
    credits: number;
    gateway: string;
    country?: string;
    source?: string;
    abandonReason?: string;
    createdAt: string;
  }>>([]);

  // 4. Payment Gateways State (PayPal & Stripe)
  const [paymentConfig, setPaymentConfig] = useState<PaymentGatewayConfig>(() => getStoredPaymentConfig());
  const [showSecrets, setShowSecrets] = useState(false);
  const [backendStatus, setBackendStatus] = useState<BackendHealthStatus | null>(null);
  const displayedPayPalMode = backendStatus?.isOnline && backendStatus.paypalConfigured
    ? (backendStatus.paypalMode === 'live' ? 'live' : 'sandbox')
    : paymentConfig.paypalMode;
  const [isServerMode, setIsServerMode] = useState<boolean>(() => {
    return typeof sessionStorage !== 'undefined' && Boolean(sessionStorage.getItem('panorama_admin_server_token'));
  });
  const [marketingStats, setMarketingStats] = useState<{
    optedIn: number;
    unsubscribed: number;
    remindersSent: number;
    lifecycleSent: number;
    abandonedCheckoutSent: number;
  } | null>(null);
  const [marketingSending, setMarketingSending] = useState<string | null>(null);
  const [growthOverview, setGrowthOverview] = useState<AdminGrowthOverview | null>(null);
  const [growthConfig, setGrowthConfig] = useState<AdminGrowthConfig>({
    referralEnabled: true,
    referralCreditsEach: 3,
    referralMonthlyCap: 10,
    showcaseRewardEnabled: true,
    showcaseRewardCredits: 1,
  });
  const [growthLoading, setGrowthLoading] = useState(false);
  const [growthSaving, setGrowthSaving] = useState(false);

  const handleTriggerMarketing = async (kind: 'abandoned-checkout' | 'lifecycle' | 'reminders', label: string) => {
    if (!isServerMode) {
      showToast('仅云端服务器模式支持发送营销邮件。');
      return;
    }
    setMarketingSending(kind);
    const res = await adminTriggerMarketing(kind);
    setMarketingSending(null);
    if (!res.success) {
      showToast(res.error || `${label} 发送失败`);
      return;
    }
    if (res.enabled === false) {
      showToast('邮件营销未开启（请确认 MARKETING_REMINDERS_ENABLED=true 及 Resend 配置）。');
    } else {
      showToast(`${label}完成：本次共发送 ${res.sent ?? 0} 封。`);
    }
    const nextStats = await adminFetchMarketingStats();
    if (nextStats) setMarketingStats(nextStats);
  };

  // 5. Billing Config State
  const [billingConfig, setBillingConfig] = useState<SystemBillingConfig>(() => getStoredBillingConfig());
  const [riskReport, setRiskReport] = useState('');
  const [riskLoading, setRiskLoading] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  // Sync full model config (including baseUrl & disabled endpoints) for authenticated Admin Console
  const syncAdminModelsFromServer = () => {
    adminFetchModelsConfigServer().then((adminModels) => {
      if (adminModels && Array.isArray(adminModels.endpoints)) {
        const localEndpoints = getStoredModelEndpoints();
        const merged = adminModels.endpoints.map((ep: any) => {
          const localEp = localEndpoints.find((item) => item.id === ep.id);
          return localEp?.apiKey ? { ...ep, apiKey: localEp.apiKey } : ep;
        });
        saveStoredModelEndpoints(merged);
        setEndpoints(merged);
        if (adminModels.routingConfig) {
          saveStoredRoutingConfig(adminModels.routingConfig);
          setRoutingConfig(adminModels.routingConfig);
        }
      }
    });
  };

  // Probe server on mount and sync store if authenticated
  useEffect(() => {
    if (sessionStorage.getItem('panorama_admin_server_token')) markAdminServerMode();
    fetchPublicBillingConfig().then((cfg) => {
      if (cfg) setBillingConfig(cfg);
    });
    probeBackendHealth().then((status) => {
      setBackendStatus(status);
      if (status.isOnline) {
        markAdminServerMode();
        const token = sessionStorage.getItem('panorama_admin_server_token');
        if (!token) {
          setAdminSession(false);
          setIsAuthenticated(false);
        }
        if (token) {
          setIsServerMode(true);
          syncAdminModelsFromServer();
          fetch('/api/admin/store', {
            headers: { Authorization: `Bearer ${token}` },
          })
            .then((res) => {
              if (res.status === 401) handleAdminLogout();
              return res.ok ? res.json() : null;
            })
            .then((data) => {
              if (data) {
                if (Array.isArray(data.users)) setUsers(data.users);
                if (Array.isArray(data.subscriptions)) setSubscriptions(data.subscriptions);
                if (Array.isArray(data.invoices)) setInvoices(data.invoices);
                if (Array.isArray(data.orders)) setCheckoutOrders(data.orders);
              }
            })
            .catch(() => {});
        }
      }
    });
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !isServerMode || activeSubSection !== 'billing') return;
    let active = true;
    adminFetchMarketingStats().then((stats) => {
      if (active && stats) setMarketingStats(stats);
    });
    return () => { active = false; };
  }, [isAuthenticated, isServerMode, activeSubSection]);

  useEffect(() => {
    if (!isAuthenticated || !isServerMode || activeSubSection !== 'growth') return;
    let active = true;
    setGrowthLoading(true);
    adminFetchGrowthOverview()
      .then((overview) => {
        if (!active || !overview) return;
        setGrowthOverview(overview);
        setGrowthConfig(overview.config);
      })
      .finally(() => {
        if (active) setGrowthLoading(false);
      });
    return () => { active = false; };
  }, [isAuthenticated, isServerMode, activeSubSection]);

  useEffect(() => {
    if (activeSubSection !== 'activity' || !isAuthenticated) {
      backfillAbortRef.current?.abort();
      backfillAbortRef.current = null;
      setBackfillStatus(null);
    }
    return () => {
      backfillAbortRef.current?.abort();
      backfillAbortRef.current = null;
    };
  }, [activeSubSection, isAuthenticated]);

  // Probe server when opening payment section
  const handleOpenPaymentsSection = () => {
    setActiveSubSection('payments');
    probeBackendHealth().then((status) => setBackendStatus(status));
  };

  // 6. Security & Password Management State
  const [adminUsernameEdit, setAdminUsernameEdit] = useState(() => getStoredAdminUsername() || 'admin');
  const [currentPwdInput, setCurrentPwdInput] = useState('');
  const [newPwdInput, setNewPwdInput] = useState('');
  const [confirmNewPwdInput, setConfirmNewPwdInput] = useState('');
  const [pwdErrorMsg, setPwdErrorMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setSaveSuccessMsg(msg);
    setTimeout(() => setSaveSuccessMsg(null), 2500);
  };

  // User Detail & Global Works/Activity Inspector State
  const [userDetailOpen, setUserDetailOpen] = useState(false);
  const [userDetailLoading, setUserDetailLoading] = useState(false);
  const [userDetailError, setUserDetailError] = useState<string | null>(null);
  const [userDetail, setUserDetail] = useState<AdminUserDetail | null>(null);
  const [userDetailTab, setUserDetailTab] = useState<'timeline' | 'works' | 'shares' | 'orders'>('timeline');

  const [activityOverview, setActivityOverview] = useState<AdminWorksOverview | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityQuery, setActivityQuery] = useState('');
  const [activityView, setActivityView] = useState<'works' | 'shares' | 'reviews'>('works');
  const [activityOffset, setActivityOffset] = useState(0);
  const [deletingWorkId, setDeletingWorkId] = useState<string | null>(null);
  const [cleaningStorage, setCleaningStorage] = useState(false);
  const [revokingShareId, setRevokingShareId] = useState<string | null>(null);
  const [backfillStatus, setBackfillStatus] = useState<{ running: boolean; done: number; total: number } | null>(null);
  const backfillAbortRef = useRef<AbortController | null>(null);
  const userDetailReqRef = useRef(0);
  const activityReqRef = useRef(0);

  const [lightboxWork, setLightboxWork] = useState<{
    id: string;
    prompt: string;
    model: string;
    resolution: string;
    width: number;
    height: number;
    imageUrl?: string;
    loading: boolean;
    error?: string;
  } | null>(null);

  const formatAdminTimestamp = (value: number | string | null | undefined): string => {
    if (!value) return '—';
    const ms = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : Date.parse(String(value));
    if (!Number.isFinite(ms)) return String(value);
    return new Date(ms).toLocaleString('zh-CN', { hour12: false });
  };

  const toEpochMs = (value: number | string | null | undefined): number => {
    if (!value) return 0;
    if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
    const parsed = Date.parse(String(value));
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const handleOpenUserDetail = async (userId: string, preserveTab = false) => {
    const reqId = ++userDetailReqRef.current;
    setUserDetailOpen(true);
    setUserDetailLoading(true);
    setUserDetailError(null);
    if (!preserveTab) setUserDetailTab('timeline');
    const detail = await adminFetchUserDetailServer(userId);
    if (reqId !== userDetailReqRef.current) return;
    setUserDetailLoading(false);
    if (!detail) {
      setUserDetail(null);
      setUserDetailError('无法获取该用户的云端行为与作品详情（请确认云端服务器已连接且管理员登录有效）。');
      return;
    }
    setUserDetail(detail);
  };

  const loadActivityOverview = async (q = activityQuery, offset = 0) => {
    const reqId = ++activityReqRef.current;
    setActivityLoading(true);
    const data = await adminFetchWorksOverviewServer({ q: q.trim(), offset, limit: 40 });
    if (reqId !== activityReqRef.current) return;
    setActivityLoading(false);
    if (data) {
      setActivityOverview(data);
      setActivityOffset(offset);
    } else {
      showToast('加载全站作品与行为记录失败，请检查登录状态。');
    }
  };

  const handleOpenActivitySection = () => {
    setActiveSubSection('activity');
    if (isServerMode) {
      loadActivityOverview(activityQuery, 0);
    }
  };

  const applyWorkThumbnailLocally = (workId: string, thumbnail: string) => {
    setActivityOverview((prev) =>
      prev ? { ...prev, works: prev.works.map((w) => (w.id === workId ? { ...w, thumbnail } : w)) } : prev
    );
    setUserDetail((prev) =>
      prev ? { ...prev, works: prev.works.map((w) => (w.id === workId ? { ...w, thumbnail } : w)) } : prev
    );
  };

  const handleOpenWorkLightbox = async (work: {
    id: string;
    prompt: string;
    model: string;
    resolution: string;
    width: number;
    height: number;
    thumbnail?: string | null;
  }) => {
    setLightboxWork({ ...work, loading: true });
    const res = await adminFetchWorkOriginalServer(work.id);
    setLightboxWork((prev) =>
      prev && prev.id === work.id
        ? { ...prev, loading: false, imageUrl: res.imageUrl, error: res.error }
        : prev
    );
    if (res.imageUrl && !work.thumbnail) {
      void renderWorkThumbnailDataUrl(res.imageUrl)
        .then(async (thumb) => {
          if (await adminSaveWorkThumbnailServer(work.id, thumb)) {
            applyWorkThumbnailLocally(work.id, thumb);
          }
        })
        .catch(() => {});
    }
  };

  const handleBackfillMissingThumbnails = async () => {
    if (backfillStatus?.running) {
      backfillAbortRef.current?.abort();
      backfillAbortRef.current = null;
      setBackfillStatus((prev) => (prev ? { ...prev, running: false } : null));
      return;
    }
    const missing = (activityOverview?.works || []).filter(
      (w) => w.ready === 1 && !w.deleted_at && !w.thumbnail
    );
    if (missing.length === 0) {
      showToast('当前页作品均已有缩略图。');
      return;
    }
    const abort = new AbortController();
    backfillAbortRef.current = abort;
    setBackfillStatus({ running: true, done: 0, total: missing.length });
    let saved = 0;
    for (let i = 0; i < missing.length; i++) {
      if (abort.signal.aborted) break;
      const w = missing[i];
      try {
        const res = await adminFetchWorkOriginalServer(w.id);
        if (abort.signal.aborted) break;
        if (res.imageUrl) {
          const thumb = await renderWorkThumbnailDataUrl(res.imageUrl, abort.signal);
          if (abort.signal.aborted) break;
          if (await adminSaveWorkThumbnailServer(w.id, thumb)) {
            applyWorkThumbnailLocally(w.id, thumb);
            saved += 1;
          }
        }
      } catch {
        // continue with next item
      }
      if (!abort.signal.aborted) {
        setBackfillStatus({ running: true, done: i + 1, total: missing.length });
      }
    }
    backfillAbortRef.current = null;
    setBackfillStatus(null);
    if (!abort.signal.aborted) {
      showToast(`缩略图补齐完成：本页共保存 ${saved} / ${missing.length} 张。`);
    }
  };

  const handleRevokeShare = async (shareId: string) => {
    setRevokingShareId(shareId);
    const res = await adminRevokeShareServer(shareId);
    setRevokingShareId(null);
    if (!res.success) {
      showToast(res.error || '撤销分享失败');
      return;
    }
    showToast('分享已撤销并从公开展示下架。');
    if (userDetailOpen && userDetail?.user?.id) {
      handleOpenUserDetail(userDetail.user.id, true);
    }
    if (activeSubSection === 'activity') {
      loadActivityOverview(activityQuery, activityOffset);
    }
  };

  const handleDeleteWork = async (workId: string) => {
    if (!window.confirm('确认永久删除该作品原图并释放云端存储空间？删除后不可恢复。')) return;
    setDeletingWorkId(workId);
    const res = await adminDeleteWorkServer(workId);
    setDeletingWorkId(null);
    if (!res.success) {
      showToast(res.error || '删除作品失败');
      return;
    }
    const freedMb = ((res.bytesFreed || 0) / 1048576).toFixed(2);
    showToast(`作品已删除，释放 ${freedMb} MiB 云端空间。`);
    if (userDetailOpen && userDetail?.user?.id) {
      handleOpenUserDetail(userDetail.user.id, true);
    }
    if (activeSubSection === 'activity') {
      loadActivityOverview(activityQuery, activityOffset);
    }
  };

  const handleCleanupStorage = async () => {
    if (cleaningStorage) return;
    setCleaningStorage(true);
    const res = await adminCleanupWorksStorageServer(30);
    setCleaningStorage(false);
    if (!res.success) {
      showToast(res.error || '清理空间失败');
      return;
    }
    const freedMb = ((res.bytesFreed || 0) / 1048576).toFixed(2);
    const totalCount =
      (res.tombstonesCleaned || 0) +
      (res.staleCleaned || 0) +
      (res.expiredFreeCleaned || 0) +
      (res.watermarkEvicted || 0);
    showToast(
      totalCount > 0
        ? `清理完成：共回收 ${totalCount} 条记录，释放 ${freedMb} MiB 空间。`
        : '当前没有可自动回收的过期或僵尸作品。'
    );
    loadActivityOverview(activityQuery, activityOffset);
  };

  // Login handler with Dual Mode Support (Real Server Authentication vs Offline Demo Fallback)
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErrorMsg(null);

    // 1. 如果后端服务在线，优先走服务端的账号密码校验与 Session Token 颁发
    const health = await probeBackendHealth();
    if (health.isOnline) {
      markAdminServerMode();
      try {
        const res = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: loginUsernameInput,
            password: loginPasswordInput,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success && data.token) {
          sessionStorage.setItem('panorama_admin_server_token', data.token);
          setAdminSession(true);
          setIsAuthenticated(true);
          setIsServerMode(true);
          setLoginPasswordInput('');
          setUsers([]);
          setSubscriptions([]);
          setInvoices([]);

          // 登录成功立即拉取真实服务端账本与完整模型配置
          syncAdminModelsFromServer();
          const storeRes = await fetch('/api/admin/store', {
            headers: { Authorization: `Bearer ${data.token}` },
          });
          if (storeRes.ok) {
            const storeData = await storeRes.json();
            if (Array.isArray(storeData.users)) setUsers(storeData.users);
            if (Array.isArray(storeData.subscriptions)) setSubscriptions(storeData.subscriptions);
            if (Array.isArray(storeData.invoices)) setInvoices(storeData.invoices);
            if (Array.isArray(storeData.orders)) setCheckoutOrders(storeData.orders);
          }
          return;
        } else {
          setLoginErrorMsg(data.error || '管理员账号或密码错误，请核对凭证。');
          return;
        }
      } catch {
        setLoginErrorMsg('服务器登录失败，请检查网络后重试。');
        return;
      }
    }

    if ((typeof window !== 'undefined' && !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) || sessionStorage.getItem('panorama_admin_server_mode')) {
      setLoginErrorMsg('服务器不可用，请恢复连接后重新登录。');
      return;
    }

    // 2. 服务端离线或单机模式：本地凭证校验 (账号 + 密码)
    if (verifyAdminCredentials(loginUsernameInput, loginPasswordInput)) {
      setAdminSession(true);
      setIsAuthenticated(true);
      setIsServerMode(false);
      setLoginPasswordInput('');
    } else {
      setLoginErrorMsg('管理员账号或密码错误，请核对凭证后重试。');
    }
  };

  function handleAdminLogout() {
    const adminToken = sessionStorage.getItem('panorama_admin_server_token');
    if (adminToken) {
      fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }).catch(() => {});
      sessionStorage.removeItem('panorama_admin_server_token');
    }
    setAdminSession(false);
    setIsAuthenticated(false);
    setIsServerMode(false);
    setLoginPasswordInput('');
    setLoginErrorMsg(null);
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdErrorMsg(null);

    const newPassword = newPwdInput.trim();
    if (newPassword.length < 6 || newPassword.length > 1024) {
      setPwdErrorMsg('新密码去除首尾空格后须为 6 至 1024 个字符。');
      return;
    }

    if (newPwdInput !== confirmNewPwdInput) {
      setPwdErrorMsg('两次输入的新密码不一致，请核对。');
      return;
    }

    if (isServerMode) {
      const res = await adminUpdateCredentialsServer(currentPwdInput, adminUsernameEdit.trim(), newPassword);
      if (!res.success) {
        if (res.requiresLogin) handleAdminLogout();
        setPwdErrorMsg(res.error || '云端更新管理员凭据失败，请核对旧密码。');
        return;
      }
      markAdminServerMode();
      handleAdminLogout();
    } else {
      if (!verifyAdminPassword(currentPwdInput)) {
        setPwdErrorMsg('当前旧密码输入错误。');
        return;
      }
    }

    if (adminUsernameEdit.trim()) {
      setStoredAdminUsername(adminUsernameEdit.trim());
      setLoginUsernameInput(adminUsernameEdit.trim());
    }
    if (!isServerMode) setStoredAdminPassword(newPassword);
    setCurrentPwdInput('');
    setNewPwdInput('');
    setConfirmNewPwdInput('');
    showToast(isServerMode ? '管理员凭据已更新，请重新登录。' : '管理员凭据（账号与主密码）已成功保存！');
  };

  const handleResetDefaultPassword = async () => {
    if (confirm('确认将管理员凭证恢复为初始默认值（账号 admin / 密码 admin888）吗？')) {
      if (isServerMode) {
        const inputOld = prompt('请输入当前管理员密码以确认重置操作：');
        if (!inputOld) return;
        const res = await adminUpdateCredentialsServer(inputOld, DEFAULT_ADMIN_USERNAME, DEFAULT_ADMIN_PASSWORD);
        if (!res.success) {
          if (res.requiresLogin) handleAdminLogout();
          alert('云端重置凭据失败：' + (res.error || '旧密码验证不通过'));
          return;
        }
        markAdminServerMode();
        handleAdminLogout();
      }
      if (!isServerMode) setStoredAdminPassword(DEFAULT_ADMIN_PASSWORD);
      setStoredAdminUsername(DEFAULT_ADMIN_USERNAME);
      setAdminUsernameEdit(DEFAULT_ADMIN_USERNAME);
      setLoginUsernameInput(DEFAULT_ADMIN_USERNAME);
      showToast('管理员凭证已恢复默认值：账号 admin / 密码 admin888');
    }
  };

  // Model Operations
  const saveModelConfiguration = async (nextEndpoints: ModelEndpointConfig[], nextRouting = routingConfig) => {
    if (modelSaveInProgress.current) {
      showToast('模型配置正在保存，请稍后重试。');
      return false;
    }
    modelSaveInProgress.current = true;
    try {
      if (isServerMode && !await adminSaveModelsConfigServer({ endpoints: nextEndpoints, routingConfig: nextRouting })) {
        showToast('云端模型配置保存失败，请检查网络或重新登录。');
        return false;
      }
      saveStoredModelEndpoints(nextEndpoints);
      saveStoredRoutingConfig(nextRouting);
      setEndpoints(nextEndpoints);
      setRoutingConfig(nextRouting);
      return true;
    } finally {
      modelSaveInProgress.current = false;
    }
  };

  const handleToggleEndpointEnabled = async (id: string) => {
    const next = endpoints.map((ep) => (ep.id === id ? { ...ep, isEnabled: !ep.isEnabled } : ep));
    if (!await saveModelConfiguration(next)) return;
    showToast('模型端点启用状态已更新。');
  };

  const handleSetAsPrimaryEndpoint = async (id: string) => {
    const nextRouting: ModelRoutingConfig = {
      ...routingConfig,
      primaryEndpointId: id,
      secondaryEndpointId:
        routingConfig.secondaryEndpointId === id
          ? routingConfig.primaryEndpointId
          : routingConfig.secondaryEndpointId,
    };
    const nextEndpoints = endpoints.map((ep) => ({ ...ep, isDefault: ep.id === id }));
    if (!await saveModelConfiguration(nextEndpoints, nextRouting)) return;
    showToast('已设定为【主模型 (Primary)】。系统将优先调用此模型生图。');
  };

  const handleSetAsSecondaryEndpoint = async (id: string) => {
    const nextRouting: ModelRoutingConfig = {
      ...routingConfig,
      secondaryEndpointId: id,
    };
    if (!await saveModelConfiguration(endpoints, nextRouting)) return;
    showToast('已设定为【次模型 (Secondary)】。当主模型耗尽配额或故障时将自动接管。');
  };

  const handleSaveRoutingStrategy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!await saveModelConfiguration(endpoints, routingConfig)) return;
    showToast('模型调度与容灾策略已持久化保存！');
  };

  const handleDeleteEndpoint = async (id: string) => {
    if (confirm('确认删除此 AI 模型端点配置吗？')) {
      const next = endpoints.filter((ep) => ep.id !== id);
      if (!await saveModelConfiguration(next)) return;
      showToast('模型端点已删除。');
    }
  };

  const handleTestEndpointPing = async (ep: ModelEndpointConfig) => {
    setTestingEndpointId(ep.id);
    const start = performance.now();
    try {
      const res = isServerMode
        ? await adminTestModelConnectionServer(ep)
        : await testProxyConnection({
            baseUrl: ep.baseUrl,
            apiKey: ep.apiKey,
            model: ep.model,
          });
      const latency = Math.round(performance.now() - start);
      setEndpointPingResults((prev) => ({
        ...prev,
        [ep.id]: {
          success: res.success,
          latency,
          message: res.message,
        },
      }));
    } catch (err) {
      setEndpointPingResults((prev) => ({
        ...prev,
        [ep.id]: {
          success: false,
          latency: 0,
          message: err instanceof Error ? err.message : '连接异常',
        },
      }));
    } finally {
      setTestingEndpointId(null);
    }
  };

  const handleTestEndpointGeneration = async (ep: ModelEndpointConfig) => {
    const trimmedEp = { ...ep, apiKey: ep.apiKey.trim() };
    if (!confirm('Will send one real image-generation request using the saved server API Key or the key in this form. Continue?')) return;

    const start = performance.now();
    try {
      setTestingEndpointId(ep.id);
      const data = await adminTestModelServer(trimmedEp);
      setEndpointPingResults((prev) => ({
        ...prev,
        [ep.id]: {
          success: Boolean(data.hasImage),
          latency: Math.round(performance.now() - start),
          message: data.error || `Generation succeeded; received about ${Number(data.imageKb || 0).toFixed(0)} KB of image data.`,
        },
      }));
    } catch (err) {
      setEndpointPingResults((prev) => ({
        ...prev,
        [ep.id]: {
          success: false,
          latency: 0,
          message: err instanceof Error ? err.message : 'Generation test failed',
        },
      }));
    } finally {
      setTestingEndpointId(null);
    }
  };

  const handleSaveEndpointForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEndpoint) return;

    let next: ModelEndpointConfig[];
    if (isAddingEndpoint) {
      next = [...endpoints, editingEndpoint];
    } else {
      next = endpoints.map((ep) => (ep.id === editingEndpoint.id ? editingEndpoint : ep));
    }
    if (!await saveModelConfiguration(next)) return;
    setEditingEndpoint(null);
    setIsAddingEndpoint(false);
    showToast(isAddingEndpoint ? '新 AI 模型端点添加成功。' : '模型端点配置已保存。');
  };

  // User Operations
  const handleSwitchActiveSessionUser = (user: ManagedUser) => {
    setCurrentUserId(user.id);
    setCurrentSessionUser(user);
    showToast(`当前测试会话用户已切换为：${user.name} (${user.plan.toUpperCase()})`);
  };

  const handleUpdateUserStatus = async (userId: string, newStatus: 'active' | 'suspended') => {
    if (isServerMode) {
      const ok = await adminUpdateUserStatusServer(userId, newStatus);
      if (!ok) {
        showToast('云端账号状态更新失败，请检查会话权限。');
        return;
      }
    }
    const next = users.map((u) => (u.id === userId ? { ...u, status: newStatus } : u));
    setUsers(next);
    saveStoredManagedUsers(next);
    showToast(`用户账号状态已变更为：${newStatus === 'active' ? '正常活跃' : '已封禁挂起'}`);
  };

  const handleAdjustCredits = async (userId: string, delta: number) => {
    if (isServerMode) {
      const ok = await adminAdjustUserCreditsServer(userId, delta);
      if (!ok) {
        showToast('云端积分调整失败，请检查会话权限。');
        return;
      }
    }
    const next = users.map((u) => {
      if (u.id === userId) {
        const nextBalance = Math.max(0, u.creditsBalance + delta);
        return { ...u, creditsBalance: nextBalance };
      }
      return u;
    });
    setUsers(next);
    saveStoredManagedUsers(next);
    setEditingUserCredits(null);
    if (userId === currentSessionUser.id) {
      setCurrentSessionUser(getCurrentUser());
    }
    showToast('用户全景图积分已成功调整。');
  };

  const handleCreateNewUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserForm.name || !newUserForm.email) return;

    let assignedId = `usr_${Date.now().toString().slice(-4)}`;
    let initialPwdNote = '';
    if (isServerMode) {
      const created = await adminCreateUserServer({
        name: newUserForm.name.trim(),
        email: newUserForm.email.trim(),
        plan: newUserForm.plan,
        credits: newUserForm.credits,
        password: newUserForm.password?.trim() || undefined,
      });
      if (!created || !created.user) {
        showToast('云端创建用户失败，请检查输入或权限。');
        return;
      }
      assignedId = created.user.id;
      if (created.initialPassword) {
        initialPwdNote = ` (初始密码: ${created.initialPassword})`;
      }
    }

    const newUsr: ManagedUser = {
      id: assignedId,
      name: newUserForm.name.trim(),
      email: newUserForm.email.trim(),
      plan: newUserForm.plan,
      creditsBalance: newUserForm.credits,
      creditsTotal: newUserForm.credits,
      status: 'active',
      joinedAt: new Date().toISOString().split('T')[0],
      lastActiveAt: '刚刚创建',
      apiCallsCount: 0,
    };

    const next = [newUsr, ...users];
    setUsers(next);
    saveStoredManagedUsers(next);
    setIsAddingUser(false);
    setNewUserForm({ name: '', email: '', plan: 'pro', credits: 120, password: '' });
    showToast(`成功创建受管用户：${newUsr.name}${initialPwdNote}`);
  };

  // Subscription Operations
  const handleToggleSubscriptionCancel = (subId: string) => {
    if (isServerMode) return;
    const next = subscriptions.map((s) => {
      if (s.id === subId) {
        return {
          ...s,
          cancelAtPeriodEnd: !s.cancelAtPeriodEnd,
        };
      }
      return s;
    });
    setSubscriptions(next);
    saveStoredSubscriptions(next);
    showToast('订阅自动续费设置已更新。');
  };

  // Payment Gateway Operations
  const handleSavePaymentConfig = (e: React.FormEvent) => {
    e.preventDefault();
    saveStoredPaymentConfig(paymentConfig);
    showToast('PayPal 与 Stripe 支付网关配置已成功保存！');
  };

  // Billing Config Operations
  const handleSaveBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isSafeInteger(billingConfig.freeMonthlyCredits) || billingConfig.freeMonthlyCredits < 0) {
      showToast('免费积分必须为非负安全整数。');
      return;
    }
    if (isServerMode) {
      const ok = await adminSaveBillingConfigServer(billingConfig);
      if (!ok) {
        showToast('云端保存计费规则失败，请检查网络或会话。');
        return;
      }
    }
    saveStoredBillingConfig(billingConfig);
    showToast('商业计费规则与积分费率已保存。');
  };

  // Metrics calculation
  const activeSubs = subscriptions.filter((s) => s.status === 'active');
  const mrr = activeSubs.reduce((acc, s) => {
    if (s.billingCycle === 'monthly') return acc + s.amount;
    return acc + s.amount / 12;
  }, 0);
  const arr = mrr * 12;
  const totalInvoiced = invoices
    .filter((inv) => inv.status === 'paid')
    .reduce((acc, inv) => acc + inv.amount, 0);

  // Filtered users
  const filteredUsers = users.filter((u) => {
    const matchesSearch =
      u.email.toLowerCase().includes(userSearchQuery.toLowerCase()) ||
      u.name.toLowerCase().includes(userSearchQuery.toLowerCase()) ||
      u.id.toLowerCase().includes(userSearchQuery.toLowerCase());
    const matchesPlan = userPlanFilter === 'all' || u.plan === userPlanFilter;
    return matchesSearch && matchesPlan;
  });

  // ================= RENDER LOGIN GATE IF NOT AUTHENTICATED =================
  if (!isAuthenticated) {
    return (
      <div className="max-w-md mx-auto my-12 p-8 bg-[#030d1d] border border-cyan-500/30 rounded-3xl shadow-2xl relative overflow-hidden text-xs">
        <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-cyan-400 via-teal-300 to-blue-500" />

        <div className="text-center space-y-3 mb-6">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-tr from-cyan-400 to-blue-600 flex items-center justify-center text-slate-950 shadow-lg shadow-cyan-400/25">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-black text-white tracking-tight">管理控制台已锁定</h2>
          <p className="text-slate-400 text-xs leading-relaxed">
            受保护的管理控制区域。请输入主管理员密码以进入 AI 模型端点、用户管理、订阅与财务账目控制面板。
          </p>
        </div>

        {/* Dynamic Server / Sandbox Status on Login Gate */}
        <div
          className={`p-3 rounded-2xl text-xs flex items-start gap-2.5 mb-5 border ${
            backendStatus?.isOnline
              ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200/90'
              : 'bg-amber-500/10 border-amber-500/25 text-amber-200/90'
          }`}
        >
          <ShieldAlert
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              backendStatus?.isOnline ? 'text-emerald-400' : 'text-amber-400'
            }`}
          />
          <div className="space-y-0.5">
            <span
              className={`font-bold ${
                backendStatus?.isOnline ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {backendStatus?.isOnline
                ? '云端持久化账本已就绪 (Cloud Connected)'
                : '本地演示沙箱环境 (Demo Sandbox)'}
            </span>
            <p
              className={`text-[11px] leading-relaxed ${
                backendStatus?.isOnline ? 'text-emerald-200/80' : 'text-amber-200/75'
              }`}
            >
              {backendStatus?.isOnline
                ? '当前控制台已成功连通云端持久化数据库。输入管理员密码解锁后，将直接同步服务端账本与真实用户。'
                : '当前处于单机离线演示界面，密码验证与账目仅保存在浏览器本地，未与生产服务端同步。'}
            </p>
          </div>
        </div>

        <form onSubmit={handleAdminLogin} className="space-y-4">
          <div>
            <label className="block text-slate-300 text-xs font-semibold mb-1.5 flex items-center justify-between">
              <span>管理员账号</span>
              <span className="text-[10px] text-cyan-400 font-mono">使用已配置的账号</span>
            </label>
            <div className="relative">
              <input
                type="text"
                autoFocus
                required
                value={loginUsernameInput}
                onChange={(e) => setLoginUsernameInput(e.target.value)}
                placeholder="请输入管理员账号..."
                className="w-full px-3.5 py-2.5 bg-slate-900 border border-slate-700/80 rounded-xl text-white font-mono text-sm focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-300 text-xs font-semibold mb-1.5 flex items-center justify-between">
              <span>管理员主密码</span>
              <span className="text-[10px] text-cyan-400 font-mono">使用已配置的密码</span>
            </label>
            <div className="relative">
              <input
                type={showLoginPassword ? 'text' : 'password'}
                required
                value={loginPasswordInput}
                onChange={(e) => setLoginPasswordInput(e.target.value)}
                placeholder="请输入管理员密码..."
                className="w-full pl-3.5 pr-10 py-2.5 bg-slate-900 border border-slate-700/80 rounded-xl text-white font-mono text-sm focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowLoginPassword(!showLoginPassword)}
                className="absolute right-3 top-3 text-slate-400 hover:text-white cursor-pointer"
              >
                {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {loginErrorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{loginErrorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            className="shimmer-btn w-full py-3 bg-gradient-to-r from-cyan-400 via-teal-300 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-black text-xs rounded-xl shadow-lg shadow-cyan-400/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-95"
          >
            <Unlock className="w-4 h-4" />
            <span>解锁管理控制台</span>
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-800/80 text-center text-[11px] text-slate-500">
          <span>请使用已配置的管理员凭证。公网管理后台需要服务端验证。</span>
        </div>
      </div>
    );
  }

  // ================= RENDER AUTHENTICATED ADMIN CONSOLE =================
  return (
    <div className="space-y-6">
      {/* Sandbox Demo / Live Server Warning Banner */}
      <div
        className={`${
          isServerMode
            ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200/90'
            : backendStatus?.isOnline
            ? 'bg-blue-950/40 border-blue-500/40 text-blue-200/90'
            : 'bg-amber-950/30 border-amber-500/30 text-amber-200/90'
        } border text-xs px-4 py-3 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg`}
      >
        <div className="flex items-start sm:items-center gap-2.5">
          <ShieldAlert
            className={`w-4 h-4 shrink-0 mt-0.5 sm:mt-0 ${
              isServerMode
                ? 'text-emerald-400'
                : backendStatus?.isOnline
                ? 'text-cyan-400'
                : 'text-amber-400'
            }`}
          />
          <div className="leading-relaxed">
            {isServerMode ? (
              <>
                <strong className="text-emerald-300">服务端持久化管理后台：</strong>
                当前后台已成功连接云端商业持久化服务，管理员鉴权与用户列表、订阅账目由服务端数据库统一同步与落盘。
              </>
            ) : backendStatus?.isOnline ? (
              <>
                <strong className="text-cyan-300">检测到服务端已就绪：</strong>
                当前浏览器处于之前的离线缓存会话。点击右侧按钮退出并重新输入管理员密码，即可直接连通服务端数据库真实账本。
              </>
            ) : (
              <>
                <strong className="text-amber-300">本地演示沙箱声明：</strong>
                当前后台处于单机离线演示模式（本地开发可运行 <code className="text-amber-200 font-mono">npm run server</code> 启动后端），管理员身份与账目仅保存在浏览器本地，未接入服务端持久化账本。
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
          {!isServerMode && backendStatus?.isOnline && (
            <button
              type="button"
              onClick={handleAdminLogout}
              className="px-3 py-1 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-bold rounded-lg text-xs cursor-pointer shadow-sm shadow-cyan-400/25 transition-all"
            >
              一键重新登录同步云端 →
            </button>
          )}

          <span
            className={`text-[10px] border font-mono px-2.5 py-1 rounded-full shrink-0 font-bold tracking-wider ${
              isServerMode
                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                : backendStatus?.isOnline
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
            }`}
          >
            {isServerMode
              ? 'LIVE SERVER LEDGER'
              : backendStatus?.isOnline
              ? 'SERVER READY'
              : 'LOCAL DEMO SANDBOX'}
          </span>
        </div>
      </div>

      {isServerMode && <section className="rounded-2xl border border-cyan-500/30 bg-slate-900/60 p-4">
        <button type="button" disabled={riskLoading} className="rounded-lg border border-cyan-400/40 px-4 py-2 text-sm text-cyan-200 disabled:opacity-50" onClick={async () => {
          const token = sessionStorage.getItem('panorama_admin_server_token');
          setRiskLoading(true); setRiskReport('');
          try {
            const response = await fetch('/api/admin/risk', { headers: { Authorization: `Bearer ${token || ''}` }, signal: AbortSignal.timeout(15000) });
            const data = await response.json();
            if (sessionStorage.getItem('panorama_admin_server_token') !== token) return;
            if (!response.ok) throw new Error(data.error || '无法读取云端风控用量');
            const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
            const used = (key: string) => data.counters?.find((row: { key: string; used: number }) => row.key === key)?.used || 0;
            setRiskReport(`原图库 ${mb(data.works.bytes)} / ${mb(data.works.limit)} MiB；分享 ${mb(data.shares.bytes)} / ${mb(data.shares.limit)} MiB。今日模型调用额度 ${used('generation-all')} / ${data.limits.totalDailyCredits} 积分，其中免费 ${used('generation-free')} / ${data.limits.freeDailyCredits}。当前并发 ${data.leases.count} / ${data.limits.concurrent}。生成${data.limits.enabled ? '开启' : '暂停'}，免费试用${data.limits.trialEnabled ? '开启' : '暂停'}。`);
          } catch (error) { if (sessionStorage.getItem('panorama_admin_server_token') === token) setRiskReport(error instanceof Error ? error.message : '读取失败，请重试'); }
          finally { setRiskLoading(false); }
        }}>{riskLoading ? '正在读取…' : '查看 / 刷新风控用量'}</button>
        {riskReport && <p role="status" className="mt-3 text-sm text-slate-200">{riskReport}</p>}
        <p className="mt-2 text-xs text-slate-400">每日额度按 UTC 重置（北京时间 08:00）；失败与退款调用也计入风控额度。容量按存储占用计算，原图包含 Base64 开销。</p>
      </section>}

      {/* Header & Sub Section Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-6 rounded-2xl shadow-xl">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-gradient-to-tr from-cyan-400 to-blue-600 rounded-lg text-slate-950 shadow-md shadow-cyan-500/20">
              <Server className="w-4 h-4" />
            </span>
            <h2 className="text-xl font-bold text-white">系统运营与管理控制中心</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            当前测试会话用户：{' '}
            <strong className="text-cyan-300">
              {currentSessionUser.name} ({currentSessionUser.email}) · 积分余额：{currentSessionUser.creditsBalance}
            </strong>
          </p>
        </div>

        {/* Sub Navigation & Lock Button */}
        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-1.5 bg-slate-950 p-1 border border-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveSubSection('models')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'models'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              <span>AI 模型路由</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubSection('users')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'users'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>用户管理</span>
            </button>

            <button
              type="button"
              onClick={handleOpenActivitySection}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'activity'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>作品与行为</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubSection('subscriptions')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'subscriptions'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>订阅财务</span>
            </button>

            <button
              type="button"
              onClick={handleOpenPaymentsSection}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'payments'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Key className="w-3.5 h-3.5" />
              <span>支付网关</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubSection('billing')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'billing'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>定价规则</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubSection('growth')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'growth'
                  ? 'bg-gradient-to-r from-emerald-400 to-cyan-500 text-slate-950 shadow-md shadow-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Gift className="w-3.5 h-3.5" />
              <span>裂变增长</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubSection('homepage')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'homepage'
                  ? 'bg-gradient-to-r from-cyan-400 to-teal-500 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>首页全景</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubSection('security')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeSubSection === 'security'
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>安全密码</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleAdminLogout}
            title="锁定控制台并退出"
            className="p-2 bg-slate-900 hover:bg-rose-500/20 border border-slate-800 hover:border-rose-500/40 text-slate-400 hover:text-rose-400 rounded-xl transition-all cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Toast Notification */}
      {saveSuccessMsg && (
        <div className="px-4 py-2.5 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs flex items-center gap-2 animate-fade-in">
          <Check className="w-4 h-4" />
          <span>{saveSuccessMsg}</span>
        </div>
      )}

      {/* ================= SECTION 1: Model Management ================= */}
      {activeSubSection === 'models' && (
        <div className="space-y-6">
          {/* Routing & Failover Strategy Configuration Card */}
          <form
            onSubmit={handleSaveRoutingStrategy}
            className="p-6 bg-slate-900/80 border border-cyan-500/30 rounded-2xl shadow-xl space-y-5 text-xs relative overflow-hidden"
          >
            <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-cyan-400 via-teal-300 to-purple-500" />
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-white text-sm flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-cyan-400" />
                  <span>模型调度与故障容灾策略 (Model Dispatch &amp; Failover Policy)</span>
                </h3>
                <p className="text-slate-400 text-[11px] mt-0.5">
                  灵活配置主次模型。支持主模型额度耗尽（429 / 配额超限）或报错时零中断自动切换次模型，亦可配置单模型锁定或多模型循环轮询。
                </p>
              </div>

              <button
                type="submit"
                className="px-4 py-2 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow-md shadow-cyan-400/20 active:scale-95 transition-all self-start sm:self-auto"
              >
                <Save className="w-3.5 h-3.5" />
                <span>保存调度策略</span>
              </button>
            </div>

            {/* Mode Selector */}
            <div className="space-y-2">
              <label className="block text-slate-300 font-semibold">
                调度执行模式 (Dispatch Mode)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* 1. Failover Mode (Recommended) */}
                <button
                  type="button"
                  onClick={() => setRoutingConfig({ ...routingConfig, mode: 'failover' })}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    routingConfig.mode === 'failover'
                      ? 'bg-cyan-950/60 border-cyan-400 text-white shadow-lg shadow-cyan-500/15'
                      : 'bg-slate-950/80 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-bold text-xs flex items-center gap-1.5 text-cyan-300">
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>主备自动容灾 (Failover)</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-400/20 text-cyan-200 font-bold">
                      推荐
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    优先调用主模型。若遇配额耗尽 (429) 或故障，自动无感知切换至次模型。
                  </p>
                </button>

                {/* 2. Single Model Only */}
                <button
                  type="button"
                  onClick={() => setRoutingConfig({ ...routingConfig, mode: 'single' })}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    routingConfig.mode === 'single'
                      ? 'bg-cyan-950/60 border-cyan-400 text-white shadow-lg shadow-cyan-500/15'
                      : 'bg-slate-950/80 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-bold text-xs flex items-center gap-1.5 text-slate-200">
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      <span>单模型锁定 (Single)</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 font-bold">
                      单模锁定
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    严格仅调用选定主模型，不启用任何次模型或轮询备灾。
                  </p>
                </button>

                {/* 3. Round-Robin Rotation */}
                <button
                  type="button"
                  onClick={() => setRoutingConfig({ ...routingConfig, mode: 'round-robin' })}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    routingConfig.mode === 'round-robin'
                      ? 'bg-cyan-950/60 border-cyan-400 text-white shadow-lg shadow-cyan-500/15'
                      : 'bg-slate-950/80 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-bold text-xs flex items-center gap-1.5 text-purple-300">
                      <Shuffle className="w-3.5 h-3.5" />
                      <span>循环轮询 (Round-Robin)</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-purple-400/20 text-purple-200 font-bold">
                      循环轮询
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    在所有已启用的模型之间循环轮流分发生成任务，均衡各端点额度。
                  </p>
                </button>
              </div>
            </div>

            {/* Manual Primary & Secondary Endpoint Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2 border-t border-slate-800">
              <div>
                <label className="block text-slate-300 font-semibold mb-1 flex items-center justify-between">
                  <span>★ 主模型 (Primary Model)</span>
                  <span className="text-[10px] text-cyan-400">第一顺位调用</span>
                </label>
                <select
                  value={routingConfig.primaryEndpointId}
                  onChange={async (e) => {
                    const id = e.target.value;
                    const nextRouting: ModelRoutingConfig = { ...routingConfig, primaryEndpointId: id };
                    const next = endpoints.map((ep) => ({ ...ep, isDefault: ep.id === id }));
                    await saveModelConfiguration(next, nextRouting);
                  }}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none cursor-pointer"
                >
                  {endpoints.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.name} ({ep.model}) {!ep.isEnabled ? '[已停用]' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1 flex items-center justify-between">
                  <span>⚡ 次模型 (Secondary Fallback)</span>
                  <span className="text-[10px] text-purple-400">主模型耗尽时切换</span>
                </label>
                <select
                  disabled={routingConfig.mode === 'single'}
                  value={routingConfig.secondaryEndpointId}
                  onChange={(e) => setRoutingConfig({ ...routingConfig, secondaryEndpointId: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none cursor-pointer disabled:opacity-40"
                >
                  {endpoints.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.name} ({ep.model}) {!ep.isEnabled ? '[已停用]' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1 flex items-center justify-between">
                  <span>🛡️ 第三备用模型 (Tertiary Fallback)</span>
                  <span className="text-[10px] text-emerald-400">深层安全兜底</span>
                </label>
                <select
                  disabled={routingConfig.mode === 'single'}
                  value={routingConfig.tertiaryEndpointId || ''}
                  onChange={(e) => setRoutingConfig({ ...routingConfig, tertiaryEndpointId: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none cursor-pointer disabled:opacity-40"
                >
                  <option value="">-- 无 (不设置第三备用) --</option>
                  {endpoints.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.name} ({ep.model}) {!ep.isEnabled ? '[已停用]' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </form>

          {/* Header & Add Button */}
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <span>已配置的模型端点列表 ({endpoints.length})</span>
            </h3>
            <button
              type="button"
              onClick={() => {
                setIsAddingEndpoint(true);
                setEditingEndpoint({
                  id: `model_${Date.now()}`,
                  name: '新建自定义端点',
                  provider: 'gemini',
                  baseUrl: 'http://localhost:8317',
                  apiKey: '',
                  model: 'gemini-3.1-flash-image',
                  isEnabled: true,
                  priority: endpoints.length + 1,
                  maxResolution: '4K',
                  isDefault: false,
                });
              }}
              className="px-3 py-1.5 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm shadow-cyan-500/25 transition-all"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>添加模型端点</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const preset = DEFAULT_MODEL_ENDPOINTS.find((ep) => ep.id === 'gemini-official');
                if (!preset || endpoints.some((ep) => ep.id === preset.id)) {
                  showToast('The official Gemini endpoint already exists. Edit it instead.');
                  return;
                }
                setIsAddingEndpoint(true);
                setEditingEndpoint({ ...preset, priority: endpoints.length + 1 });
              }}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-cyan-500/40 text-cyan-300 rounded-lg text-xs font-semibold cursor-pointer"
            >
              Add Google Gemini official endpoint
            </button>
          </div>

          <div className="p-3 bg-blue-950/30 border border-blue-500/20 rounded-xl text-[11px] text-blue-200/90 flex items-start gap-2">
            <HelpCircle className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <span>
              <strong>公网部署注意：</strong>
              预设的 <code className="text-cyan-300">http://localhost:8317</code> 为本机代理端口。若将本页面部署到公网或 GitHub Pages 供外部访问，访客浏览器无法连接访客自身本机的 8317 端口。公网部署时建议配置公网可访问的反向代理 URL，或配置 Google 官方直连端点 (<code className="text-cyan-300">https://generativelanguage.googleapis.com</code>) 并输入 API Key。
            </span>
          </div>

          {/* Model Endpoints Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {endpoints.map((ep) => {
              const pingResult = endpointPingResults[ep.id];
              const isPinging = testingEndpointId === ep.id;
              const isPrimary = routingConfig.primaryEndpointId === ep.id;
              const isSecondary = routingConfig.secondaryEndpointId === ep.id;
              const isTertiary = routingConfig.tertiaryEndpointId === ep.id;

              return (
                <div
                  key={ep.id}
                  className={`p-5 rounded-2xl border transition-all flex flex-col justify-between ${
                    isPrimary
                      ? 'bg-slate-900/90 border-cyan-400/60 shadow-lg shadow-cyan-500/15 ring-1 ring-cyan-400/30'
                      : isSecondary
                      ? 'bg-slate-900/80 border-purple-500/40 shadow-md shadow-purple-500/10'
                      : ep.isEnabled
                      ? 'bg-slate-900/60 border-slate-800'
                      : 'bg-slate-950/40 border-slate-900 opacity-60'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-3 mb-3">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-white text-sm">{ep.name}</span>
                          {isPrimary && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-400/20 text-cyan-300 border border-cyan-400/40 font-mono font-bold">
                              ★ 主模型 (Primary)
                            </span>
                          )}
                          {isSecondary && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-400/20 text-purple-300 border border-purple-400/40 font-mono font-bold">
                              ⚡ 次模型 (Secondary)
                            </span>
                          )}
                          {isTertiary && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-300 border border-emerald-400/40 font-mono font-bold">
                              🛡️ 备用模型 3
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-mono text-cyan-400 mt-0.5">{ep.model}</p>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title={ep.isEnabled ? '点击停用端点' : '点击启用端点'}
                          onClick={() => handleToggleEndpointEnabled(ep.id)}
                          className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
                            ep.isEnabled
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20'
                              : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="编辑端点配置"
                          onClick={() => {
                            setIsAddingEndpoint(false);
                            setEditingEndpoint(ep);
                          }}
                          className="p-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 rounded-lg cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="删除端点"
                          disabled={endpoints.length <= 1}
                          onClick={() => handleDeleteEndpoint(ep.id)}
                          className="p-1.5 bg-slate-800 hover:bg-red-500/20 border border-slate-700 hover:border-red-500/40 text-slate-300 hover:text-red-400 rounded-lg cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs text-slate-400 bg-slate-950/80 p-3 rounded-xl border border-slate-800/80 font-mono">
                      <div className="flex justify-between">
                        <span className="text-slate-500">协议类型:</span>
                        <span className="text-slate-300 uppercase">{ep.provider}</span>
                      </div>
                      <div className="flex justify-between truncate">
                        <span className="text-slate-500">接口地址:</span>
                        <span className="text-slate-300 truncate max-w-[200px]">{ep.baseUrl}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">最高画质:</span>
                        <span className="text-cyan-400">{ep.maxResolution}</span>
                      </div>
                    </div>

                    {/* Ping Test Result Box */}
                    {pingResult && (
                      <div
                        className={`mt-2.5 p-2.5 rounded-xl border text-[11px] font-mono flex items-start gap-2 ${
                          pingResult.success
                            ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                            : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
                        }`}
                      >
                        {pingResult.success ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                        )}
                        <div className="flex-1 truncate">
                          <span className="font-bold">
                            {pingResult.success ? `连接正常 (${pingResult.latency}ms)` : '连接失败'}
                          </span>
                          <p className="text-[10px] opacity-80 truncate">{pingResult.message}</p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between mt-4 pt-3 border-t border-slate-800/80 text-xs gap-2">
                    <button
                      type="button"
                      disabled={isPinging}
                      onClick={() => handleTestEndpointPing(ep)}
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-cyan-300 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Wifi className={`w-3.5 h-3.5 ${isPinging ? 'animate-spin' : ''}`} />
                      <span>{isPinging ? 'Testing...' : 'Test connection'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isPinging}
                      onClick={() => handleTestEndpointGeneration(ep)}
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Wifi className={`w-3.5 h-3.5 ${isPinging ? 'animate-spin' : ''}`} />
                      <span>{isPinging ? 'Generating...' : 'Test generation'}</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      {!isPrimary && ep.isEnabled && (
                        <button
                          type="button"
                          onClick={() => handleSetAsPrimaryEndpoint(ep.id)}
                          className="px-2 py-0.5 bg-cyan-950 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-300 rounded-lg text-[10.5px] font-semibold cursor-pointer"
                        >
                          设为主模型
                        </button>
                      )}
                      {!isSecondary && ep.isEnabled && (
                        <button
                          type="button"
                          onClick={() => handleSetAsSecondaryEndpoint(ep.id)}
                          className="px-2 py-0.5 bg-purple-950 hover:bg-purple-900 border border-purple-500/40 text-purple-300 rounded-lg text-[10.5px] font-semibold cursor-pointer"
                        >
                          设为次模型
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Model Edit / Add Modal */}
          {editingEndpoint && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
              <form
                onSubmit={handleSaveEndpointForm}
                className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <h4 className="font-semibold text-white text-sm">
                    {isAddingEndpoint ? '添加 AI 模型端点' : `编辑端点配置: ${editingEndpoint.name}`}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setEditingEndpoint(null)}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 mb-1">显示名称</label>
                    <input
                      type="text"
                      required
                      value={editingEndpoint.name}
                      onChange={(e) => setEditingEndpoint({ ...editingEndpoint, name: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-300 mb-1">协议类型</label>
                    <select
                      value={editingEndpoint.provider}
                      onChange={(e) =>
                        setEditingEndpoint({
                          ...editingEndpoint,
                          provider: e.target.value as ModelEndpointConfig['provider'],
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200"
                    >
                      <option value="gemini">Google Gemini / 8317 本地代理协议 (已实装)</option>
                      <option value="openai">OpenAI 兼容协议 (/v1/images/generations) (已实装)</option>
                      <option value="fal">Fal.ai Serverless (已实装)</option>
                      <option value="replicate" disabled>Replicate 图像生成接口 (暂未实装 · 需接入专用 SDK)</option>
                      <option value="custom">自建服务器 / 自定义反向代理</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-300 mb-1">接口地址 (Base URL)</label>
                  <input
                    type="text"
                    required
                    value={editingEndpoint.baseUrl}
                    onChange={(e) => setEditingEndpoint({ ...editingEndpoint, baseUrl: e.target.value })}
                    placeholder="http://localhost:8317、https://generativelanguage.googleapis.com 或 https://fal.run"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    提示：若部署至公网环境供外部访客使用，请配置公网反向代理或 Google 官方端点，避免访客连接失败。
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 mb-1">模型标识 (Model ID)</label>
                    <input
                      type="text"
                      required
                      value={editingEndpoint.model}
                      onChange={(e) => setEditingEndpoint({ ...editingEndpoint, model: e.target.value })}
                      placeholder="gemini-3.1-flash-image"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-300 mb-1">最高支持分辨率</label>
                    <select
                      value={editingEndpoint.maxResolution}
                      onChange={(e) =>
                        setEditingEndpoint({ ...editingEndpoint, maxResolution: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200"
                    >
                      <option value="1K">1K (1024x512)</option>
                      <option value="2K">2K (2048x1024)</option>
                      <option value="4K">4K (4096x2048)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-300 mb-1">API Key 密钥 (本地 8317 代理可留空)</label>
                  <input
                    type="password"
                    value={editingEndpoint.apiKey}
                    onChange={(e) => setEditingEndpoint({ ...editingEndpoint, apiKey: e.target.value })}
                    placeholder="AIzaSy... 或 sk-..."
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                  />
                  {(editingEndpoint.baseUrl.includes('generativelanguage.googleapis.com') || editingEndpoint.baseUrl.includes('fal.run')) && (
                    <p className="text-[11px] text-emerald-300/90 mt-1">
                      Official endpoint: the API Key is only used for “Test generation”. Saved keys are hidden from the admin UI; leaving this blank preserves the server-side key.
                    </p>
                  )}
                </div>

                {(editingEndpoint.baseUrl.includes('generativelanguage.googleapis.com') || editingEndpoint.baseUrl.includes('fal.run')) && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={testingEndpointId === editingEndpoint.id}
                      onClick={() => handleTestEndpointGeneration(editingEndpoint)}
                      className="px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {testingEndpointId === editingEndpoint.id ? 'Generating...' : 'Test generation with this key'}
                    </button>
                    {endpointPingResults[editingEndpoint.id] && (
                      <span className="ml-2 text-[11px] text-slate-300 self-center">
                        {endpointPingResults[editingEndpoint.id].message}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setEditingEndpoint(null)}
                    className="px-3 py-1.5 bg-slate-800 text-slate-300 rounded-lg cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-bold rounded-lg flex items-center gap-1 shadow-md shadow-cyan-500/20 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>保存端点配置</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ================= SECTION 2: User Management ================= */}
      {activeSubSection === 'users' && (
        <div className="space-y-4">
          {/* Top Search & Action Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-900/60 p-4 border border-slate-800 rounded-2xl">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="按邮箱、姓名或用户 ID 搜索..."
                value={userSearchQuery}
                onChange={(e) => setUserSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
              <div className="flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-slate-400" />
                {(['all', 'free', 'pro', 'enterprise'] as const).map((plan) => (
                  <button
                    key={plan}
                    type="button"
                    onClick={() => setUserPlanFilter(plan)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      userPlanFilter === plan
                        ? 'bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-sm shadow-cyan-500/30'
                        : 'bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800'
                    }`}
                  >
                    {plan === 'all' ? '全部套餐' : plan === 'free' ? '免费体验' : plan === 'pro' ? '专业版' : '企业版'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setIsAddingUser(true)}
                className="px-3 py-1.5 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 rounded-xl font-bold flex items-center gap-1 text-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新增用户</span>
              </button>
            </div>
          </div>

          {/* Users Table */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950/80 text-[11px] text-slate-400 uppercase tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="px-5 py-3">用户与邮箱</th>
                    <th className="px-5 py-3">会员套餐</th>
                    <th className="px-5 py-3">积分余额</th>
                    <th className="px-5 py-3">调用次数</th>
                    <th className="px-5 py-3">预估消耗 ($)</th>
                    <th className="px-5 py-3">账号状态</th>
                    <th className="px-5 py-3 text-right">管理操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredUsers.map((u) => {
                    const isCurrent = u.id === currentSessionUser.id;

                    return (
                      <tr key={u.id} className={`hover:bg-slate-800/30 transition-colors ${isCurrent ? 'bg-cyan-950/20' : ''}`}>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-white">{u.name}</span>
                            {isCurrent && (
                              <span className="px-2 py-0.2 rounded-full bg-cyan-400/20 text-cyan-300 border border-cyan-400/40 text-[9px] font-bold">
                                当前测试会话
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">{u.email}</div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {typeof u.worksCount === 'number' && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800/80 text-cyan-300 text-[10px] font-mono">
                                作品 {u.worksCount}
                              </span>
                            )}
                            {typeof u.sharesCount === 'number' && u.sharesCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800/80 text-indigo-300 text-[10px] font-mono">
                                分享 {u.sharesCount}
                              </span>
                            )}
                            {typeof u.emailVerified === 'boolean' && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] ${
                                  u.emailVerified
                                    ? 'bg-emerald-500/10 text-emerald-300'
                                    : 'bg-amber-500/10 text-amber-300'
                                }`}
                              >
                                {u.emailVerified ? '已验证' : '未验证'}
                              </span>
                            )}
                            {(u.utmSource || u.firstLanding) && (
                              <span
                                title={u.firstLanding || ''}
                                className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-400 text-[10px] font-mono max-w-[160px] truncate"
                              >
                                {u.utmSource ? `utm:${u.utmSource}` : u.firstLanding}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-5 py-3.5">
                          <span
                            className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold uppercase ${
                              u.plan === 'enterprise'
                                ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                                : u.plan === 'pro'
                                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {u.plan}
                          </span>
                        </td>

                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-white">{u.creditsBalance}</span>
                            <span className="text-slate-500">/ {u.creditsTotal}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingUserCredits({ id: u.id, amount: u.creditsBalance })
                              }
                              className="text-[11px] text-cyan-400 hover:text-cyan-300 font-medium ml-1 cursor-pointer"
                            >
                              调整
                            </button>
                          </div>
                        </td>

                        <td className="px-5 py-3.5 font-mono text-slate-300">{u.apiCallsCount} 次</td>

                        <td className="px-5 py-3.5 font-mono text-amber-300">
                          ${Number(u.actualCostUsd || 0).toFixed(3)}
                        </td>

                        <td className="px-5 py-3.5">
                          <span
                            className={`inline-flex items-center gap-1.5 text-[11px] ${
                              u.status === 'active'
                                ? 'text-emerald-400'
                                : u.status === 'suspended'
                                ? 'text-red-400'
                                : 'text-slate-500'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                u.status === 'active' ? 'bg-emerald-400' : 'bg-red-400'
                              }`}
                            />
                            {u.status === 'active' ? '正常活跃' : '已封禁挂起'}
                          </span>
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenUserDetail(u.id)}
                              className="px-2.5 py-1 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-indigo-300 rounded-lg text-[11px] font-semibold cursor-pointer"
                            >
                              行为/作品
                            </button>
                            {!isCurrent && (
                              <button
                                type="button"
                                onClick={() => handleSwitchActiveSessionUser(u)}
                                className="px-2.5 py-1 bg-cyan-950 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-300 rounded-lg text-[11px] font-bold cursor-pointer"
                              >
                                设为会话用户
                              </button>
                            )}

                            {u.status === 'active' ? (
                              <button
                                type="button"
                                onClick={() => handleUpdateUserStatus(u.id, 'suspended')}
                                className="px-2 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-lg text-[11px] cursor-pointer"
                              >
                                封禁账号
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleUpdateUserStatus(u.id, 'active')}
                                className="px-2 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 rounded-lg text-[11px] cursor-pointer"
                              >
                                解除封禁
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Create User Modal */}
          {isAddingUser && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
              <form
                onSubmit={handleCreateNewUser}
                className="bg-slate-900 border border-slate-700 rounded-2xl max-w-sm w-full p-5 space-y-4 text-xs"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <h4 className="font-semibold text-white text-sm">添加受管用户</h4>
                  <button type="button" onClick={() => setIsAddingUser(false)} className="text-slate-400 hover:text-white">
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div>
                  <label className="block text-slate-300 mb-1">用户姓名</label>
                  <input
                    type="text"
                    required
                    value={newUserForm.name}
                    onChange={(e) => setNewUserForm({ ...newUserForm, name: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 mb-1">电子邮箱</label>
                  <input
                    type="email"
                    required
                    value={newUserForm.email}
                    onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-white font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 mb-1">会员等级</label>
                    <select
                      value={newUserForm.plan}
                      onChange={(e) => setNewUserForm({ ...newUserForm, plan: e.target.value as UserPlanTier })}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-white"
                    >
                      <option value="free">Free 免费体验版</option>
                      <option value="pro">Pro 专业创作者</option>
                      <option value="enterprise">Enterprise 商业旗舰</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-300 mb-1">初始积分</label>
                    <input
                      type="number"
                      min={0}
                      value={newUserForm.credits}
                      onChange={(e) => setNewUserForm({ ...newUserForm, credits: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-white font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-slate-300 mb-1 flex items-center justify-between">
                    <span>初始登录密码</span>
                    <span className="text-[10px] text-cyan-400 font-mono">留空自动生成独立随机密码</span>
                  </label>
                  <input
                    type="password"
                    value={newUserForm.password || ''}
                    onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                    placeholder="输入密码或留空自动生成..."
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                  <button type="button" onClick={() => setIsAddingUser(false)} className="px-3 py-1.5 bg-slate-800 text-slate-300 rounded-lg">
                    取消
                  </button>
                  <button type="submit" className="px-4 py-1.5 bg-cyan-400 text-slate-950 font-bold rounded-lg">
                    创建用户
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Adjust User Credits Modal */}
          {editingUserCredits && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
              <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-sm w-full p-5 space-y-4 text-xs">
                <h4 className="font-semibold text-white text-sm">调整用户全景图积分</h4>
                <p className="text-slate-400 text-xs">快速增发或扣减 360° 全景图生成所需积分：</p>
                <div className="grid grid-cols-3 gap-2">
                  {[+100, +500, +1000, -100, -500].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => handleAdjustCredits(editingUserCredits.id, amt)}
                      className="py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-200 font-mono font-medium cursor-pointer"
                    >
                      {amt > 0 ? `+${amt}` : amt}
                    </button>
                  ))}
                </div>
                <div className="flex justify-end pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setEditingUserCredits(null)}
                    className="px-3 py-1 bg-slate-800 text-slate-300 rounded-lg cursor-pointer"
                  >
                    取消
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= SECTION 2.5: Global Works & Activity Inspector ================= */}
      {activeSubSection === 'activity' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">全站作品与用户行为巡检</h3>
              <p className="text-xs text-slate-400">
                实时查看注册用户的生成提示词、缩略图/原图、公开分享与质检退款状态。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={activityQuery}
                  onChange={(e) => setActivityQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') loadActivityOverview(activityQuery, 0);
                  }}
                  placeholder="按邮箱 / 姓名 / Prompt / 模型筛选..."
                  className="pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-slate-200 w-64"
                />
              </div>
              <button
                type="button"
                onClick={() => loadActivityOverview(activityQuery, 0)}
                className="px-3 py-1.5 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 rounded-xl text-xs font-semibold cursor-pointer"
              >
                {activityLoading ? '加载中...' : '刷新 / 搜索'}
              </button>
              {isServerMode && (() => {
                const missingCount = (activityOverview?.works || []).filter((w) => w.ready === 1 && !w.deleted_at && !w.thumbnail).length;
                return (
                  <button
                    type="button"
                    disabled={!backfillStatus?.running && missingCount === 0}
                    onClick={() => void handleBackfillMissingThumbnails()}
                    className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {backfillStatus?.running
                      ? `补齐中 ${backfillStatus.done}/${backfillStatus.total} · 停止`
                      : `补齐本页缩略图 (${missingCount})`}
                  </button>
                );
              })()}
            </div>
          </div>

          {isServerMode && activityOverview?.storage && (() => {
            const st = activityOverview.storage;
            const usedMb = (st.usedBytes / 1048576).toFixed(1);
            const limitMb = (st.limitBytes / 1048576).toFixed(0);
            const sharesMb = (st.sharesUsedBytes / 1048576).toFixed(1);
            const sharesLimitMb = (st.sharesLimitBytes / 1048576).toFixed(0);
            const isDanger = st.usagePct >= 90;
            const isWarn = st.usagePct >= 75 && st.usagePct < 90;
            const barClass = isDanger
              ? 'bg-red-500'
              : isWarn
              ? 'bg-amber-400'
              : 'bg-cyan-400';
            const borderClass = isDanger
              ? 'border-red-500/50 bg-red-950/20'
              : isWarn
              ? 'border-amber-500/40 bg-amber-950/15'
              : 'border-slate-800 bg-slate-900/60';
            const reclaimMb = ((st.unreadyBytes + st.tombstoneBytes + st.reclaimableFree30dBytes) / 1048576).toFixed(1);
            return (
              <div className={`p-4 rounded-2xl border space-y-3 ${borderClass}`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <span>云端作品库容量水位</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[10px] uppercase">
                        {st.backend}
                      </span>
                      {isDanger && (
                        <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 text-[10px]">
                          高水位告警 · 自动淘汰已启用
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      作品库：<span className="text-slate-200 font-mono">{usedMb} / {limitMb} MiB ({st.usagePct}%)</span>
                      {' · '}分享库：<span className="text-slate-200 font-mono">{sharesMb} / {sharesLimitMb} MiB ({st.sharesUsagePct}%)</span>
                      {' · '}可回收（僵尸 {st.unreadyCount} / 30天免费旧图 {st.reclaimableFree30dCount}）：
                      <span className="text-amber-300 font-mono">{reclaimMb} MiB</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={cleaningStorage}
                    onClick={() => void handleCleanupStorage()}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {cleaningStorage ? '清理中...' : '一键清理过期/僵尸空间'}
                  </button>
                </div>
                <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${barClass}`}
                    style={{ width: `${Math.min(100, Math.max(1, st.usagePct))}%` }}
                  />
                </div>
                {st.topOwners && st.topOwners.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span>占用 Top：</span>
                    {st.topOwners.map((o) => (
                      <button
                        key={o.owner_id}
                        type="button"
                        onClick={() => handleOpenUserDetail(o.owner_id)}
                        className="px-2 py-0.5 rounded-lg bg-slate-950/70 border border-slate-800 hover:border-cyan-500/50 text-slate-300 font-mono cursor-pointer"
                      >
                        {o.user_email || o.owner_id} ({o.cnt}张 · {(o.bytes / 1048576).toFixed(1)}M)
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          <div className="flex items-center gap-2">
            {(
              [
                ['works', `生成作品 (${activityOverview?.totalWorks ?? 0})`],
                ['shares', `分享链接 (${activityOverview?.shares?.length ?? 0})`],
                ['reviews', `质检与退款 (${activityOverview?.reviews?.length ?? 0})`],
              ] as const
            ).map(([viewKey, label]) => (
              <button
                key={viewKey}
                type="button"
                onClick={() => setActivityView(viewKey)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                  activityView === viewKey
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {!isServerMode ? (
            <div className="p-6 bg-slate-900/60 border border-slate-800 rounded-2xl text-xs text-slate-400">
              当前处于离线演示模式，仅线上云端模式支持读取用户作品与行为记录。
            </div>
          ) : activityLoading && !activityOverview ? (
            <div className="p-8 text-center text-xs text-slate-400">正在加载云端作品与行为记录...</div>
          ) : activityView === 'works' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {(activityOverview?.works || []).map((w) => (
                  <div
                    key={w.id}
                    className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden flex flex-col justify-between"
                  >
                    <div className="aspect-[2/1] bg-slate-950 relative overflow-hidden">
                      {w.thumbnail ? (
                        <img
                          src={w.thumbnail}
                          alt={w.prompt}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[11px] text-slate-600">
                          无缩略图 ({w.resolution})
                        </div>
                      )}
                      <div className="absolute top-2 left-2 flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded bg-slate-950/85 text-cyan-300 font-mono text-[10px]">
                          {w.resolution}
                        </span>
                        {w.deleted_at ? (
                          <span className="px-1.5 py-0.5 rounded bg-red-950/90 text-red-300 text-[10px]">
                            用户已删除
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="p-3 space-y-2 text-xs">
                      <p className="text-slate-200 line-clamp-2" title={w.prompt}>
                        {w.prompt}
                      </p>
                      <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                        <span className="truncate">{w.model}</span>
                        <span>
                          {typeof w.stored_bytes === 'number' && w.stored_bytes > 0
                            ? `${(w.stored_bytes / 1048576).toFixed(2)}M · `
                            : ''}
                          {formatAdminTimestamp(w.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                        <button
                          type="button"
                          onClick={() => handleOpenUserDetail(w.owner_id)}
                          className="text-[11px] text-cyan-300 hover:underline truncate cursor-pointer"
                        >
                          {w.user_email || w.user_name || w.owner_id}
                        </button>
                        {w.ready === 1 && !w.deleted_at && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenWorkLightbox(w)}
                              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] cursor-pointer"
                            >
                              查看原图
                            </button>
                            <button
                              type="button"
                              disabled={deletingWorkId === w.id}
                              onClick={() => void handleDeleteWork(w.id)}
                              className="px-2 py-1 rounded bg-red-950/70 hover:bg-red-900/80 border border-red-500/30 text-red-300 text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              {deletingWorkId === w.id ? '删除中' : '删除'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {activityOverview && activityOverview.totalWorks > 40 && (
                <div className="flex items-center justify-between text-xs text-slate-400 pt-2">
                  <span>
                    第 {activityOffset + 1} –{' '}
                    {Math.min(activityOffset + (activityOverview.works?.length || 0), activityOverview.totalWorks)} 条，共{' '}
                    {activityOverview.totalWorks} 条
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={activityOffset === 0 || activityLoading}
                      onClick={() => loadActivityOverview(activityQuery, Math.max(0, activityOffset - 40))}
                      className="px-3 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      上一页
                    </button>
                    <button
                      type="button"
                      disabled={activityOffset + 40 >= activityOverview.totalWorks || activityLoading}
                      onClick={() => loadActivityOverview(activityQuery, activityOffset + 40)}
                      className="px-3 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      下一页
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : activityView === 'shares' ? (
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="bg-slate-950/80 text-[11px] text-slate-400 uppercase border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3">标题 / ID</th>
                      <th className="px-4 py-3">发布用户</th>
                      <th className="px-4 py-3">公开状态</th>
                      <th className="px-4 py-3">创建时间</th>
                      <th className="px-4 py-3 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {(activityOverview?.shares || []).map((s) => (
                      <tr key={s.id} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3">
                          <div className="text-white font-medium">{s.title || '无标题分享'}</div>
                          <div className="text-[11px] text-slate-500 font-mono">{s.id}</div>
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => handleOpenUserDetail(s.owner_id)}
                            className="text-cyan-300 hover:underline font-mono cursor-pointer"
                          >
                            {s.user_email || s.owner_id}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          {s.revoked_at ? (
                            <span className="text-red-400">已撤销</span>
                          ) : s.listed ? (
                            <span className="text-emerald-400">公开 Showcase</span>
                          ) : (
                            <span className="text-slate-400">私密链接</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                          {formatAdminTimestamp(s.created_at)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {!s.revoked_at && (
                              <>
                                <a
                                  href={`/s/${s.id}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2 py-1 rounded bg-slate-800 text-cyan-300 text-[11px] inline-flex items-center gap-1"
                                >
                                  打开 <ExternalLink className="w-3 h-3" />
                                </a>
                                <button
                                  type="button"
                                  disabled={revokingShareId === s.id}
                                  onClick={() => handleRevokeShare(s.id)}
                                  className="px-2 py-1 rounded bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-[11px] cursor-pointer"
                                >
                                  {revokingShareId === s.id ? '处理中...' : '撤销'}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="bg-slate-950/80 text-[11px] text-slate-400 uppercase border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3">用户</th>
                      <th className="px-4 py-3">Prompt / 端点</th>
                      <th className="px-4 py-3">质检状态</th>
                      <th className="px-4 py-3">说明 / 退款</th>
                      <th className="px-4 py-3">时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {(activityOverview?.reviews || []).map((r) => (
                      <tr key={r.id} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => handleOpenUserDetail(r.owner_id)}
                            className="text-cyan-300 hover:underline font-mono cursor-pointer"
                          >
                            {r.user_email || r.owner_id}
                          </button>
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          <div className="text-slate-200 truncate" title={r.prompt}>{r.prompt}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {r.endpoint_id} · {r.cost} 积分
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono">
                          <span
                            className={
                              r.status === 'passed'
                                ? 'text-emerald-400'
                                : r.status === 'failed'
                                ? 'text-red-400'
                                : 'text-amber-300'
                            }
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 max-w-xs text-[11px] text-slate-400">
                          <div>{r.explanation || '—'}</div>
                          {r.refunded === 1 && <span className="text-cyan-300">已自动退还 {r.cost} 积分</span>}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                          {formatAdminTimestamp(r.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= SECTION 3: Subscriptions & ARR Metrics ================= */}
      {activeSubSection === 'subscriptions' && (
        <div className="space-y-6">
          {/* SaaS Key Financial Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900/60 border border-cyan-500/30 p-5 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-slate-400 text-xs">
                <span>月经常性收入 (MRR)</span>
                <DollarSign className="w-4 h-4 text-cyan-400" />
              </div>
              <div className="text-2xl font-black text-white font-mono">
                ${mrr.toFixed(2)} <span className="text-xs text-slate-400 font-sans">USD</span>
              </div>
              <div className="text-[11px] text-emerald-400 flex items-center gap-1">
                <span>按月与按年合同标准化折算</span>
              </div>
            </div>

            <div className="bg-slate-900/60 border border-purple-500/30 p-5 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-slate-400 text-xs">
                <span>年度合同总值 (ARR)</span>
                <TrendingUp className="w-4 h-4 text-purple-400" />
              </div>
              <div className="text-2xl font-black text-white font-mono">
                ${arr.toFixed(2)} <span className="text-xs text-slate-400 font-sans">USD</span>
              </div>
              <div className="text-[11px] text-purple-300/80">
                12 个月预期合同价值预估
              </div>
            </div>

            <div className="bg-slate-900/60 border border-emerald-500/30 p-5 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-slate-400 text-xs">
                <span>活跃订阅数</span>
                <UserCheck className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-2xl font-black text-white font-mono">{activeSubs.length}</div>
              <div className="text-[11px] text-emerald-400">100% 正常扣费履约状态</div>
            </div>

            <div className="bg-slate-900/60 border border-amber-500/30 p-5 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-slate-400 text-xs">
                <span>已结算发票总额</span>
                <Receipt className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-2xl font-black text-white font-mono">
                ${totalInvoiced.toFixed(2)}
              </div>
              <div className="text-[11px] text-amber-300/80">
                共 {invoices.length} 笔已成功支付记录
              </div>
            </div>
          </div>

          {/* Subscriptions Table */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden shadow-xl space-y-3 p-5">
            <h4 className="font-bold text-white text-sm flex items-center gap-2">
              <Radio className="w-4 h-4 text-cyan-400" />
              <span>客户订阅台账记录 (Customer Subscriptions Ledger)</span>
            </h4>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950/80 text-[11px] text-slate-400 uppercase tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">订阅 ID</th>
                    <th className="px-4 py-3">订阅用户</th>
                    <th className="px-4 py-3">套餐等级</th>
                    <th className="px-4 py-3">扣费周期</th>
                    <th className="px-4 py-3">订阅金额</th>
                    <th className="px-4 py-3">本期到期日</th>
                    <th className="px-4 py-3">自动续费</th>
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {subscriptions.map((sub) => (
                    <tr key={sub.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-mono text-cyan-400">{sub.id}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{sub.userName}</div>
                        <div className="text-[11px] text-slate-500">{sub.userEmail}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="uppercase font-mono text-[10px] px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                          {sub.plan}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{sub.billingCycle === 'yearly' ? '按年支付' : '按月支付'}</td>
                      <td className="px-4 py-3 font-mono font-bold text-white">
                        ${sub.amount} {sub.currency}
                      </td>
                      <td className="px-4 py-3 text-slate-400 font-mono text-[11px]">
                        {sub.currentPeriodEnd || '待首次到账'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-[11px] font-semibold ${
                            sub.cancelAtPeriodEnd ? 'text-amber-400' : 'text-emerald-400'
                          }`}
                        >
                          {sub.cancelAtPeriodEnd ? '周期结束即取消' : '正常生效 (自动续费)'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleToggleSubscriptionCancel(sub.id)}
                          disabled={isServerMode}
                          title={isServerMode ? '真实订阅请由账户持有人在 PayPal 结账窗口管理' : undefined}
                          className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px] font-bold cursor-pointer"
                        >
                          {isServerMode ? '由账户持有人管理' : sub.cancelAtPeriodEnd ? '恢复续费' : '取消续费'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Checkout Orders & Abandoned Carts Table (Waffo / PayPal / One-Time Packs) */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden shadow-xl space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-bold text-white text-sm flex items-center gap-2">
                <Receipt className="w-4 h-4 text-amber-400" />
                <span>结账订单与弃单台账 (Checkout Orders — Waffo / PayPal / 积分包)</span>
              </h4>
              <span className="text-[11px] font-mono text-slate-400">
                共 {checkoutOrders.length} 笔 · 未付款/弃单 {checkoutOrders.filter((o) => !['paid', 'fulfilled'].includes(o.status)).length} 笔 · 已支付 {checkoutOrders.filter((o) => ['paid', 'fulfilled'].includes(o.status)).length} 笔
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950/80 text-[11px] text-slate-400 uppercase tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">订单 / 渠道</th>
                    <th className="px-4 py-3">用户</th>
                    <th className="px-4 py-3">商品 / 积分</th>
                    <th className="px-4 py-3">金额</th>
                    <th className="px-4 py-3">状态</th>
                    <th className="px-4 py-3 text-right">发起时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {checkoutOrders.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                        暂无结账订单记录
                      </td>
                    </tr>
                  ) : (
                    checkoutOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3">
                          <div className="font-mono text-cyan-400 text-[11px] break-all">{ord.id}</div>
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                            {ord.gateway}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-white flex items-center gap-1.5">
                            <span>{ord.userName || ord.userId}</span>
                            {ord.country && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                                {ord.country}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">{ord.userEmail}</div>
                          {ord.source && (
                            <div className="text-[10px] text-slate-500 font-mono truncate max-w-[200px]" title={ord.source}>
                              入口: {ord.source}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="uppercase font-mono text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-200">
                            {ord.plan}{ord.billingCycle ? ` (${ord.billingCycle})` : ''}
                          </span>
                          {ord.credits > 0 && (
                            <span className="ml-2 text-[11px] text-slate-400">+{ord.credits} 积分</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-white">
                          ${ord.amount.toFixed(2)} {ord.currency}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase ${
                              ['paid', 'fulfilled'].includes(ord.status)
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : ord.status === 'failed'
                                  ? 'bg-rose-500/20 text-rose-300'
                                  : ord.status === 'cancelled' || ord.status === 'expired'
                                    ? 'bg-slate-700/60 text-slate-300'
                                    : 'bg-amber-500/20 text-amber-300'
                            }`}
                          >
                            {['paid', 'fulfilled'].includes(ord.status)
                              ? '已支付'
                              : ord.status === 'failed'
                                ? '支付失败'
                                : ord.status === 'cancelled'
                                  ? '用户取消'
                                  : ord.status === 'expired'
                                    ? '超时过期'
                                    : ord.status === 'pending'
                                      ? '待支付 / 弃单'
                                      : ord.status}
                          </span>
                          {ord.abandonReason && (
                            <div className="mt-1 text-[10px] text-rose-300/90 font-mono max-w-[220px] break-words" title={ord.abandonReason}>
                              原因: {ord.abandonReason}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-400 text-[11px]">
                          {formatAdminTimestamp(ord.createdAt)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Invoices History Table */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden shadow-xl space-y-3 p-5">
            <h4 className="font-bold text-white text-sm flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-400" />
              <span>商业账单发票记录 (Commercial Invoice Records)</span>
            </h4>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950/80 text-[11px] text-slate-400 uppercase tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">发票编号 #</th>
                    <th className="px-4 py-3">客户邮箱</th>
                    <th className="px-4 py-3">购买套餐明细</th>
                    <th className="px-4 py-3">结算金额</th>
                    <th className="px-4 py-3">支付状态</th>
                    <th className="px-4 py-3 text-right">开票时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-mono text-emerald-400">{inv.id}</td>
                      <td className="px-4 py-3 font-mono text-slate-300">{inv.userEmail}</td>
                      <td className="px-4 py-3 text-slate-200">{inv.planName}</td>
                      <td className="px-4 py-3 font-mono font-bold text-white">${inv.amount} {inv.currency}</td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-mono font-bold uppercase">
                          {inv.status === 'paid' ? '已支付' : inv.status === 'open' ? '待付款' : inv.status === 'refunded' ? '已退款' : inv.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-400">{inv.date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= SECTION 4: Payment Gateways (PayPal & Stripe) ================= */}
      {activeSubSection === 'payments' && (
        <form
          onSubmit={handleSavePaymentConfig}
          className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-6 rounded-2xl shadow-xl space-y-6 text-xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Shield className="w-4 h-4 text-cyan-400" />
                <span>支付网关集成与密钥配置 (PayPal &amp; Stripe)</span>
              </h3>
              <p className="text-slate-400 text-[11px] mt-0.5">
                前端环境测试与调试设置。留空状态下前台结账安全运行在沙箱测试模式。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSecrets(!showSecrets)}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer transition-colors"
              >
                {showSecrets ? '隐藏机密密钥' : '显示明文密钥'}
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-gradient-to-r from-cyan-400 via-teal-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-lg shadow-cyan-500/25 transition-all"
              >
                <Save className="w-3.5 h-3.5" />
                <span>保存网关配置</span>
              </button>
            </div>
          </div>

          {/* Architecture & Security Notice */}
          <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2.5 leading-relaxed">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-[11px] flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-white text-xs block">
                  架构与安全警示（服务端 Secrets 优先）：
                </strong>
                <div className="flex flex-wrap items-center gap-1.5">
                  {backendStatus?.isOnline ? (
                    <>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-mono font-bold">
                        ● 服务端已在线
                      </span>
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold ${backendStatus.paypalConfigured && backendStatus.paypalMode === 'live' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                        PayPal: {backendStatus.paypalConfigured ? (backendStatus.paypalMode === 'live' ? 'Live' : 'Sandbox') : '未配置'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold ${backendStatus.waffoConfigured && backendStatus.waffoMode === 'prod' ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40' : 'bg-slate-800 text-slate-300 border-slate-700'}`}>
                        Waffo: {backendStatus.waffoConfigured ? (backendStatus.waffoMode === 'prod' ? 'Prod' : 'Test') : '未配置'}
                      </span>
                    </>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 text-[10px] font-mono">
                      ○ 纯前端单机演示运行中 (终端运行 npm run server 可激活)
                    </span>
                  )}
                </div>
              </div>
              <p className="text-amber-200/90">
                正式 PayPal 与 Waffo 支付已统一由 Cloudflare Pages Functions / Node 服务端管理。
                <strong>请切勿在开放公开网络部署的前端页面中输入真实生产环境私钥（如 Stripe Secret Key、PayPal Client Secret、Waffo Private Key）。</strong>
              </p>
              <p className="text-amber-300/80">
                实际收款模式由服务端 Secrets（PAYPAL_* / WAFFO_*）决定；下方表单已禁用保存旧版浏览器凭据，模式高亮会同步显示后端实时状态。
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* PayPal Subscriptions Configuration Card */}
            <fieldset disabled className="p-5 bg-slate-950/80 border border-blue-500/30 rounded-2xl space-y-4 opacity-70">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 bg-blue-500/20 text-blue-400 rounded-lg font-black italic text-sm">
                    P
                  </span>
                  <div>
                    <h4 className="font-bold text-white text-sm">PayPal Subscriptions 官方订阅 API</h4>
                    <p className="text-[11px] text-blue-300/70">支持自动循环扣款与 Vault 金库托管</p>
                  </div>
                </div>

                {/* Sandbox / Live Mode Switch */}
                <div className="flex items-center gap-1 bg-slate-900 p-1 border border-slate-800 rounded-xl text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPaymentConfig({ ...paymentConfig, paypalMode: 'sandbox' })}
                    className={`px-2.5 py-0.5 rounded-lg font-bold cursor-pointer transition-all ${
                      displayedPayPalMode === 'sandbox'
                        ? 'bg-amber-400/20 text-amber-300 border border-amber-400/30'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    沙箱环境 (Sandbox)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentConfig({ ...paymentConfig, paypalMode: 'live' })}
                    className={`px-2.5 py-0.5 rounded-lg font-bold cursor-pointer transition-all ${
                      displayedPayPalMode === 'live'
                        ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/30'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    生产环境 (Live)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-300 mb-1">
                  PayPal Client ID 客户端标识 <span className="text-slate-500">(前端 PayPal SDK Button 必需)</span>
                </label>
                <input
                  type={showSecrets ? 'text' : 'password'}
                  value={paymentConfig.paypalClientId}
                  onChange={(e) => setPaymentConfig({ ...paymentConfig, paypalClientId: e.target.value })}
                  placeholder="留空即走安全沙箱测试，或粘贴 PayPal Client ID..."
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div className="p-3 bg-slate-900/90 border border-slate-800 rounded-xl space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-slate-300 text-xs font-semibold flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-blue-400" />
                    PayPal Client Secret 密钥 (服务端专属凭据)
                  </label>
                  <span className="text-[10px] text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 font-mono">
                    已禁用前端存储
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  安全规范要求：PayPal Client Secret 涉及商家资金结算权限，严禁在浏览器端存储。请配置于后端服务端环境变量中（如 <code className="text-blue-300 font-mono">PAYPAL_CLIENT_SECRET</code>），前端仅需配置用于渲染按钮的 Client ID 与 Plan ID。
                </p>
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-blue-400" />
                  <span>PayPal 循环订阅 Plan ID 对应表 (在 PayPal 商家后台生成)</span>
                </span>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-400 text-[11px] mb-1">Pro 月度 Plan ID</label>
                    <input
                      type="text"
                      value={paymentConfig.paypalProMonthlyPlanId}
                      onChange={(e) =>
                        setPaymentConfig({ ...paymentConfig, paypalProMonthlyPlanId: e.target.value })
                      }
                      placeholder="例如 P-5ML427..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 text-[11px] mb-1">Pro 年度 Plan ID</label>
                    <input
                      type="text"
                      value={paymentConfig.paypalProYearlyPlanId}
                      onChange={(e) =>
                        setPaymentConfig({ ...paymentConfig, paypalProYearlyPlanId: e.target.value })
                      }
                      placeholder="例如 P-8UY912..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-400 text-[11px] mb-1">Enterprise 月度 Plan ID</label>
                    <input
                      type="text"
                      value={paymentConfig.paypalEnterpriseMonthlyPlanId}
                      onChange={(e) =>
                        setPaymentConfig({
                          ...paymentConfig,
                          paypalEnterpriseMonthlyPlanId: e.target.value,
                        })
                      }
                      placeholder="例如 P-3LK882..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 text-[11px] mb-1">Enterprise 年度 Plan ID</label>
                    <input
                      type="text"
                      value={paymentConfig.paypalEnterpriseYearlyPlanId}
                      onChange={(e) =>
                        setPaymentConfig({
                          ...paymentConfig,
                          paypalEnterpriseYearlyPlanId: e.target.value,
                        })
                      }
                      placeholder="例如 P-1ZA004..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3 bg-blue-950/30 border border-blue-500/20 rounded-xl text-[11px] text-blue-200/80 leading-relaxed">
                <strong>PayPal 循环订阅快速接入流程：</strong>
                <ol className="list-decimal pl-4 mt-1 space-y-0.5 text-slate-300">
                  <li>访问 developer.paypal.com &gt; Apps &amp; Credentials &gt; 创建应用并复制 Client ID。</li>
                  <li>前往 PayPal 商家后台 &gt; Pay &amp; Get Paid &gt; Subscriptions &gt; 创建周期计划 (Plan)。</li>
                  <li>复制以 <code className="text-cyan-300">P-</code> 开头的 Plan ID 填入上方对应周期即可。</li>
                </ol>
              </div>
            </fieldset>

            {/* Stripe Subscriptions Configuration Card */}
            <div className="p-5 bg-slate-950/80 border border-cyan-500/30 rounded-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 bg-cyan-500/20 text-cyan-400 rounded-lg font-black text-sm">
                    S
                  </span>
                  <div>
                    <h4 className="font-bold text-white text-sm">Stripe 国际银行卡支付与账单</h4>
                    <p className="text-[11px] text-cyan-300/70">支持全球信用卡、Apple Pay、Google Pay</p>
                  </div>
                </div>
                <span className="text-[11px] px-2 py-0.5 bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 rounded-full font-mono">
                  v3 官方 SDK
                </span>
              </div>

              <div>
                <label className="block text-slate-300 mb-1">
                  Stripe Publishable Key 公钥 <span className="text-slate-500">(pk_live_... 或 pk_test_...)</span>
                </label>
                <input
                  type={showSecrets ? 'text' : 'password'}
                  value={paymentConfig.stripePublishableKey}
                  onChange={(e) => setPaymentConfig({ ...paymentConfig, stripePublishableKey: e.target.value })}
                  placeholder="留空即走安全沙箱测试，或粘贴 pk_test/pk_live..."
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div className="p-3 bg-slate-900/90 border border-slate-800 rounded-xl space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-slate-300 text-xs font-semibold flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-cyan-400" />
                    Stripe Secret Key 与 Webhook Secret (服务端专属凭据)
                  </label>
                  <span className="text-[10px] text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 font-mono">
                    已禁用前端存储
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  安全规范要求：Stripe Secret Key (<code className="text-cyan-300 font-mono">sk_live_...</code>) 与 Webhook Secret (<code className="text-cyan-300 font-mono">whsec_...</code>) 具有资金退款与账户最高权限，前端界面已彻底禁用明文输入与本地保存。请配置于服务端环境变量（如 <code className="text-cyan-300 font-mono">STRIPE_SECRET_KEY</code> 与 <code className="text-cyan-300 font-mono">STRIPE_WEBHOOK_SECRET</code>），前端仅需配置用于渲染结账界面的 Publishable Key 与 Price ID。
                </p>
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Stripe 循环计费 Price ID 对应表 (在 Stripe 产品目录中创建)</span>
                </span>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-400 text-[11px] mb-1">Pro 月度 Price ID</label>
                    <input
                      type="text"
                      value={paymentConfig.stripeProMonthlyPriceId}
                      onChange={(e) =>
                        setPaymentConfig({ ...paymentConfig, stripeProMonthlyPriceId: e.target.value })
                      }
                      placeholder="例如 price_1N4k..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 text-[11px] mb-1">Pro 年度 Price ID</label>
                    <input
                      type="text"
                      value={paymentConfig.stripeProYearlyPriceId}
                      onChange={(e) =>
                        setPaymentConfig({ ...paymentConfig, stripeProYearlyPriceId: e.target.value })
                      }
                      placeholder="例如 price_1N4m..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-400 text-[11px] mb-1">Enterprise 月度 Price ID</label>
                    <input
                      type="text"
                      value={paymentConfig.stripeEnterpriseMonthlyPriceId}
                      onChange={(e) =>
                        setPaymentConfig({
                          ...paymentConfig,
                          stripeEnterpriseMonthlyPriceId: e.target.value,
                        })
                      }
                      placeholder="例如 price_1N4x..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 text-[11px] mb-1">Enterprise 年度 Price ID</label>
                    <input
                      type="text"
                      value={paymentConfig.stripeEnterpriseYearlyPriceId}
                      onChange={(e) =>
                        setPaymentConfig({
                          ...paymentConfig,
                          stripeEnterpriseYearlyPriceId: e.target.value,
                        })
                      }
                      placeholder="例如 price_1N4z..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* ================= SECTION 5: Billing & Pricing Rules ================= */}
      {activeSubSection === 'billing' && (
        <>
        <form
          onSubmit={handleSaveBilling}
          className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-6 rounded-2xl shadow-xl space-y-6 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-emerald-400" />
                <span>商业计费规则与积分费率配置</span>
              </h3>
              <p className="text-slate-400 text-[11px] mt-0.5">
                自定义配置各级会员额度、每月配发积分、以及各分辨率画质生图的积分扣减费率。
              </p>
            </div>
            <button
              type="submit"
              className="px-4 py-2 bg-gradient-to-r from-cyan-400 via-teal-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-lg shadow-cyan-500/25 transition-all"
            >
              <Save className="w-3.5 h-3.5" />
              <span>保存计费规则</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <h4 className="font-semibold text-slate-200 flex items-center gap-1.5">
                <Coins className="w-4 h-4 text-amber-400" />
                <span>套餐配额与积分额度</span>
              </h4>

              <div>
                <label className="block text-slate-300 mb-1">邮箱验证后一次性赠送积分 (Credits)</label>
                <input
                  type="number"
                  min={0}
                  value={billingConfig.freeMonthlyCredits}
                  onChange={(e) =>
                    setBillingConfig({ ...billingConfig, freeMonthlyCredits: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Pro 专业版月费价格 (美元 $)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={billingConfig.proMonthlyPriceUsd}
                  onChange={(e) =>
                    setBillingConfig({ ...billingConfig, proMonthlyPriceUsd: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-400">支持两位小数（如 9.90）；实际订阅扣款仍需与绑定的 PayPal / Waffo 商品价格一致。</p>
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Pro 专业版每月配发积分 (Credits)</label>
                <input
                  type="number"
                  min={0}
                  value={billingConfig.proMonthlyCredits}
                  onChange={(e) =>
                    setBillingConfig({ ...billingConfig, proMonthlyCredits: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                />
              </div>
            </div>

            <div className="space-y-4">
              <h4 className="font-semibold text-slate-200 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-cyan-400" />
                <span>各分辨率画质积分消耗规则</span>
              </h4>

              <div>
                <label className="block text-slate-300 mb-1">1K 标清画质扣除积分 (Credits)</label>
                <input
                  type="number"
                  min={1}
                  value={billingConfig.creditCostPer1K}
                  onChange={(e) =>
                    setBillingConfig({ ...billingConfig, creditCostPer1K: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">2K 高清画质扣除积分 (Credits)</label>
                <input
                  type="number"
                  min={1}
                  value={billingConfig.creditCostPer2K}
                  onChange={(e) =>
                    setBillingConfig({ ...billingConfig, creditCostPer2K: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">4K 超高清 UHD 扣除积分 (Credits)</label>
                <input
                  type="number"
                  min={1}
                  value={billingConfig.creditCostPer4K}
                  onChange={(e) =>
                    setBillingConfig({ ...billingConfig, creditCostPer4K: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono"
                />
              </div>
            </div>
          </div>
        </form>
        <div className="mt-6 bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-6 rounded-2xl shadow-xl space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <span className="p-2 bg-indigo-500/20 text-indigo-300 rounded-lg font-bold">
                <Mail className="w-4 h-4" />
              </span>
              <div>
                <h3 className="font-bold text-white text-sm">邮件营销与弃单召回</h3>
                <p className="text-slate-400 text-[11px]">仅向注册时勾选营销同意且未退订的用户发送（每次最多 50 封）</p>
              </div>
            </div>
          </div>
          {marketingStats && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">营销同意人数</div>
                <div className="text-base font-bold text-white font-mono">{marketingStats.optedIn}</div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">已退订</div>
                <div className="text-base font-bold text-slate-300 font-mono">{marketingStats.unsubscribed}</div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">弃单召回已发</div>
                <div className="text-base font-bold text-cyan-300 font-mono">{marketingStats.abandonedCheckoutSent}</div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">积分耗尽已发</div>
                <div className="text-base font-bold text-teal-300 font-mono">{marketingStats.lifecycleSent}</div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">未活跃提醒已发</div>
                <div className="text-base font-bold text-amber-300 font-mono">{marketingStats.remindersSent}</div>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={marketingSending !== null}
              onClick={() => handleTriggerMarketing('abandoned-checkout', '弃单召回')}
              className="px-3 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-semibold rounded-xl transition-all cursor-pointer"
            >
              {marketingSending === 'abandoned-checkout' ? '发送中...' : '发送弃单召回（1h-48h 未付款）'}
            </button>
            <button
              type="button"
              disabled={marketingSending !== null}
              onClick={() => handleTriggerMarketing('lifecycle', '积分耗尽提醒')}
              className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 font-semibold rounded-xl border border-slate-700 transition-all cursor-pointer"
            >
              {marketingSending === 'lifecycle' ? '发送中...' : '发送积分耗尽提醒'}
            </button>
            <button
              type="button"
              disabled={marketingSending !== null}
              onClick={() => handleTriggerMarketing('reminders', '7 天未活跃提醒')}
              className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 font-semibold rounded-xl border border-slate-700 transition-all cursor-pointer"
            >
              {marketingSending === 'reminders' ? '发送中...' : '发送 7 天未活跃提醒'}
            </button>
          </div>
        </div>
        </>
      )}

      {/* ================= SECTION 5.5: Growth & Referral Management ================= */}
      {activeSubSection === 'growth' && (
        <div className="space-y-6 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] text-slate-400">总邀请记录</div>
              <div className="mt-1 text-xl font-black text-white font-mono">{growthOverview?.stats.totalReferrals ?? 0}</div>
            </div>
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] text-slate-400">已验证发奖</div>
              <div className="mt-1 text-xl font-black text-emerald-300 font-mono">{growthOverview?.stats.rewardedReferrals ?? 0}</div>
            </div>
            <div className="bg-slate-900/60 border border-rose-500/30 rounded-2xl p-4">
              <div className="text-[11px] text-rose-300/80">风控拦截</div>
              <div className="mt-1 text-xl font-black text-rose-400 font-mono">{growthOverview?.stats.blockedReferrals ?? 0}</div>
            </div>
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] text-slate-400">近 30 天发奖</div>
              <div className="mt-1 text-xl font-black text-cyan-300 font-mono">{growthOverview?.stats.rewardedLast30d ?? 0}</div>
            </div>
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] text-slate-400">累计发放邀请积分</div>
              <div className="mt-1 text-xl font-black text-amber-300 font-mono">{growthOverview?.stats.totalCreditsGranted ?? 0}</div>
            </div>
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] text-slate-400">公开广场作品</div>
              <div className="mt-1 text-xl font-black text-teal-300 font-mono">{growthOverview?.stats.publicShowcaseCount ?? 0}</div>
            </div>
          </div>

          <div className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-6 rounded-2xl shadow-xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-white text-sm">裂变激励开关与防刷风控</h3>
                <p className="text-slate-400 text-[11px] mt-0.5">实时写入 D1 数据库，保存后立即生效，无需重新部署</p>
              </div>
              <button
                type="button"
                disabled={growthLoading}
                onClick={() => {
                  setGrowthLoading(true);
                  adminFetchGrowthOverview()
                    .then((overview) => {
                      if (!overview) return;
                      setGrowthOverview(overview);
                      setGrowthConfig(overview.config);
                    })
                    .finally(() => setGrowthLoading(false));
                }}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold cursor-pointer disabled:opacity-50"
              >
                {growthLoading ? '刷新中...' : '刷新数据'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <div className="font-bold text-white">双边邀请返积分</div>
                    <div className="text-[11px] text-slate-400">关闭后前端隐藏邀请卡片且停止发奖</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={growthConfig.referralEnabled}
                    onChange={(e) => setGrowthConfig({ ...growthConfig, referralEnabled: e.target.checked })}
                    className="w-4 h-4 accent-emerald-400"
                  />
                </label>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">每次双方各得积分</label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={growthConfig.referralCreditsEach}
                      onChange={(e) => setGrowthConfig({ ...growthConfig, referralCreditsEach: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">单人 30 天上限（人数）</label>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={growthConfig.referralMonthlyCap}
                      onChange={(e) => setGrowthConfig({ ...growthConfig, referralMonthlyCap: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <div className="font-bold text-white">广场每日首次公开投稿奖励</div>
                    <div className="text-[11px] text-slate-400">已验证用户每 24 小时首次公开到 Showcase 奖励积分</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={growthConfig.showcaseRewardEnabled}
                    onChange={(e) => setGrowthConfig({ ...growthConfig, showcaseRewardEnabled: e.target.checked })}
                    className="w-4 h-4 accent-emerald-400"
                  />
                </label>
                <div className="pt-1">
                  <label className="text-[11px] text-slate-400 block mb-1">每日首次公开奖励积分</label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={growthConfig.showcaseRewardCredits}
                    onChange={(e) => setGrowthConfig({ ...growthConfig, showcaseRewardCredits: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={growthSaving}
                onClick={async () => {
                  setGrowthSaving(true);
                  const saved = await adminSaveGrowthConfig(growthConfig);
                  setGrowthSaving(false);
                  if (saved) {
                    setGrowthConfig(saved);
                    setGrowthOverview(prev => prev ? { ...prev, config: saved } : prev);
                    showToast('裂变激励配置已保存并立即生效');
                  } else {
                    alert('保存裂变配置失败，请检查管理员登录状态。');
                  }
                }}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-500 hover:from-emerald-300 hover:to-cyan-400 text-slate-950 font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-md shadow-emerald-500/20"
              >
                <Save className="w-4 h-4" />
                <span>{growthSaving ? '保存中...' : '保存裂变配置'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 font-bold text-white flex items-center justify-between">
                <span>Top 邀请人排行（防刷监控）</span>
                <span className="text-[11px] text-slate-400 font-normal">前 15 名</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-950/60 text-slate-400 text-[11px]">
                      <th className="px-4 py-2.5">邀请人</th>
                      <th className="px-3 py-2.5 text-right">总邀/发奖</th>
                      <th className="px-3 py-2.5 text-right">获赠积分</th>
                      <th className="px-4 py-2.5 text-right">当前余额</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {(growthOverview?.topInviters?.length || 0) === 0 ? (
                      <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">暂无邀请记录</td></tr>
                    ) : growthOverview!.topInviters.map((item) => (
                      <tr key={item.userId} className="hover:bg-slate-800/30">
                        <td className="px-4 py-2.5">
                          <div className="text-slate-100 font-medium truncate max-w-[180px]">{item.email || item.userId}</div>
                          <div className="text-[10px] text-slate-500 font-mono">{item.userId}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-emerald-300">{item.totalInvited} / {item.rewardedCount}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-amber-300">+{item.creditsEarned}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-300">{item.creditsBalance ?? '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 font-bold text-white flex items-center justify-between">
                <span>最近邀请明细</span>
                <span className="text-[11px] text-slate-400 font-normal">最近 30 条</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-950/60 text-slate-400 text-[11px]">
                      <th className="px-4 py-2.5">邀请人 → 被邀请人</th>
                      <th className="px-3 py-2.5">状态</th>
                      <th className="px-4 py-2.5 text-right">时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {(growthOverview?.recentReferrals?.length || 0) === 0 ? (
                      <tr><td colSpan={3} className="px-4 py-6 text-center text-slate-500">暂无邀请明细</td></tr>
                    ) : growthOverview!.recentReferrals.map((r) => (
                      <tr key={r.inviteeId} className="hover:bg-slate-800/30">
                        <td className="px-4 py-2.5">
                          <div className="text-slate-200 truncate max-w-[220px]">{r.inviterEmail || r.inviterId}</div>
                          <div className="text-[10px] text-slate-400 truncate max-w-[220px]">→ {r.inviteeEmail || r.inviteeId}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.status === 'rewarded'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : r.status === 'blocked'
                                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          }`}>
                            {r.status === 'rewarded' ? `已发 +${r.creditsEach}` : r.status === 'blocked' ? '风控拦截' : '待验证'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right text-[11px] text-slate-400 font-mono">
                          {new Date(r.rewardedAt || r.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Public Showcase Featured & Moderation */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 font-bold text-white flex items-center justify-between">
              <span>公开广场作品精选置顶与审核</span>
              <span className="text-[11px] text-slate-400 font-normal">置顶作品优先展示在 /showcase/ 最前列</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-950/60 text-slate-400 text-[11px]">
                    <th className="px-4 py-2.5">作品标题 / 作者</th>
                    <th className="px-3 py-2.5 text-right">尺寸</th>
                    <th className="px-3 py-2.5 text-right">浏览量</th>
                    <th className="px-4 py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {(growthOverview?.publicShares?.length || 0) === 0 ? (
                    <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">暂无公开广场作品</td></tr>
                  ) : growthOverview!.publicShares!.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          {s.featured && <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black">★ 精选</span>}
                          <a href={`/s/${s.id}`} target="_blank" rel="noopener noreferrer" className="text-cyan-200 hover:text-white font-medium truncate max-w-[260px]">
                            {s.title}
                          </a>
                        </div>
                        <div className="text-[10px] text-slate-500">{s.ownerEmail || s.id}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-300">{s.width}×{s.height}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-cyan-300">{s.views}</td>
                      <td className="px-4 py-2.5 text-right space-x-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const next = !s.featured;
                            const ok = await adminToggleShareFeatured(s.id, next);
                            if (ok) {
                              setGrowthOverview(prev => prev ? {
                                ...prev,
                                publicShares: prev.publicShares?.map(item => item.id === s.id ? { ...item, featured: next } : item),
                              } : prev);
                              showToast(next ? '已设为广场精选置顶' : '已取消精选置顶');
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                            s.featured
                              ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40 hover:bg-amber-400/30'
                              : 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700'
                          }`}
                        >
                          {s.featured ? '取消置顶' : '置顶精选'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!confirm(`确认撤销并下架「${s.title}」吗？`)) return;
                            const ok = await adminRevokeShareServer(s.id);
                            if (ok) {
                              setGrowthOverview(prev => prev ? {
                                ...prev,
                                stats: { ...prev.stats, publicShowcaseCount: Math.max(0, prev.stats.publicShowcaseCount - 1) },
                                publicShares: prev.publicShares?.filter(item => item.id !== s.id),
                              } : prev);
                              showToast('已下架并撤销该分享');
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/35 hover:bg-rose-500/25 cursor-pointer"
                        >
                          下架
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= SECTION 5.5: Homepage 360° Panorama Manager ================= */}
      {activeSubSection === 'homepage' && (() => {
        const previewUrl = homepagePending?.dataUrl || (homepageMeta?.hasCustom && homepageMeta.url ? homepageMeta.url : coastalCover);
        const isShowingPending = Boolean(homepagePending);
        return (
          <div className="max-w-4xl mx-auto space-y-6 text-xs">
            <div className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-6 rounded-2xl shadow-xl space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
                <div className="flex items-center gap-2.5">
                  <span className="p-2 bg-cyan-500/20 text-cyan-300 rounded-lg">
                    <ImageIcon className="w-4 h-4" />
                  </span>
                  <div>
                    <h3 className="font-bold text-white text-sm">网站首页 360° 全景图替换</h3>
                    <p className="text-slate-400 text-[11px]">
                      上传新的 2:1 等距柱状全景图，保存后将直接替换网站首页首屏 360° 交互背景（自动压缩为高质量 WebP 以保障首屏加载速度）
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                    homepageMeta?.hasCustom
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}>
                    {homepageLoading ? '加载状态中…' : homepageMeta?.hasCustom ? '当前使用：自定义全景图' : '当前使用：内置默认图'}
                  </span>
                  {homepageMeta?.hasCustom && (
                    <button
                      type="button"
                      disabled={homepageResetting}
                      onClick={handleResetHomepagePanorama}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-rose-500/20 border border-slate-700 hover:border-rose-500/40 text-slate-300 hover:text-rose-300 rounded-xl font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{homepageResetting ? '恢复中…' : '恢复内置默认图'}</span>
                    </button>
                  )}
                </div>
              </div>

              {homepageMsg && (
                <div className={`px-4 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                  homepageMsg.type === 'success'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                }`}>
                  {homepageMsg.type === 'success' ? <Check className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                  <span>{homepageMsg.text}</span>
                </div>
              )}

              {/* Live 360° Preview */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-semibold text-slate-200">
                    {isShowingPending ? '待保存新图 · 360° 交互预览（拖动查看效果）' : '当前线上首页 · 360° 交互预览'}
                  </span>
                  {isShowingPending && homepagePending ? (
                    <span className="font-mono text-cyan-300">
                      {homepagePending.width} × {homepagePending.height}px · {(homepagePending.sizeBytes / 1024).toFixed(0)} KB
                    </span>
                  ) : homepageMeta?.hasCustom ? (
                    <span className="font-mono text-slate-400">
                      {homepageMeta.width ? `${homepageMeta.width} × ${homepageMeta.height}px · ` : ''}
                      {homepageMeta.size ? `${(homepageMeta.size / 1024).toFixed(0)} KB · ` : ''}
                      {homepageMeta.updatedAt ? new Date(homepageMeta.updatedAt).toLocaleString() : ''}
                    </span>
                  ) : null}
                </div>
                <div className="relative h-64 sm:h-72 w-full rounded-2xl overflow-hidden border border-cyan-500/30 bg-[#020712]">
                  <img src={previewUrl} alt="" className="w-full h-full object-cover opacity-30" />
                  <HeroPanorama key={previewUrl} textureUrl={previewUrl} className="absolute inset-0" />
                </div>
              </div>

              {/* Upload Dropzone */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleSelectHomepageFile(file);
                }}
                className="border-2 border-dashed border-cyan-500/30 hover:border-cyan-400/70 rounded-2xl p-6 text-center bg-slate-950/50 transition-colors"
              >
                <label className="cursor-pointer flex flex-col items-center gap-2.5">
                  <div className="p-3 rounded-xl bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold text-white">
                    拖拽新的 2:1 全景图到这里，或 <span className="text-cyan-400 underline">点击选择文件</span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    推荐 4096×2048 或 2048×1024（标准 2:1 等距柱状 JPG / PNG / WebP），前端将自动转 WebP 保障首屏秒开
                  </p>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleSelectHomepageFile(file);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {/* Pending Preview & Save Bar */}
              {homepagePending && (
                <div className="p-4 rounded-2xl bg-cyan-950/40 border border-cyan-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <img
                      src={homepagePending.dataUrl}
                      alt="Pending homepage panorama"
                      className="w-24 h-12 rounded-lg object-cover border border-cyan-500/30 shrink-0"
                    />
                    <div className="space-y-0.5">
                      <div className="font-bold text-white">
                        已就绪：{homepagePending.width} × {homepagePending.height}px（{(homepagePending.sizeBytes / 1024).toFixed(0)} KB）
                      </div>
                      {!homepagePending.is2to1 && (
                        <div className="text-amber-300 text-[11px]">
                          注意：当前图片比例不是标准 2:1，球面映射可能会有轻微拉伸。
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setHomepagePending(null)}
                      className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-semibold cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={homepageSaving}
                      onClick={handleSaveHomepagePanorama}
                      className="px-4 py-2 bg-gradient-to-r from-cyan-400 to-teal-400 hover:from-cyan-300 hover:to-teal-300 text-slate-950 rounded-xl font-extrabold flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-60"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{homepageSaving ? '正在上传并生效…' : '保存并替换首页全景图'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ================= SECTION 6: Security & Admin Password Management ================= */}
      {activeSubSection === 'security' && (
        <div className="max-w-2xl mx-auto space-y-6">
          <form
            onSubmit={handleChangePassword}
            className="bg-slate-900/60 backdrop-blur-xl border border-slate-800 p-6 rounded-2xl shadow-xl space-y-5 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="p-2 bg-cyan-500/20 text-cyan-300 rounded-lg font-bold">
                  <Key className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="font-bold text-white text-sm">修改管理员登录凭据</h3>
                  <p className="text-slate-400 text-[11px]">
                    更新解锁此系统管理控制台的最高身份验证凭据（账号与主密码）
                  </p>
                </div>
              </div>
            </div>

            {pwdErrorMsg && (
              <div className="p-3 bg-rose-950/50 border border-rose-500/40 text-rose-300 rounded-xl text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{pwdErrorMsg}</span>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-slate-300 mb-1">管理员账号名</label>
                <input
                  type="text"
                  required
                  value={adminUsernameEdit}
                  onChange={(e) => setAdminUsernameEdit(e.target.value)}
                  placeholder="请输入管理员账号或邮箱..."
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">当前旧密码</label>
                <input
                  type="password"
                  required
                  value={currentPwdInput}
                  onChange={(e) => setCurrentPwdInput(e.target.value)}
                  placeholder="请输入当前旧密码以验证身份..."
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">新主密码（至少 6 个字符）</label>
                <input
                  type="password"
                  required
                  value={newPwdInput}
                  onChange={(e) => setNewPwdInput(e.target.value)}
                  placeholder="请输入新主密码..."
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">确认新主密码</label>
                <input
                  type="password"
                  required
                  value={confirmNewPwdInput}
                  onChange={(e) => setConfirmNewPwdInput(e.target.value)}
                  placeholder="请再次输入新密码以确认..."
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={handleResetDefaultPassword}
                className="text-[11px] text-amber-400 hover:text-amber-300 underline cursor-pointer"
              >
                恢复初始默认凭据 (admin / admin888)
              </button>

              <button
                type="submit"
                className="px-5 py-2 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow-md shadow-cyan-500/20"
              >
                <Save className="w-3.5 h-3.5" />
                <span>更新管理员凭据</span>
              </button>
            </div>
          </form>

          {/* Session Security Card */}
          <div className="p-5 bg-slate-950/80 border border-slate-800/80 rounded-2xl space-y-3 text-xs">
            <h4 className="font-bold text-white text-sm flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-400" />
              <span>会话隔离与安全防护策略 (Security Policy)</span>
            </h4>
            <ul className="space-y-1.5 text-slate-400 text-[11px] list-disc pl-4 leading-relaxed">
              <li>
                前台公共顶栏已<strong>彻底下线并隐藏 Admin 入口</strong>，普通访客无法感知后台。
              </li>
              <li>
                未登录状态下访问 <code className="text-cyan-300">/#admin</code> 将被强制阻断并触发密码门禁。
              </li>
              <li>
                关闭浏览器标签页会自动注销当前的管理员会话凭证。
              </li>
              <li>
                点击右上角<strong>登出图标</strong>可即刻锁定控制台。
              </li>
            </ul>
          </div>
        </div>
      )}
      {/* User Behavior & Works Detail Drawer */}
      {userDetailOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-3xl bg-slate-950 border-l border-slate-800 h-full overflow-y-auto p-6 space-y-5 text-xs">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  {userDetail?.user?.name || '用户行为与作品详情'}
                </h3>
                <p className="text-slate-400 font-mono text-[11px]">
                  {userDetail?.user?.email || ''} {userDetail?.user?.id ? `· ${userDetail.user.id}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  userDetailReqRef.current += 1;
                  setUserDetailOpen(false);
                }}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {userDetailLoading ? (
              <div className="py-12 text-center text-slate-400">正在加载用户行为与作品数据...</div>
            ) : userDetailError ? (
              <div className="p-4 rounded-xl bg-red-950/40 border border-red-500/30 text-red-200">
                {userDetailError}
              </div>
            ) : userDetail && (
              <>
                {/* Attribution & Verification Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1">
                    <div className="text-[11px] font-semibold text-cyan-300">获客来源与归因</div>
                    <div className="text-slate-300 font-mono text-[11px]">
                      首访落地页：{userDetail.attribution?.first_landing || '—'}
                    </div>
                    <div className="text-slate-400 font-mono text-[11px]">
                      Referrer：{userDetail.attribution?.first_referrer || '—'}
                    </div>
                    <div className="text-slate-400 font-mono text-[11px]">
                      UTM：{[userDetail.attribution?.utm_source, userDetail.attribution?.utm_medium, userDetail.attribution?.utm_campaign].filter(Boolean).join(' / ') || '—'}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-300">验证与活跃状态</div>
                    <div className="text-slate-300">
                      邮箱验证：{userDetail.verification?.verified_at ? `已验证 (${formatAdminTimestamp(userDetail.verification.verified_at)})` : '未验证'}
                    </div>
                    <div className="text-slate-400 font-mono text-[11px]">
                      最后活跃：{formatAdminTimestamp(userDetail.marketing?.consent?.activity_at)}
                    </div>
                    <div className="text-slate-400 font-mono text-[11px]">
                      余额：{userDetail.user?.creditsBalance ?? 0} / {userDetail.user?.creditsTotal ?? 0} · 调用 {userDetail.user?.apiCallsCount ?? 0} 次
                    </div>
                  </div>
                </div>

                {/* Sub-tabs inside drawer */}
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
                  {(
                    [
                      ['timeline', '行为时间线'],
                      ['works', `作品 (${userDetail.works?.length || 0})`],
                      ['shares', `分享 (${userDetail.shares?.length || 0})`],
                      ['orders', `订单/质检 (${(userDetail.orders?.length || 0) + (userDetail.reviews?.length || 0)})`],
                    ] as const
                  ).map(([tabKey, label]) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setUserDetailTab(tabKey)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        userDetailTab === tabKey
                          ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                          : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {userDetailTab === 'timeline' && (() => {
                  const events: Array<{ ts: number; kind: string; title: string; detail?: string }> = [];
                  if (userDetail.user?.createdAt) {
                    events.push({ ts: toEpochMs(userDetail.user.createdAt), kind: '注册', title: '注册账号', detail: userDetail.user.email });
                  }
                  if (userDetail.verification?.verified_at) {
                    events.push({
                      ts: toEpochMs(userDetail.verification.verified_at),
                      kind: '验证',
                      title: '完成邮箱验证',
                      detail: `发放新手积分 ${userDetail.verification.credits_granted || 0}`,
                    });
                  }
                  for (const w of userDetail.works || []) {
                    events.push({
                      ts: toEpochMs(w.created_at),
                      kind: '作品',
                      title: `生成 ${w.resolution} 全景图 (${w.model})`,
                      detail: w.prompt,
                    });
                  }
                  for (const r of userDetail.reviews || []) {
                    events.push({
                      ts: toEpochMs(r.created_at),
                      kind: '质检',
                      title: `质量审查：${r.status}${r.refunded ? `（已退 ${r.cost} 积分）` : ''}`,
                      detail: r.explanation || r.prompt,
                    });
                  }
                  for (const s of userDetail.shares || []) {
                    events.push({
                      ts: toEpochMs(s.created_at),
                      kind: '分享',
                      title: `创建分享：${s.title || s.id}`,
                      detail: s.revoked_at ? '已撤销' : s.listed ? '公开 Showcase' : '私密链接',
                    });
                  }
                  for (const o of userDetail.orders || []) {
                    events.push({
                      ts: toEpochMs(o.created_at),
                      kind: '订单',
                      title: `${o.status === 'paid' ? '已支付' : `结账(${o.status})`} · ${o.plan}/${o.billing_cycle}`,
                      detail: `$${(Number(o.amount_cents || 0) / 100).toFixed(2)} (${o.credits} 积分)`,
                    });
                  }
                  for (const m of userDetail.marketing?.sends || []) {
                    events.push({ ts: toEpochMs(m.sent_at), kind: '邮件', title: `发送营销邮件：${m.kind}` });
                  }
                  events.sort((a, b) => b.ts - a.ts);
                  return (
                    <div className="space-y-2">
                      {events.slice(0, 50).map((ev, i) => (
                        <div key={`${ev.kind}-${ev.ts}-${i}`} className="p-3 rounded-xl bg-slate-900/60 border border-slate-800/80 flex items-start justify-between gap-3">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[10px]">
                                {ev.kind}
                              </span>
                              <span className="text-slate-100 font-medium">{ev.title}</span>
                            </div>
                            {ev.detail && <div className="text-slate-400 break-words">{ev.detail}</div>}
                          </div>
                          <span className="text-[10px] text-slate-500 font-mono shrink-0">
                            {formatAdminTimestamp(ev.ts)}
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}

                {userDetailTab === 'works' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(userDetail.works || []).length === 0 ? (
                      <div className="text-slate-400">暂无云端保存的作品。</div>
                    ) : (
                      userDetail.works.map((w) => (
                        <div key={w.id} className="rounded-xl bg-slate-900/70 border border-slate-800 overflow-hidden">
                          <div className="aspect-[2/1] bg-slate-950 relative">
                            {w.thumbnail ? (
                              <img src={w.thumbnail} alt={w.prompt} className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-600">无缩略图</div>
                            )}
                          </div>
                          <div className="p-3 space-y-2">
                            <div className="text-slate-200 line-clamp-3">{w.prompt}</div>
                            <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                              <span>{w.resolution} · {w.model}</span>
                              <span>{formatAdminTimestamp(w.created_at)}</span>
                            </div>
                            {w.ready === 1 && !w.deleted_at ? (
                              <button
                                type="button"
                                onClick={() => handleOpenWorkLightbox(w)}
                                className="w-full py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold cursor-pointer"
                              >
                                查看原图
                              </button>
                            ) : (
                              <div className="text-[11px] text-red-400">{w.deleted_at ? '用户已删除' : '未就绪'}</div>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {userDetailTab === 'shares' && (
                  <div className="space-y-2">
                    {(userDetail.shares || []).length === 0 ? (
                      <div className="text-slate-400">暂无分享记录。</div>
                    ) : (
                      userDetail.shares.map((s) => (
                        <div key={s.id} className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-white font-medium truncate">{s.title || '无标题分享'}</div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {s.id} · {s.revoked_at ? '已撤销' : s.listed ? '公开 Showcase' : '私密'} · {formatAdminTimestamp(s.created_at)}
                            </div>
                          </div>
                          {!s.revoked_at && (
                            <div className="flex items-center gap-2 shrink-0">
                              <a href={`/s/${s.id}`} target="_blank" rel="noopener noreferrer" className="px-2 py-1 rounded bg-slate-800 text-cyan-300">
                                打开
                              </a>
                              <button
                                type="button"
                                disabled={revokingShareId === s.id}
                                onClick={() => handleRevokeShare(s.id)}
                                className="px-2 py-1 rounded bg-red-500/15 text-red-300 border border-red-500/30 cursor-pointer"
                              >
                                撤销
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {userDetailTab === 'orders' && (
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <div className="font-semibold text-slate-200">结账订单 ({userDetail.orders?.length || 0})</div>
                      {(userDetail.orders || []).map((o) => (
                        <div key={o.checkout_session_id} className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between">
                          <div>
                            <div className="text-white font-mono">
                              {o.plan}/{o.billing_cycle} · ${(Number(o.amount_cents || 0) / 100).toFixed(2)} ({o.credits} 积分)
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">{o.checkout_session_id}</div>
                          </div>
                          <div className="text-right font-mono">
                            <div className={o.status === 'paid' ? 'text-emerald-400' : 'text-amber-300'}>{o.status}</div>
                            <div className="text-[10px] text-slate-500">{formatAdminTimestamp(o.created_at)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="space-y-2">
                      <div className="font-semibold text-slate-200">质检与退款 ({userDetail.reviews?.length || 0})</div>
                      {(userDetail.reviews || []).map((r) => (
                        <div key={r.id} className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1">
                          <div className="flex items-center justify-between font-mono">
                            <span className="text-cyan-300">{r.status} · {r.endpoint_id}</span>
                            <span className="text-slate-500">{formatAdminTimestamp(r.created_at)}</span>
                          </div>
                          <div className="text-slate-300">{r.prompt}</div>
                          {r.explanation && <div className="text-[11px] text-slate-400">{r.explanation}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Full-Resolution Work Lightbox */}
      {lightboxWork && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-4xl w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h4 className="font-bold text-white text-sm">原图预览 ({lightboxWork.resolution})</h4>
                <p className="text-slate-400 font-mono text-[11px]">
                  {lightboxWork.model} · {lightboxWork.width}×{lightboxWork.height}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxWork(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-200 leading-relaxed">{lightboxWork.prompt}</p>
            <div className="aspect-[2/1] bg-slate-950 rounded-xl overflow-hidden flex items-center justify-center">
              {lightboxWork.loading ? (
                <span className="text-cyan-300 font-mono">正在从 KV 加载原图...</span>
              ) : lightboxWork.error ? (
                <span className="text-red-300">{lightboxWork.error}</span>
              ) : lightboxWork.imageUrl ? (
                <img src={lightboxWork.imageUrl} alt={lightboxWork.prompt} className="w-full h-full object-contain" />
              ) : null}
            </div>
            {lightboxWork.imageUrl && (
              <div className="flex justify-end">
                <a
                  href={lightboxWork.imageUrl}
                  download={`panorama-${lightboxWork.id}.png`}
                  className="px-4 py-1.5 rounded-xl bg-cyan-400 text-slate-950 font-bold"
                >
                  下载原图
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
