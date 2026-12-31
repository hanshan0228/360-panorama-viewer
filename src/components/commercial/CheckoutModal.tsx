import { useLanguage, useTranslation } from '../../utils/i18n';
import { commerceMessages } from '../../utils/commerceTranslations';
import { useEffect, useRef, useState } from 'react';
import { X, ShieldCheck, Lock } from 'lucide-react';
import type { ManagedUser } from '../../types/panorama';
import { paypalRequest, waffoRequest, type PayPalConfig, type PayPalSubscription, type WaffoConfig } from '../../utils/commercialApi';
import { track, trackPurchaseOnce } from '../../utils/analytics';
import { RenewalTerms } from './RenewalTerms';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPlan?: 'pro' | 'enterprise';
  initialCycle?: 'monthly' | 'yearly';
  currentUser: ManagedUser;
  onSignIn?: () => void;
}

export function CheckoutModal({ isOpen, onClose, initialPlan = 'pro', initialCycle = 'monthly', currentUser, onSignIn }: CheckoutModalProps) {
  const t = useTranslation(commerceMessages);
  const [lang] = useLanguage();
  const [selectedPlan, setSelectedPlan] = useState(initialPlan);
  const [billingCycle, setBillingCycle] = useState(initialCycle);
  const [config, setConfig] = useState<PayPalConfig | null>(null);
  const [waffoConfig, setWaffoConfig] = useState<WaffoConfig | null>(null);
  const [selectedGateway, setSelectedGateway] = useState<'waffo' | 'paypal'>('paypal');
  const [subscription, setSubscription] = useState<PayPalSubscription | null>(null);
  const [error, setError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [subscriptionLoaded, setSubscriptionLoaded] = useState(false);
  const [sessionChanged, setSessionChanged] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sessionRef = useRef<{ token: string | null; active: boolean }>({ token: null, active: false });
  const needsSignIn = !currentUser || currentUser.id.startsWith('usr_guest') || (typeof localStorage !== 'undefined' && !localStorage.getItem('panorama_server_user_token'));

  const isCurrentSession = (session: typeof sessionRef.current) => session.active && session === sessionRef.current &&
    session.token === localStorage.getItem('panorama_server_user_token');

  const applySubscription = (value: PayPalSubscription | null) => {
    setSubscription(value);
    if (value && !['CANCELLED', 'EXPIRED'].includes(value.status)) {
      setSelectedPlan(value.plan);
      setBillingCycle(value.billingCycle);
    }
    setSubscriptionLoaded(true);
  };

  useEffect(() => {
    if (!isOpen || !dialogRef.current) return;
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    dialog.showModal();
    const session = { token: localStorage.getItem('panorama_server_user_token'), active: true };
    sessionRef.current = session;
    const checkSession = () => {
      if (!session.active || session !== sessionRef.current) return;
      if (isCurrentSession(session)) return;
      setSessionChanged(true);
      setSubscription(null);
      setSubscriptionLoaded(false);
      setError('Account changed. Close and reopen checkout.');
    };
    window.addEventListener('storage', checkSession);
    window.addEventListener('focus', checkSession);
    window.addEventListener('panorama-session-changed', checkSession);
    setSelectedPlan(initialPlan);
    setBillingCycle(initialCycle);
    setConfig(null);
    setWaffoConfig(null);
    setSubscription(null);
    setSubscriptionLoaded(false);
    setSessionChanged(false);
    setIsProcessing(false);
    setError('');
    Promise.allSettled([
      paypalRequest<PayPalConfig>('config', undefined, session.token),
      typeof waffoRequest === 'function'
        ? waffoRequest<WaffoConfig>('config', undefined, session.token)
        : Promise.resolve(null as WaffoConfig | null),
    ]).then(([paypalSettled, waffoSettled]) => {
      if (!isCurrentSession(session)) { checkSession(); return; }
      const paypalRes = paypalSettled.status === 'fulfilled' ? paypalSettled.value : null;
      const waffoRes = waffoSettled.status === 'fulfilled' ? waffoSettled.value : null;
      if (!paypalRes && !waffoRes) {
        const err = paypalSettled.status === 'rejected' ? paypalSettled.reason : null;
        setError(err instanceof Error ? err.message : 'Payment server unavailable');
        return;
      }
      if (waffoRes) setWaffoConfig(waffoRes);
      if (paypalRes) setConfig(paypalRes);
      else if (waffoRes) setConfig({ enabled: false, mode: waffoRes.mode, plans: waffoRes.plans, oneTimePacks: waffoRes.oneTimePacks });

      const waffoSubReady = Boolean(waffoRes?.enabled && waffoRes?.subscriptionsConfigured);
      if (waffoSubReady) {
        setSelectedGateway('waffo');
      } else {
        setSelectedGateway('paypal');
      }

      if (paypalRes?.enabled && session.token && !needsSignIn) {
        return paypalRequest<{ subscription: PayPalSubscription | null }>('subscription', undefined, session.token)
          .then(result => {
            if (isCurrentSession(session)) applySubscription(result.subscription);
            else checkSession();
          })
          .catch(() => {
            if (isCurrentSession(session)) {
              setSubscriptionLoaded(true);
              setError(t('Unable to check existing subscription status. Please try again.'));
            }
          });
      }
      setSubscriptionLoaded(true);
    });
    return () => {
      session.active = false;
      window.removeEventListener('storage', checkSession);
      window.removeEventListener('focus', checkSession);
      window.removeEventListener('panorama-session-changed', checkSession);
      dialog.close();
      previousFocus?.focus();
    };
  }, [isOpen, initialPlan, initialCycle, needsSignIn, currentUser?.id]);

  const handleSubscribe = async () => {
    if (needsSignIn) { onSignIn?.(); return; }
    if (isProcessing) return;
    const session = sessionRef.current;
    setIsProcessing(true);
    setError('');
    try {
      if (!isCurrentSession(session)) throw new Error('Account changed. Close and reopen checkout.');
      const useWaffo =
        typeof selectedGateway !== 'undefined' &&
        selectedGateway === 'waffo' &&
        typeof waffoConfig !== 'undefined' &&
        Boolean(waffoConfig?.enabled && waffoConfig?.subscriptionsConfigured) &&
        !(typeof hasOpenSubscription !== 'undefined' && hasOpenSubscription) &&
        typeof waffoRequest === 'function';
      if (useWaffo) {
        const result = await waffoRequest<{ checkoutUrl: string }>('create-subscription', { plan: selectedPlan, billingCycle, source: window.location.pathname }, session.token);
        if (!isCurrentSession(session)) return;
        const destination = new URL(result.checkoutUrl);
        if (destination.protocol !== 'https:' || !(destination.hostname === 'waffo.ai' || destination.hostname.endsWith('.waffo.ai') || destination.hostname === 'waffo.com' || destination.hostname.endsWith('.waffo.com'))) {
          throw new Error('Invalid Waffo checkout URL');
        }
        const amountCents = waffoConfig?.plans?.[selectedPlan]?.[billingCycle]?.amountCents ?? config?.plans?.[selectedPlan]?.[billingCycle]?.amountCents;
        if (typeof amountCents === 'number') {
          const items = { plan: selectedPlan, cycle: billingCycle, value: amountCents / 100, currency: 'USD' };
          track('begin_checkout', items);
          track('add_payment_info', items);
        }
        window.location.assign(destination.href);
        return;
      }
      const result = await paypalRequest<{ approvalUrl: string }>('create-subscription', { plan: selectedPlan, billingCycle }, session.token);
      if (!isCurrentSession(session)) return;
      const destination = new URL(result.approvalUrl);
      if (destination.protocol !== 'https:' || !['www.paypal.com', 'www.sandbox.paypal.com'].includes(destination.hostname)) throw new Error('Invalid PayPal approval URL');
      const currentSubscription = subscription && !['CANCELLED', 'EXPIRED'].includes(subscription.status) ? subscription : null;
      const amountCents = currentSubscription?.amountCents ?? config?.plans?.[selectedPlan]?.[billingCycle]?.amountCents;
      if (typeof amountCents === 'number') {
        const items = {
          plan: currentSubscription?.plan ?? selectedPlan,
          cycle: currentSubscription?.billingCycle ?? billingCycle,
          value: amountCents / 100,
          currency: 'USD',
        };
        track('begin_checkout', items);
        track('add_payment_info', items);
      }
      window.location.assign(destination.href);
    } catch (error) { if (session.active && session === sessionRef.current) setError(error instanceof Error ? error.message : 'PayPal checkout failed'); }
    finally { if (session.active && session === sessionRef.current) setIsProcessing(false); }
  };

  const handleRefresh = async () => {
    if (needsSignIn) return;
    const session = sessionRef.current;
    setIsProcessing(true);
    setError('');
    try {
      if (!isCurrentSession(session)) throw new Error('Account changed. Close and reopen checkout.');
      const result = await paypalRequest<{ subscription: PayPalSubscription | null }>('subscription', undefined, session.token);
      if (!isCurrentSession(session)) return;
      applySubscription(result.subscription);
      window.dispatchEvent(new Event('panorama-payment-updated'));
    } catch (error) { if (session.active && session === sessionRef.current) setError(error instanceof Error ? error.message : 'Could not refresh subscription'); }
    finally { if (session.active && session === sessionRef.current) setIsProcessing(false); }
  };

  const handleCancel = async () => {
    if (isProcessing) return;
    const session = sessionRef.current;
    if (!isCurrentSession(session)) { setError('Account changed. Close and reopen checkout.'); return; }
    if (!subscription) return;
    if (!window.confirm(t(subscription.status === 'pending' ? 'Discard this unfinished checkout?' : 'Cancel PayPal automatic renewal? Already purchased credits will remain.'))) return;
    setIsProcessing(true);
    setError('');
    try {
      await paypalRequest('cancel-subscription', { subscriptionId: subscription.id }, session.token);
      if (!isCurrentSession(session)) return;
      await handleRefresh();
    } catch (error) { if (session.active && session === sessionRef.current) setError(error instanceof Error ? error.message : 'Cancellation failed'); }
    finally { if (session.active && session === sessionRef.current) setIsProcessing(false); }
  };

  // PayPal confirms payment asynchronously. Credits exist only once the
  // subscription is ACTIVE with a paid-through date, so that is the receipt.
  useEffect(() => {
    if (!subscription || subscription.status !== 'ACTIVE' || !subscription.paidThrough) return;
    if (new URLSearchParams(window.location.search).get('paypal') !== 'return') return;
    trackPurchaseOnce(`sub-${subscription.id}-${subscription.paidThrough}`, {
      transaction_id: subscription.id,
      value: subscription.amountCents / 100,
      currency: 'USD',
      plan: subscription.plan,
      cycle: subscription.billingCycle,
    });
  }, [subscription]);

  if (!isOpen) return null;
  const offer = config?.plans?.[selectedPlan]?.[billingCycle];
  const hasOpenSubscription = subscription && !['CANCELLED', 'EXPIRED'].includes(subscription.status);
  const waffoSubEnabled = Boolean(waffoConfig?.enabled && waffoConfig?.subscriptionsConfigured) && !hasOpenSubscription;
  const paypalSubEnabled = Boolean(config?.enabled);
  const anyGatewayEnabled = Boolean(waffoSubEnabled || config?.enabled);
  const effectiveGateway = waffoSubEnabled && (selectedGateway === 'waffo' || !config?.enabled) ? 'waffo' : 'paypal';
  const canApprove = !hasOpenSubscription || ['pending', 'APPROVAL_PENDING'].includes(subscription!.status);
  const renewalAmount = hasOpenSubscription ? subscription.amountCents : offer?.amountCents;
  const renewalCycle = hasOpenSubscription ? subscription.billingCycle : billingCycle;
  const hasRenewalTerms = typeof renewalAmount === 'number' && Number.isSafeInteger(renewalAmount) && renewalAmount > 0;

  return (
    <dialog ref={dialogRef} aria-labelledby="checkout-title" onCancel={event => { event.preventDefault(); onClose(); }}
      className="m-auto p-0 w-[calc(100%-2rem)] max-w-xl max-h-[90vh] overflow-y-auto text-sky-100 bg-[#030d1d] border border-cyan-500/30 rounded-3xl backdrop:bg-slate-950/80 backdrop:backdrop-blur-md">
      <div className="p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 id="checkout-title" className="font-bold text-lg">{needsSignIn ? t("Sign in to subscribe") : hasOpenSubscription ? t("Manage your subscription") : t("Review your subscription")}</h2>
          <button type="button" aria-label={t("Close checkout")} onClick={onClose} className="p-2 rounded-xl hover:bg-cyan-500/15"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-xs text-cyan-200/80">{effectiveGateway === 'waffo' ? t("Complete payment securely on Waffo Global Checkout (Cards, Apple Pay, Google Pay). No card details are stored here.") : t("Approve automatic renewal securely on PayPal. No card details are entered or stored here.")}</p>
        {waffoSubEnabled && config?.enabled && paypalSubEnabled && (
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("Payment gateway")}>
            <button type="button" onClick={() => setSelectedGateway('waffo')}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${effectiveGateway === 'waffo' ? 'bg-cyan-300 border-cyan-300 text-slate-950' : 'border-cyan-500/30 text-cyan-200'}`}>
              {t("Cards · Apple Pay · Google Pay (via Waffo)")}
            </button>
            <button type="button" onClick={() => setSelectedGateway('paypal')}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${effectiveGateway === 'paypal' ? 'bg-amber-400 border-amber-400 text-slate-950' : 'border-cyan-500/30 text-cyan-200'}`}>
              {'PayPal'}
            </button>
          </div>
        )}
        {needsSignIn && <p className="text-sm text-cyan-100">{t("Sign in or create a permanent account to keep payments and credits connected to you.")}</p>}
        {new URLSearchParams(window.location.search).get('paypal') === 'return' && <p role="status" className="text-sm text-amber-300">{t("Approval is not a payment receipt. Credits appear only after PayPal confirms payment; use Refresh status below.")}</p>}
        {new URLSearchParams(window.location.search).get('paypal') === 'cancelled' && <p role="status" className="text-sm text-amber-300">{t("PayPal approval was cancelled. No credits have been granted by this return page.")}</p>}
        {!hasOpenSubscription && <fieldset disabled={isProcessing || !subscriptionLoaded || sessionChanged || needsSignIn} className="space-y-3">
          <legend className="text-sm font-bold mb-2">{t("Choose a plan")}</legend>
          <div className="flex gap-4">
            {(['pro', 'enterprise'] as const).map(plan => <label key={plan} className="flex items-center gap-2 text-sm capitalize">
              <input type="radio" name="paypal-plan" checked={selectedPlan === plan} onChange={() => setSelectedPlan(plan)} />{plan === 'pro' ? t("Pro Creator") : t("Studio & Enterprise")}
            </label>)}
          </div>
          <div className="flex gap-4">
            {(['monthly', 'yearly'] as const).map(cycle => <label key={cycle} className="flex items-center gap-2 text-sm capitalize">
              <input type="radio" name="paypal-cycle" checked={billingCycle === cycle} onChange={() => setBillingCycle(cycle)} />{t(cycle)}
            </label>)}
          </div>
        </fieldset>}
        {offer && !hasOpenSubscription && <div className="rounded-xl border border-cyan-500/30 p-4 space-y-2">
          <p className="text-2xl font-bold">${(offer.amountCents / 100).toFixed(2)} {t("USD /")} {billingCycle === 'yearly' ? t("year") : t("month")}</p>
          <p className="text-xs text-cyan-200">{offer.credits.toLocaleString()} {t("credits per successful payment.")} {billingCycle === 'yearly' ? t("Twelve months of credits are issued together after the annual payment.") : t("Credits are added after each monthly payment.")}</p>
        </div>}
        {subscription && <div className="rounded-xl border border-cyan-500/30 p-4 space-y-2 text-sm">
          <p>{t(subscription.plan.toUpperCase())} · {t(subscription.billingCycle)} · {t(subscription.status)}</p>
          <p>{t("Paid through:")} {subscription.paidThrough ? new Date(subscription.paidThrough).toLocaleDateString(lang) : t("Awaiting confirmed payment")}</p>
          {subscription.status === 'ACTIVE' && <p className="text-xs text-teal-200">{t("Automatic renewal is active. You do not need to subscribe again.")}</p>}
          {['APPROVED', 'APPROVAL_PENDING', 'pending'].includes(subscription.status) && <p className="text-xs text-amber-200">{subscription.status === 'APPROVED' ? t("PayPal approval is complete. Waiting for payment confirmation; credits have not been issued yet.") : t("Checkout is unfinished. Continue approval on PayPal, or refresh its status.")}</p>}
          {subscription.status === 'SUSPENDED' && <p className="text-xs text-amber-200">{t("PayPal has paused this subscription. Check your payment method on PayPal, then refresh.")}</p>}
          {subscription.status === 'CANCELLED' && <p className="text-xs text-amber-200">{t("Automatic renewal is cancelled. Purchased credits remain. Starting another subscription creates a new recurring charge.")}</p>}
          {hasOpenSubscription && <p className="text-xs text-slate-300">{['pending', 'APPROVAL_PENDING'].includes(subscription.status) ? t("This unfinished checkout keeps its selected plan. Resolve the approval on PayPal, then refresh before choosing another plan.") : t("To change plans or billing intervals, cancel the current renewal first. No automatic plan switch or prorated charge is applied here.")}</p>}
          {hasOpenSubscription && ['ACTIVE', 'SUSPENDED', 'APPROVED', 'pending'].includes(subscription.status) && <button type="button" disabled={isProcessing || sessionChanged} onClick={handleCancel} className="underline text-amber-300">{subscription.status === 'pending' ? t("Discard unfinished checkout") : t("Cancel automatic renewal")}</button>}
        </div>}
        {error && <p role="alert" className="text-sm text-red-300">{t(error)}</p>}
        {!config && !error && <p role="status">{t("Loading payment configuration...")}</p>}
        {config && !needsSignIn && !subscriptionLoaded && !error && <p role="status">{t("Checking your current subscription...")}</p>}
        {config && !anyGatewayEnabled && <p role="status" className="text-amber-300 text-sm">{t("Payments are not configured on this server. No payment can be collected.")}</p>}
        {!needsSignIn && anyGatewayEnabled && subscriptionLoaded && canApprove && !hasRenewalTerms && <p role="alert" className="text-amber-300 text-sm">{t('Pricing is unavailable. Please try again.')}</p>}
        {(canApprove || needsSignIn) && hasRenewalTerms && <RenewalTerms id="checkout-renewal-terms" amountCents={renewalAmount} cycle={renewalCycle} gateway={effectiveGateway} />}
        <div className="flex gap-3 flex-wrap">
          {(canApprove || needsSignIn) && <button type="button" aria-describedby={hasRenewalTerms ? 'checkout-renewal-terms' : undefined} disabled={isProcessing || sessionChanged || (!needsSignIn && (!anyGatewayEnabled || !offer || !subscriptionLoaded || !hasRenewalTerms))}
            onClick={handleSubscribe} className="px-5 py-3 rounded-xl bg-amber-400 text-slate-950 font-bold disabled:opacity-40 flex gap-2 items-center">
            <Lock className="w-4 h-4" />{needsSignIn ? t("Sign in to continue") : isProcessing ? t("Processing...") : hasOpenSubscription ? t("Continue PayPal approval") : effectiveGateway === 'waffo' ? t("Continue to Waffo Checkout") : t("Subscribe with PayPal")}
          </button>}
          {!needsSignIn && <button type="button" disabled={!config?.enabled || isProcessing || sessionChanged} onClick={handleRefresh} className="px-4 py-3 rounded-xl border border-cyan-500/30">{t("Refresh status")}</button>}
        </div>
        <p className="text-[11px] text-slate-400 flex gap-2 items-center"><ShieldCheck className="w-4 h-4" />{(effectiveGateway === 'waffo' ? waffoConfig?.mode === 'test' : config?.mode === 'sandbox') ? t("Sandbox: test payments only.") : effectiveGateway === 'waffo' ? t("Recurring charges begin only after you complete checkout on Waffo.") : t("Recurring charges begin only after you approve on PayPal.")}</p>
      </div>
    </dialog>
  );
}
