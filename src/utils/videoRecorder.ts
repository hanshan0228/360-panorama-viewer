import * as THREE from 'three';

export interface VideoRecordOptions {
  durationSeconds: number;
  fps: number;
  width: number;
  height: number;
  rotationRounds?: number;
  tiltDeg?: number;
  videoBitsPerSecond?: number;
  watermark?: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export function drawCornerWatermark(ctx: CanvasRenderingContext2D, width: number, height: number, label: string) {
  const text = label.trim();
  if (!text) return;
  const fontSize = Math.max(13, Math.round(Math.min(width, height) * 0.022));
  const padX = Math.round(fontSize * 0.75);
  const padY = Math.round(fontSize * 0.42);
  const margin = Math.round(Math.min(width, height) * 0.026);
  ctx.save();
  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const textWidth = ctx.measureText(text).width;
  const boxW = textWidth + padX * 2;
  const boxH = fontSize + padY * 2;
  const x = width - boxW - margin;
  const y = height - boxH - margin;
  const radius = Math.round(boxH / 2);
  ctx.fillStyle = 'rgba(4, 14, 34, 0.56)';
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
  ctx.lineWidth = Math.max(1, Math.round(fontSize * 0.06));
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, radius);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(240, 249, 255, 0.9)';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y + boxH / 2 + 0.5);
  ctx.restore();
}

export async function renderPanoramaToVideoBlob(
  textureUrl: string,
  options: VideoRecordOptions
): Promise<Blob> {
  const { durationSeconds = 8, fps = 30, width = 1920, height = 1080,
    rotationRounds = 1, tiltDeg = 0, videoBitsPerSecond, watermark, onProgress, signal } = options;
  // Scale bitrate generously for full-frame 360° panning (~20 Mbps at 1080p, up to 40 Mbps at 4K)
  const targetBitrate = Number.isFinite(videoBitsPerSecond) && (videoBitsPerSecond as number) > 0
    ? (videoBitsPerSecond as number)
    : Math.min(40_000_000, Math.max(16_000_000, Math.round((width * height / (1920 * 1080)) * 20_000_000)));
  if (![durationSeconds, fps, width, height].every(value => Number.isFinite(value) && value > 0)
    || !Number.isFinite(rotationRounds) || !Number.isFinite(tiltDeg)) {
    throw new Error('Invalid video recording options');
  }
  if (signal?.aborted) {
    throw new DOMException('Video recording aborted', 'AbortError');
  }
  return new Promise((resolve, reject) => {
    let renderer: THREE.WebGLRenderer | undefined;
    let texture: THREE.Texture | undefined;
    let geometry: THREE.SphereGeometry | undefined;
    let material: THREE.MeshBasicMaterial | undefined;
    let stream: MediaStream | undefined;
    let recorder: MediaRecorder | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let settled = false;
    let onAbort: (() => void) | undefined;
    const cleanup = () => {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      if (timer !== undefined) clearInterval(timer);
      if (recorder) {
        recorder.onstop = recorder.onerror = recorder.ondataavailable = null;
        if (recorder.state !== 'inactive') {
          try { recorder.stop(); } catch { /* ponytail: cleanup continues after recorder failure. */ }
        }
      }
      const resources = [...(stream?.getTracks() ?? []).map(track => () => track.stop()),
        () => geometry?.dispose(), () => material?.dispose(),
        () => texture?.dispose(), () => renderer?.dispose(), () => renderer?.forceContextLoss()];
      for (const release of resources) {
        try { release(); } catch { /* ponytail: release remaining resources after cleanup failure. */ }
      }
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    if (signal) {
      onAbort = () => fail(new DOMException('Video recording aborted', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true,
        preserveDrawingBuffer: true, powerPreference: 'high-performance' });
      renderer.setSize(width, height, false);
      renderer.setPixelRatio(1);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(75, width / height, 0.1, 1000);
      texture = new THREE.TextureLoader().load(textureUrl, loadedTexture => {
        if (settled) { loadedTexture.dispose(); return; }
        texture = loadedTexture;
        try {
          texture.mapping = THREE.EquirectangularReflectionMapping;
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.generateMipmaps = true;
          texture.minFilter = THREE.LinearMipmapLinearFilter;
          texture.magFilter = THREE.LinearFilter;
          const maxAnisotropy = renderer?.capabilities?.getMaxAnisotropy?.();
          if (typeof maxAnisotropy === 'number' && maxAnisotropy > 1) {
            texture.anisotropy = Math.min(16, maxAnisotropy);
          }
          texture.needsUpdate = true;
          geometry = new THREE.SphereGeometry(500, 96, 64);
          geometry.scale(-1, 1, 1);
          material = new THREE.MeshBasicMaterial({ map: texture });
          scene.add(new THREE.Mesh(geometry, material));
          const mimeType = [
            'video/mp4;codecs=avc1.640032',
            'video/mp4;codecs=avc1.640028',
            'video/mp4;codecs=avc1',
            'video/mp4',
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm',
          ].find(type => MediaRecorder.isTypeSupported(type));
          const compositeCanvas = watermark ? document.createElement('canvas') : null;
          let compositeCtx: CanvasRenderingContext2D | null = null;
          if (compositeCanvas) {
            compositeCanvas.width = width;
            compositeCanvas.height = height;
            compositeCtx = compositeCanvas.getContext('2d');
          }
          const captureTarget = compositeCanvas && compositeCtx ? compositeCanvas : canvas;
          stream = captureTarget.captureStream(fps);
          // Render initial frame before starting MediaRecorder so keyframe #0 is not black
          camera.rotation.set(0, 0, 0, 'YXZ');
          renderer!.render(scene, camera);
          if (compositeCtx && watermark) {
            compositeCtx.drawImage(canvas, 0, 0, width, height);
            drawCornerWatermark(compositeCtx, width, height, watermark);
          }
          const recorderConfigs: MediaRecorderOptions[] = [
            ...(mimeType ? [{ mimeType, videoBitsPerSecond: targetBitrate }] : []),
            { videoBitsPerSecond: targetBitrate },
            ...(mimeType ? [{ mimeType }] : []),
            {},
          ];
          let lastRecorderError: unknown;
          for (const cfg of recorderConfigs) {
            try {
              recorder = Object.keys(cfg).length > 0 ? new MediaRecorder(stream, cfg) : new MediaRecorder(stream);
              break;
            } catch (err) {
              lastRecorderError = err;
            }
          }
          if (!recorder) throw lastRecorderError ?? new Error('MediaRecorder initialization failed');
          const recordedChunks: Blob[] = [];
          recorder.ondataavailable = event => {
            if (event.data?.size > 0) recordedChunks.push(event.data);
          };
          recorder.onerror = event => fail(
            (event as Event & { error?: DOMException }).error ?? new Error('Video recording failed')
          );
          recorder.onstop = () => {
            if (settled) return;
            try {
              const blob = new Blob(recordedChunks, { type: recorder?.mimeType || 'video/webm' });
              if (!blob.size) throw new Error('Video recording produced no data');
              settled = true;
              cleanup();
              resolve(blob);
            } catch (error) { fail(error); }
          };
          recorder.start();
          if (settled) return;
          const totalFrames = Math.max(1, Math.round(durationSeconds * fps));
          let currentFrame = 0;
          timer = setInterval(() => {
            try {
              if (currentFrame >= totalFrames) {
                clearInterval(timer);
                onProgress?.(100);
                recorder!.stop();
                return;
              }
              const progress = currentFrame / totalFrames;
              const theta = progress * Math.PI * 2 * rotationRounds;
              const phi = THREE.MathUtils.degToRad(tiltDeg * Math.sin(progress * Math.PI * 2));
              camera.rotation.set(phi, -theta, 0, 'YXZ');
              renderer!.render(scene, camera);
              if (compositeCtx && watermark) {
                compositeCtx.drawImage(canvas, 0, 0, width, height);
                drawCornerWatermark(compositeCtx, width, height, watermark);
              }
              onProgress?.(Math.round(progress * 100));
              currentFrame++;
            } catch (error) { fail(error); }
          }, 1000 / fps);
        } catch (error) { fail(error); }
      }, undefined, fail);
    } catch (error) { fail(error); }
  });
}
