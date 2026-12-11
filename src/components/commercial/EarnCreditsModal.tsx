import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Gift, Globe2, Share2, Sparkles, X } from 'lucide-react';
import { useTranslation } from '../../utils/i18n';
import { generatorMessages } from '../../utils/generatorTranslations';
import { track } from '../../utils/analytics';
import type { ManagedUser } from '../../types/panorama';

interface EarnCreditsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: ManagedUser;
  onOpenAuth: () => void;
  onOpenStudioShare: () => void;
}

export function EarnCreditsModal({
  isOpen,
  onClose,
  currentUser,
  onOpenAuth,
  onOpenStudioShare,
}: EarnCreditsModalProps) {
  const t = useTranslation(generatorMessages);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    else if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  if (!isOpen) return null;

  const isGuest = currentUser.id.startsWith('usr_guest');
  const referralCode = currentUser.referralCode || (!isGuest ? currentUser.id.replace(/^usr_/, '') : '');
  const rewardEach = currentUser.referralStats?.rewardPerInvite ?? 3;
  const monthlyCap = currentUser.referralStats?.monthlyCap ?? 10;
  const maxMonthlyCredits = rewardEach * monthlyCap;
  const invitedCount = currentUser.referralStats?.invitedCount ?? 0;
  const creditsEarned = currentUser.referralStats?.creditsEarned ?? 0;
  const monthlyRemaining = currentUser.referralStats?.monthlyRemaining ?? monthlyCap;
  const usedThisMonth = Math.max(0, monthlyCap - monthlyRemaining);
  const progressPct = monthlyCap > 0 ? Math.min(100, Math.round((usedThisMonth / monthlyCap) * 100)) : 0;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://360panoramaviewer.com';
  const inviteUrl = referralCode ? `${origin}/?ref=${encodeURIComponent(referralCode)}` : origin;

  const copyInvite = () => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(inviteUrl).then(() => {
      setCopied(true);
      track('referral_link_copied', { source: 'earn_modal' });
      setTimeout(() => setCopied(false), 2500);
    }).catch(() => {});
  };

  const shareText = `Generate & explore interactive 360° AI panoramas and 3D globes in your browser — use my invite link for +${rewardEach} bonus credits:`;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="earn-credits-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="app-dialog m-auto p-0 w-[calc(100%-1.5rem)] sm:w-[calc(100%-2rem)] max-w-lg max-h-[90dvh] overflow-y-auto overscroll-contain bg-[#030e20] border border-emerald-400/40 rounded-3xl text-sky-100 shadow-[0_0_60px_rgba(16,185,129,0.2)] backdrop:bg-slate-950/80 backdrop:backdrop-blur-md"
    >
      <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold">
              <Gift className="w-3.5 h-3.5" />
              <span>{t("FREE CREDITS PROGRAM")}</span>
            </div>
            <h2 id="earn-credits-title" className="text-xl font-black text-white">
              {t("Earn up to +{max} free credits every month").replace("{max}", () => String(maxMonthlyCredits))}
            </h2>
            <p className="text-xs text-cyan-200/80">
              {t("Invite friends or publish a panorama to the community showcase — credits stack automatically.")}
            </p>
          </div>
          <button
            type="button"
            aria-label={t("Close")}
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Task 1: Bilateral Referral */}
        <div className="rounded-2xl border border-emerald-400/40 bg-gradient-to-br from-emerald-950/50 via-[#041b2d] to-cyan-950/40 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-lg bg-emerald-400 text-slate-950 text-xs font-black">
                +{rewardEach} CR EACH
              </span>
              <span className="text-sm font-bold text-white">{t("Invite a friend")}</span>
            </div>
            {!isGuest && (
              <span className="text-[11px] font-mono text-emerald-300">
                {invitedCount} invited · +{creditsEarned} cr
              </span>
            )}
          </div>

          <p className="text-xs text-emerald-100/80 leading-relaxed">
            {t("Send your personal link. As soon as your friend signs up and verifies their email, you both get +{credits} credits instantly.")
              .replace("{credits}", () => String(rewardEach))}
          </p>

          {isGuest ? (
            <button
              type="button"
              onClick={() => { onClose(); onOpenAuth(); }}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 font-extrabold text-sm cursor-pointer shadow-lg shadow-emerald-500/25 transition-all"
            >
              {t("Create a free account to get your invite link")}
            </button>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  readOnly
                  value={inviteUrl}
                  onFocus={(e) => e.target.select()}
                  aria-label={t("Your invite link")}
                  className="w-full rounded-xl border border-emerald-400/35 bg-slate-950/90 px-3 py-2 text-xs font-mono text-emerald-100 select-all"
                />
                <button
                  type="button"
                  onClick={copyInvite}
                  className="shrink-0 px-3.5 py-2.5 sm:py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-95"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? t("Copied!") : t("Copy")}</span>
                </button>
              </div>

              {/* Monthly Progress Bar */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-emerald-200/75">
                  <span>{t("30-day invite reward progress")}</span>
                  <span className="font-mono">{usedThisMonth * rewardEach} / {maxMonthlyCredits} cr</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {/* One-click Social Share Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(inviteUrl)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => track('referral_social_click', { platform: 'x' })}
                  className="flex-1 min-w-[96px] text-center py-2 px-3 rounded-xl border border-cyan-400/30 bg-slate-950/70 hover:bg-cyan-400/15 text-cyan-200 text-xs font-semibold transition-colors"
                >
                  {t("Post on X")}
                </a>
                <a
                  href={`https://www.reddit.com/submit?url=${encodeURIComponent(inviteUrl)}&title=${encodeURIComponent('Free interactive 360° panorama & 3D globe generator in browser')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => track('referral_social_click', { platform: 'reddit' })}
                  className="flex-1 min-w-[96px] text-center py-2 px-3 rounded-xl border border-cyan-400/30 bg-slate-950/70 hover:bg-cyan-400/15 text-cyan-200 text-xs font-semibold transition-colors"
                >
                  {t("Share on Reddit")}
                </a>
                <a
                  href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`${shareText} ${inviteUrl}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => track('referral_social_click', { platform: 'whatsapp' })}
                  className="flex-1 min-w-[96px] text-center py-2 px-3 rounded-xl border border-cyan-400/30 bg-slate-950/70 hover:bg-cyan-400/15 text-cyan-200 text-xs font-semibold transition-colors"
                >
                  WhatsApp
                </a>
              </div>
            </>
          )}
        </div>

        {/* Task 2: Daily Showcase Publish */}
        <div className="rounded-2xl border border-cyan-400/25 bg-slate-900/60 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 flex-1 min-w-[200px]">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-lg bg-cyan-400/20 text-cyan-300 border border-cyan-400/40 text-[11px] font-bold">
                +1 CR / DAY
              </span>
              <span className="text-sm font-bold text-white flex items-center gap-1.5">
                <Globe2 className="w-3.5 h-3.5 text-cyan-400" />
                <span>{t("Publish to Showcase")}</span>
              </span>
            </div>
            <p className="text-xs text-slate-300">
              {t("Tick \"List publicly in Showcase\" when sharing any panorama to claim +1 bonus credit once per day.")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { onClose(); onOpenStudioShare(); }}
            className="shrink-0 px-3.5 py-2 rounded-xl border border-cyan-400/40 bg-cyan-400/15 hover:bg-cyan-400/25 text-cyan-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{t("Share now")}</span>
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            <span>{t("Every panorama share link also carries your invite code automatically.")}</span>
          </span>
        </div>
      </div>
    </dialog>
  );
}
