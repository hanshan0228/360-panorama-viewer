import { useTranslation } from '../utils/i18n';
import { landingMessages } from '../utils/landingTranslations';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RotateCw, Sun, Moon, Compass, Pause, Play, Maximize, Minimize, ZoomIn, ZoomOut, Download, Grid, Video, Square } from 'lucide-react';
import { drawCornerWatermark } from '../utils/videoRecorder';

interface GlobeViewerProps {
  textureUrl: string;
  bumpMapUrl?: string;
  className?: string;
  showWatermark?: boolean;
}

export function GlobeViewer({ textureUrl, bumpMapUrl, className = '', showWatermark = true }: GlobeViewerProps) {
  const t = useTranslation(landingMessages);
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const distanceRef = useRef(320);
  const globeMeshRef = useRef<THREE.Mesh | null>(null);
  const tiltGroupRef = useRef<THREE.Group | null>(null);
  const graticuleRef = useRef<THREE.Group | null>(null);
  const ambientLightRef = useRef<THREE.AmbientLight | null>(null);
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const animFrameIdRef = useRef<number | null>(null);

  const [isRotating, setIsRotating] = useState(true);
  const isRotatingRef = useRef(isRotating);
  const [rotationSpeed, setRotationSpeed] = useState(0.005);
  const rotationSpeedRef = useRef(rotationSpeed);
  const [wireframe, setWireframe] = useState(false);
  const wireframeRef = useRef(wireframe);
  const materialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const showGridRef = useRef(showGrid);
  const [dayNightMode, setDayNightMode] = useState(false);
  const dayNightModeRef = useRef(dayNightMode);
  const [sunAngle, setSunAngle] = useState(35);
  const sunAngleRef = useRef(sunAngle);
  const [axialTiltDeg, setAxialTiltDeg] = useState(0);
  const axialTiltDegRef = useRef(axialTiltDeg);
  const [isRecording, setIsRecording] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordStopTimerRef = useRef<number | null>(null);
  const recordFrameTimerRef = useRef<number | null>(null);
  const recordingSpinRef = useRef<{ active: boolean; startTime: number; durationMs: number; startY: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [webglError, setWebglError] = useState(false);

  const applyLighting = (
    ambient: THREE.AmbientLight | null,
    dir: THREE.DirectionalLight | null,
    dayNight: boolean,
    angleDeg: number,
  ) => {
    if (!ambient || !dir) return;
    if (!dayNight) {
      ambient.intensity = 0.9;
      dir.intensity = 1.4;
      dir.position.set(200, 150, 250);
      return;
    }
    ambient.intensity = 0.14;
    dir.intensity = 2.2;
    const rad = (angleDeg * Math.PI) / 180;
    dir.position.set(Math.cos(rad) * 320, 80, Math.sin(rad) * 320);
  };

  const cleanupRecording = (updateState = true) => {
    if (recordStopTimerRef.current !== null) {
      clearTimeout(recordStopTimerRef.current);
      recordStopTimerRef.current = null;
    }
    if (recordFrameTimerRef.current !== null) {
      clearInterval(recordFrameTimerRef.current);
      recordFrameTimerRef.current = null;
    }
    recordingSpinRef.current = null;
    if (recordStreamRef.current) {
      for (const track of recordStreamRef.current.getTracks()) track.stop();
      recordStreamRef.current = null;
    }
    if (sceneRef.current) sceneRef.current.background = null;
    recorderRef.current = null;
    if (updateState) setIsRecording(false);
  };

  useEffect(() => {
    wireframeRef.current = wireframe;
    if (materialRef.current) {
      materialRef.current.wireframe = wireframe;
    }
  }, [wireframe]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    const syncFullscreen = () => {
      setIsFullscreen(Boolean(containerRef.current && document.fullscreenElement === containerRef.current));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  useEffect(() => {
    showGridRef.current = showGrid;
    if (graticuleRef.current) {
      graticuleRef.current.visible = showGrid;
    }
  }, [showGrid]);

  useEffect(() => {
    isRotatingRef.current = isRotating;
  }, [isRotating]);

  useEffect(() => {
    rotationSpeedRef.current = rotationSpeed;
  }, [rotationSpeed]);

  useEffect(() => {
    dayNightModeRef.current = dayNightMode;
    sunAngleRef.current = sunAngle;
    applyLighting(ambientLightRef.current, dirLightRef.current, dayNightMode, sunAngle);
  }, [dayNightMode, sunAngle]);

  useEffect(() => {
    axialTiltDegRef.current = axialTiltDeg;
    if (tiltGroupRef.current) {
      tiltGroupRef.current.rotation.z = -(axialTiltDeg * Math.PI) / 180;
    }
  }, [axialTiltDeg]);

  // Drag interaction
  const isDraggingRef = useRef(false);
  const prevMouseXRef = useRef(0);
  const prevMouseYRef = useRef(0);

  const zoom = (factor: number) => {
    distanceRef.current = Math.max(150, Math.min(650, distanceRef.current * factor));
    if (cameraRef.current) cameraRef.current.position.z = distanceRef.current;
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 700;
    const height = container.clientHeight || 500;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    camera.position.set(0, 0, distanceRef.current);
    cameraRef.current = camera;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
      setWebglError(true);
      return;
    }
    setWebglError(false);
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Lights
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.9);
    scene.add(ambientLight);
    ambientLightRef.current = ambientLight;

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
    scene.add(dirLight);
    dirLightRef.current = dirLight;
    applyLighting(ambientLight, dirLight, dayNightModeRef.current, sunAngleRef.current);

    // Globe Geometry & Texture
    const geometry = new THREE.SphereGeometry(100, 64, 48);
    const textureLoader = new THREE.TextureLoader();
    const texture = textureLoader.load(textureUrl);
    texture.colorSpace = THREE.SRGBColorSpace;
    const bumpTexture = bumpMapUrl ? textureLoader.load(bumpMapUrl) : null;

    const material = new THREE.MeshStandardMaterial({
      map: texture,
      bumpMap: bumpTexture,
      bumpScale: bumpTexture ? 4.5 : 0,
      roughness: 0.6,
      metalness: 0.1,
      wireframe: wireframeRef.current,
    });
    materialRef.current = material;

    const globe = new THREE.Mesh(geometry, material);
    const tiltGroup = new THREE.Group();
    tiltGroup.rotation.z = -(axialTiltDegRef.current * Math.PI) / 180;
    tiltGroup.add(globe);
    scene.add(tiltGroup);
    tiltGroupRef.current = tiltGroup;
    globeMeshRef.current = globe;

    // Latitude / Longitude Graticule Overlay
    const graticuleGroup = new THREE.Group();
    const gridRadius = 100.35;
    const gridPoints: number[] = [];
    const equatorPoints: number[] = [];
    // Meridians every 15 degrees
    for (let lon = 0; lon < 360; lon += 15) {
      const phi = (lon * Math.PI) / 180;
      for (let lat = -90; lat < 90; lat += 5) {
        const t1 = ((90 - lat) * Math.PI) / 180;
        const t2 = ((90 - (lat + 5)) * Math.PI) / 180;
        gridPoints.push(
          gridRadius * Math.sin(t1) * Math.cos(phi), gridRadius * Math.cos(t1), gridRadius * Math.sin(t1) * Math.sin(phi),
          gridRadius * Math.sin(t2) * Math.cos(phi), gridRadius * Math.cos(t2), gridRadius * Math.sin(t2) * Math.sin(phi),
        );
      }
    }
    // Parallels every 15 degrees
    for (let lat = -75; lat <= 75; lat += 15) {
      const theta = ((90 - lat) * Math.PI) / 180;
      const target = lat === 0 ? equatorPoints : gridPoints;
      for (let lon = 0; lon < 360; lon += 5) {
        const p1 = (lon * Math.PI) / 180;
        const p2 = ((lon + 5) * Math.PI) / 180;
        target.push(
          gridRadius * Math.sin(theta) * Math.cos(p1), gridRadius * Math.cos(theta), gridRadius * Math.sin(theta) * Math.sin(p1),
          gridRadius * Math.sin(theta) * Math.cos(p2), gridRadius * Math.cos(theta), gridRadius * Math.sin(theta) * Math.sin(p2),
        );
      }
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPoints, 3));
    const gridMat = new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.35 });
    const gridLines = new THREE.LineSegments(gridGeo, gridMat);

    const eqGeo = new THREE.BufferGeometry();
    eqGeo.setAttribute('position', new THREE.Float32BufferAttribute(equatorPoints, 3));
    const eqMat = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.75 });
    const eqLines = new THREE.LineSegments(eqGeo, eqMat);

    graticuleGroup.add(gridLines, eqLines);
    graticuleGroup.visible = showGridRef.current;
    globe.add(graticuleGroup);
    graticuleRef.current = graticuleGroup;

    // Atmosphere Glow Mesh
    const atmosGeo = new THREE.SphereGeometry(103, 48, 48);
    const atmosMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.15,
      side: THREE.BackSide,
    });
    const atmosphere = new THREE.Mesh(atmosGeo, atmosMat);
    scene.add(atmosphere);

    // Render Loop
    const animate = () => {
      animFrameIdRef.current = requestAnimationFrame(animate);
      if (container.clientWidth < 1 || container.clientHeight < 1) return;

      const spin = recordingSpinRef.current;
      if (spin?.active) {
        const progress = Math.min(1, (performance.now() - spin.startTime) / spin.durationMs);
        globe.rotation.y = spin.startY + progress * Math.PI * 2;
      } else if (isRotatingRef.current && !isDraggingRef.current) {
        globe.rotation.y += rotationSpeedRef.current;
      }

      renderer.render(scene, camera);
    };

    animate();

    const handleResize = () => {
      if (!container || !renderer || !camera) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w < 1 || h < 1) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    const handleWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest('button, input')) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1);
      zoom(Math.exp(Math.max(-1, Math.min(1, delta * 0.001))));
    };
    container.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      if (recorderRef.current) {
        recorderRef.current.onstop = recorderRef.current.onerror = recorderRef.current.ondataavailable = null;
        if (recorderRef.current.state !== 'inactive') {
          try { recorderRef.current.stop(); } catch { /* ignore unmount stop error */ }
        }
      }
      cleanupRecording(false);
      if (animFrameIdRef.current) cancelAnimationFrame(animFrameIdRef.current);
      resizeObserver.disconnect();
      container.removeEventListener('wheel', handleWheel);
      if (renderer.domElement && container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
      geometry.dispose();
      material.dispose();
      gridGeo.dispose();
      gridMat.dispose();
      eqGeo.dispose();
      eqMat.dispose();
      atmosGeo.dispose();
      atmosMat.dispose();
      texture.dispose();
      bumpTexture?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      cameraRef.current = null;
      sceneRef.current = null;
      materialRef.current = null;
      tiltGroupRef.current = null;
      graticuleRef.current = null;
      ambientLightRef.current = null;
      dirLightRef.current = null;
    };
  }, [textureUrl, bumpMapUrl]);

  // Pointer drag controls
  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input, label')) return;
    isDraggingRef.current = true;
    prevMouseXRef.current = e.clientX;
    prevMouseYRef.current = e.clientY;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current || !globeMeshRef.current) return;
    const deltaX = e.clientX - prevMouseXRef.current;
    const deltaY = e.clientY - prevMouseYRef.current;

    globeMeshRef.current.rotation.y += deltaX * 0.006;
    globeMeshRef.current.rotation.x += deltaY * 0.006;

    prevMouseXRef.current = e.clientX;
    prevMouseYRef.current = e.clientY;
  };

  const handlePointerUp = () => {
    isDraggingRef.current = false;
  };

  const handleExportPng = () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!renderer || !scene || !camera) return;
    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = 'map-to-globe.png';
    link.href = dataUrl;
    link.click();
  };

  const handleToggleRecordSpin = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
      return;
    }
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const globe = globeMeshRef.current;
    const canvas = renderer?.domElement as (HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }) | undefined;
    if (!renderer || !scene || !globe || typeof MediaRecorder === 'undefined' || !canvas || typeof canvas.captureStream !== 'function') {
      setRecordError(t("Video recording is not supported in this browser."));
      return;
    }
    setRecordError(null);
    scene.background = new THREE.Color(0x020617);
    const mimeType = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']
      .find(type => MediaRecorder.isTypeSupported(type));
    try {
      let captureTarget: HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream } = canvas;
      if (showWatermark) {
        const composite = document.createElement('canvas');
        composite.width = canvas.width;
        composite.height = canvas.height;
        const ctx = composite.getContext('2d');
        if (ctx) {
          const drawFrame = () => {
            ctx.drawImage(canvas, 0, 0, composite.width, composite.height);
            drawCornerWatermark(ctx, composite.width, composite.height, '360panoramaviewer.com');
          };
          drawFrame();
          recordFrameTimerRef.current = window.setInterval(drawFrame, 1000 / 30);
          captureTarget = composite;
        }
      }
      const stream = captureTarget.captureStream!(30);
      recordStreamRef.current = stream;
      let recorder: MediaRecorder;
      try {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 }) : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data?.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        cleanupRecording();
        setRecordError(t("Video recording failed. Please try again."));
      };
      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || 'video/webm';
        cleanupRecording();
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: finalMime });
          const url = URL.createObjectURL(blob);
          const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
          const link = document.createElement('a');
          link.download = `map-to-globe-spin.${ext}`;
          link.href = url;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      };
      const durationMs = 6000;
      recorderRef.current = recorder;
      recordingSpinRef.current = { active: true, startTime: performance.now(), durationMs, startY: globe.rotation.y };
      setIsRecording(true);
      recorder.start();
      recordStopTimerRef.current = window.setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, durationMs);
    } catch {
      cleanupRecording();
      setRecordError(t("Video recording failed. Please try again."));
    }
  };

  const handleToggleFullscreen = () => {
    const container = containerRef.current;
    if (!container) return;
    if (!document.fullscreenElement) {
      container.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden select-none bg-slate-950 cursor-grab active:cursor-grabbing ${className}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {/* Control overlay */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 max-w-[calc(100%_-_1rem)] z-20">
        {(dayNightMode || axialTiltDeg > 0) && (
          <div className="flex flex-wrap justify-center items-center gap-3 px-3.5 py-1.5 bg-slate-900/85 backdrop-blur-md border border-slate-700/60 rounded-2xl sm:rounded-full shadow-xl text-xs text-slate-200">
            {dayNightMode && (
              <label className="flex items-center gap-2">
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span>{t("Sun")}</span>
                <input
                  type="range"
                  min="0"
                  max="360"
                  step="5"
                  value={sunAngle}
                  onChange={(e) => setSunAngle(parseFloat(e.target.value))}
                  className="w-20 accent-amber-400 cursor-pointer"
                />
                <span className="font-mono text-[11px] text-amber-300 w-9">{sunAngle}°</span>
              </label>
            )}
            {axialTiltDeg > 0 && (
              <label className="flex items-center gap-2">
                <Compass className="w-3.5 h-3.5 text-indigo-400" />
                <span>{t("Axial Tilt")}</span>
                <input
                  type="range"
                  min="0"
                  max="45"
                  step="0.5"
                  value={axialTiltDeg}
                  onChange={(e) => setAxialTiltDeg(parseFloat(e.target.value))}
                  className="w-20 accent-indigo-400 cursor-pointer"
                />
                <span className="font-mono text-[11px] text-indigo-300 w-10">{axialTiltDeg}°</span>
              </label>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-center items-center gap-1 sm:gap-2 w-max max-w-full px-3 py-1.5 bg-slate-900/80 backdrop-blur-md border border-slate-700/60 rounded-2xl sm:rounded-full shadow-2xl text-xs text-slate-200">
          <button type="button" onClick={() => zoom(0.85)} aria-label={t("Zoom in on globe")} className="p-2 hover:bg-slate-800 rounded-full"><ZoomIn className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => zoom(1 / 0.85)} aria-label={t("Zoom out of globe")} className="p-2 hover:bg-slate-800 rounded-full"><ZoomOut className="w-3.5 h-3.5" /></button>
          <button
            type="button"
            onClick={() => setIsRotating((p) => !p)}
            className={`p-2 rounded-full transition-colors ${
              isRotating ? 'bg-cyan-600 text-white' : 'hover:bg-slate-800 text-slate-300'
            }`}
            title={isRotating ? t("Pause planetary rotation") : t("Start planetary rotation")}
          >
            {isRotating ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>

          <div className="flex items-center gap-1.5 px-2">
            <RotateCw className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="range"
              min="0.001"
              max="0.02"
              step="0.001"
              value={rotationSpeed}
              onChange={(e) => setRotationSpeed(parseFloat(e.target.value))}
              className="w-16 accent-cyan-500 cursor-pointer"
              title={t("Rotation speed tuning")}
            />
          </div>

          <button
            type="button"
            onClick={() => setWireframe((p) => !p)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1 transition-colors ${
              wireframe ? 'bg-cyan-400 text-slate-950 font-bold shadow-md shadow-cyan-500/30' : 'hover:bg-slate-800 text-slate-300'
            }`}
            title={t("Toggle wireframe / solid material")}
          >
            <Sun className="w-3.5 h-3.5" />
            <span>{wireframe ? t("Solid Surface") : t("Wireframe")}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowGrid((p) => !p)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1 transition-colors ${
              showGrid ? 'bg-cyan-400 text-slate-950 font-bold shadow-md shadow-cyan-500/30' : 'hover:bg-slate-800 text-slate-300'
            }`}
            title={t("Toggle latitude / longitude grid")}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>{t("Lat/Lon Grid")}</span>
          </button>

          <button
            type="button"
            onClick={() => setDayNightMode((p) => !p)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1 transition-colors ${
              dayNightMode ? 'bg-amber-400 text-slate-950 font-bold shadow-md shadow-amber-500/30' : 'hover:bg-slate-800 text-slate-300'
            }`}
            title={t("Toggle day and night sunlight terminator")}
          >
            <Moon className="w-3.5 h-3.5" />
            <span>{t("Day/Night")}</span>
          </button>

          <button
            type="button"
            onClick={() => setAxialTiltDeg((prev) => (prev > 0 ? 0 : 23.5))}
            className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1 transition-colors ${
              axialTiltDeg > 0 ? 'bg-indigo-400 text-slate-950 font-bold shadow-md shadow-indigo-500/30' : 'hover:bg-slate-800 text-slate-300'
            }`}
            title={t("Toggle 23.5° Earth axial tilt")}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>{axialTiltDeg > 0 ? `${axialTiltDeg}°` : t("Tilt")}</span>
          </button>

          <button
            type="button"
            onClick={handleExportPng}
            className="px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition-colors"
            title={t("Export transparent PNG snapshot")}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t("Export PNG")}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleRecordSpin}
            className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1 border transition-colors ${
              isRecording
                ? 'bg-rose-500/25 text-rose-200 border-rose-400/50 animate-pulse'
                : 'bg-violet-500/15 hover:bg-violet-500/25 text-violet-300 border-violet-500/30'
            }`}
            title={isRecording ? t("Stop spin video recording") : t("Record 6-second 360° spinning globe video")}
          >
            {isRecording ? <Square className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
            <span>{isRecording ? t("Stop") : t("Record Spin")}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="p-2 hover:bg-slate-800 rounded-full text-slate-300 hover:text-white transition-colors"
            title={t("Toggle fullscreen")}
          >
            {isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div className="absolute top-4 left-4 pointer-events-none bg-slate-900/60 backdrop-blur-sm border border-slate-800/80 rounded-lg px-2.5 py-1 text-[11px] text-cyan-400 font-mono">
        {t("3D Orbital Globe")}
      </div>
      {recordError && (
        <div role="alert" className="absolute top-4 right-4 z-30 bg-rose-950/90 border border-rose-500/40 text-rose-200 rounded-lg px-3 py-1.5 text-xs">
          {recordError}
        </div>
      )}
      {webglError && (
        <div role="alert" className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/90 p-6 text-center text-sm text-cyan-200">
          {t("WebGL 3D preview is unavailable in this browser.")}
        </div>
      )}
    </div>
  );
}
