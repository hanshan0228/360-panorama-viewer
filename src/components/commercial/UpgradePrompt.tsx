import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../utils/i18n';
import { generatorMessages } from '../../utils/generatorTranslations';
import { Check, Copy, Gift, Sparkles, X, Zap } from 'lucide-react';
import { track } from '../../utils/analytics';

interface UpgradePromptProps {
  isOpen: boolean;
  onClose: () => void;
  resultUrl?: string | null;
  costPer2K: number;
  packCredits?: number;
  packPriceCents?: number;
  proPriceCents?: number;
  proCredits?: number;
  hasPurchasedBefore?: boolean;
  upgradeFeature?: string | null;
  referralEnabled?: boolean;
  referralCode?: string;
  referralInvitedCount?: number;
  referralCreditsEarned?: number;
  referralRewardEach?: number;
  referralMonthlyCap?: number;
  onBuyPack: () => void;
  onSubscribe: () => void;
  onSeePlans: () => void;
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function UpgradePrompt({
  isOpen,
  onClose,
  resultUrl,
  costPer2K,
  // Defaults mirror the server catalog; callers pass live values when they have them.
  packCredits = 25,
  packPriceCents = 499,
  proPriceCents = 990,
  proCredits = 120,
  hasPurchasedBefore = false,
  upgradeFeature = null,
  referralEnabled = true,
  referralCode = '',
  referralInvitedCount = 0,
  referralCreditsEarned = 0,
  referralRewardEach = 3,
  referralMonthlyCap = 10,
  onBuyPack,
  onSubscribe,
  onSeePlans,
}: UpgradePromptProps) {
  const t = useTranslation(generatorMessages);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    else if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  if (!isOpen) return null;

  const extraPanoramas = costPer2K > 0 ? Math.floor(packCredits / costPer2K) : 0;
  const packPerCredit = (packPriceCents / 100 / Math.max(1, packCredits)).toFixed(2);
  const proPerCredit = (proPriceCents / 100 / Math.max(1, proCredits)).toFixed(2);
  const savePercent = Math.max(0, Math.round((1 - (proPriceCents / proCredits) / (packPriceCents / packCredits)) * 100));

  const packCard = (primary: boolean) => (
    <div className={primary ? 'rounded-xl border border-cyan-400/40 bg-cyan-950/25 p-4 space-y-2' : 'rounded-xl border border-cyan-500/25 bg-slate-900/40 p-3.5 space-y-2'}>
      <div className="flex items-center justify-between text-[11px] font-semibold text-cyan-300">
        <span>{t("Best for a single project")}</span>
        <span>{t("No subscription")}</span>
      </div>
      <button
        type="button"
        onClick={() => { onClose(); onBuyPack(); }}
        className={primary
          ? 'w-full py-3 rounded-xl bg-cyan-300 hover:bg-cyan-200 text-slate-950 font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-cyan-400/20'
          : 'w-full py-2.5 rounded-xl border border-cyan-400/45 text-cyan-100 font-bold hover:bg-cyan-500/15 transition-colors cursor-pointer'}
      >
        {primary && <Zap className="w-4 h-4 fill-current" />}
        <span>{t("Buy {credits} credits for {price}").replace("{credits}", () => String(packCredits)).replace("{price}", () => money(packPriceCents))}</span>
      </button>
      <p className="text-center text-[11px] text-cyan-200/75">
        {t("One-time payment · ${per}/credit · about {count} more panoramas").replace("{per}", () => packPerCredit).replace("{count}", () => String(extraPanoramas))}
      </p>
      {primary && (
        <p className="text-center text-[11px] text-emerald-300/80">
          {t("Credits never expire · Automatic refund if quality check fails")}
        </p>
      )}
    </div>
  );

  const subCard = (primary: boolean) => (
    <div className={primary ? 'rounded-xl border border-teal-300/60 bg-teal-950/30 p-4 space-y-2' : 'rounded-xl border border-teal-400/40 bg-teal-950/20 p-4 space-y-2'}>
      <div className="flex items-center justify-between text-[11px] font-semibold text-teal-300">
        <span>{t("Best for ongoing creators · Save {percent}% (${per}/cr)").replace("{percent}", () => String(savePercent)).replace("{per}", () => proPerCredit)}</span>
        <span>{t("Cancel anytime")}</span>
      </div>
      <button
        type="button"
        onClick={() => { onClose(); onSubscribe(); }}
        className={primary
          ? 'w-full py-3 rounded-xl bg-cyan-300 hover:bg-cyan-200 text-slate-950 font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-cyan-400/20'
          : 'w-full py-3 rounded-xl bg-teal-400/20 border border-teal-300/60 text-white font-bold hover:bg-teal-400/30 transition-colors cursor-pointer'}
      >
        {primary && <Zap className="w-4 h-4 fill-current" />}
        {t("Subscribe — {price}/mo").replace("{price}", () => money(proPriceCents))}
      </button>
      <p className="text-center text-[11px] text-cyan-200/75">{t("{credits} credits/month · 512 MiB cloud library · 1-click cancel").replace("{credits}", () => String(proCredits))}</p>
    </div>
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="upgrade-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      className="app-dialog m-auto p-0 w-[calc(100%-1.5rem)] sm:w-[calc(100%-2rem)] max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain bg-[#030d1d] border border-cyan-500/30 rounded-3xl text-sky-100 backdrop:bg-slate-950/80 backdrop:backdrop-blur-md"
    >
      <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Sparkles className="w-6 h-6 text-cyan-300 mb-3" />
            <h2 id="upgrade-title" className="text-lg font-bold text-white">
              {upgradeFeature ? t("Unlock {feature}").replace("{feature}", () => upgradeFeature) : t("You're out of credits.")}
            </h2>
            <p className="text-sm text-cyan-200/80 mt-1">
              {upgradeFeature
                ? t("Buy any credit pack from {price} or subscribe to unlock 4K, .HDR, VR JPG & Game-Ready exports.").replace("{price}", () => money(packPriceCents))
                : resultUrl
                  ? t("Your panorama is ready to download. Keep creating with more credits.")
                  : t("Add credits to keep generating panoramas.")}
            </p>
          </div>
          <button type="button" aria-label={t("Close")} onClick={onClose} className="p-2 rounded-xl hover:bg-cyan-500/15">
            <X className="w-5 h-5" />
          </button>
        </div>

        {resultUrl && (
          <img src={resultUrl} alt={t("Your last generated panorama")} className="w-full h-32 object-cover rounded-xl border border-cyan-500/20" />
        )}

        {hasPurchasedBefore ? (
          <>
            {subCard(true)}
            {packCard(false)}
          </>
        ) : (
          <>
            {packCard(true)}
            {subCard(false)}
          </>
        )}

        {referralEnabled && referralCode && referralRewardEach > 0 && !upgradeFeature && (
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-950/25 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                <Gift className="w-3.5 h-3.5 shrink-0" />
                <span>{t("Earn +{credits} free credits per friend").replace("{credits}", () => String(referralRewardEach))}</span>
              </div>
              {referralInvitedCount > 0 && (
                <span className="text-[10px] font-mono text-emerald-200/80">
                  {referralInvitedCount} invited · +{referralCreditsEarned} cr
                </span>
              )}
            </div>
            <p className="text-[11px] text-emerald-100/75">
              {t("Share your invite link. When a friend verifies their account, you both get +{credits} credits (up to {cap}/mo).")
                .replace("{credits}", () => String(referralRewardEach))
                .replace("{cap}", () => String(referralRewardEach * referralMonthlyCap))}
            </p>
            <button
              type="button"
              onClick={() => {
                const inviteUrl = `${window.location.origin}/?ref=${encodeURIComponent(referralCode)}`;
                void navigator.clipboard?.writeText(inviteUrl).then(() => {
                  setCopiedInvite(true);
                  track('referral_link_copied', { source: 'upgrade_prompt' });
                  setTimeout(() => setCopiedInvite(false), 2500);
                }).catch(() => {});
              }}
              className="w-full py-2 px-3 rounded-lg border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedInvite ? t("Invite link copied!") : t("Copy invite link (+{credits} credits each)").replace("{credits}", () => String(referralRewardEach))}</span>
            </button>
          </div>
        )}

        <div className="flex items-center justify-between text-xs">
          <button type="button" onClick={onSeePlans} className="underline text-cyan-300 hover:text-white">{t("See all plans")}</button>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">{t("Not now")}</button>
        </div>
      </div>
    </dialog>
  );
}
