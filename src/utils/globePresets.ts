export type GlobePresetId = 'world' | 'fantasy' | 'panorama';

function drawBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  points: Array<[number, number]>,
  fill: string,
  stroke?: string,
) {
  ctx.beginPath();
  points.forEach(([px, py], index) => {
    const x = cx + px * rx;
    const y = cy + py * ry;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

/** Generate a crisp 2:1 equirectangular world map texture locally via Canvas. */
export function createWorldMapPresetUrl(): string {
  if (typeof document === 'undefined') return '';
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Ocean gradient
  const ocean = ctx.createLinearGradient(0, 0, 0, h);
  ocean.addColorStop(0, '#1e3a5f');
  ocean.addColorStop(0.18, '#0c4a6e');
  ocean.addColorStop(0.5, '#0369a1');
  ocean.addColorStop(0.82, '#0c4a6e');
  ocean.addColorStop(1, '#1e3a5f');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, w, h);

  // Subtle lat/lon reference bands
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.14)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 12; i++) {
    const x = (w / 12) * i;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let j = 1; j < 6; j++) {
    const y = (h / 6) * j;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const land = '#4d7c5b';
  const highland = '#6b8f64';
  const ice = '#e2e8f0';

  // Polar ice caps
  ctx.fillStyle = ice;
  ctx.fillRect(0, 0, w, 24);
  ctx.fillRect(0, h - 34, w, 34);

  // Stylized continents in equirectangular layout
  // North America
  drawBlob(ctx, 225, 165, 110, 78, [
    [-0.9, -0.7], [-0.3, -0.9], [0.5, -0.8], [0.8, -0.3], [0.3, 0.2], [0.05, 0.7], [-0.25, 0.85], [-0.45, 0.45], [-0.85, -0.1],
  ], land, highland);
  // Greenland
  drawBlob(ctx, 380, 72, 46, 28, [
    [-0.8, -0.5], [0.4, -0.8], [0.9, 0.0], [0.2, 0.8], [-0.7, 0.4],
  ], ice);
  // South America
  drawBlob(ctx, 322, 338, 62, 95, [
    [-0.5, -0.85], [0.3, -0.75], [0.85, -0.2], [0.45, 0.45], [-0.1, 0.95], [-0.45, 0.3],
  ], land, highland);
  // Europe
  drawBlob(ctx, 540, 145, 72, 46, [
    [-0.85, 0.4], [-0.6, -0.7], [0.2, -0.85], [0.9, -0.4], [0.7, 0.5], [-0.1, 0.7],
  ], land, highland);
  // Africa
  drawBlob(ctx, 558, 285, 76, 92, [
    [-0.7, -0.75], [0.35, -0.75], [0.85, -0.25], [0.55, 0.45], [0.05, 0.92], [-0.4, 0.35], [-0.85, -0.2],
  ], '#658354', '#a18a57');
  // Asia
  drawBlob(ctx, 735, 162, 160, 88, [
    [-0.88, -0.3], [-0.45, -0.85], [0.5, -0.85], [0.95, -0.45], [0.82, 0.25], [0.35, 0.68], [-0.25, 0.55], [-0.65, 0.4],
  ], land, highland);
  // Australia
  drawBlob(ctx, 828, 358, 64, 46, [
    [-0.85, -0.2], [-0.2, -0.8], [0.65, -0.6], [0.9, 0.2], [0.3, 0.75], [-0.65, 0.55],
  ], '#9c7a4c', '#b5925d');

  return canvas.toDataURL('image/png');
}

/** Generate a 2:1 fantasy parchment & archipelago map texture locally via Canvas. */
export function createFantasyMapPresetUrl(): string {
  if (typeof document === 'undefined') return '';
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Deep charted sea
  const sea = ctx.createLinearGradient(0, 0, 0, h);
  sea.addColorStop(0, '#1e293b');
  sea.addColorStop(0.5, '#0f2942');
  sea.addColorStop(1, '#1e293b');
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, w, h);

  // Cartographic compass lines
  ctx.strokeStyle = 'rgba(245, 196, 120, 0.16)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 16; i++) {
    ctx.beginPath();
    ctx.moveTo((w / 16) * i, 0);
    ctx.lineTo((w / 16) * i, h);
    ctx.stroke();
  }
  for (let j = 1; j < 8; j++) {
    ctx.beginPath();
    ctx.moveTo(0, (h / 8) * j);
    ctx.lineTo(w, (h / 8) * j);
    ctx.stroke();
  }

  const parchment = '#d6be92';
  const coast = '#9b7b4c';
  const ridge = '#7c5d38';

  // Western Realm
  drawBlob(ctx, 250, 220, 125, 110, [
    [-0.9, -0.4], [-0.4, -0.9], [0.4, -0.75], [0.9, -0.15], [0.55, 0.6], [-0.15, 0.9], [-0.75, 0.45],
  ], parchment, coast);
  drawBlob(ctx, 240, 200, 50, 40, [[-0.8, 0.2], [-0.2, -0.8], [0.7, -0.3], [0.3, 0.7]], ridge);

  // Central Shattered Isles
  drawBlob(ctx, 512, 265, 58, 42, [[-0.8, -0.3], [0.1, -0.8], [0.9, 0.1], [0.2, 0.8], [-0.6, 0.5]], parchment, coast);
  drawBlob(ctx, 575, 185, 34, 28, [[-0.7, -0.4], [0.5, -0.7], [0.8, 0.5], [-0.4, 0.7]], parchment, coast);

  // Eastern Empire
  drawBlob(ctx, 780, 210, 145, 115, [
    [-0.85, -0.2], [-0.3, -0.85], [0.55, -0.8], [0.92, 0.05], [0.6, 0.8], [-0.25, 0.88], [-0.7, 0.35],
  ], parchment, coast);
  drawBlob(ctx, 790, 195, 65, 45, [[-0.7, 0.1], [0.0, -0.75], [0.8, -0.1], [0.2, 0.7]], ridge);

  // Southern Frostlands
  drawBlob(ctx, 510, 455, 220, 36, [[-0.95, -0.5], [0.0, -0.85], [0.95, -0.4], [0.85, 0.9], [-0.85, 0.9]], '#cbd5e1', '#94a3b8');

  return canvas.toDataURL('image/png');
}
