// Real 4K providers can take over 90 seconds, including response transfer.
export const IMAGE_GENERATION_TIMEOUT_MS = 150000;
export const RESOLUTION_TIERS = ['1K', '2K', '4K'];

export function supportsRequestedResolution(maxResolution, requestedResolution) {
  const reqIdx = RESOLUTION_TIERS.indexOf(requestedResolution);
  if (reqIdx === -1) return false;
  if (!maxResolution) return true;
  const maxIdx = RESOLUTION_TIERS.indexOf(String(maxResolution).trim().toUpperCase());
  return maxIdx === -1 ? true : maxIdx >= reqIdx;
}

export function isFalHostname(hostname) {
  const normalized = String(hostname || '').trim().toLowerCase();
  return normalized === 'fal.run' || normalized.endsWith('.fal.run');
}

function bytesToBase64(bytes) {
  const chunkSize = 0x8000;
  const chunks = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

function assertFalUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || ''));
  if (parsed.protocol !== 'https:' || !isFalHostname(parsed.hostname)) {
    throw new Error('Invalid fal.ai status or response URL.');
  }
  return parsed.toString();
}

export function estimateUpstreamCostUsd({ mode, model, resolution = '2K', upscaled = false, upscaleMs = 0 } = {}) {
  const modelName = String(model || '').toLowerCase();
  if (mode === 'fal') {
    const baseCost = modelName.includes('iris360-pro')
      ? (resolution === '4K' ? 0.324 : resolution === '2K' ? 0.186 : 0.06)
      : modelName.includes('iris360-dev/fast')
        ? 0.05
        : modelName.includes('iris360-dev')
          ? 0.15
          : modelName.includes('nano-banana-pro')
            ? (resolution === '4K' ? 0.3 : 0.15)
            : modelName.includes('nano-banana-2')
              ? (resolution === '4K' ? 0.16 : resolution === '2K' ? 0.12 : 0.08)
              : modelName.includes('gemini-25-flash-image')
                ? 0.04
                : modelName.includes('schnell')
                  ? 0.003
                  : 0.035;
    const upscaleCost = upscaled
      ? Math.max(0.002, ((Number(upscaleMs) || 3000) / 1000) * 0.00111)
      : 0;
    return Number((baseCost + upscaleCost).toFixed(4));
  }
  if (modelName.includes('gpt-image')) {
    return resolution === '4K' ? 0.16 : resolution === '2K' ? 0.11 : 0.08;
  }
  if (modelName.includes('gemini')) {
    return resolution === '4K' ? 0.067 : 0.039;
  }
  return 0.03;
}

export async function resolveFalImageResponse({ data, headers, fetchImpl = globalThis.fetch, signal, upscale = false, upscaleScale = null, upscaleFormat = null, onMetrics } = {}) {
  let current = data;
  if (current?.status && current.status !== 'COMPLETED') {
    if (current.status === 'FAILED') {
      throw new Error(current?.error?.message || current?.error || 'fal.ai generation failed.');
    }
    const statusUrl = assertFalUrl(current.status_url);
    const responseUrl = assertFalUrl(current.response_url);
    const authHeaders = headers?.Authorization ? { Authorization: headers.Authorization } : {};
    while (current?.status && current.status !== 'COMPLETED') {
      if (signal?.aborted) throw signal.reason ?? new Error('Aborted');
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 1500);
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(signal.reason ?? new Error('Aborted'));
        }, { once: true });
      });
      const statusRes = await fetchImpl(statusUrl, { headers: authHeaders, signal });
      if (!statusRes.ok) {
        throw new Error(`fal.ai queue status returned HTTP ${statusRes.status}`);
      }
      current = await statusRes.json();
      if (current?.status === 'FAILED') {
        throw new Error(current?.error?.message || current?.error || 'fal.ai generation failed.');
      }
    }
    const resultRes = await fetchImpl(responseUrl, { headers: authHeaders, signal });
    if (!resultRes.ok) {
      throw new Error(`fal.ai queue result returned HTTP ${resultRes.status}`);
    }
    current = await resultRes.json();
  }

  let rawUrl = current?.images?.[0]?.url || current?.image?.url || current?.output?.url || null;
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  if (rawUrl.startsWith('data:image/')) return rawUrl;

  const targetScale = typeof upscaleScale === 'number' && Number.isFinite(upscaleScale) && upscaleScale > 1
    ? upscaleScale
    : (upscale ? 2 : 0);
  if (targetScale > 1 && rawUrl.startsWith('https://') && headers?.Authorization) {
    const upscaleStarted = Date.now();
    try {
      const upscaleRes = await fetchImpl('https://fal.run/fal-ai/esrgan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: headers.Authorization,
        },
        body: JSON.stringify({
          image_url: rawUrl,
          scale: targetScale,
          ...(upscaleFormat ? { output_format: upscaleFormat } : {}),
        }),
        signal,
      });
      if (upscaleRes.ok) {
        const upData = await upscaleRes.json();
        const upUrl = upData?.image?.url || upData?.images?.[0]?.url || upData?.output?.url;
        if (typeof upUrl === 'string' && (upUrl.startsWith('https://') || upUrl.startsWith('data:image/'))) {
          rawUrl = upUrl;
          onMetrics?.({ upscaled: true, upscaleMs: Date.now() - upscaleStarted });
        }
      }
    } catch {
      // Best-effort upscale: keep original image if upscaling fails or times out.
    }
  }
  if (rawUrl.startsWith('data:image/')) return rawUrl;

  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('fal.ai returned an unsupported image URL protocol.');
  }
  const imageRes = await fetchImpl(parsed.toString(), { signal });
  if (!imageRes.ok) {
    throw new Error(`Failed to fetch fal.ai image asset (HTTP ${imageRes.status}).`);
  }
  const contentType = String(imageRes.headers?.get?.('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
  const mime = ['image/png', 'image/jpeg', 'image/webp'].includes(contentType) ? contentType : 'image/png';
  const bytes = new Uint8Array(await imageRes.arrayBuffer());
  if (!bytes.length || bytes.length > 36 * 1024 * 1024) {
    throw new Error('fal.ai image payload is empty or exceeds size limit.');
  }
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export function buildImageModelRequest(endpoint, { prompt, referenceImages = [], resolution = '4K' }) {
  if (!['1K', '2K', '4K'].includes(resolution)) throw new Error('Invalid resolution');
  if (!Array.isArray(referenceImages) || referenceImages.some(image => typeof image !== 'string')) {
    throw new Error('Invalid reference images');
  }
  const base = new URL(String(endpoint.baseUrl || '').trim());
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('Use an HTTP/HTTPS base URL without credentials, query parameters or fragments. Enter the key in API Key.');
  }
  const model = typeof endpoint.model === 'string' ? endpoint.model.trim() : '';
  if (!model) throw new Error('Model is required');
  const modelName = model.toLowerCase();
  const apiKey = String(endpoint.apiKey || '').trim();
  const refs = referenceImages.filter(Boolean);
  const isGemini = modelName.includes('gemini');
  const isNanoBanana21 = /(?:^|\/)gemini-nano-banana-2\.1(?:$|[-/])/.test(modelName);
  const lowLatencyGemini = /(?:^|\/)gemini-3\.1-flash-image(?:$|[-/])/.test(modelName);
  const isImagen = modelName.includes('imagen');
  const isGptImage = /(?:^|\/)gpt-image-/.test(modelName);
  const isModernGptImage = /(?:^|\/)gpt-image-2(?:[.-]|$)/.test(modelName);
  // ponytail: Gemini has no native 2:1 ratio; use 16:9 until supported, retaining the existing final panorama resize.
  const imageConfig = { aspectRatio: '16:9',
    ...(/gemini-(?:3[.-]|nano-banana)/.test(modelName) ? { imageSize: resolution } : {}),
  };
  const headers = { 'Content-Type': 'application/json' };
  const path = base.pathname.replace(/\/+$/, '');

  if (base.hostname === 'generativelanguage.googleapis.com') {
    if (!apiKey) throw new Error('The Google AI endpoint requires a valid API Key.');
    if (isImagen && refs.length) throw new Error('This Imagen model does not support reference images.');
    headers['x-goog-api-key'] = apiKey;
    const apiBase = /\/v1(?:beta)?$/.test(path) ? `${base.origin}${path}` : `${base.origin}${path}/v1beta`;
    if (isNanoBanana21) {
      const input = [{ type: 'text', text: prompt }];
      for (const image of refs) {
        const match = image.match(/^data:(image\/[^;]+);base64,(.+)$/s);
        if (!match) throw new Error('Google reference images must be base64-encoded images.');
        input.push({ type: 'image', mime_type: match[1], data: match[2] });
      }
      headers['Api-Revision'] = '2026-05-20';
      return { url: `${apiBase}/interactions`, headers, mode: 'google-interactions', payload: {
        model,
        input,
        response_format: {
          type: 'image', mime_type: 'image/png', aspect_ratio: imageConfig.aspectRatio,
          ...(imageConfig.imageSize ? { image_size: imageConfig.imageSize } : {}),
        },
      } };
    }
    const url = `${apiBase}/models/${encodeURIComponent(model)}:${isImagen ? 'predict' : 'generateContent'}`;
    if (isImagen) return { url, headers, mode: 'google-imagen', payload: {
      instances: [{ prompt }], parameters: { sampleCount: 1, aspectRatio: '16:9', outputMimeType: 'image/png' },
    } };
    const parts = [{ text: prompt }];
    for (const image of refs) {
      const match = image.match(/^data:(image\/[^;]+);base64,(.+)$/s);
      if (!match) throw new Error('Google reference images must be base64-encoded images.');
      parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
    }
    return { url, headers, mode: 'google-gemini', payload: {
      contents: [{ parts }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig,
        ...(lowLatencyGemini ? { thinkingConfig: { thinkingLevel: 'minimal', includeThoughts: false } } : {}),
      },
    } };
  }

  if (isFalHostname(base.hostname)) {
    if (!apiKey) throw new Error('The fal.ai endpoint requires a valid API Key.');
    headers.Authorization = `Key ${apiKey}`;
    const cleanPath = path.replace(/^\/+/, '');
    const cleanModel = model.replace(/^\/+/, '');
    const url = cleanPath ? `${base.origin}/${cleanPath}` : `${base.origin}/${cleanModel}`;
    const isIris360 = /(?:^|\/)iris360(?:-|$|\/)/.test(modelName);
    const isIris360Pro = /(?:^|\/)iris360-pro(?:$|\/)/.test(modelName);
    const isFalMultimodal = /(?:^|\/)(?:nano-banana|gemini-25-flash-image)(?:$|[-/])/.test(modelName);
    const isFluxLora = /(?:^|\/)flux-lora(?:$|\/)/.test(modelName);

    if (isIris360) {
      let irisPrompt = String(prompt || '').trim();
      if (refs.length && irisPrompt.startsWith('Treat the attached reference photos as perspective views')) {
        const marker = 'no fisheye, rendered globe or little planet.';
        const idx = irisPrompt.indexOf(marker);
        const tail = idx !== -1 ? irisPrompt.slice(idx + marker.length).trim() : '';
        irisPrompt = tail.replace(/^Apply these requested changes:\s*/i, '').trim();
      } else if (!refs.length) {
        irisPrompt = irisPrompt
          .replace(/,\s*full 360 degree equirectangular projection panorama[\s\S]*?no vignettes/i, '')
          .trim();
      }
      if (isIris360Pro) {
        const width = resolution === '4K' ? 4096 : resolution === '2K' ? 3200 : 2048;
        const payload = {
          prompt: irisPrompt,
          width,
          ...(refs.length ? { image_urls: refs.slice(0, 10) } : {}),
        };
        return { url, headers, mode: 'fal', upscale: false, upscaleScale: null, upscaleFormat: null, payload };
      }
      const allowPeople = refs.length > 0 ||
        /\b(people|person|human|man|woman|girl|boy|child|crowd|pedestrian|portrait|character|monster|alien|robot|knight|astronaut|soldier|dancer|worker|tourist|customer|guest|family|friend|dog|cat)\b|人|女孩|男孩|女人|男人|人群|怪物|角色/i.test(irisPrompt);
      const payload = {
        prompt: irisPrompt,
        output_format: 'jpeg',
        ...(allowPeople ? { no_people: false } : {}),
        ...(refs.length ? { image_urls: refs.slice(0, 4) } : {}),
      };
      // Native Iris360 Dev outputs 3200x1600 (already > 2K); only 4K applies a 1.5x JPEG upscale (4800x2400).
      const upscale4k = resolution === '4K';
      return {
        url,
        headers,
        mode: 'fal',
        upscale: upscale4k,
        upscaleScale: upscale4k ? 1.5 : null,
        upscaleFormat: upscale4k ? 'jpeg' : null,
        payload,
      };
    }

    if (isFalMultimodal) {
      const targetUrl = !cleanPath && refs.length > 0 && !cleanModel.endsWith('/edit')
        ? `${base.origin}/${cleanModel}/edit`
        : url;
      const payload = {
        prompt,
        aspect_ratio: '16:9',
        output_format: 'jpeg',
        ...(modelName.includes('nano-banana') ? { resolution } : {}),
        ...(refs.length ? { image_urls: refs.slice(0, 14) } : {}),
      };
      return { url: targetUrl, headers, mode: 'fal', upscale: false, upscaleScale: null, upscaleFormat: null, payload };
    }

    if (isFluxLora && !modelName.includes('image-to-image') && refs.length > 0) {
      throw new Error('This fal.ai text-to-image endpoint does not support reference images. Choose speridlabs/iris360-dev/fast or another image-to-360 model.');
    }

    const falSizes = {
      '1K': { width: 1408, height: 704 },
      '2K': { width: 1408, height: 704 },
      '4K': { width: 1408, height: 704 },
    };
    const defaultPanoramaLoras = [
      {
        path: 'https://huggingface.co/jbilcke-hf/flux-dev-panorama-lora-2/resolve/main/flux_train_replicate.safetensors',
        scale: 1,
      },
    ];
    const loras = Array.isArray(endpoint.loras) && endpoint.loras.length
      ? endpoint.loras
      : isFluxLora ? defaultPanoramaLoras : null;
    const effectivePrompt = isFluxLora && !/\bTOK\b/i.test(prompt)
      ? `HDRI panoramic view of TOK, ${prompt}`
      : prompt;
    const payload = {
      prompt: effectivePrompt,
      image_size: falSizes[resolution],
      num_images: 1,
      output_format: 'png',
      enable_safety_checker: true,
      ...(isFluxLora ? { guidance_scale: 3.5, num_inference_steps: 28 } : {}),
      ...(refs.length ? { image_url: refs[0] } : {}),
      ...(refs.length > 1 ? { image_url: refs[0], image_urls: refs } : {}),
      ...(loras ? { loras } : {}),
    };
    const upscaleScale = resolution === '4K' ? 3 : resolution === '2K' ? 2 : null;
    return { url, headers, mode: 'fal', upscale: resolution !== '1K', upscaleScale, upscaleFormat: null, payload };
  }

  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const chat = !isGptImage && (isGemini || /\/chat(?:\/completions)?$/.test(path));
  const cleanPath = path.replace(/\/(?:chat(?:\/completions)?|images\/(?:generations|edits))$/, '');
  const apiBase = `${base.origin}${cleanPath}${cleanPath.endsWith('/v1') ? '' : '/v1'}`;
  if (chat) return { url: `${apiBase}/chat/completions`, headers, mode: 'chat', payload: {
    model,
    messages: [{ role: 'user', content: refs.length ? [
      { type: 'text', text: prompt }, ...refs.map(image => ({ type: 'image_url', image_url: { url: image } })),
    ] : prompt }],
    ...(lowLatencyGemini ? { reasoning_effort: 'minimal' } : {}),
    ...(isGemini ? { modalities: ['image'], image_config: {
      aspect_ratio: imageConfig.aspectRatio,
      ...(imageConfig.imageSize ? { image_size: imageConfig.imageSize } : {}),
    } } : {}),
  } };
  if (refs.length && !isGptImage) throw new Error('This endpoint does not support reference images. Choose a multimodal model.');
  const modernSizes = { '1K': '1152x576', '2K': '2048x1024', '4K': '3840x1920' };
  const size = isModernGptImage ? modernSizes[resolution]
    : isGptImage ? '1536x1024' : modelName.includes('dall-e-2') ? '1024x1024' : '1792x1024';
  if (refs.length) {
    const payload = new FormData();
    for (const [name, value] of Object.entries({ model, prompt, n: '1', size, quality: 'auto', output_format: 'png' })) {
      payload.append(name, value);
    }
    for (const [index, image] of refs.entries()) {
      const match = image.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!match || !match[2] || match[2].length % 4 !== 0 || match[0] !== image) throw new Error('Reference images must be base64-encoded PNG, JPEG or WebP data URLs.');
      let bytes;
      try {
        bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
      } catch {
        throw new Error('Invalid reference image base64 data. Use PNG, JPEG or WebP data URLs.');
      }
      payload.append('image[]', new Blob([bytes], { type: `image/${match[1]}` }), `reference-${index + 1}.${match[1]}`);
    }
    delete headers['Content-Type'];
    return { url: `${apiBase}/images/edits`, headers, mode: 'images', payload };
  }
  return { url: `${apiBase}/images/generations`, headers, mode: 'images', payload: {
    model, prompt, n: 1, size,
    ...(isGptImage ? { quality: 'auto', output_format: 'png' } : { response_format: 'b64_json' }),
  } };
}

export function inspectImageResolution(imageUrl, resolution) {
  const widths = { '1K': 1024, '2K': 2048, '4K': 3840 };
  if (!Object.hasOwn(widths, resolution)) throw new Error('Invalid resolution');
  const targetWidth = widths[resolution];
  let dimensions = null;
  try {
    const header = typeof imageUrl === 'string' && imageUrl.slice(0, 80).match(/^data:image\/[a-z0-9.+-]+;base64,/i);
    if (header) {
      const encoded = imageUrl.slice(header[0].length);
      let bytes = Uint8Array.from(atob(encoded.slice(0, 48)), character => character.charCodeAt(0));
      let view = new DataView(bytes.buffer);
      const tag = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
      if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && tag(12) === 'IHDR' && view.getUint32(8) === 13) {
        dimensions = [view.getUint32(16), view.getUint32(20)];
      } else if (bytes.length >= 20 && tag(0) === 'RIFF' && tag(8) === 'WEBP') {
        if (tag(12) === 'VP8X' && bytes.length >= 30) {
          dimensions = [1 + bytes[24] + bytes[25] * 256 + bytes[26] * 65536, 1 + bytes[27] + bytes[28] * 256 + bytes[29] * 65536];
        } else if (tag(12) === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
          dimensions = [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
        } else if (tag(12) === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
          const packed = view.getUint32(21, true);
          dimensions = [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1];
        }
      } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        // ponytail: scan at most 192 KiB of JPEG metadata; longer headers remain unverified until a full decoder is available.
        bytes = Uint8Array.from(atob(encoded.slice(0, 262144)), character => character.charCodeAt(0));
        view = new DataView(bytes.buffer);
        let offset = 2;
        while (offset + 4 <= bytes.length && bytes[offset++] === 0xff) {
          while (bytes[offset] === 0xff) offset++;
          const marker = bytes[offset++];
          if (marker === 0xda || marker === 0xd9) break;
          if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
          const length = view.getUint16(offset);
          if (length < 2 || offset + length > bytes.length) break;
          if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
            if (length >= 8) dimensions = [view.getUint16(offset + 5), view.getUint16(offset + 3)];
            break;
          }
          offset += length;
        }
      }
    }
  } catch {
    dimensions = null;
  }
  const [width, height] = dimensions?.every(value => Number.isSafeInteger(value) && value > 0) ? dimensions : [null, null];
  const panoramaWidth = width && height ? Math.floor(Math.min(width, height * 2) / 2) * 2 : null;
  return {
    requested: resolution, targetWidth, targetHeight: targetWidth / 2, width, height,
    panoramaWidth, panoramaHeight: panoramaWidth === null ? null : panoramaWidth / 2,
    status: panoramaWidth === null ? 'unverified' : panoramaWidth >= targetWidth ? 'met' : 'below-request',
  };
}
