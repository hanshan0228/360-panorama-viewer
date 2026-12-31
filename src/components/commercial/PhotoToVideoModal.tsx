import { useTranslation } from '../../utils/i18n';
import { advancedTranslations } from '../../utils/advancedTranslations';
import { useState, useEffect, useRef } from 'react';
import {
  X,
  Video,
  Download,
  Film,
  Smartphone,
  Monitor,
  Square,
  RotateCw,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import type { VideoRecordOptions } from '../../utils/videoRecorder';
import { getCurrentUser } from '../../utils/adminStorage';
import { track } from '../../utils/analytics';

interface PhotoToVideoModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPanoramaUrl: string;
  hasPaidAccess?: boolean;
}

export function PhotoToVideoModal({
  isOpen,
  onClose,
  currentPanoramaUrl,
  hasPaidAccess = false,
}: PhotoToVideoModalProps) {
  const t = useTranslation(advancedTranslations);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [resolution, setResolution] = useState<'1080p' | '4k'>('1080p');
  const [fps, setFps] = useState<30 | 60>(60);
  const [duration, setDuration] = useState<number>(12);
  const [tilt, setTilt] = useState<boolean>(true);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const checkPaidAccess = () => {
    if (hasPaidAccess) return true;
    const u = getCurrentUser();
    if (u.id.startsWith('usr_guest')) return false;
    if (u.plan !== 'free') return true;
    if (typeof u.hasPurchased === 'boolean') return u.hasPurchased;
    return Number(u.creditsTotal || 0) >= 25;
  };
  const [canExport4k, setCanExport4k] = useState<boolean>(checkPaidAccess);
  const [videoResult, setVideoResult] = useState<{ source: string; aspectRatio: string; resolution: string; fps: number; duration: number; tilt: boolean; url: string; type: string } | null>(null);
  const videoDownloadUrl = videoResult?.source === currentPanoramaUrl && videoResult.aspectRatio === aspectRatio &&
    videoResult.resolution === resolution && videoResult.fps === fps && videoResult.duration === duration && videoResult.tilt === tilt ? videoResult.url : null;
  const renderVersionRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const syncAuth = () => setCanExport4k(checkPaidAccess());
    syncAuth();
    window.addEventListener('panorama-session-changed', syncAuth);
    window.addEventListener('panorama-user-refresh', syncAuth);
    window.addEventListener('panorama-payment-updated', syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener('panorama-session-changed', syncAuth);
      window.removeEventListener('panorama-user-refresh', syncAuth);
      window.removeEventListener('panorama-payment-updated', syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, [isOpen, hasPaidAccess]);

  const promptUpgradeFor4k = () => {
    onClose();
    window.dispatchEvent(new CustomEvent('panorama-open-upgrade', {
      detail: {
        feature: t('4K Ultra HD 60fps Video Export'),
        source: 'video_modal',
      },
    }));
    track('upgrade_prompt_viewed', { trigger: 'video_4k', source: 'video_modal' });
  };

  const handleSelect4k = () => {
    if (!checkPaidAccess()) {
      promptUpgradeFor4k();
      return;
    }
    setResolution('4k');
  };

  useEffect(() => {
    renderVersionRef.current += 1;
    return () => {
      renderVersionRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [isOpen]);

  useEffect(() => {
    return () => { if (videoResult) URL.revokeObjectURL(videoResult.url); };
  }, [videoResult]);

  if (!isOpen) return null;

  const handleStartRender = async () => {
    if (isRecording) return;
    if (resolution === '4k' && !checkPaidAccess()) {
      promptUpgradeFor4k();
      return;
    }
    const renderVersion = renderVersionRef.current;
    setIsRecording(true);
    setProgress(0);
    setVideoResult(null);

    const scale = resolution === '4k' ? 2 : 1;
    let width = 1920 * scale;
    let height = 1080 * scale;

    if (aspectRatio === '9:16') {
      width = 1080 * scale;
      height = 1920 * scale;
    } else if (aspectRatio === '1:1') {
      width = 1080 * scale;
      height = 1080 * scale;
    }

    abortControllerRef.current?.abort();
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    try {
      const options: VideoRecordOptions = {
        durationSeconds: duration,
        fps,
        width,
        height,
        rotationRounds: 1,
        tiltDeg: tilt ? 6 : 0,
        watermark: checkPaidAccess() ? undefined : '360panoramaviewer.com',
        onProgress: (pct) => setProgress(pct),
        signal: abortController.signal,
      };

      const { renderPanoramaToVideoBlob } = await import('../../utils/videoRecorder');
      const blob = await renderPanoramaToVideoBlob(currentPanoramaUrl, options);
      if (renderVersionRef.current !== renderVersion || abortController.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      setVideoResult({ source: currentPanoramaUrl, aspectRatio, resolution, fps, duration, tilt, url, type: blob.type || '' });

      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.7 },
      });
    } catch (error) {
      if (!abortController.signal.aborted && (error as { name?: string })?.name !== 'AbortError') {
        alert(t('Video export failed. Please verify browser MediaRecorder support.'));
      }
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
        setIsRecording(false);
      }
    }
  };

  const handleDownload = () => {
    if (!videoDownloadUrl || !videoResult) return;
    const a = document.createElement('a');
    a.href = videoDownloadUrl;
    const ext = (videoResult.type.includes('mp4') || videoResult.type.includes('h264') || videoResult.type.includes('avc')) ? 'mp4' : 'webm';
    a.download = `panorama-360-rotation-${videoResult.aspectRatio.replace(':', 'x')}-${videoResult.resolution}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl max-h-[92dvh] overflow-y-auto my-auto bg-[#040e22] border border-cyan-400/40 rounded-2xl sm:rounded-3xl p-4 sm:p-8 shadow-[0_0_60px_rgba(0,242,254,0.15)] text-sky-100 space-y-4 sm:space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-cyan-500/20">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-tr from-cyan-400 to-blue-600 text-slate-950 font-bold shadow-md shadow-cyan-500/30">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-black text-white">{t("360° Photo to Video Animator")}</h3>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-400/20 text-cyan-300 font-bold">
                  MP4 / WebM
                </span>
              </div>
              <p className="text-xs text-cyan-300/70">
                {t("Render a 360° rotating video clip for TikTok, Instagram Reels, and Amazon")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close video export')}
            className="p-2 rounded-xl text-cyan-400 hover:text-white hover:bg-cyan-500/15 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Options */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Aspect Ratio */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
              <span>{t("Aspect Ratio")}</span>
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setAspectRatio('16:9')}
                className={`p-3 rounded-xl border text-xs font-semibold flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                  aspectRatio === '16:9'
                    ? 'border-cyan-400 bg-cyan-500/20 text-white'
                    : 'border-cyan-500/20 bg-[#030d1c] text-cyan-200/70 hover:bg-cyan-500/10'
                }`}
              >
                <Monitor className="w-4 h-4 text-cyan-400" />
                <span>{t("16:9 Wide")}</span>
                <span className="text-[9px] text-cyan-400/60 font-mono">YouTube</span>
              </button>

              <button
                type="button"
                onClick={() => setAspectRatio('9:16')}
                className={`p-3 rounded-xl border text-xs font-semibold flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                  aspectRatio === '9:16'
                    ? 'border-cyan-400 bg-cyan-500/20 text-white'
                    : 'border-cyan-500/20 bg-[#030d1c] text-cyan-200/70 hover:bg-cyan-500/10'
                }`}
              >
                <Smartphone className="w-4 h-4 text-cyan-400" />
                <span>{t("9:16 Vertical")}</span>
                <span className="text-[9px] text-cyan-400/60 font-mono">TikTok/Reels</span>
              </button>

              <button
                type="button"
                onClick={() => setAspectRatio('1:1')}
                className={`p-3 rounded-xl border text-xs font-semibold flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                  aspectRatio === '1:1'
                    ? 'border-cyan-400 bg-cyan-500/20 text-white'
                    : 'border-cyan-500/20 bg-[#030d1c] text-cyan-200/70 hover:bg-cyan-500/10'
                }`}
              >
                <Square className="w-4 h-4 text-cyan-400" />
                <span>{t("1:1 Square")}</span>
                <span className="text-[9px] text-cyan-400/60 font-mono">{t("Feed")}</span>
              </button>
            </div>

            <div className="space-y-1.5 pt-2">
              <label className="text-xs font-bold text-cyan-300 block">
                {t("Resolution")}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setResolution('1080p')}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                    resolution === '1080p'
                      ? 'border-cyan-400 bg-cyan-500/20 text-white font-bold'
                      : 'border-cyan-500/20 bg-[#030d1c] text-cyan-200/70 hover:bg-cyan-500/10'
                  }`}
                >
                  {t("1080p HD")}
                </button>
                <button
                  type="button"
                  onClick={handleSelect4k}
                  title={canExport4k ? t("4K Ultra HD") : t("Pro or $4.99 Trial Pack required to unlock 4K Ultra HD export")}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    resolution === '4k'
                      ? 'border-cyan-400 bg-cyan-500/20 text-white font-bold'
                      : 'border-cyan-500/20 bg-[#030d1c] text-cyan-200/70 hover:bg-cyan-500/10'
                  }`}
                >
                  {!canExport4k && <Lock className="w-3 h-3 text-amber-300 shrink-0" />}
                  <span>{t("4K Ultra HD")}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Duration & Movement */}
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-xs font-bold text-cyan-300 flex items-center justify-between">
                <span>{t("Duration")}</span>
                <span className="font-mono text-cyan-400">{t('{seconds} seconds').replace('{seconds}', String(duration))}</span>
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[8, 12, 16].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setDuration(sec)}
                    className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                      duration === sec
                        ? 'border-cyan-400 bg-cyan-500/20 text-white font-bold'
                        : 'border-cyan-500/20 bg-[#030d1c] text-cyan-200/70 hover:bg-cyan-500/10'
                    }`}
                  >
                    {t('{seconds}s Loop').replace('{seconds}', String(sec))}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-cyan-300 block">
                {t("Frame Rate")}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFps(60)}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                    fps === 60
                      ? 'border-cyan-400 bg-cyan-500/20 text-white font-bold'
                      : 'border-cyan-500/20 bg-[#030d1c] text-cyan-200/70 hover:bg-cyan-500/10'
                  }`}
                >
                  {t("60 fps (Smooth)")}
                </button>
                <button
                  type="button"
                  onClick={() => setFps(30)}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                    fps === 30
                      ? 'border-cyan-400 bg-cyan-500/20 text-white font-bold'
                      : 'border-cyan-500/20 bg-[#030d1c] text-cyan-200/70 hover:bg-cyan-500/10'
                  }`}
                >
                  {t("30 fps")}
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer text-xs text-cyan-200">
              <input
                type="checkbox"
                checked={tilt}
                onChange={(e) => setTilt(e.target.checked)}
                className="w-4 h-4 rounded border-cyan-500/40 bg-cyan-950 text-cyan-400 focus:ring-0 cursor-pointer"
              />
              <span>{t("Add Dynamic Elevation Wave (Drone Flight Feel)")}</span>
            </label>
          </div>
        </div>

        {/* Progress & Actions */}
        <div className="pt-2 border-t border-cyan-500/20 space-y-4">
          {isRecording && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-cyan-300 font-semibold">
                  <RotateCw className="w-3.5 h-3.5 animate-spin text-teal-400" />
                  <span>{t("Recording 360° Video Rotation in Browser...")}</span>
                </span>
                <span className="font-mono text-teal-400 font-bold">{progress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-cyan-950 overflow-hidden border border-cyan-500/30">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-teal-400 transition-all duration-150"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {videoDownloadUrl && !isRecording && (
            <div className="p-3 rounded-2xl bg-teal-950/40 border border-teal-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
              <div className="flex items-center gap-2 text-xs text-teal-300 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0" />
                <span>{t("360° Rotation Video Render Complete!")}</span>
              </div>
              <button
                type="button"
                onClick={handleDownload}
                className="w-full sm:w-auto justify-center min-h-[44px] sm:min-h-0 px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-teal-400 to-cyan-400 text-slate-950 shadow-md hover:scale-105 active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t("Download Video")}</span>
              </button>
            </div>
          )}

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-cyan-950/40 text-cyan-300 hover:text-white transition-colors cursor-pointer"
            >
              {t("Cancel")}
            </button>

            <button
              type="button"
              disabled={isRecording}
              onClick={handleStartRender}
              className="px-6 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-cyan-400 to-blue-600 text-slate-950 shadow-lg shadow-cyan-400/30 hover:scale-105 active:scale-95 transition-all cursor-pointer flex items-center gap-2 disabled:opacity-50"
            >
              <Video className="w-4 h-4 fill-slate-950" />
              <span>{t(isRecording ? 'Rendering...' : 'Render 360° Video')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
