const key = '65547a2d5e65ced014e2898e9c7ded7b';
const host = '360panoramaviewer.com';

const urlList = [
  'https://360panoramaviewer.com/',
  'https://360panoramaviewer.com/zh/',
  'https://360panoramaviewer.com/es/',
  'https://360panoramaviewer.com/de/',
  'https://360panoramaviewer.com/ja/',
  'https://360panoramaviewer.com/360-panorama-viewer/',
  'https://360panoramaviewer.com/zh/360-panorama-viewer/',
  'https://360panoramaviewer.com/es/360-panorama-viewer/',
  'https://360panoramaviewer.com/de/360-panorama-viewer/',
  'https://360panoramaviewer.com/ja/360-panorama-viewer/',
  'https://360panoramaviewer.com/photo-to-globe/',
  'https://360panoramaviewer.com/zh/photo-to-globe/',
  'https://360panoramaviewer.com/es/photo-to-globe/',
  'https://360panoramaviewer.com/de/photo-to-globe/',
  'https://360panoramaviewer.com/ja/photo-to-globe/',
  'https://360panoramaviewer.com/pt/photo-to-globe/',
  'https://360panoramaviewer.com/fantasy-map-to-globe/',
  'https://360panoramaviewer.com/cubemap-generator/',
  'https://360panoramaviewer.com/zh/cubemap-generator/',
  'https://360panoramaviewer.com/es/cubemap-generator/',
  'https://360panoramaviewer.com/de/cubemap-generator/',
  'https://360panoramaviewer.com/ja/cubemap-generator/',
  'https://360panoramaviewer.com/photo-to-360-converter/',
  'https://360panoramaviewer.com/zh/photo-to-360-converter/',
  'https://360panoramaviewer.com/es/photo-to-360-converter/',
  'https://360panoramaviewer.com/de/photo-to-360-converter/',
  'https://360panoramaviewer.com/ja/photo-to-360-converter/',
  'https://360panoramaviewer.com/360-product-video-generator/',
  'https://360panoramaviewer.com/hdri-to-cubemap/',
  'https://360panoramaviewer.com/zh/hdri-to-cubemap/',
  'https://360panoramaviewer.com/es/hdri-to-cubemap/',
  'https://360panoramaviewer.com/de/hdri-to-cubemap/',
  'https://360panoramaviewer.com/ja/hdri-to-cubemap/',
  'https://360panoramaviewer.com/minecraft-panorama-maker/',
  'https://360panoramaviewer.com/zh/minecraft-panorama-maker/',
  'https://360panoramaviewer.com/es/minecraft-panorama-maker/',
  'https://360panoramaviewer.com/de/minecraft-panorama-maker/',
  'https://360panoramaviewer.com/ja/minecraft-panorama-maker/',
  'https://360panoramaviewer.com/ai-hdri-generator/',
  'https://360panoramaviewer.com/zh/ai-hdri-generator/',
  'https://360panoramaviewer.com/es/ai-hdri-generator/',
  'https://360panoramaviewer.com/de/ai-hdri-generator/',
  'https://360panoramaviewer.com/ja/ai-hdri-generator/',
  'https://360panoramaviewer.com/skybox-generator/',
  'https://360panoramaviewer.com/360-image-maker/',
  'https://360panoramaviewer.com/360-photo-to-video/',
  'https://360panoramaviewer.com/zh/360-photo-to-video/',
  'https://360panoramaviewer.com/es/360-photo-to-video/',
  'https://360panoramaviewer.com/de/360-photo-to-video/',
  'https://360panoramaviewer.com/ja/360-photo-to-video/',
  'https://360panoramaviewer.com/cubemap-to-equirectangular/',
  'https://360panoramaviewer.com/360-metadata-injector/',
  'https://360panoramaviewer.com/zh/360-metadata-injector/',
  'https://360panoramaviewer.com/es/360-metadata-injector/',
  'https://360panoramaviewer.com/de/360-metadata-injector/',
  'https://360panoramaviewer.com/ja/360-metadata-injector/',
  'https://360panoramaviewer.com/hdri-viewer/',
  'https://360panoramaviewer.com/zh/hdri-viewer/',
  'https://360panoramaviewer.com/es/hdri-viewer/',
  'https://360panoramaviewer.com/de/hdri-viewer/',
  'https://360panoramaviewer.com/ja/hdri-viewer/',
  'https://360panoramaviewer.com/text-to-panorama-ai/',
  'https://360panoramaviewer.com/pricing/',
  'https://360panoramaviewer.com/skybox-ai-alternative/',
  'https://360panoramaviewer.com/developers/',
  'https://360panoramaviewer.com/showcase/',
  'https://360panoramaviewer.com/blog/',
  'https://360panoramaviewer.com/blog/facebook-360-photo-not-working/',
  'https://360panoramaviewer.com/blog/equirectangular-projection-explained/',
  'https://360panoramaviewer.com/blog/how-to-make-a-360-panorama-without-a-360-camera/',
  'https://360panoramaviewer.com/blog/hdri-vs-ldr-environment-lighting/',
  'https://360panoramaviewer.com/blog/poly-haven-vs-ai-hdri-generator/',
  'https://360panoramaviewer.com/blog/kuula-momento360-vs-360-panorama-viewer/',
  'https://360panoramaviewer.com/blog/custom-minecraft-panorama-guide/',
  'https://360panoramaviewer.com/blog/wrap-fantasy-map-onto-3d-globe/',
  'https://360panoramaviewer.com/blog/seamless-ai-skybox-hdri-unity-blender/',
  'https://360panoramaviewer.com/blog/maptoglobe-alternative/',
  'https://360panoramaviewer.com/blog/panorama-to-skybox-threejs-unity/',
  'https://360panoramaviewer.com/about/',
  'https://360panoramaviewer.com/examples/panorama-skybox/',
];

const payload = {
  host,
  key,
  keyLocation: `https://${host}/${key}.txt`,
  urlList
};

async function submit() {
  console.log(`Submitting ${urlList.length} URLs to IndexNow (Bing / Yandex / Naver)...`);
  try {
    const res = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000)
    });
    console.log(`IndexNow response status: ${res.status} (${res.statusText})`);
    if (res.status === 200 || res.status === 202) {
      console.log('Successfully submitted all URLs to IndexNow!');
    } else {
      const text = await res.text();
      console.log('IndexNow response:', text);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('IndexNow submission error:', err);
    process.exitCode = 1;
  }
}

submit();
