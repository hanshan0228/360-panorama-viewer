import { useTranslation } from '../utils/i18n';
import { commerceMessages } from '../utils/commerceTranslations';
import { useEffect, useState } from 'react';
import { Check, Sparkles, Shield, User, Zap } from 'lucide-react';
import type { ManagedUser, SystemBillingConfig } from '../types/panorama';
import { paypalRequest, waffoRequest, type PayPalConfig, type WaffoConfig } from '../utils/commercialApi';
import { track } from '../utils/analytics';
import { RenewalTerms } from './commercial/RenewalTerms';

interface PricingTabProps {
  currentUser: ManagedUser;
  billingConfig: SystemBillingConfig;
  onChoosePlan: (plan: 'pro' | 'enterprise', cycle: 'monthly' | 'yearly') => void;
  onOpenStudio: () => void;
  onChoosePack?: (packId: string, gateway?: 'waffo' | 'paypal') => void;
  initialInterval?: 'packs' | 'monthly' | 'yearly';
}

const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

export function PricingTab({ currentUser, billingConfig, onChoosePlan, onOpenStudio, onChoosePack, initialInterval = 'monthly' }: PricingTabProps) {
  const t = useTranslation(commerceMessages);
  const [billingMode, setBillingMode] = useState<'packs' | 'monthly' | 'yearly'>(initialInterval);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [config, setConfig] = useState<PayPalConfig | null>(null);
  const [waffoConfig, setWaffoConfig] = useState<WaffoConfig | null>(null);
  const [selectedGateway, setSelectedGateway] = useState<'waffo' | 'paypal'>('paypal');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [purchasingPack, setPurchasingPack] = useState<string | null>(null);
  const guest = currentUser.id.startsWith('usr_guest');
  const packs = Object.values(config?.oneTimePacks || waffoConfig?.oneTimePacks || {}).sort((a, b) => a.credits - b.credits);

  useEffect(() => {
    const resetPackState = () => setPurchasingPack(null);
    window.addEventListener('pageshow', resetPackState);
    return () => window.removeEventListener('pageshow', resetPackState);
  }, []);

  useEffect(() => {
    track('pricing_viewed', { guest, default_interval: initialInterval });
  }, [guest, initialInterval]);

  const changeBillingMode = (interval: 'packs' | 'monthly' | 'yearly') => {
    setBillingMode(interval);
    track('pricing_interval_selected', { interval, guest });
  };

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      paypalRequest<PayPalConfig>('config'),
      typeof waffoRequest === 'function'
        ? waffoRequest<WaffoConfig>('config')
        : Promise.resolve(null as WaffoConfig | null),
    ]).then(([paypalSettled, waffoSettled]) => {
      if (!active) return;
      const paypalRes = paypalSettled.status === 'fulfilled' ? paypalSettled.value : null;
      const waffoRes = waffoSettled.status === 'fulfilled' ? waffoSettled.value : null;
      if (!paypalRes && !waffoRes) {
        const err = paypalSettled.status === 'rejected' ? paypalSettled.reason : null;
        setError(err instanceof Error ? err.message : 'Pricing is unavailable. Please try again.');
        return;
      }
      if (waffoRes) setWaffoConfig(waffoRes);
      if (paypalRes) setConfig(paypalRes);
      else if (waffoRes) setConfig({ enabled: false, mode: waffoRes.mode, plans: waffoRes.plans, oneTimePacks: waffoRes.oneTimePacks });
      if (waffoRes?.enabled) setSelectedGateway('waffo');
      else if (paypalRes?.enabled) setSelectedGateway('paypal');
    });
    return () => { active = false; };
  }, [reload]);

  const faqs = [
    ['How do credits work?', t("Each successful generation costs {cost1} credits at 1K, {cost2} at 2K, or {cost4} at 4K. A credit is not the same as one image. Failed model requests release their reserved credits.").replace("{cost1}", () => String(billingConfig.creditCostPer1K)).replace("{cost2}", () => String(billingConfig.creditCostPer2K)).replace("{cost4}", () => String(billingConfig.creditCostPer4K))],
    ['When are subscription credits added?', 'Monthly subscriptions add credits after each confirmed payment. Annual subscriptions add twelve months of credits together after the annual payment. PayPal approval alone does not grant credits.'],
    ['Can I cancel or change plans?', 'Open Manage subscription to check your status or cancel automatic renewal. Purchased credits remain. Plan changes are not automatic: review and cancel the existing renewal before starting another subscription.'],
    ['What is the difference between One-Time Packs and Subscriptions?', 'One-Time Packs give you an immediate credit allowance with no recurring charge—credits never expire and can be used anytime. Subscriptions automatically renew monthly or annually at our lowest per-credit rate for ongoing creators. Both options include full commercial rights and access to all resolutions.'],
    ['Can I use credits for one-time projects without a long-term commitment?', 'Yes. Subscriptions can be canceled at any time from your account with one click, while all purchased credits remain valid. If you only need a few panoramas for a single project, subscribe for one month, cancel immediate renewal, and use your credits whenever you need them without recurring charges.'],
    ['What happens if a generation fails or does not meet quality standards?', 'All generations undergo automated quality review. If an image fails review after two attempts or an upstream provider fails, all reserved credits are immediately refunded in full. You never pay for broken generations.'],
    ['What can I try for free?', t("New accounts receive {credits} trial credits once after email verification, subject to network and daily limits. The panorama viewer and local converters do not require a paid subscription. Actual image dimensions depend on the model; non-2:1 results are center-cropped without upscaling.").replace("{credits}", () => String(billingConfig.freeMonthlyCredits))],
  ];

  const waffoPackReady = Boolean(waffoConfig?.enabled && waffoConfig?.packsConfigured);
  const waffoSubReady = Boolean(waffoConfig?.enabled && waffoConfig?.subscriptionsConfigured);
  const paypalReady = Boolean(config?.enabled && (waffoConfig ? config.plans !== undefined : true));
  const anyPackEnabled = Boolean(waffoPackReady || config?.enabled);
  const anySubEnabled = Boolean(waffoSubReady || config?.enabled);
  const useWaffoForPack = Boolean(waffoPackReady && (selectedGateway === 'waffo' || !config?.enabled));

  const handleBuyPack = async (packId: string) => {
    const gateway: 'waffo' | 'paypal' = useWaffoForPack ? 'waffo' : 'paypal';
    const hasToken = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('panorama_server_user_token'));
    if (guest || !hasToken) {
      onChoosePack?.(packId, gateway);
      return;
    }
    setPurchasingPack(packId);
    setError('');
    try {
      const pack = config?.oneTimePacks?.[packId];
      const items = {
        item_id: packId,
        item_name: pack?.name || packId,
        value: (pack?.amountCents || 499) / 100,
        currency: 'USD',
      };
      const sourcePath = typeof window !== 'undefined' ? window.location.pathname : '';
      if (gateway === 'waffo') {
        const result = await waffoRequest<{ success: boolean; checkoutUrl: string; orderId: string }>('create-order', { packId, source: sourcePath });
        if (result.checkoutUrl) {
          track('begin_checkout', items);
          track('add_payment_info', items);
          window.location.assign(result.checkoutUrl);
          return;
        }
        throw new Error('Waffo did not return a checkout URL');
      }
      const result = await paypalRequest<{ success: boolean; approvalUrl: string; orderId: string }>('create-order', { packId, source: sourcePath });
      if (result.approvalUrl) {
        track('begin_checkout', items);
        track('add_payment_info', items);
        window.location.assign(result.approvalUrl);
      } else {
        throw new Error('PayPal did not return an approval URL');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start checkout');
      setPurchasingPack(null);
    }
  };

  return (
    <div className="space-y-9 max-w-5xl mx-auto">
      <header className="text-center space-y-4">
        <p className="text-xs font-bold uppercase tracking-widest text-cyan-300">{t("Plans & credits")}</p>
        <h1 className="text-3xl sm:text-4xl font-black text-white">{t("360° Panorama Credits & Pricing")}</h1>
        <p className="text-sm text-cyan-200/75 max-w-2xl mx-auto">{billingMode === 'packs' ? t("One-time credit packs with no subscription or recurring charge. Credits never expire and can be used at any resolution.") : t("Credit-based panorama generation with monthly or annual automatic renewal. See your total charge and credit allowance before you subscribe.")}</p>
        <div className="inline-flex flex-wrap justify-center items-center gap-2 px-4 py-3 rounded-2xl bg-slate-900 border border-cyan-500/20 text-xs">
          <User className="w-4 h-4 text-cyan-300" />
          <span>{guest ? t("Guest session") : currentUser.name}</span>
          <span className="uppercase text-cyan-300">{currentUser.plan === 'enterprise' ? t("Studio") : t(currentUser.plan)} {t("access")}</span>
          <span className="text-amber-300">{currentUser.creditsBalance.toLocaleString('en-US')} {t("credits available")}</span>
          {currentUser.plan !== 'free' && <button type="button" className="underline text-white" onClick={() => onChoosePlan(currentUser.plan === 'enterprise' ? 'enterprise' : 'pro', billingCycle)}>{t("Manage subscription")}</button>}
        </div>
        <div className="flex flex-wrap justify-center gap-2" role="group" aria-label={t("Billing interval")}>
          <button type="button" aria-pressed={billingMode === 'packs'}
            onClick={() => changeBillingMode('packs')}
            className={`px-5 py-2 rounded-xl border text-sm font-bold flex items-center gap-1.5 transition-colors ${billingMode === 'packs' ? 'bg-cyan-300 border-cyan-300 text-slate-950 shadow-md shadow-cyan-400/20' : 'border-cyan-500/30 text-cyan-100 hover:border-cyan-400/50'}`}>
            <Zap className="w-4 h-4 fill-current" />
            {t("One-Time Packs")}
          </button>
          <button type="button" aria-pressed={billingMode === 'monthly'}
            onClick={() => { changeBillingMode('monthly'); setBillingCycle('monthly'); }}
            className={`px-5 py-2 rounded-xl border text-sm font-bold transition-colors ${billingMode === 'monthly' ? 'bg-cyan-300 border-cyan-300 text-slate-950 shadow-md shadow-cyan-400/20' : 'border-cyan-500/30 text-cyan-100 hover:border-cyan-400/50'}`}>
            {t("Monthly billing")}
          </button>
          <button type="button" aria-pressed={billingMode === 'yearly'}
            onClick={() => { changeBillingMode('yearly'); setBillingCycle('yearly'); }}
            className={`px-5 py-2 rounded-xl border text-sm font-bold flex items-center gap-1.5 transition-colors ${billingMode === 'yearly' ? 'bg-cyan-300 border-cyan-300 text-slate-950 shadow-md shadow-cyan-400/20' : 'border-cyan-500/30 text-cyan-100 hover:border-cyan-400/50'}`}>
            <span>{t("Annual billing")}</span>
            {(() => {
              const pm = config?.plans?.pro?.monthly;
              const py = config?.plans?.pro?.yearly;
              const pct = pm && py && pm.amountCents > 0 ? Math.max(0, Math.round((1 - py.amountCents / (pm.amountCents * 12)) * 100)) : 0;
              return pct > 0 ? (
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-black ${billingMode === 'yearly' ? 'bg-slate-950 text-cyan-300' : 'bg-teal-400/20 text-teal-300'}`}>
                  -{pct}%
                </span>
              ) : null;
            })()}
          </button>
        </div>
      </header>

      {error && <div role="alert" className="p-4 rounded-2xl border border-red-500/40 text-red-200 text-sm">{t(error)} <button type="button" className="underline" onClick={() => { setConfig(null); setError(''); setReload(value => value + 1); }}>{t("Retry pricing")}</button></div>}
      {!config && !error && <p role="status" className="text-center text-cyan-200">{t("Loading current prices...")}</p>}
      {config && !(billingMode === 'packs' ? anyPackEnabled : anySubEnabled) && <p role="status" className="text-center text-amber-200">{t("Subscriptions are temporarily unavailable. Free tools are still available.")}</p>}
      {config && (billingMode === 'packs' ? anyPackEnabled : anySubEnabled) && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-cyan-100/90">
          <span className="text-cyan-300/80 font-semibold">{t("Accepted payment methods:")}</span>
          {(billingMode === 'packs' ? waffoPackReady : waffoSubReady) && (
            <span className="px-2.5 py-1 rounded-lg bg-slate-900/90 border border-cyan-500/25">
              {billingMode === 'packs'
                ? t("Visa / Mastercard · Apple Pay · Google Pay · Alipay · WeChat Pay")
                : t("Visa / Mastercard · Apple Pay · Google Pay")}
            </span>
          )}
          {paypalReady && config?.enabled && (
            <span className="px-2.5 py-1 rounded-lg bg-slate-900/90 border border-amber-400/30 text-amber-200">
              {'PayPal'}
            </span>
          )}
        </div>
      )}
      {billingMode === 'packs' && waffoPackReady && paypalReady && config?.enabled && (
        <div className="flex justify-center gap-2">
          <button type="button" onClick={() => setSelectedGateway('waffo')}
            className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${selectedGateway === 'waffo' ? 'bg-cyan-300 border-cyan-300 text-slate-950' : 'border-cyan-500/30 text-cyan-200'}`}>
            {t("Cards · Apple Pay · Google Pay · Alipay · WeChat Pay (via Waffo)")}
          </button>
          <button type="button" onClick={() => setSelectedGateway('paypal')}
            className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${selectedGateway === 'paypal' ? 'bg-amber-400 border-amber-400 text-slate-950' : 'border-cyan-500/30 text-cyan-200'}`}>
            {'PayPal'}
          </button>
        </div>
      )}

      {billingMode === 'packs' ? (
        <div className="space-y-5">
          {currentUser.plan === 'free' && anySubEnabled && config?.plans?.pro?.monthly && !error && (() => {
            const proOffer = config.plans.pro.monthly;
            const proPrice = money(proOffer.amountCents);
            const proCredits = proOffer.credits;
            const proPer = (proOffer.amountCents / 100 / Math.max(1, proCredits)).toFixed(2);
            const starterPack = packs[0];
            const starterPerCents = starterPack && starterPack.credits > 0 ? starterPack.amountCents / starterPack.credits : 499 / 25;
            const proPerCents = proCredits > 0 ? proOffer.amountCents / proCredits : 990 / 120;
            const savePct = Math.max(0, Math.round((1 - proPerCents / starterPerCents) * 100));
            return (
              <div className="glass-panel rounded-3xl border border-cyan-300/70 bg-gradient-to-r from-cyan-950/45 via-blue-950/35 to-slate-900/80 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-lg shadow-cyan-500/10">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-cyan-300 text-slate-950">
                      {t("Pro Creator")}
                    </span>
                    {savePct > 0 && (
                      <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-teal-500/20 border border-teal-400/40 text-teal-200">
                        {t("Save {percent}% vs Starter Pack").replace("{percent}", () => String(savePct))}
                      </span>
                    )}
                  </div>
                  <p className="text-base font-bold text-white">
                    {proPrice} / {t("month")} · {t("{credits} credits every month").replace("{credits}", () => String(proCredits))}{' '}
                    <span className="text-xs font-semibold text-teal-300">(${proPer} / {t("credit")})</span>
                  </p>
                  <p className="text-xs text-cyan-200/80">{t("Cancel anytime in 1 click from your account")}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onChoosePlan('pro', 'monthly')}
                  className="px-5 py-3 rounded-xl bg-cyan-300 hover:bg-cyan-200 text-slate-950 font-bold text-sm shrink-0 cursor-pointer shadow-md shadow-cyan-400/20"
                >
                  {guest ? t("Sign in to choose Pro Creator") : t("Subscribe & save")}
                </button>
              </div>
            );
          })()}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
          <section aria-labelledby="free-plan-title" className="glass-panel rounded-3xl border border-cyan-500/20 p-6 flex flex-col gap-5">
            <h2 id="free-plan-title" className="text-xl font-bold text-white">{t("Free Explorer")}</h2>
            <p className="text-3xl font-black text-white">$0</p>
            <p className="text-sm text-cyan-200">{t("No subscription required.")}</p>
            <ul className="space-y-3 text-sm text-sky-100 flex-1">
              {[t("{credits} starter credits after email verification (once per account)").replace("{credits}", () => String(billingConfig.freeMonthlyCredits)), '360° panorama viewer', 'Local cubemap and metadata tools', '1K & 2K AI generation with PNG export'].map(feature => <li key={feature} className="flex gap-2"><Check className="w-4 h-4 shrink-0 text-cyan-300" />{t(feature)}</li>)}
            </ul>
            <button type="button" onClick={onOpenStudio} className="w-full py-3 border border-cyan-500/30 rounded-xl text-cyan-100 font-bold">{t("Open free tools")}</button>
          </section>

          {packs.map((pack, index) => {
            const amountCents = pack.amountCents;
            const credits = pack.credits;
            const isPopular = Boolean(pack.popular);
            const isBuying = purchasingPack === pack.id;
            return (
              <section key={pack.id} aria-labelledby={`${pack.id}-title`} className={`glass-panel rounded-3xl border p-6 flex flex-col gap-5 relative ${isPopular ? 'border-cyan-300 bg-cyan-950/25 shadow-lg shadow-cyan-500/10' : 'border-cyan-500/20'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id={`${pack.id}-title`} className="text-xl font-bold text-white">{t(pack.name)}</h2>
                  {isPopular ? (
                    <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-cyan-300 text-slate-950">{t("Popular")}</span>
                  ) : (
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-cyan-900/60 border border-cyan-500/30 text-cyan-200">{index === packs.length - 1 && packs.length > 1 ? t("Best value") : t("One-time")}</span>
                  )}
                </div>
                <div className="space-y-1">
                  <p className="text-3xl font-black text-white">{money(amountCents)} <span className="text-xs font-normal text-cyan-200">{t("One-time payment")}</span></p>
                  <p className="text-xs text-cyan-200 min-h-8">{t("No recurring charge · Credits never expire")} · <span className="text-cyan-300 font-semibold">${(amountCents / 100 / Math.max(1, credits)).toFixed(2)} / {t("credit")}</span></p>
                </div>
                <ul className="space-y-3 text-sm text-sky-100 flex-1">
                  {[
                    t("{credits} credits per payment").replace("{credits}", () => String(credits)),
                    '1K, 2K and 4K output options',
                    'PNG and HDR export tools',
                    'Commercial usage rights',
                    'No subscription or renewal obligations',
                  ].map(feature => <li key={feature} className="flex gap-2"><Check className="w-4 h-4 shrink-0 text-cyan-300" />{t(feature)}</li>)}
                </ul>
                <p className="text-xs text-cyan-200/75">
                  {billingConfig.creditCostPer2K > 0 && billingConfig.creditCostPer4K > 0
                    ? t("About {count2} images at 2K, or {count4} at 4K, if all credits use that tier.").replace("{count2}", () => String(Math.floor(credits / billingConfig.creditCostPer2K))).replace("{count4}", () => String(Math.floor(credits / billingConfig.creditCostPer4K)))
                    : t("Generation costs depend on resolution.")}
                </p>
                <button type="button" disabled={!anyPackEnabled || Boolean(error) || isBuying} onClick={() => handleBuyPack(pack.id)}
                  className="w-full py-3 rounded-xl bg-cyan-300 hover:bg-cyan-200 text-slate-950 font-bold transition-all disabled:opacity-40 flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-cyan-400/20">
                  {isBuying ? (
                    <span>{t("Processing...")}</span>
                  ) : guest ? (
                    <span>{t("Sign in to buy {name}").replace("{name}", () => t(pack.name))}</span>
                  ) : (
                    <span>{t("Buy {credits} credits").replace("{credits}", () => String(credits))} ({money(amountCents)})</span>
                  )}
                </button>
              </section>
            );
          })}
          </div>
        </div>
      ) : (
      <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        <section aria-labelledby="free-plan-title" className="glass-panel rounded-3xl border border-cyan-500/20 p-6 flex flex-col gap-5">
          <h2 id="free-plan-title" className="text-xl font-bold text-white">{t("Free Explorer")}</h2>
          <p className="text-3xl font-black text-white">$0</p>
          <p className="text-sm text-cyan-200">{t("No subscription required.")}</p>
          <ul className="space-y-3 text-sm text-sky-100 flex-1">
            {[t("{credits} starter credits after email verification (once per account)").replace("{credits}", () => String(billingConfig.freeMonthlyCredits)), '360° panorama viewer', 'Local cubemap and metadata tools', '1K & 2K AI generation with PNG export'].map(feature => <li key={feature} className="flex gap-2"><Check className="w-4 h-4 shrink-0 text-cyan-300" />{t(feature)}</li>)}
          </ul>
          <button type="button" onClick={onOpenStudio} className="w-full py-3 border border-cyan-500/30 rounded-xl text-cyan-100 font-bold">{t("Open free tools")}</button>
        </section>

        {(['pro', 'enterprise'] as const).map(plan => {
          const offer = config?.plans?.[plan]?.[billingCycle];
          const monthly = config?.plans?.[plan]?.monthly;
          const savings = offer && monthly && billingCycle === 'yearly' && monthly.amountCents > 0 ? Math.max(0, Math.round((1 - offer.amountCents / (monthly.amountCents * 12)) * 100)) : 0;
          const starterPack = packs[0];
          const proVsPackSavePct = plan === 'pro' && offer && offer.credits > 0 && starterPack && starterPack.credits > 0
            ? Math.max(0, Math.round((1 - (offer.amountCents / offer.credits) / (starterPack.amountCents / starterPack.credits)) * 100))
            : 0;
          const title = plan === 'pro' ? t("Pro Creator") : t("Studio");
          const current = currentUser.plan === plan;
          const perCredit = offer && offer.credits > 0 ? (offer.amountCents / 100 / offer.credits).toFixed(2) : null;
          return <section key={plan} aria-labelledby={`${plan}-plan-title`} className={`glass-panel rounded-3xl border p-6 flex flex-col gap-5 ${plan === 'pro' ? 'border-cyan-300 bg-cyan-950/25 shadow-lg shadow-cyan-500/10' : 'border-cyan-500/20'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={`${plan}-plan-title`} className="text-xl font-bold text-white">{t(title)}</h2>
              {current ? (
                <span className="text-xs rounded-full px-2 py-1 bg-cyan-400/20 text-cyan-200">{t("Current access")}</span>
              ) : plan === 'pro' ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-cyan-300 text-slate-950">{t("Recommended")}</span>
                  {proVsPackSavePct > 0 && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-500/20 border border-teal-400/40 text-teal-200">
                      {t("Save {percent}% vs Starter Pack").replace("{percent}", () => String(proVsPackSavePct))}
                    </span>
                  )}
                </div>
              ) : null}
            </div>
            <div className="space-y-1">
              <p className="text-3xl font-black text-white">{offer ? money(offer.amountCents) : '—'} <span className="text-xs font-normal text-cyan-200">{t("USD /")} {billingCycle === 'yearly' ? t("year") : t("month")}</span></p>
              <p className="text-xs text-cyan-200 min-h-8">
                {offer ? billingCycle === 'yearly' ? t("{amount} charged once each year · {monthly}/month equivalent").replace("{amount}", () => String(money(offer.amountCents))).replace("{monthly}", () => String(money(offer.amountCents / 12))) : t("{amount} charged each month").replace("{amount}", () => String(money(offer.amountCents))) : t("Prices are loaded from the payment server.")}
                {perCredit && <span className="text-teal-300 font-semibold"> · ${perCredit} / {t("credit")}</span>}
              </p>
              {savings > 0 && <p className="text-xs text-teal-300">{t("Save {percent}% compared with 12 monthly payments").replace("{percent}", () => String(savings))}</p>}
            </div>
            <ul className="space-y-3 text-sm text-sky-100 flex-1">
              {[offer ? t("{credits} credits per {cycle} payment").replace("{credits}", () => String(offer.credits.toLocaleString('en-US'))).replace("{cycle}", () => String(billingCycle === 'yearly' ? t('annual') : t('monthly'))) : t("Credits shown after pricing loads"), '1K, 2K and 4K output options', 'PNG and HDR export tools', 'Commercial usage rights', 'Cancel automatic renewal from your account'].map(feature => <li key={feature} className="flex gap-2"><Check className="w-4 h-4 shrink-0 text-cyan-300" />{t(feature)}</li>)}
            </ul>
            <p className="text-xs text-cyan-200/75">{offer && billingConfig.creditCostPer2K > 0 && billingConfig.creditCostPer4K > 0 ? t("About {count2} images at 2K, or {count4} at 4K, if all credits use that tier.").replace("{count2}", () => String(Math.floor(offer.credits / billingConfig.creditCostPer2K).toLocaleString('en-US'))).replace("{count4}", () => String(Math.floor(offer.credits / billingConfig.creditCostPer4K).toLocaleString('en-US'))) : t("Generation costs depend on resolution.")}</p>
            {offer && <RenewalTerms id={`${plan}-renewal-terms`} amountCents={offer.amountCents} cycle={billingCycle} gateway={waffoSubReady && paypalReady ? 'both' : waffoSubReady ? 'waffo' : 'paypal'} />}
            <button type="button" aria-describedby={offer ? `${plan}-renewal-terms` : undefined} disabled={!anySubEnabled || !offer || Boolean(error)} onClick={() => onChoosePlan(plan, billingCycle)} className="w-full py-3 rounded-xl bg-cyan-300 text-slate-950 font-bold disabled:opacity-40">
              {current ? t("Manage subscription") : currentUser.plan !== 'free' ? t("Review plan options") : guest ? t("Sign in to choose {plan}").replace("{plan}", () => String(t(title))) : t("Choose {plan}").replace("{plan}", () => String(t(title)))}
            </button>
          </section>;
        })}
      </div>
      {packs.length > 0 && anyPackEnabled && !error && (
        <div className="rounded-2xl border border-cyan-500/20 bg-slate-900/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-cyan-100/90">
            {t("Just need a one-time project pack?")} {t(packs[0].name)}: {packs[0].credits} {t("credits")} ({money(packs[0].amountCents)})
          </span>
          <button
            type="button"
            onClick={() => changeBillingMode('packs')}
            className="px-3.5 py-1.5 rounded-xl border border-cyan-400/40 text-cyan-200 hover:text-white hover:bg-cyan-500/15 font-bold cursor-pointer"
          >
            {t("View one-time packs")}
          </button>
        </div>
      )}
      </div>
      )}
      <p className="text-center text-xs text-slate-300"><Sparkles className="inline w-4 h-4 mr-1" />{t("Payments are processed via Waffo or PayPal. Credits arrive only after payment confirmation.")}</p>
      <p className="text-center text-xs text-cyan-200/70">{t("AI panorama generation is powered by Iris360 native 360° equirectangular models (text-to-360 & photo-to-360) via fal.ai.")}</p>
      <section className="space-y-3 border-t border-cyan-500/20 pt-7" aria-labelledby="pricing-faq-title">
        <h2 id="pricing-faq-title" className="font-bold text-lg text-white flex gap-2 items-center"><Shield className="w-4 h-4 text-cyan-300" />{t("Before you subscribe")}</h2>
        {faqs.map(([question, answer]) => <details key={question} className="rounded-2xl border border-cyan-500/20 p-4 text-sm text-cyan-100"><summary className="font-bold cursor-pointer">{t(question)}</summary><p className="pt-3 text-cyan-200/80">{t(answer)}</p></details>)}
      </section>
    </div>
  );
}
