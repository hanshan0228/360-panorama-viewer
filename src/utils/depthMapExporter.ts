/**
 * Generates an equirectangular depth map (grayscale, bright = near, dark = far)
 * from a 2:1 panorama canvas, preserving horizontal wrap-around continuity.
 */
export function generateEquirectangularDepthCanvas(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const width = sourceCanvas.width || 1024;
  const height = sourceCanvas.height || 512;
  const srcCtx = sourceCanvas.getContext('2d');
  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d');
  if (!srcCtx || !outCtx) return outCanvas;

  const srcData = srcCtx.getImageData(0, 0, width, height).data;
  const outImg = outCtx.createImageData(width, height);
  const out = outImg.data;

  // Luminance buffer for fast local contrast estimation
  const lum = new Float32Array(width * height);
  for (let i = 0, p = 0; i < lum.length; i += 1, p += 4) {
    lum[i] = (0.299 * srcData[p] + 0.587 * srcData[p + 1] + 0.114 * srcData[p + 2]) / 255;
  }

  const rawDepth = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const v = y / Math.max(1, height - 1); // 0 = zenith (top), 0.5 = horizon, 1 = nadir (bottom)
    // Sky/zenith is far (0.05), horizon is mid-far (0.28), ground/nadir ramps smoothly closer (up to 0.88)
    const verticalPrior =
      v < 0.48
        ? 0.05 + 0.23 * Math.pow(v / 0.48, 1.6)
        : 0.28 + 0.60 * Math.pow((v - 0.48) / 0.52, 1.15);

    const yUp = Math.max(0, y - 2);
    const yDn = Math.min(height - 1, y + 2);
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const xL = (x - 2 + width) % width;
      const xR = (x + 2) % width;
      const gx = Math.abs(lum[y * width + xR] - lum[y * width + xL]);
      const gy = Math.abs(lum[yDn * width + x] - lum[yUp * width + x]);
      const detailCue = Math.min(0.22, (gx + gy) * 0.45);
      // Darker foreground shadows below horizon often correspond to closer objects; bright upper sky is distant
      const shadowCue = v > 0.45 ? (1 - lum[idx]) * 0.12 : -lum[idx] * 0.04;
      rawDepth[idx] = Math.max(0, Math.min(1, verticalPrior + detailCue + shadowCue));
    }
  }

  // Lightweight horizontal wrap-around box smooth pass (radius 2) to eliminate noise & seam discontinuities
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dx = -2; dx <= 2; dx += 1) {
        const sx = (x + dx + width) % width;
        sum += rawDepth[rowOffset + sx];
      }
      const val = Math.round((sum / 5) * 255);
      const p = (rowOffset + x) * 4;
      out[p] = val;
      out[p + 1] = val;
      out[p + 2] = val;
      out[p + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

export async function exportCanvasToDepthPngBlob(sourceCanvas: HTMLCanvasElement): Promise<Blob> {
  const depthCanvas = generateEquirectangularDepthCanvas(sourceCanvas);
  return new Promise((resolve, reject) => {
    depthCanvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode depth map PNG'));
    }, 'image/png');
  });
}
