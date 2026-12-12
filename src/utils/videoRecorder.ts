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

function computeTargetBitrate(width: number, height: number, fps: number, customBitrate?: number): number {
  if (Number.isFinite(customBitrate) && (customBitrate as number) > 0) {
    return customBitrate as number;
  }
  const pixels = width * height;
  const fpsFactor = fps >= 50 ? 1.25 : 1;
  if (pixels >= 3840 * 2160 * 0.8) return Math.round(45_000_000 * fpsFactor);
  return Math.min(55_000_000, Math.max(18_000_000, Math.round((pixels / (1920 * 1080)) * 22_000_000 * fpsFactor)));
}

async function pickWebCodecsAvcConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') return null;
  // Prefer High Profile Level 5.2 (4K60) / 5.1 / 5.0 / 4.2 (1080p60) with hardware acceleration first
  const codecs = width * height > 1920 * 1080
    ? ['avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.4d0034', 'avc1.4d0033', 'avc1.420033']
    : ['avc1.640032', 'avc1.64002a', 'avc1.640028', 'avc1.4d002a', 'avc1.420028'];

  for (const codec of codecs) {
    const candidates: VideoEncoderConfig[] = [
      { codec, width, height, bitrate, framerate: fps, hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality', bitrateMode: 'variable', avc: { format: 'avc' } },
      { codec, width, height, bitrate, framerate: fps, hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality', avc: { format: 'avc' } },
      { codec, width, height, bitrate, framerate: fps, latencyMode: 'quality', avc: { format: 'avc' } },
      { codec, width, height, bitrate, framerate: fps, avc: { format: 'avc' } },
    ];
    for (const cfg of candidates) {
      try {
        const support = await VideoEncoder.isConfigSupported(cfg);
        if (support.supported && support.config) return support.config;
      } catch {
        // Try next codec / config variant
      }
    }
  }
  return null;
}

async function renderWithWebCodecsMp4(
  textureUrl: string,
  config: VideoEncoderConfig,
  options: Required<Pick<VideoRecordOptions, 'durationSeconds' | 'fps' | 'width' | 'height' | 'rotationRounds' | 'tiltDeg'>> & Pick<VideoRecordOptions, 'watermark' | 'onProgress' | 'signal'>
): Promise<Blob> {
  const { durationSeconds, fps, width, height, rotationRounds, tiltDeg, watermark, onProgress, signal } = options;
  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');

  let renderer: THREE.WebGLRenderer | undefined;
  let texture: THREE.Texture | undefined;
  let geometry: THREE.SphereGeometry | undefined;
  let material: THREE.MeshBasicMaterial | undefined;
  let encoder: VideoEncoder | undefined;

  const cleanup = () => {
    const tasks = [
      () => { if (encoder && encoder.state !== 'closed') encoder.close(); },
      () => geometry?.dispose(),
      () => material?.dispose(),
      () => texture?.dispose(),
      () => renderer?.dispose(),
      () => renderer?.forceContextLoss(),
    ];
    for (const fn of tasks) {
      try { fn(); } catch { /* Continue cleanup */ }
    }
  };

  try {
    if (signal?.aborted) throw new DOMException('Video recording aborted', 'AbortError');

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height, false);
    renderer.setPixelRatio(1);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(72, width / height, 0.1, 1000);

    texture = await new Promise<THREE.Texture>((resolve, reject) => {
      new THREE.TextureLoader().load(textureUrl, resolve, undefined, reject);
    });
    if (signal?.aborted) throw new DOMException('Video recording aborted', 'AbortError');

    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    // Keep mipmaps disabled so equirectangular panoramas stay crisp instead of sampling softer mip levels
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;

    geometry = new THREE.SphereGeometry(500, 96, 64);
    geometry.scale(-1, 1, 1);
    material = new THREE.MeshBasicMaterial({ map: texture });
    scene.add(new THREE.Mesh(geometry, material));

    const compositeCanvas = watermark ? document.createElement('canvas') : null;
    let compositeCtx: CanvasRenderingContext2D | null = null;
    if (compositeCanvas) {
      compositeCanvas.width = width;
      compositeCanvas.height = height;
      compositeCtx = compositeCanvas.getContext('2d');
    }
    const captureTarget = compositeCanvas && compositeCtx ? compositeCanvas : canvas;

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'avc', width, height },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    let encoderError: unknown = null;
    encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (err) => { encoderError = err; },
    });
    encoder.configure(config);

    const totalFrames = Math.max(1, Math.round(durationSeconds * fps));
    const frameDurationUs = Math.round(1_000_000 / fps);

    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw new DOMException('Video recording aborted', 'AbortError');
      if (encoderError) throw encoderError;

      const progress = i / totalFrames;
      const theta = progress * Math.PI * 2 * rotationRounds;
      const phi = THREE.MathUtils.degToRad(tiltDeg * Math.sin(progress * Math.PI * 2));
      camera.rotation.set(phi, -theta, 0, 'YXZ');
      renderer.render(scene, camera);

      if (compositeCtx && watermark) {
        compositeCtx.drawImage(canvas, 0, 0, width, height);
        drawCornerWatermark(compositeCtx, width, height, watermark);
      }

      const frame = new VideoFrame(captureTarget, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      try {
        encoder.encode(frame, { keyFrame: i % fps === 0 });
      } finally {
        frame.close();
      }

      // Wait for encoder queue backpressure and yield every frame so UI never freezes
      while (encoder.encodeQueueSize >= 4) {
        if (signal?.aborted) throw new DOMException('Video recording aborted', 'AbortError');
        if (encoderError) throw encoderError;
        await new Promise((r) => setTimeout(r, 8));
      }
      await new Promise((r) => setTimeout(r, 0));
      onProgress?.(Math.min(99, Math.round(((i + 1) / totalFrames) * 95)));
    }

    if (encoderError) throw encoderError;
    await encoder.flush();
    if (encoderError) throw encoderError;
    muxer.finalize();
    onProgress?.(100);

    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    if (!blob.size) throw new Error('WebCodecs MP4 encoding produced no data');
    return blob;
  } finally {
    cleanup();
  }
}

export async function renderPanoramaToVideoBlob(
  textureUrl: string,
  options: VideoRecordOptions
): Promise<Blob> {
  const { durationSeconds = 8, fps = 30, width = 1920, height = 1080,
    rotationRounds = 1, tiltDeg = 0, videoBitsPerSecond, watermark, onProgress, signal } = options;
  if (![durationSeconds, fps, width, height].every(value => Number.isFinite(value) && value > 0)
    || !Number.isFinite(rotationRounds) || !Number.isFinite(tiltDeg)) {
    throw new Error('Invalid video recording options');
  }
  if (signal?.aborted) {
    throw new DOMException('Video recording aborted', 'AbortError');
  }

  // Ensure even dimensions for H.264 / MP4 compatibility
  const safeWidth = width % 2 === 0 ? width : width + 1;
  const safeHeight = height % 2 === 0 ? height : height + 1;
  const targetBitrate = computeTargetBitrate(safeWidth, safeHeight, fps, videoBitsPerSecond);

  // Fast, crisp offline H.264 MP4 encoding via WebCodecs when supported
  const webCodecsConfig = await pickWebCodecsAvcConfig(safeWidth, safeHeight, fps, targetBitrate);
  if (webCodecsConfig) {
    try {
      return await renderWithWebCodecsMp4(textureUrl, webCodecsConfig, {
        durationSeconds,
        fps,
        width: safeWidth,
        height: safeHeight,
        rotationRounds,
        tiltDeg,
        watermark,
        onProgress,
        signal,
      });
    } catch (err) {
      if (signal?.aborted || (err as { name?: string })?.name === 'AbortError') throw err;
      // Fall back to MediaRecorder if WebCodecs fails at runtime
    }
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
          texture.generateMipmaps = false;
          texture.minFilter = THREE.LinearFilter;
          texture.magFilter = THREE.LinearFilter;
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
