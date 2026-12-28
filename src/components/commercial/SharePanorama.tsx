import { useLanguage, useTranslation } from '../../utils/i18n';
import { commerceMessages } from '../../utils/commerceTranslations';
import { preparePanoramaShare } from "../../utils/imageOptimizer";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Share2 } from "lucide-react";
import { SphereViewer } from "../SphereViewer";
import { EmbedModal } from "./EmbedModal";
import { combineAbortSignals } from "../../utils/abortSignal";
import { track } from "../../utils/analytics";

type Share = { id: string; title: string; width: number; height: number; allowDownload: boolean; listed?: boolean; views?: number; featured?: boolean; createdAt: number; revoked?: boolean };
const getSubpath = () => {
  if (typeof window === "undefined" || !window.location || typeof window.location.pathname !== "string") return "";
  const pathname = window.location.pathname;
  const sIndex = pathname.indexOf("/s/");
  if (sIndex > 0) return pathname.slice(0, sIndex);
  if (window.location.hostname?.endsWith(".github.io")) {
    const parts = pathname.split("/").filter(Boolean);
    if (parts.length > 0 && (parts[0] === "360-panorama-viewer" || parts[0] === "panorama-generator")) return `/${parts[0]}`;
  }
  return "";
};
const linkFor = (id: string, lang = "en", refCode = "") => {
  const params = new URLSearchParams();
  if (lang !== "en") params.set("lang", lang);
  if (refCode) params.set("ref", refCode);
  const qs = params.toString();
  return `${typeof window !== "undefined" && window.location ? window.location.origin : ""}${getSubpath()}/s/${id}${qs ? `?${qs}` : ""}`;
};
const button = "rounded-xl border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-40 disabled:cursor-wait";

async function shareApi(token: string | null, path = "", init: RequestInit = {}, signal?: AbortSignal) {
  if (localStorage.getItem("panorama_server_user_token") !== token) throw new Error("Account changed. Reopen sharing.");
  const response = await fetch(`/api/shares${path}`, { ...init,
    signal: combineAbortSignals([AbortSignal.timeout(90000), ...(signal ? [signal] : [])]),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Sharing request failed");
  return data;
}

async function uploadShareThumbnail(id: string, source: Blob, token: string): Promise<void> {
  if (!token || typeof createImageBitmap !== "function") return;
  const bitmap = await createImageBitmap(source);
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let thumbnail = "";
    for (const width of [480, 320, 240]) {
      canvas.width = Math.min(width, bitmap.width);
      canvas.height = Math.max(1, Math.round(canvas.width / 2));
      ctx.fillStyle = "#0b1115";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.78, 0.6, 0.42]) {
        const candidate = canvas.toDataURL("image/jpeg", quality);
        if (candidate.startsWith("data:image/jpeg;base64,") && JSON.stringify({ thumbnail: candidate }).length <= 28 * 1024) {
          thumbnail = candidate;
          break;
        }
      }
      if (thumbnail) break;
    }
    if (!thumbnail || localStorage.getItem("panorama_server_user_token") !== token) return;
    await fetch(`/api/shares/${id}/thumbnail`, {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ thumbnail }),
    });
  } finally {
    bitmap.close();
  }
}

export function SharePanoramaModal({
  isOpen,
  onClose,
  imageUrl,
  prompt,
  accountId,
}: {
  isOpen: boolean;
  onClose: () => void;
  imageUrl: string;
  prompt?: string;
  accountId: string;
}) {
  const t = useTranslation(commerceMessages);
  const [lang] = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [title, setTitle] = useState(() => (prompt || "").trim().slice(0, 80) || t("My panorama"));
  const [allowDownload, setAllowDownload] = useState(true);
  const [listed, setListed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<string | { width: number; height: number; compressed: boolean }>("");
  const [embedShareId, setEmbedShareId] = useState<string | null>(null);
  const [newlyCreatedShareId, setNewlyCreatedShareId] = useState<string | null>(null);
  const [newlyCreatedUrl, setNewlyCreatedUrl] = useState<string | null>(null);
  const refCode = accountId && !accountId.startsWith("usr_guest") ? accountId.replace(/^usr_/, "") : "";
  const currentShareUrl = newlyCreatedShareId ? linkFor(newlyCreatedShareId, lang, refCode) : newlyCreatedUrl;
  const token = localStorage.getItem("panorama_server_user_token");

  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const abort = new AbortController();
    controller.current = abort;
    // oxlint-disable-next-line react/set-state-in-effect
    setShares([]); setError(""); setNotice(""); setEmbedShareId(null); setNewlyCreatedShareId(null); setNewlyCreatedUrl(null);
    setTitle((prompt || "").trim().slice(0, 80) || t("My panorama"));
    setListed(false);
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!token || accountId?.startsWith("usr_guest")) {
      setBusy(false);
      return () => { abort.abort(); dialog.current?.close(); previousFocus?.focus(); };
    }
    setBusy(true);
    void shareApi(token, "", {}, abort.signal).then(data => {
      if (!abort.signal.aborted) setShares(data.shares || []);
    }).catch(err => { if (!abort.signal.aborted) setError(err.message); })
      .finally(() => { if (!abort.signal.aborted) setBusy(false); });
    const node = dialog.current;
    return () => { abort.abort(); node?.close(); previousFocus?.focus(); };
    // ponytail: capture the default title on opening; language changes must preserve this draft and session.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, accountId, token, imageUrl, prompt]);

  const run = async (action: (signal: AbortSignal) => Promise<void>) => {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || localStorage.getItem("panorama_server_user_token") !== token) return;
    setBusy(true); setError(""); setNotice("");
    try { await action(signal); }
    catch (err) { if (!signal.aborted && localStorage.getItem("panorama_server_user_token") === token) setError(err instanceof Error ? err.message : "Sharing failed"); }
    finally { if (!signal.aborted && localStorage.getItem("panorama_server_user_token") === token) setBusy(false); }
  };

  const upload = () => run(async signal => {
    if (!title.trim() || title.trim().length > 100) throw new Error("Enter a title up to 100 characters.");
    const response = await fetch(imageUrl, { signal: combineAbortSignals([signal, AbortSignal.timeout(45000)]) });
    if (!response.ok) throw new Error("The panorama could not be loaded.");
    const prepared = await preparePanoramaShare(await response.blob(), signal);
    const { blob } = prepared;
    signal.throwIfAborted();
    const query = new URLSearchParams({ title: title.trim(), allowDownload: allowDownload ? "1" : "0", listed: listed ? "1" : "0" });
    const data = await shareApi(token, `?${query}`, { method: "POST", headers: { "Content-Type": blob.type }, body: blob }, signal);
    if (signal.aborted || localStorage.getItem("panorama_server_user_token") !== token) return;
    const newShare = data.share;
    const shareUrl = linkFor(newShare.id, lang, refCode);
    const bonus = Number(data.showcaseBonusCredits || 0);
    if (bonus > 0) window.dispatchEvent(new CustomEvent("panorama-user-refresh"));
    void uploadShareThumbnail(newShare.id, blob, token || "").catch(() => {});
    track('panorama_share_created', { listed, allowDownload, showcaseBonusCredits: bonus });
    setShares(prev => [newShare, ...prev.filter(row => row.id !== newShare.id)]);
    setNewlyCreatedShareId(newShare.id);
    setNewlyCreatedUrl(shareUrl);

    let copied = false;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (bonus > 0) {
      setNotice(`+${bonus} credit earned for publishing to Showcase! Link ${copied ? 'copied to clipboard.' : 'ready above.'}`);
    } else {
      setNotice(copied
        ? { width: prepared.width, height: prepared.height, compressed: prepared.compressed }
        : 'Share link created! Copy the link above.');
    }
  });

  const update = (share: Share, body: Record<string, unknown>) => run(async signal => {
    const res = await shareApi(token, `/${share.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, signal);
    if (!signal.aborted && localStorage.getItem("panorama_server_user_token") === token) {
      setShares(prev => prev.map(row =>
        row.id === share.id ? { ...row, ...(body.action === "revoke" ? { revoked: true } : body) } : row));
      if (Number(res?.showcaseBonusCredits || 0) > 0) {
        window.dispatchEvent(new CustomEvent("panorama-user-refresh"));
        setNotice(`+${res.showcaseBonusCredits} credit earned for publishing to Showcase!`);
      }
    }
  });

  if (!isOpen) return null;
  const isGuest = accountId.startsWith("usr_guest") || !token;
  return <dialog ref={dialog} onCancel={onClose} aria-labelledby="share-title" className="m-auto w-[min(94vw,660px)] max-h-[90dvh] overflow-auto overscroll-contain rounded-3xl border border-cyan-400/25 bg-[#081626] p-4 sm:p-6 text-slate-100 shadow-2xl backdrop:bg-black/80">
    <div className="flex items-center justify-between gap-4">
      <h2 id="share-title" className="text-xl font-bold bg-gradient-to-r from-teal-200 to-cyan-300 bg-clip-text text-transparent">{t("Share your panorama")}</h2>
      <button type="button" onClick={onClose} aria-label={t("Close sharing")} className={button}>{t("Close")}</button>
    </div>
    <p className="mt-2 text-sm text-slate-300">{t("Anyone with the link can explore this 360° panorama interactively without signing in.")}</p>

    {/* Notice when newly created share link is available */}
    {newlyCreatedUrl && shares.some(share => share.id === newlyCreatedShareId && !share.revoked) && (
      <div className="mt-4 rounded-2xl border border-teal-400/50 bg-teal-950/60 p-4 shadow-lg shadow-teal-950/50">
        <div className="flex items-center gap-2 text-teal-300 font-semibold text-xs tracking-wider uppercase">
          <span className="flex h-2 w-2 rounded-full bg-teal-400 animate-pulse" />
          <span>{t("New link for current panorama")}</span>
        </div>
        <div className="mt-2 space-y-2">
          <input
            readOnly
            value={currentShareUrl ?? ""}
            onFocus={event => event.target.select()}
            aria-label={t("Newly created share link")}
            className="w-full rounded-xl border border-teal-500/40 bg-slate-950 p-2.5 text-xs text-teal-100 font-mono select-all"
          />
          <div className="flex flex-wrap items-center gap-2">
          {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
            <button
              type="button"
              className="shrink-0 rounded-xl bg-gradient-to-r from-teal-400 to-cyan-400 text-slate-950 font-bold px-3.5 py-2.5 text-xs hover:from-teal-300 hover:to-cyan-300 active:scale-95 transition-all shadow-md cursor-pointer flex items-center gap-1.5"
              onClick={() => {
                void navigator.share({
                  title: title.trim() || t("Share your panorama"),
                  url: currentShareUrl ?? newlyCreatedUrl ?? "",
                }).catch(() => {});
              }}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>{t("Share")}</span>
            </button>
          )}
          <button
            type="button"
            className="shrink-0 rounded-xl bg-teal-400 text-slate-950 font-bold px-4 py-2.5 text-xs hover:bg-teal-300 active:scale-95 transition-all shadow-md cursor-pointer"
            onClick={() => {
              if (!navigator.clipboard?.writeText) { setError("Select and copy the link above."); return; }
              void navigator.clipboard.writeText(currentShareUrl ?? newlyCreatedUrl).then(() => setNotice("Link copied.")).catch(() => setError("Copy failed. Select and copy the link above."));
            }}
          >
            {t("Copy link")}
          </button>
          <button type="button" className={button} onClick={() => setEmbedShareId(newlyCreatedShareId)}>{t("Embed code")}</button>
          <a className={`${button} shrink-0`} href={currentShareUrl ?? newlyCreatedUrl} target="_blank" rel="noopener noreferrer">{t("Open ↗")}</a>
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
          <a
            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`Explore my interactive 360° panorama: ${title.trim() || '360° scene'}`)}&url=${encodeURIComponent(currentShareUrl ?? newlyCreatedUrl ?? "")}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => track('share_social_click', { platform: 'x', share_id: newlyCreatedShareId })}
            className="rounded-lg border border-cyan-400/30 bg-slate-950/70 px-3 py-1.5 text-cyan-200 hover:bg-cyan-400/15 transition-colors"
          >
            {t("Post on X")}
          </a>
          <a
            href={`https://www.reddit.com/submit?url=${encodeURIComponent(currentShareUrl ?? newlyCreatedUrl ?? "")}&title=${encodeURIComponent(`${title.trim() || 'Interactive 360° panorama'} [360° Interactive]`)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => track('share_social_click', { platform: 'reddit', share_id: newlyCreatedShareId })}
            className="rounded-lg border border-cyan-400/30 bg-slate-950/70 px-3 py-1.5 text-cyan-200 hover:bg-cyan-400/15 transition-colors"
          >
            {t("Share on Reddit")}
          </a>
          {refCode && (
            <span className="text-[11px] text-teal-300/80 ml-auto">{t("Includes your invite link (+3 credits when a friend joins)")}</span>
          )}
        </div>
      </div>
    )}

    {/* Current Panorama Share Card */}
    <div className="mt-4 rounded-2xl border border-slate-700 bg-slate-900/50 p-4">
      <div className="flex flex-col sm:flex-row gap-4 items-start">
        {imageUrl && (
          <div className="relative shrink-0 w-32 h-16 rounded-xl overflow-hidden border border-slate-700 bg-slate-950 self-center sm:self-start">
            <img src={imageUrl} alt={t("Current panorama thumbnail")} className="w-full h-full object-cover" />
            <span className="absolute bottom-1 right-1 text-[9px] bg-black/75 px-1.5 py-0.5 rounded font-mono text-cyan-200">2:1</span>
          </div>
        )}
        <div className="flex-1 w-full min-w-0">
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400">{t("Title for this share")}</label>
          <input
            value={title}
            maxLength={100}
            placeholder={t("My panorama")}
            onChange={event => setTitle(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-600 bg-slate-950 p-2.5 text-sm text-slate-100 focus:border-cyan-400 focus:outline-none"
          />
        </div>
      </div>

      <label className="mt-3 flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
        <input type="checkbox" checked={allowDownload} onChange={event => setAllowDownload(event.target.checked)} className="rounded" />
        {t("Allow viewers to download the sharing copy")}
      </label>

      <label className="mt-2 flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
        <input type="checkbox" checked={listed} onChange={event => setListed(event.target.checked)} className="mt-0.5 rounded" />
        <span>
          {t("List publicly in the")} <a href={lang === 'en' ? '/showcase/' : `/showcase/?lang=${lang}`} target="_blank" rel={lang === 'en' ? 'noopener noreferrer' : 'noopener noreferrer nofollow'} className="text-cyan-300 underline hover:text-cyan-200">{t("360 Panorama Showcase")}</a>{' '}
          <span className="inline-block ml-1 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">{t("+1 credit/day")}</span>
          <span className="block text-[11px] text-slate-400">{t("Off by default. Public links are indexed by search engines and appear on the showcase page; you can unlist at any time.")}</span>
        </span>
      </label>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3">
        <span className="text-[11px] text-slate-400">{t("Viewing and local conversion run in your browser. AI generation sends references to the service; publishing a share uploads a sharing copy.")}</span>
        <button
          type="button"
          disabled={busy || !imageUrl || isGuest}
          onClick={upload}
          className="rounded-xl border border-teal-400/50 bg-teal-400/20 px-5 py-2 text-sm font-semibold text-teal-100 hover:bg-teal-400/30 disabled:opacity-40 disabled:cursor-wait active:scale-95 transition-all shadow-md cursor-pointer"
        >
          {busy ? t("Working…") : t("Create share link")}
        </button>
      </div>
    </div>

    {/* Guest Warning */}
    {isGuest && (
      <div className="mt-3 rounded-2xl border border-amber-500/30 bg-amber-950/40 p-3.5 text-xs text-amber-200">
        <p className="font-semibold text-amber-300">{t("Free Account Required for Public Sharing")}</p>
        <p className="mt-1 text-slate-300">{t("You are currently in guest preview mode. Sign in or register for a free account to generate permanent public share links.")}</p>
        <button
          type="button"
          onClick={() => {
            onClose();
            window.dispatchEvent(new CustomEvent("panorama-open-auth"));
          }}
          className="mt-2.5 rounded-xl border border-amber-400/40 bg-amber-400/20 px-3 py-1.5 font-semibold text-amber-100 hover:bg-amber-400/30 transition-all cursor-pointer"
        >
          {t("Sign in / Register for free")}
        </button>
      </div>
    )}

    {error && <p role="alert" className="mt-4 text-sm text-rose-300">{t(error)}</p>}
    {notice && <p role="status" className="mt-4 text-sm text-teal-300">{typeof notice === 'string' ? t(notice) : t("Share link created and copied to clipboard! ({width} × {height}{compression})").replace('{width}', () => String(notice.width)).replace('{height}', () => String(notice.height)).replace('{compression}', () => notice.compressed ? t(', optimized JPEG') : '')}</p>}

    {/* Previously shared panoramas list */}
    <div className="mt-8 border-t border-slate-800 pt-5">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-sm text-slate-300">{t("Your shared panoramas")} {shares.length > 0 && `(${shares.length})`}</h3>
        <span className="text-[11px] text-slate-400">{t("10 active links max · 5 new links / day")}</span>
      </div>
      {!busy && !shares.length && <p className="mt-3 text-sm text-slate-400">{t("No shared panoramas yet.")}</p>}
      <ul className="mt-3 space-y-3">{shares.map(share => {
        const isCurrent = share.id === newlyCreatedShareId;
        const createdDate = new Date(share.createdAt).toLocaleDateString(lang, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        return <li key={share.id} className={`rounded-2xl border p-4 transition-all ${isCurrent ? "border-teal-400/60 bg-teal-950/20" : "border-slate-800 bg-slate-900/30"}`}>
          <div className="flex items-center justify-between gap-2">
            <p className="break-words font-medium text-sm text-slate-100 flex items-center gap-2">
              <span>{share.title}</span>
              {isCurrent && <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-teal-400/20 text-teal-300 border border-teal-400/40">{t("Current")}</span>}
              {!share.revoked && share.listed && <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-cyan-400/20 text-cyan-300 border border-cyan-400/40">{t("Public")}</span>}
              {share.revoked && <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40">{t("Revoked")}</span>}
            </p>
            <span className="text-[11px] text-slate-400 shrink-0">{createdDate}</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">{share.width} × {share.height}</p>
          {!share.revoked && <><input aria-label={t("Share link for {title}").replace("{title}", () => String(share.title))} readOnly value={linkFor(share.id, lang, refCode)} onFocus={event => event.target.select()} className="my-2.5 w-full rounded-lg bg-slate-950 p-2 text-xs font-mono text-slate-300 border border-slate-800" /><div className="flex flex-wrap gap-2">
            {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
              <button
                type="button"
                className={button}
                onClick={() => {
                  void navigator.share({
                    title: share.title || t("Share your panorama"),
                    url: linkFor(share.id, lang, refCode),
                  }).catch(() => {});
                }}
              >
                {t("Share")}
              </button>
            )}
            <button type="button" className={button} onClick={() => { if (!navigator.clipboard?.writeText) { setError("Select and copy the link above."); return; } void navigator.clipboard.writeText(linkFor(share.id, lang, refCode)).then(() => setNotice("Link copied.")).catch(() => setError("Copy failed. Select and copy the link above.")); }}>{t("Copy link")}</button>
            <button type="button" className={button} onClick={() => setEmbedShareId(share.id)}>{t("Embed code")}</button>
            <a className={button} href={linkFor(share.id, lang, refCode)} target="_blank" rel="noopener noreferrer">{t("Open")}</a>
            <button type="button" disabled={busy} className={button} onClick={() => update(share, { allowDownload: !share.allowDownload })}>{share.allowDownload ? t("Hide download") : t("Allow download")}</button>
            <button type="button" disabled={busy} className={button} onClick={() => update(share, { listed: !share.listed })}>{share.listed ? t("Remove from showcase") : t("List in showcase")}</button>
            <button type="button" disabled={busy} className={button} onClick={() => update(share, { action: "revoke" })}>{t("Revoke link")}</button>
          </div></>}
        </li>;
      })}</ul>
    </div>
    <EmbedModal isOpen={embedShareId !== null} onClose={() => setEmbedShareId(null)} currentPanoramaUrl={embedShareId ? `${window.location.origin}/api/shares/${embedShareId}/image` : ""} />
  </dialog>;
}

class SharedViewerBoundary extends Component<{ imageUrl: string; children: ReactNode; translate: (text: string) => string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    const t = this.props.translate;
    return this.state.failed ? <div className="p-5"><p role="status" className="mb-4">{t("Interactive viewing is unavailable in this browser. The full panorama is shown below.")}</p><img src={this.props.imageUrl} alt={t("Full panorama in flat 2:1 projection")} className="w-full" /></div> : this.props.children;
  }
}

export function SharedPanorama({ id }: { id: string }) {
  const t = useTranslation(commerceMessages);
  const [lang] = useLanguage();
  const [share, setShare] = useState<Share | null>(null);
  const [error, setError] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [embedOpen, setEmbedOpen] = useState(false);
  const inboundRef = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("ref") || "" : "";
  const origin = typeof window !== "undefined" ? window.location.origin : "https://360panoramaviewer.com";
  const publicImageUrl = `${origin}/api/shares/${id}/image`;
  const buildTarget = (basePath = "/", extra: Record<string, string> = {}) => {
    const params = new URLSearchParams();
    if (lang !== "en") params.set("lang", lang);
    if (inboundRef) params.set("ref", inboundRef);
    for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v);
    const qs = params.toString();
    return `${getSubpath()}${basePath}${qs ? `?${qs}` : ""}`;
  };
  const homeHref = buildTarget("/");
  const remixHref = buildTarget("/", share?.title ? { prompt: share.title } : {});
  const globeHref = buildTarget("/photo-to-globe/", { pano: publicImageUrl });
  const videoHref = buildTarget("/360-photo-to-video/", { pano: publicImageUrl });
  const cubemapHref = buildTarget("/cubemap-generator/", { pano: publicImageUrl });
  useEffect(() => {
    const abort = new AbortController(); let localUrl = "";
    const signal = combineAbortSignals([abort.signal, AbortSignal.timeout(45000)]);
    // oxlint-disable-next-line react/set-state-in-effect
    setError(""); setShare(null); setImageUrl("");
    const load = async () => {
      const metaResponse = await fetch(`/api/shares/${id}`, { signal });
      const data = await metaResponse.json().catch(() => ({}));
      if (!metaResponse.ok) throw new Error(data.error || "This panorama is unavailable.");
      const imageResponse = await fetch(`/api/shares/${id}/image`, { signal });
      if (!imageResponse.ok) throw new Error((await imageResponse.json().catch(() => ({}))).error || "The panorama image is unavailable.");
      localUrl = URL.createObjectURL(await imageResponse.blob());
      if (abort.signal.aborted) { URL.revokeObjectURL(localUrl); return; }
      setShare(data.share); setImageUrl(localUrl);
    };
    void load().catch(err => { if (!abort.signal.aborted) setError(err.message); });
    return () => { abort.abort(); if (localUrl) URL.revokeObjectURL(localUrl); };
  }, [id, attempt]);
  const pageTitle = share ? `${share.title} — ${t('360° Panorama')} | 360 Panorama Viewer` : '';
  useEffect(() => {
    if (pageTitle) document.title = pageTitle;
  }, [pageTitle]);
  return <main className="flex min-h-screen flex-col bg-[#040c1a] text-slate-100">
    {inboundRef && (
      <div className="bg-gradient-to-r from-emerald-500/20 via-teal-500/20 to-cyan-500/20 border-b border-emerald-400/35 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
        <span className="font-semibold text-emerald-200">
          {t("🎁 Your friend invited you — remix this 360° panorama & claim +3 bonus AI credits!")}
        </span>
        <a
          href={remixHref}
          onClick={() => track('share_page_cta_click', { share_id: id, action: 'top_referral_banner' })}
          className="shrink-0 rounded-xl bg-emerald-400 hover:bg-emerald-300 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 transition-colors"
        >
          {t("Remix & Claim +3 Free →")}
        </a>
      </div>
    )}
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 px-3.5 py-3 sm:px-5 sm:py-4"><div className="min-w-0"><a href={homeHref} className="text-xs font-semibold tracking-widest text-teal-300">{t("360 PANORAMA VIEWER")}</a><h1 className="mt-0.5 text-lg sm:text-xl font-semibold truncate">{share?.title || t("Shared panorama")}</h1></div><div className="flex flex-wrap gap-2 w-full sm:w-auto"><button type="button" className={button} onClick={() => { track('share_page_cta_click', { share_id: id, action: 'embed' }); setEmbedOpen(true); }}>{t("Embed 360°")}</button>{share?.allowDownload && <a href={`/api/shares/${id}/download`} className={button} onClick={() => track('panorama_download', { format: 'shared', source: 'share_page' })}>{t("Download")}</a>}<a href={remixHref} className="rounded-xl bg-gradient-to-r from-teal-300 to-cyan-300 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-bold text-slate-950 hover:from-teal-200 hover:to-cyan-200 flex-1 sm:flex-initial text-center">{inboundRef ? t("Create mine (+3 Free)") : t("Create my own")}</a></div></header>
    {error ? <div className="m-auto max-w-lg p-6 sm:p-8 text-center"><p role="alert">{t(error)}</p><button type="button" className={`${button} mt-4`} onClick={() => setAttempt(value => value + 1)}>{t("Try again")}</button></div> : imageUrl ? <><p className="px-3.5 sm:px-5 py-2.5 sm:py-3 text-xs sm:text-sm text-slate-300">{t("Drag to look around · Scroll or pinch to zoom · Use the viewer controls for fullscreen")}</p><SharedViewerBoundary key={imageUrl} imageUrl={imageUrl} translate={t}><SphereViewer textureUrl={imageUrl} initialAutoRotate={false} className="min-h-[52svh] sm:min-h-[65vh] flex-1" /></SharedViewerBoundary><footer className="border-t border-slate-800 px-3.5 sm:px-5 py-3.5 sm:py-4 bg-slate-950/75 space-y-3"><div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-400">{share?.width} × {share?.height} {t("· Full 2:1 panorama")}{typeof share?.views === "number" && share.views > 0 ? ` · ${share.views.toLocaleString()} views` : ""}</p><div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto"><span className="text-xs sm:text-sm text-slate-200 hidden sm:inline">{t("Generate your own 360° panorama with AI or convert any photo")}</span><a href={remixHref} onClick={() => track('share_page_cta_click', { share_id: id, action: 'remix' })} className="rounded-xl bg-cyan-300 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-cyan-200 w-full sm:w-auto text-center">{t("Remix this 360° →")}</a></div></div><div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80 text-xs"><span className="text-slate-400 mr-1 w-full sm:w-auto">{t("Try this panorama in:")}</span><a href={globeHref} onClick={() => track('share_page_cta_click', { share_id: id, action: 'tool_globe' })} className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-1.5 text-cyan-200 font-semibold transition-colors">{t("Wrap on 3D Globe")}</a><a href={videoHref} onClick={() => track('share_page_cta_click', { share_id: id, action: 'tool_video' })} className="rounded-lg border border-purple-500/30 bg-purple-500/10 hover:bg-purple-500/20 px-3 py-1.5 text-purple-200 font-semibold transition-colors">{t("Make 360° Video")}</a><a href={cubemapHref} onClick={() => track('share_page_cta_click', { share_id: id, action: 'tool_cubemap' })} className="rounded-lg border border-teal-500/30 bg-teal-500/10 hover:bg-teal-500/20 px-3 py-1.5 text-teal-200 font-semibold transition-colors">{t("Slice to Cubemap")}</a><button type="button" onClick={() => { track('share_page_cta_click', { share_id: id, action: 'embed_footer' }); setEmbedOpen(true); }} className="rounded-lg border border-slate-600 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-slate-200 font-semibold transition-colors cursor-pointer">{t("Copy Embed Code")}</button></div></footer><EmbedModal isOpen={embedOpen} onClose={() => setEmbedOpen(false)} currentPanoramaUrl={publicImageUrl} /></> : <p role="status" className="m-auto p-8">{t("Loading the full panorama…")}</p>}
  </main>;
}
