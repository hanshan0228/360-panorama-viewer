import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const DOMAIN = 'https://360panoramaviewer.com';

const LANGUAGES = [
  { code: 'en', name: 'English', locale: 'en_US' },
  { code: 'zh', name: '简体中文', locale: 'zh_CN' },
  { code: 'es', name: 'Español', locale: 'es_ES' },
  { code: 'de', name: 'Deutsch', locale: 'de_DE' },
  { code: 'ja', name: '日本語', locale: 'ja_JP' },
];

// Additional page-scoped locales (static SEO guides whose interactive tool opens in English)
const EXTRA_LANGUAGES = [
  { code: 'pt', name: 'Português', locale: 'pt_BR', hasUiLocale: false },
];

const ALL_LANGUAGES = [...LANGUAGES, ...EXTRA_LANGUAGES];

function getPageLanguages(page) {
  return ALL_LANGUAGES.filter(l => l.code === 'en' || Object.hasOwn(page.translations, l.code));
}

const LABELS = {
  zh: { open: '打开工具（中文界面）', notice: '主要工具界面支持中文，部分专业功能与说明仍为英文。', faq: '常见问题', tools: '相关工具', languages: '语言', home: '首页', skip: '跳到正文', ai: 'AI 生成功能需要积分，免费试用以当前可用额度为准；本地查看和切图工具免费。', pricing: '价格与积分', blog: '教程与修复', about: '关于', showcase: '作品展示', developers: '嵌入与 API', allTools: '全部工具' },
  es: { open: 'Abrir herramienta en español', notice: 'La interfaz principal está disponible en español. Algunas funciones especializadas y explicaciones siguen en inglés.', faq: 'Preguntas frecuentes', tools: 'Herramientas relacionadas', languages: 'Idiomas', home: 'Inicio', skip: 'Ir al contenido', ai: 'La generación con IA requiere créditos; la prueba depende de la disponibilidad. El visor y el corte local son gratuitos.', pricing: 'Precios y créditos', blog: 'Guías y soluciones', about: 'Acerca de', showcase: 'Galería', developers: 'Insertar y API', allTools: 'Todas las herramientas' },
  de: { open: 'Werkzeug auf Deutsch öffnen', notice: 'Die wichtigsten Werkzeuge sind auf Deutsch verfügbar. Einige Spezialfunktionen und Erläuterungen sind weiterhin auf Englisch.', faq: 'Häufig gestellte Fragen', tools: 'Weitere Werkzeuge', languages: 'Sprachen', home: 'Startseite', skip: 'Zum Inhalt', ai: 'KI-Generierung benötigt Guthaben; eine Testphase hängt von der Verfügbarkeit ab. Lokaler Viewer und Zuschnitt sind kostenlos.', pricing: 'Preise und Guthaben', blog: 'Anleitungen und Lösungen', about: 'Über uns', showcase: 'Galerie', developers: 'Einbetten und API', allTools: 'Alle Werkzeuge' },
  ja: { open: 'ツールを開く（日本語の画面）', notice: '主要な操作画面は日本語に対応しています。一部の専門機能や説明は引き続き英語です。', faq: 'よくある質問', tools: '関連ツール', languages: '言語', home: 'ホーム', skip: '本文へ', ai: 'AI生成にはクレジットが必要です。無料体験は利用状況によります。ローカル表示と分割ツールは無料です。', pricing: '料金とクレジット', blog: 'ガイドと修正', about: '概要', showcase: '作品ギャラリー', developers: '埋め込みとAPI', allTools: 'すべてのツール' },
  pt: { open: 'Abrir ferramenta Map to Globe', notice: 'Este guia está em português. A ferramenta interativa WebGL abre em inglês diretamente no navegador, sem enviar arquivos.', faq: 'Perguntas frequentes', tools: 'Ferramentas relacionadas', languages: 'Idiomas', home: 'Início', skip: 'Ir para o conteúdo', ai: 'A geração com IA usa créditos de conta; a visualização local e a projeção em globo 3D são gratuitas.', pricing: 'Preços e créditos', blog: 'Guias e soluções', about: 'Sobre', showcase: 'Galeria', developers: 'Incorporar e API', allTools: 'Todas as ferramentas' },
};

// Extra body copy per localized page. The translated hero and FAQ alone left these
// pages at roughly a quarter of the English page length, which is thin content.
const PAGE_SECTIONS = {
  home: {
    zh: [
      {
        h2: 'AI 全景图是怎么生成的',
        p: [
          '输入一段场景描述，或上传最多三张参考照片，服务端会调用图像模型生成一张 2:1 等距柱状全景图。生成前可以选风格预设、机位和负向提示词，输出分辨率分 1K、2K、4K 三档。',
          '每次成功生成按分辨率扣积分：1K 扣 1 分，2K 扣 2 分，4K 扣 4 分。失败或未通过自动质量检查的请求会释放预扣积分。',
        ],
      },
      {
        h2: '能拿来做什么',
        p: ['生成结果可以直接当游戏引擎的天空盒、VR 场景背景，也可以作为建筑与展陈方案的氛围图。'],
        list: ['Unity、Unreal Engine、Godot 的天空盒与环境贴图', 'VR 头显和 Cardboard 的 360° 预览', '建筑、室内和展陈方案的氛围提案', '社交媒体 360 视频与短视频素材'],
      },
      {
        h2: '它做不到什么',
        p: ['AI 生成的是新画面，不是对参考照片的真实还原：细节、文字和空间结构都可能与原场景不同，多次生成也无法保证同一空间完全一致。非 2:1 的结果会被居中裁切而不做拉伸补全。需要精确匹配真实场地时，应使用实拍全景或 HDRI。'],
      },
    ],
    es: [
      {
        h2: 'Cómo se genera un panorama con IA',
        p: [
          'Describe la escena o sube hasta tres fotos de referencia; el servicio llama a un modelo de imagen y devuelve un panorama equirrectangular 2:1. Antes de generar puedes elegir estilo, punto de vista y prompt negativo, y la resolución de salida: 1K, 2K o 4K.',
          'Cada generación correcta consume créditos según la resolución: 1 para 1K, 2 para 2K y 4 para 4K. Los intentos fallidos o rechazados por el control de calidad liberan los créditos reservados.',
        ],
      },
      {
        h2: 'Para qué sirve',
        p: ['El resultado se puede usar como skybox de motor de juego, fondo de escena VR o imagen de ambiente para una propuesta de arquitectura.'],
        list: ['Skybox y mapas de entorno en Unity, Unreal Engine y Godot', 'Previsualización 360° en visores VR y Cardboard', 'Propuestas de ambiente para arquitectura, interiorismo y exposiciones', 'Material para vídeo 360° y redes sociales'],
      },
      {
        h2: 'Qué no hace',
        p: ['La IA crea una imagen nueva, no una reconstrucción de tu foto: los detalles, el texto y la geometría pueden diferir de la escena original, y dos generaciones no garantizan el mismo espacio. Los resultados que no son 2:1 se recortan desde el centro, sin estirarlos. Si necesitas coincidencia exacta con un lugar real, usa un panorama capturado o un HDRI.'],
      },
    ],
    de: [
      {
        h2: 'So entsteht ein KI-Panorama',
        p: [
          'Beschreibe die Szene oder lade bis zu drei Referenzfotos hoch. Der Dienst ruft ein Bildmodell auf und liefert ein 2:1-Panorama in equirektangulärer Projektion. Vor dem Start wählst du Stil, Kameraposition, Negativ-Prompt und die Ausgabeauflösung 1K, 2K oder 4K.',
          'Jede erfolgreiche Generierung kostet Guthaben nach Auflösung: 1 für 1K, 2 für 2K und 4 für 4K. Fehlgeschlagene oder von der Qualitätsprüfung abgelehnte Versuche geben reservierte Guthaben wieder frei.',
        ],
      },
      {
        h2: 'Wofür sich das eignet',
        p: ['Das Ergebnis lässt sich als Skybox in einer Engine, als Hintergrund einer VR-Szene oder als Stimmungsbild für ein Architekturkonzept verwenden.'],
        list: ['Skybox und Environment-Maps in Unity, Unreal Engine und Godot', '360°-Vorschau auf VR-Brillen und Cardboard', 'Stimmungsbilder für Architektur, Innenraum und Ausstellung', 'Material für 360°-Video und Social Media'],
      },
      {
        h2: 'Was es nicht leistet',
        p: ['Die KI erzeugt ein neues Bild, keine Rekonstruktion deines Fotos: Details, Schrift und Geometrie können von der realen Szene abweichen, und zwei Durchläufe ergeben nicht denselben Raum. Ergebnisse, die nicht 2:1 sind, werden mittig beschnitten statt gestreckt. Wenn ein Ort exakt stimmen muss, nutze ein echtes Panorama oder ein HDRI.'],
      },
    ],
    ja: [
      {
        h2: 'AIパノラマの生成方法',
        p: [
          'シーンを文章で指定するか、最大3枚の参考写真をアップロードすると、画像モデルが2:1正距円筒パノラマを生成します。生成前にスタイル、視点、ネガティブプロンプト、出力解像度（1K・2K・4K）を選べます。',
          '成功した生成は解像度に応じてクレジットを消費します（1K=1、2K=2、4K=4）。失敗した場合や自動品質チェックで不合格になった場合は、確保されたクレジットが解放されます。',
        ],
      },
      {
        h2: '用途',
        p: ['生成した画像はゲームエンジンのスカイボックス、VRシーンの背景、建築や展示の雰囲気検討にそのまま使えます。'],
        list: ['Unity・Unreal Engine・Godotのスカイボックスと環境マップ', 'VRヘッドセットやCardboardでの360°プレビュー', '建築・インテリア・展示計画のイメージ共有', '360°動画やSNS用の素材'],
      },
      {
        h2: 'できないこと',
        p: ['AIが作るのは新しい画像で、参考写真の再現ではありません。細部・文字・空間構造が実際と異なることがあり、同じ空間を複数回生成しても一致しません。2:1以外の比率は中央でトリミングされ、引き伸ばし補正は行いません。実在の場所と正確に合わせたい場合は、実写パノラマかHDRIを使用してください。'],
      },
    ],
  },
  viewer: {
    zh: [
      {
        h2: '查看器如何工作',
        p: [
          '全景图在浏览器里用 WebGL 贴到球体内壁，拖动、滑动或方向键即可环顾，视野角可在 30° 到 105° 之间调整。文件不会上传，渲染全部在本机 GPU 完成。',
          '支持 JPG、PNG、WebP 的 2:1 等距柱状图，提供球形、小行星（Little Planet）和 VR 分屏三种投影，并带实时方位罗盘与 2:1 小地图。',
        ],
      },
      {
        h2: '支持的相机与导出',
        p: ['大疆 Mini 3/4 Pro、Mavic、Air 系列导出的球面全景，Insta360 X3/X4/ONE RS，GoPro MAX 和理光 Theta 的 2:1 JPEG 都可以直接拖进来。'],
        list: ['Ctrl+V 直接粘贴截图或复制的图片', '导出当前视角的 PNG 快照', '一键送入立方体切图或 3D 地球', 'VR 分屏配合手机陀螺仪环顾'],
      },
      {
        h2: '使用边界',
        p: ['能打开的分辨率取决于设备内存，超大图可能被浏览器降采样。非 2:1 的图片在球形模式下会拉伸变形。只有本地预览不上传；主动创建分享链接时，副本才会保存到服务器。'],
      },
    ],
    es: [
      {
        h2: 'Cómo funciona el visor',
        p: [
          'El panorama se proyecta en el interior de una esfera con WebGL en el navegador. Puedes mirar alrededor arrastrando, deslizando o con las flechas, y ajustar el campo de visión entre 30° y 105°. El archivo no se sube: el render ocurre en la GPU de tu equipo.',
          'Admite JPG, PNG y WebP en formato equirrectangular 2:1, con proyección esférica, Little Planet y VR dividida, además de brújula y minimapa 2:1.',
        ],
      },
      {
        h2: 'Cámaras compatibles y exportación',
        p: ['Los panoramas esféricos de DJI (Mini 3/4 Pro, Mavic, Air), Insta360 X3/X4/ONE RS, GoPro MAX y Ricoh Theta se abren arrastrando el JPEG 2:1.'],
        list: ['Pegar una captura con Ctrl+V', 'Exportar una instantánea PNG del ángulo actual', 'Enviar al cortador de cubemap o al globo 3D', 'VR dividida con el giroscopio del móvil'],
      },
      {
        h2: 'Límites',
        p: ['La resolución que se puede abrir depende de la memoria del dispositivo y las imágenes enormes pueden reducirse. Las fotos que no son 2:1 se estiran en modo esfera. Solo la vista local evita la subida; al crear un enlace para compartir se guarda una copia en el servidor.'],
      },
    ],
    de: [
      {
        h2: 'So funktioniert der Viewer',
        p: [
          'Das Panorama wird per WebGL auf die Innenseite einer Kugel projiziert. Du drehst per Ziehen, Wischen oder Pfeiltasten und stellst den Bildwinkel zwischen 30° und 105° ein. Die Datei wird nicht hochgeladen, das Rendering läuft auf der GPU deines Geräts.',
          'Unterstützt werden JPG, PNG und WebP im 2:1-Format, mit Kugel-, Little-Planet- und geteilter VR-Projektion sowie Kompass und 2:1-Minimap.',
        ],
      },
      {
        h2: 'Kameras und Export',
        p: ['Sphärenpanoramen aus DJI (Mini 3/4 Pro, Mavic, Air), Insta360 X3/X4/ONE RS, GoPro MAX und Ricoh Theta lassen sich als 2:1-JPEG direkt hineinziehen.'],
        list: ['Screenshot mit Strg+V einfügen', 'PNG-Snapshot des aktuellen Blickwinkels exportieren', 'Direkt an Cubemap-Slicer oder 3D-Globus übergeben', 'Geteilte VR-Ansicht mit Handy-Gyroskop'],
      },
      {
        h2: 'Grenzen',
        p: ['Die öffnungsfähige Auflösung hängt am Arbeitsspeicher des Geräts; sehr große Bilder werden vom Browser herunterskaliert. Bilder, die nicht 2:1 sind, werden in der Kugelansicht gestreckt. Nur die lokale Vorschau verzichtet auf Upload; beim Erstellen eines Freigabelinks wird eine Kopie gespeichert.'],
      },
    ],
    ja: [
      {
        h2: 'ビューアーの仕組み',
        p: [
          'パノラマ画像はブラウザのWebGLで球体の内側に貼り付けられます。ドラッグ、スワイプ、矢印キーで見回せ、画角は30°〜105°で調整できます。ファイルはアップロードされず、描画は端末のGPUで完結します。',
          'JPG・PNG・WebPの2:1正距円筒画像に対応し、球面・リトルプラネット・VR分割の3種類の投影、方位コンパス、2:1ミニマップを備えます。',
        ],
      },
      {
        h2: '対応カメラと書き出し',
        p: ['DJI（Mini 3/4 Pro、Mavic、Air）の球面パノラマ、Insta360 X3/X4/ONE RS、GoPro MAX、Ricoh Thetaの2:1 JPEGをそのままドラッグできます。'],
        list: ['Ctrl+Vでスクリーンショットを貼り付け', '現在の視点をPNGで書き出し', 'キューブマップ分割や3D地球儀へ直接送る', 'スマホのジャイロとVR分割表示'],
      },
      {
        h2: '制限',
        p: ['開ける解像度は端末のメモリに依存し、巨大な画像はブラウザが縮小することがあります。2:1でない画像は球面表示で引き伸ばされます。ローカル表示のみアップロードなしで、共有リンクを作成すると複製が保存されます。'],
      },
    ],
  },
  globe: {
    zh: [
      {
        h2: '地图转地球的原理',
        p: [
          '工具把 2D 图片按等距柱状方式包到球体表面，旋转、缩放和自动巡航都在浏览器里实时计算，不上传文件。',
          '世界地图、架空大陆、游戏地图都可以直接铺成可交互的球体，用来检查极地变形和东西向接缝。',
        ],
      },
      {
        h2: '适用场景',
        p: ['任何需要把平面图变成可旋转球体的场合都可以用，尤其是地图本身不追求地理精度的时候。'],
        list: ['小说、跑团的世界观地图立体化', '游戏地图与关卡示意图预览', '把全景照片当天球纹理查看', '课堂演示经纬网与投影概念'],
      },
      {
        h2: '边界',
        p: ['平面地图越靠近两极压缩越明显，工具不做地理配准，也不识别国界或经纬度。要让接缝自然，源图左右边缘需要能首尾相接。'],
      },
    ],
    es: [
      {
        h2: 'Cómo funciona el mapa a globo',
        p: [
          'La herramienta envuelve una imagen 2D sobre una esfera en proyección equirrectangular; rotación, zoom y giro automático se calculan en el navegador sin subir el archivo.',
          'Mapas del mundo, continentes inventados o mapas de juego se convierten en un globo interactivo para revisar la distorsión polar y la costura este-oeste.',
        ],
      },
      {
        h2: 'Cuándo usarlo',
        p: ['Sirve siempre que necesites convertir una imagen plana en una esfera giratoria, sobre todo cuando no buscas precisión geográfica.'],
        list: ['Mapas de mundo para novelas o campañas de rol', 'Previsualización de mapas de juego y niveles', 'Ver una foto panorámica como textura celeste', 'Demostraciones de latitud, longitud y proyección'],
      },
      {
        h2: 'Límites',
        p: ['Cuanto más cerca de los polos, mayor es la compresión de un mapa plano. No hay georreferenciación ni detección de fronteras o coordenadas. Para que la costura quede limpia, los bordes izquierdo y derecho de la imagen deben coincidir.'],
      },
    ],
    de: [
      {
        h2: 'So funktioniert Karte zu Globus',
        p: [
          'Das Werkzeug legt ein 2D-Bild equirektangulär um eine Kugel. Drehung, Zoom und automatischer Lauf werden im Browser berechnet, ohne Upload.',
          'Weltkarten, erfundene Kontinente oder Spielekarten lassen sich als interaktiver Globus prüfen, inklusive Polverzerrung und Ost-West-Naht.',
        ],
      },
      {
        h2: 'Typische Einsatzfälle',
        p: ['Geeignet ist das Werkzeug überall dort, wo aus einem flachen Bild eine drehbare Kugel werden soll, besonders ohne Anspruch auf geografische Genauigkeit.'],
        list: ['Weltkarten für Romane oder Pen-and-Paper-Runden', 'Vorschau von Spielekarten und Levelplänen', 'Ein Panoramafoto als Himmelskugel ansehen', 'Unterricht zu Längen- und Breitengraden'],
      },
      {
        h2: 'Grenzen',
        p: ['Je näher an den Polen, desto stärker staucht eine flache Karte. Es gibt keine Georeferenzierung und keine Erkennung von Grenzen oder Koordinaten. Für eine saubere Naht müssen linker und rechter Bildrand zusammenpassen.'],
      },
    ],
    ja: [
      {
        h2: '地図から地球儀への仕組み',
        p: [
          '2D画像を正距円筒として球体に貼り付け、回転・ズーム・自動回転をブラウザ内で計算します。ファイルのアップロードはありません。',
          '世界地図、架空の大陸、ゲームマップをそのまま操作できる球体にして、極付近の歪みや東西の継ぎ目を確認できます。',
        ],
      },
      {
        h2: '用途',
        p: ['平面的な画像を回転する球体にしたい場面で使えます。地理的な正確さを求めない用途ほど向いています。'],
        list: ['小説やTRPGの世界地図を立体化', 'ゲームマップやレベル図の確認', 'パノラマ写真を天球テクスチャとして表示', '緯度・経度と投影の授業デモ'],
      },
      {
        h2: '制限',
        p: ['平面地図は極に近いほど圧縮が目立ちます。地理的な位置合わせや国境・座標の認識は行いません。継ぎ目を自然にするには、画像の左右端が連続している必要があります。'],
      },
    ],
    pt: [
      {
        h2: 'Como funciona o conversor de mapa para globo 3D',
        p: [
          'A ferramenta projeta uma imagem 2D sobre uma esfera usando projeção equirretangular (2:1). Rotação, zoom, grade de latitude/longitude e exportação em PNG transparente rodam localmente no navegador via WebGL, sem enviar seus arquivos para nenhum servidor.',
          'Mapas-múndi, continentes de fantasia, mapas de RPG (D&D, Wonderdraft, Inkarnate) e texturas planetárias podem ser inspecionados em 3D para verificar distorção nos polos e a emenda entre as bordas esquerda e direita.',
        ],
      },
      {
        h2: 'Para que serve',
        p: ['Ideal sempre que você precisa transformar um mapa plano em um globo interativo giratório, com exportação rápida e sem marca d’água.'],
        list: [
          'Construção de mundos (worldbuilding) para livros e campanhas de RPG',
          'Pré-visualização de mapas de jogos e texturas planetárias para Unity e Three.js',
          'Transformar fotos panorâmicas 360° ou imagens em uma esfera giratória',
          'Aulas e demonstrações sobre projeção cartográfica, equador e polos',
        ],
      },
      {
        h2: 'Limites e formato recomendado',
        p: ['Use uma imagem equirretangular na proporção 2:1 (como 2048×1024 ou 4096×2048) para evitar achatamento excessivo nos polos. A ferramenta não faz georreferenciamento nem lê coordenadas geográficas; para uma emenda limpa, as bordas esquerda e direita devem se conectar suavemente.'],
      },
    ],
  },
  cubemap: {
    zh: [
      {
        h2: '切图是怎么算的',
        p: [
          '对立方体的每个面逐像素做射线投射，把 2:1 全景重采样成 6 张无透视畸变的图像，每面可选 256、512 或 1024 像素。',
          '文件按 posx、negx、posy、negy、posz、negz 命名，正好对应 Unity 的 6 Sided 天空盒和 Three.js 的 CubeTextureLoader。',
        ],
      },
      {
        h2: '典型工作流',
        p: ['整个过程在浏览器本地完成，不需要登录，也不消耗 AI 积分。'],
        list: ['选一个示例，或拖入自己的 2:1 全景', '选择每面分辨率', '在预览里检查接缝与极点', '下载 ZIP 或单张 PNG'],
      },
      {
        h2: '边界',
        p: ['导出的 PNG 是 8 位图像，不保留 HDR 亮度；ZIP 也不是 Unreal 的 TextureCube 资产，Unreal 的 HDRI Backdrop 需要原始 .hdr。原图极点本身有拉伸的话，切面后依然存在。'],
      },
    ],
    es: [
      {
        h2: 'Cómo se calcula el cubemap',
        p: [
          'Cada cara del cubo se genera con un trazado de rayos píxel a píxel que remuestrea el panorama 2:1 en seis imágenes sin distorsión de perspectiva, a 256, 512 o 1024 píxeles por cara.',
          'Los archivos se llaman posx, negx, posy, negy, posz y negz, que coinciden con el skybox 6 Sided de Unity y con CubeTextureLoader de Three.js.',
        ],
      },
      {
        h2: 'Flujo habitual',
        p: ['Todo ocurre en el navegador: sin cuenta y sin gastar créditos de IA.'],
        list: ['Elegir un ejemplo o arrastrar tu panorama 2:1', 'Escoger la resolución por cara', 'Revisar costuras y polos en la vista previa', 'Descargar el ZIP o un PNG suelto'],
      },
      {
        h2: 'Límites',
        p: ['Los PNG son de 8 bits y no conservan luminancia HDR. El ZIP tampoco es un TextureCube de Unreal: HDRI Backdrop necesita el .hdr original. Si el panorama ya tenía estiramiento en los polos, seguirá visible en las caras.'],
      },
    ],
    de: [
      {
        h2: 'So wird das Cubemap berechnet',
        p: [
          'Jede Würfelfläche entsteht durch Raycasting pro Pixel, das das 2:1-Panorama in sechs perspektivisch unverzerrte Bilder mit 256, 512 oder 1024 Pixeln pro Fläche umrechnet.',
          'Die Dateien heißen posx, negx, posy, negy, posz und negz und passen damit zur 6-Sided-Skybox in Unity und zum CubeTextureLoader in Three.js.',
        ],
      },
      {
        h2: 'Üblicher Ablauf',
        p: ['Alles läuft lokal im Browser: ohne Konto und ohne KI-Guthaben.'],
        list: ['Beispiel wählen oder eigenes 2:1-Panorama hineinziehen', 'Auflösung pro Fläche festlegen', 'Naht und Pole in der Vorschau prüfen', 'ZIP oder einzelne PNGs herunterladen'],
      },
      {
        h2: 'Grenzen',
        p: ['Die PNGs sind 8-Bit und tragen keine HDR-Luminanz. Das ZIP ist kein Unreal-TextureCube; HDRI Backdrop benötigt die originale .hdr-Datei. War das Ausgangsbild an den Polen bereits gestreckt, bleibt das in den Flächen sichtbar.'],
      },
    ],
    ja: [
      {
        h2: 'キューブマップの計算方法',
        p: [
          '立方体の各面についてピクセル単位でレイキャストし、2:1パノラマを遠近歪みのない6枚の画像に再サンプリングします。1面あたり256・512・1024ピクセルから選べます。',
          'ファイル名はposx、negx、posy、negy、posz、negzで、Unityの6 SidedスカイボックスやThree.jsのCubeTextureLoaderにそのまま対応します。',
        ],
      },
      {
        h2: '一般的な流れ',
        p: ['すべてブラウザ内で完結し、ログインもAIクレジットも不要です。'],
        list: ['サンプルを選ぶか2:1パノラマをドラッグ', '1面あたりの解像度を選択', 'プレビューで継ぎ目と極を確認', 'ZIPまたは個別PNGをダウンロード'],
      },
      {
        h2: '制限',
        p: ['書き出したPNGは8ビットで、HDRの輝度は保持されません。ZIPはUnrealのTextureCubeではないため、HDRI Backdropには元の.hdrが必要です。元画像の極に伸びがある場合、各面にも残ります。'],
      },
    ],
  },
  photo360: {
    zh: [
      {
        h2: '照片转全景做了什么',
        p: [
          '参考照片会发送到 AI 服务，模型据此生成一张新的 2:1 全景图。它补全的是看起来合理的周围环境，而不是相机没拍到的真实画面。',
          '生成按分辨率扣积分，可选用边缘融合减轻接缝；结果可以直接在内置查看器里环顾。',
        ],
      },
      {
        h2: '适合与不适合',
        p: ['适合概念图、建筑效果图、氛围提案，以及需要快速铺满 360° 的素材。'],
        list: ['室内方案的多角度氛围预览', '游戏与影视的概念场景', '社交媒体 360° 内容', '不适合取证、测绘或要求精确还原的场合'],
      },
      {
        h2: '边界',
        p: ['文字、直线建筑结构和人物最容易变形，同一张参考图多次生成会得到不同结果。必须保持空间一致时，应改用真实拍摄的全景。'],
      },
    ],
    es: [
      {
        h2: 'Qué hace el conversor foto a 360',
        p: [
          'La foto de referencia se envía al servicio de IA, que genera un panorama 2:1 nuevo. Lo que completa es un entorno verosímil, no lo que había detrás de la cámara.',
          'La generación consume créditos según la resolución y la fusión de bordes es opcional; el resultado se puede recorrer en el visor integrado.',
        ],
      },
      {
        h2: 'Cuándo conviene',
        p: ['Sirve para conceptos, renders de arquitectura, propuestas de ambiente y material que necesita cubrir 360° rápido.'],
        list: ['Previsualización de ambientes de interior', 'Escenarios conceptuales para juego o cine', 'Contenido 360° para redes sociales', 'No sirve para peritaje, medición ni reproducción exacta'],
      },
      {
        h2: 'Límites',
        p: ['El texto, las líneas rectas de la arquitectura y las personas son lo que más se deforma; la misma referencia puede dar resultados distintos. Si la coherencia espacial es obligatoria, usa un panorama capturado.'],
      },
    ],
    de: [
      {
        h2: 'Was der Foto-zu-360-Konverter macht',
        p: [
          'Das Referenzfoto geht an den KI-Dienst, der daraus ein neues 2:1-Panorama erzeugt. Ergänzt wird eine plausible Umgebung, nicht die tatsächliche Szene hinter der Kamera.',
          'Die Generierung kostet Guthaben nach Auflösung; Kantenüberblendung ist optional, und das Ergebnis lässt sich direkt im integrierten Viewer drehen.',
        ],
      },
      {
        h2: 'Wann das passt',
        p: ['Für Konzeptbilder, Architektur-Renderings, Stimmungsentwürfe und Material, das schnell 360° füllen soll.'],
        list: ['Stimmungsvorschau von Innenräumen', 'Konzeptszenerien für Game und Film', '360°-Inhalte für Social Media', 'Nicht für Gutachten, Vermessung oder exakte Rekonstruktion'],
      },
      {
        h2: 'Grenzen',
        p: ['Schrift, gerade Architekturlinien und Personen verformen sich am häufigsten; dieselbe Vorlage ergibt unterschiedliche Resultate. Wenn die Räumlichkeit stimmen muss, nutze ein echtes Panorama.'],
      },
    ],
    ja: [
      {
        h2: '写真から360°への変換とは',
        p: [
          '参考写真はAIサービスに送信され、新しい2:1パノラマが生成されます。補完されるのは「それらしい周囲」であり、カメラが捉えていない実際の景色ではありません。',
          '生成は解像度に応じてクレジットを消費し、境界のぼかしは任意で選べます。結果は内蔵ビューアーですぐに見回せます。',
        ],
      },
      {
        h2: '向いている用途',
        p: ['コンセプト画像、建築パース、雰囲気の提案、360°を素早く埋めたい素材に向いています。'],
        list: ['内装案の雰囲気プレビュー', 'ゲーム・映像のコンセプトシーン', 'SNS向けの360°コンテンツ', '鑑定・測量・正確な再現には不向き'],
      },
      {
        h2: '制限',
        p: ['文字、建築の直線、人物が最も崩れやすく、同じ参考写真でも結果は毎回異なります。空間の一貫性が必須なら、実写パノラマを使用してください。'],
      },
    ],
  },
  video: {
    zh: [
      {
        h2: '360° 全景转视频是怎么做的',
        p: [
          '工具在浏览器本地用 WebGL 球面渲染把 2:1 等距柱状全景图按恒定角速度旋转录制为视频，原图不会上传到服务器。',
          '支持 16:9 横屏（YouTube）、9:16 竖屏（TikTok / Reels / Shorts）和 1:1 方形比例，可调节时长与转动方向。',
        ],
      },
      {
        h2: '适用场景',
        p: ['适合把静态 360° 全景或产品环视图快速变成社交媒体和商品详情页可直接播放的旋转短视频。'],
        list: ['TikTok、Instagram Reels、YouTube Shorts 竖屏 360 展示', '电商与独立站商品细节旋转视频', '建筑与室内方案的轻量演示动画', '全本地渲染，无需安装剪辑软件'],
      },
      {
        h2: '使用边界',
        p: ['导出格式（MP4 或 WebM）取决于当前浏览器对 MediaRecorder 编码器的支持情况；如果原图左右边缘未无缝对齐，旋转一圈时会看到接缝。'],
      },
    ],
    es: [
      {
        h2: 'Cómo se convierte un panorama 360° en vídeo',
        p: [
          'La herramienta renderiza tu panorama equirrectangular 2:1 en WebGL dentro del navegador y graba un giro continuo sin subir el archivo al servidor.',
          'Permite elegir formato 16:9 horizontal, 9:16 vertical para TikTok, Reels o Shorts, o 1:1 cuadrado, además de ajustar duración y velocidad.',
        ],
      },
      {
        h2: 'Usos habituales',
        p: ['Convierte panoramas 360° estáticos en clips rotatorios listos para publicar en redes sociales o páginas de producto.'],
        list: ['Vídeos verticales 9:16 para TikTok, Reels y YouTube Shorts', 'Presentaciones de producto y portafolios en tienda online', 'Recorridos breves de arquitectura e interiorismo', 'Procesamiento local en el navegador sin software externo'],
      },
      {
        h2: 'Límites',
        p: ['El contenedor exportado (MP4 o WebM) depende del soporte del navegador para MediaRecorder. Si los bordes izquierdo y derecho de la imagen no coinciden, la costura será visible al girar.'],
      },
    ],
    de: [
      {
        h2: 'So wird aus einem 360°-Panorama ein Video',
        p: [
          'Das Werkzeug rendert dein 2:1-Panorama direkt im Browser per WebGL und zeichnet eine gleichmäßige Kameradrehung lokal auf, ohne Dateien hochzuladen.',
          'Zur Wahl stehen 16:9 Querformat, 9:16 Hochformat für TikTok, Reels und Shorts sowie 1:1 Quadrat samt Dauer- und Tempo-Einstellung.',
        ],
      },
      {
        h2: 'Typische Einsatzfälle',
        p: ['Ideal, um statische 360°-Aufnahmen schnell als rotierende Kurzvideos für Social Media oder Produktseiten bereitzustellen.'],
        list: ['Hochformat-Clips für TikTok, Instagram Reels und YouTube Shorts', '360°-Produktpräsentationen für Shops und Portfolios', 'Kurze Raum- und Architektur-Vorschauen', 'Komplett lokal ohne zusätzliche Videosoftware'],
      },
      {
        h2: 'Grenzen',
        p: ['Ob MP4 oder WebM exportiert wird, hängt von den MediaRecorder-Codecs des Browsers ab. Stimmen linker und rechter Bildrand nicht überein, bleibt die Naht im Umlauf sichtbar.'],
      },
    ],
    ja: [
      {
        h2: '360°パノラマから動画を作る仕組み',
        p: [
          'ブラウザ内のWebGLで2:1正距円筒画像を球面表示し、回転する映像をそのままローカル録画します。画像がサーバーへ送信されることはありません。',
          '16:9横長、TikTok・Reels・Shorts向けの9:16縦長、1:1正方形から比率を選び、長さと回転速度を調整できます。',
        ],
      },
      {
        h2: '主な用途',
        p: ['静止画の360°パノラマをSNSや商品紹介ページにすぐ載せられる回転クリップに変換できます。'],
        list: ['TikTok・Instagram Reels・YouTube Shorts向けの縦型動画', 'ECサイトやポートフォリオの商品回転紹介', '建築・空間パースの簡易ターンテーブル動画', '専用ソフト不要のブラウザ完結録画'],
      },
      {
        h2: '制限',
        p: ['書き出し形式（MP4またはWebM）は利用ブラウザのMediaRecorder対応状況に依存します。元画像の左右端が連続していない場合、1周ごとに継ぎ目が見えます。'],
      },
    ],
  },
  metadata: {
    zh: [
      {
        h2: '360° 元数据注入的原理',
        p: [
          'Facebook、Google 街景和部分相册仅凭图片宽高比无法识别球面全景，需要读取嵌入的 Google PhotoSphere XMP（GPano）与 EXIF 标签。',
          '本工具在浏览器本地把标准 GPano XMP 数据写入图像文件头，全程不上传照片、不改变画面内容。',
        ],
      },
      {
        h2: '能解决什么问题',
        p: ['适合修复导出后变成扁平长条图、无法 360° 拖动浏览的全景照片，也适合给 AI 生成或裁剪拼接的全景图补全官方标签。'],
        list: ['修复 Facebook 360 照片被当成普通平面图的问题', '为 Google 街景与看图软件补充 ProjectionType=equirectangular 标签', '为 AI 全景图或 PS 修图后的 2:1 JPEG 写入 GPano 元数据', '纯本地二进制处理，保护原图隐私'],
      },
      {
        h2: '注意事项与边界',
        p: ['注入后请下载带 GPano XMP 标签的新 JPEG 上传到目标平台；若原图比例不是严格的 2:1，先裁切或补齐为 2:1 再注入效果才正常。'],
      },
    ],
    es: [
      {
        h2: 'Cómo funciona la inyección de metadatos 360°',
        p: [
          'Plataformas como Facebook y Google Street View no reconocen una foto 360° solo por sus dimensiones: necesitan las etiquetas oficiales Google PhotoSphere XMP (GPano) y EXIF.',
          'Esta herramienta inserta el esquema GPano XMP directamente en el navegador, sin subir tus imágenes al servidor.',
        ],
      },
      {
        h2: 'Qué problemas resuelve',
        p: ['Corrige panoramas equirectangulares 2:1 que aparecen como fotos planas al subirlos tras editarlos o generarlos con IA.'],
        list: ['Evita que Facebook publique tu foto 360 como una imagen plana', 'Añade ProjectionType=equirectangular para Google Street View y visores', 'Recupera etiquetas perdidas al exportar desde Photoshop o editores web', 'Procesamiento 100% local con descarga inmediata en JPEG'],
      },
      {
        h2: 'Límites',
        p: ['La imagen debe mantener relación 2:1 para proyectarse sin deformaciones. Usa siempre el archivo descargado tras la inyección y no lo recomprimas en apps que borren XMP.'],
      },
    ],
    de: [
      {
        h2: 'So funktioniert der 360°-Metadaten-Injector',
        p: [
          'Facebook und Google Street View erkennen 360°-Fotos nicht allein am Seitenverhältnis, sondern prüfen eingebettete Google-PhotoSphere-XMP-Tags (GPano) und EXIF-Felder.',
          'Das Werkzeug schreibt das offizielle GPano-XMP-Schema direkt lokal im Browser in die Datei, ohne Bilder hochzuladen.',
        ],
      },
      {
        h2: 'Wann das hilft',
        p: ['Hilft immer dann, wenn ein bearbeitetes oder KI-generiertes 2:1-Panorama nach dem Upload nur als flaches Bild angezeigt wird.'],
        list: ['Flache 360°-Uploads auf Facebook wieder interaktiv machen', 'ProjectionType=equirectangular für Google Street View ergänzen', 'Verlorene Metadaten nach Bildbearbeitung wiederherstellen', '100 % lokale Verarbeitung ohne Konto oder Upload'],
      },
      {
        h2: 'Grenzen',
        p: ['Für eine saubere Kugelprojektion sollte das Bild ein exaktes 2:1-Verhältnis haben. Lade die neu gespeicherte JPEG-Datei direkt hoch, damit die XMP-Daten erhalten bleiben.'],
      },
    ],
    ja: [
      {
        h2: '360°メタデータ注入の仕組み',
        p: [
          'FacebookやGoogleストリートビューは画像の縦横比だけでは360°写真と判定できず、Google PhotoSphere XMP（GPano）およびEXIFタグを必要とします。',
          'このツールはブラウザ内で標準のGPano XMPデータを画像ファイルへ直接書き込みます。写真は一切アップロードされません。',
        ],
      },
      {
        h2: '解決できること',
        p: ['AI生成や画像編集ソフトでの書き出し後にメタデータが消え、普通の平面写真として扱われてしまう2:1パノラマを修復できます。'],
        list: ['Facebookで360度写真として認識されない不具合を修正', 'Googleストリートビュー向けにProjectionType=equirectangularを付与', 'Photoshop等での編集で失われたXMPタグを復元', '完全ローカル処理で安全なJPEG出力'],
      },
      {
        h2: '注意点',
        p: ['正しく球面表示させるには2:1比率の画像が必要です。タグを削除するSNS圧縮や再保存アプリを通さず、書き出したJPEGをそのままアップロードしてください。'],
      },
    ],
  },
  hdri: {
    zh: [
      {
        h2: 'AI HDRI 环境贴图是如何生成的',
        p: [
          '输入灯光、天气、时间段或建筑空间描述后，AI 服务会生成一张 2:1 等距柱状全景环境图，并支持导出为 Radiance .HDR 格式用于 Blender、Unreal Engine 与 Unity。',
          '生成需要消耗账户积分，失败或未通过质量检测的请求会自动退还预扣积分；导出格式与本地查看器无需额外付费。',
        ],
      },
      {
        h2: '适合哪些 3D 工作流',
        p: ['适合快速制作概念照明、材质球反光测试、室外天空环境与室内氛围反射背景。'],
        list: ['Blender World Shader 与 Cycles / Eevee 环境贴图', 'Unreal Engine 天空球与反射环境参考', 'Unity 球面反射贴图或配合立方体切图使用', '快速验证不同时段与天气的光影氛围'],
      },
      {
        h2: '重要边界说明',
        p: ['AI 生成的原始图像为 8 位色深；导出为 Radiance .HDR 文件时保留其原始动态范围，不会凭空恢复真实 32-bit 高动态光照数据。若需精确曝光的真实物理光照，请使用实拍多曝光 HDRI。'],
      },
    ],
    es: [
      {
        h2: 'Cómo se genera un mapa de entorno HDRI con IA',
        p: [
          'Describe la iluminación, el clima, la hora del día o el espacio y el servicio de IA genera un panorama equirrectangular 2:1 que puedes exportar como Radiance .HDR para Blender, Unreal Engine y Unity.',
          'La generación con IA consume créditos de cuenta (los fallos liberan los créditos reservados); la exportación y el visor local no tienen coste adicional.',
        ],
      },
      {
        h2: 'Flujos 3D compatibles',
        p: ['Útil para prototipar iluminación conceptual, reflejos de materiales, cielos exteriores y fondos de ambiente.'],
        list: ['Environment Texture en Blender (Cycles y Eevee)', 'Fondos esféricos y reflejos rápidos en Unreal Engine', 'Mapas de entorno 2:1 o caras de cubemap en Unity', 'Pruebas rápidas de atmósfera por hora del día'],
      },
      {
        h2: 'Limitación importante',
        p: ['Las imágenes generadas por IA parten de 8 bits: al exportar a .HDR conservan su rango dinámico original y no crean luminancia física de 32 bits. Para iluminación física calibrada, usa un HDRI capturado con bracketing real.'],
      },
    ],
    de: [
      {
        h2: 'So entsteht eine KI-Umgebungskarte (.HDR)',
        p: [
          'Beschreibe Lichtstimmung, Wetter, Tageszeit oder Architektur: Der KI-Dienst erzeugt ein 2:1-Panorama, das sich für Blender, Unreal Engine und Unity als Radiance-.HDR exportieren lässt.',
          'Die KI-Generierung verbraucht Kontoguthaben (fehlgeschlagene Versuche geben reserviertes Guthaben frei); Export und lokaler Viewer sind ohne Aufpreis nutzbar.',
        ],
      },
      {
        h2: 'Typische 3D-Einsätze',
        p: ['Ideal für schnelles Look-Dev, Materialreflexionen, Himmelskuppeln und konzeptionelle Umgebungsbeleuchtung.'],
        list: ['World Environment Texture in Blender (Cycles & Eevee)', 'Sphärische Hintergründe und Reflexions-Maps in Unreal Engine', '2:1-Umgebungskarten oder Cubemaps für Unity', 'Schneller Vergleich verschiedener Licht- und Wetterstimmungen'],
      },
      {
        h2: 'Wichtige Grenze',
        p: ['KI-Ausgaben stammen aus 8-Bit-Bildern: Der Export als Radiance-.HDR behält den ursprünglichen Dynamikumfang bei und erzeugt keine echte 32-Bit-HDR-Luminanz. Für physikalisch gemessene Lichtwerte nutze fotografierte Belichtungsreihen.'],
      },
    ],
    ja: [
      {
        h2: 'AI HDRI環境マップの生成方法',
        p: [
          '照明条件・天候・時間帯・空間の指示を入力すると、AIサービスが2:1正距円筒パノラマを生成し、Blender・Unreal Engine・Unity向けのRadiance .HDR形式で書き出せます。',
          'AI生成にはアカウントクレジットが必要（失敗時は確保分を返却）ですが、書き出しやローカルプレビューに追加費用はかかりません。',
        ],
      },
      {
        h2: '3D制作での用途',
        p: ['コンセプトライティング、マテリアルの映り込み確認、空や室内背景の試作に向いています。'],
        list: ['BlenderのWorld環境テクスチャ（Cycles / Eevee）', 'Unreal Engineの背景・反射確認用マップ', 'Unity向けの2:1環境マップおよびキューブマップ分割', '時間帯や天候ごとの雰囲気テスト'],
      },
      {
        h2: '重要な制限事項',
        p: ['AIが生成する元画像は8ビット出力であり、.HDRへ書き出しても元のダイナミックレンジを保持するだけで、実写の32ビット高ダイナミックレンジ輝度を復元するものではありません。物理的に正確な照度が必要な場合は実写HDRIを使用してください。'],
      },
    ],
  },
  'hdri-viewer': {
    zh: [
      {
        h2: '在线预览 Radiance .HDR 环境贴图',
        p: [
          '直接拖入来自 Poly Haven、Blender、Unreal Engine 或自拍的 Radiance .hdr 文件，浏览器本地解析 RGBE 像素数据并在 WebGL 球体中实时渲染，文件不上传服务器。',
          '支持在 -10 到 +6 EV 之间连续调节曝光，结合 ACES 色调映射检查太阳高光、暗部细节与接缝，也可以切换小行星视图。',
        ],
      },
      {
        h2: '导出格式与工作流',
        p: ['检查完光照方向和曝光后，可直接导出色调映射后的 2:1 PNG，或切片为六张立方体贴图用于引擎预览与文档截图。'],
        list: ['实时 -10 至 +6 EV 曝光滑块与 ACES 色调映射', '导出 8 位色调映射 2:1 PNG 预览图', '一键切出 512 / 1024 / 2048 像素六面立方体贴图 ZIP', '兼容普通 JPG、PNG、WebP 等距柱状图预览'],
      },
      {
        h2: '使用边界',
        p: ['当前支持 Radiance .hdr 格式，不支持 OpenEXR (.exr) 解码。导出的 PNG 与立方体贴图为 8 位显示图像，用于 3D 场景物理光照时请保留原始 .hdr 文件。'],
      },
    ],
    es: [
      {
        h2: 'Inspecciona mapas Radiance .HDR en el navegador',
        p: [
          'Arrastra cualquier archivo Radiance .hdr de Poly Haven, Blender, Unreal Engine o captura propia: el decodificador RGBE corre localmente en tu navegador con WebGL y sin subir el archivo.',
          'Ajusta la exposición entre -10 y +6 EV con mapeo tonal ACES para revisar altas luces, sombras y costuras, o cambia a vista Little Planet.',
        ],
      },
      {
        h2: 'Exportación y flujo de trabajo',
        p: ['Tras revisar la iluminación, descarga un PNG 2:1 con mapeo tonal o corta seis caras de cubemap para vista previa y documentación.'],
        list: ['Control de exposición de -10 a +6 EV con tone mapping ACES', 'Exportación de PNG 2:1 de 8 bits listo para compartir', 'Corte en 6 caras cubemap PNG de 512, 1024 o 2048 px en ZIP', 'Compatible también con panoramas JPG, PNG y WebP'],
      },
      {
        h2: 'Límites técnicos',
        p: ['Solo decodifica archivos Radiance .hdr; OpenEXR (.exr) no es compatible. Los PNG y cubemaps exportados son imágenes de 8 bits para visualización: conserva el .hdr original para iluminación IBL real.'],
      },
    ],
    de: [
      {
        h2: 'Radiance-.HDR-Umgebungskarten direkt im Browser prüfen',
        p: [
          'Ziehe eine Radiance-.hdr-Datei aus Poly Haven, Blender, Unreal Engine oder eigener Aufnahme ins Fenster: Die RGBE-Dekodierung läuft lokal im Browser per WebGL ohne Upload.',
          'Regle die Belichtung zwischen -10 und +6 EV mit ACES-Tonemapping, prüfe helle Lichtquellen, Schatten und Nähte oder wechsle in die Little-Planet-Ansicht.',
        ],
      },
      {
        h2: 'Export und Einsatzbereiche',
        p: ['Exportiere das tonemappte 2:1-Bild als PNG oder zerlege es in sechs Cubemap-Seiten für Engine-Vorschauen und Dokumentation.'],
        list: ['Belichtungsregler von -10 bis +6 EV mit ACES-Tonemapping', 'Export als tonemapptes 8-Bit-PNG im 2:1-Format', 'Slicing in 6 PNG-Cubemap-Seiten (512, 1024 oder 2048 px) als ZIP', 'Öffnet auch normale JPG-, PNG- und WebP-Panoramen'],
      },
      {
        h2: 'Technische Grenzen',
        p: ['Unterstützt wird das Radiance-.hdr-Format; OpenEXR (.exr) wird nicht dekodiert. Exportierte PNG- und Cubemap-Dateien sind 8-Bit-Ansichtsbilder – behalte für physikalisches IBL-Lighting die Original-.hdr-Datei.'],
      },
    ],
    ja: [
      {
        h2: 'Radiance .HDR環境マップをブラウザで即座に確認',
        p: [
          'Poly HavenやBlender・Unreal Engine用のRadiance .hdrファイルをドロップするだけで、サーバーへ送信せずローカルWebGLでRGBEデータを直接デコード表示します。',
          '-10〜+6 EVの露出スライダーとACESトーンマッピングで、太陽のハイライトや暗部・つなぎ目を確認でき、リトルプラネット表示にも対応します。',
        ],
      },
      {
        h2: '書き出し形式とワークフロー',
        p: ['ライティング確認後、トーンマップ済みの2:1 PNGや6面キューブマップZIPをそのまま書き出せます。'],
        list: ['-10〜+6 EVのリアルタイム露出調整とACESトーンマッピング', '8ビットのトーンマップ済み2:1 PNG書き出し', '512 / 1024 / 2048 pxの6面PNGキューブマップZIP出力', '通常のJPG・PNG・WebP正距円筒パノラマ表示にも対応'],
      },
      {
        h2: '対応形式の制限',
        p: ['Radiance .hdr形式に対応しており、OpenEXR（.exr）は非対応です。書き出されるPNGとキューブマップは8ビット表示用画像のため、3DのIBLライティングには元の.hdrファイルを保持してください。'],
      },
    ],
  },
  'hdri-to-cubemap': {
    zh: [
      {
        h2: '把 .HDR 环境贴图切成 6 张立方体面',
        p: [
          '上传 2:1 Radiance .hdr 全景贴图后，工具先在浏览器本地解码线性亮度并应用你设定的曝光与 ACES 色调映射，再精确投影为 6 张正方形立方体面并打包为 ZIP。',
          '单面分辨率可选 512×512、1024×1024 或 2048×2048，全程本地计算，无需排队上传。',
        ],
      },
      {
        h2: '适配主流 3D 与游戏引擎',
        p: ['导出的六面图片采用通用坐标命名（posx、negx、posy、negy、posz、negz），可直接用于天空盒背景。'],
        list: ['Unity 6-Sided Skybox 材质', 'Three.js CubeTextureLoader 天空盒', 'Unreal Engine 与 Godot 背景贴图', '自定义曝光后快速导出多套时段天空盒'],
      },
      {
        h2: '格式与色深说明',
        p: ['仅支持 Radiance .hdr 与常规 2:1 图像，不支持 OpenEXR (.exr)。输出的六面图为色调映射后的 8-bit PNG 天空盒图像，不保留 32 位浮点光照数据。'],
      },
    ],
    es: [
      {
        h2: 'Convierte un HDRI .hdr en 6 caras de cubemap',
        p: [
          'Carga un panorama Radiance .hdr 2:1, ajusta la exposición y el mapeo tonal ACES en tu navegador y corta al instante seis caras cuadradas empaquetadas en un ZIP.',
          'Elige 512×512, 1024×1024 o 2048×2048 por cara; todo el procesamiento ocurre localmente sin subir archivos.',
        ],
      },
      {
        h2: 'Listo para motores 3D y WebGL',
        p: ['Las seis caras se exportan con nombres estándar (posx, negx, posy, negy, posz, negz) para integrarlas directamente como skybox.'],
        list: ['Skybox de 6 caras en Unity', 'CubeTextureLoader en Three.js', 'Fondos de cielo en Unreal Engine y Godot', 'Múltiples variantes de exposición desde un mismo .hdr'],
      },
      {
        h2: 'Formato y profundidad de color',
        p: ['Admite Radiance .hdr y panoramas 2:1 estándar; OpenEXR (.exr) no es compatible. Las salidas son PNG de 8 bits con mapeo tonal para skybox: conserva el .hdr original para iluminación HDR.'],
      },
    ],
    de: [
      {
        h2: 'Radiance-.HDR in 6 Cubemap-Seiten zerlegen',
        p: [
          'Lade eine 2:1-Radiance-.hdr-Datei, stelle Belichtung und ACES-Tonemapping lokal im Browser ein und exportiere sechs quadratische Cubemap-Seiten direkt als ZIP-Archiv.',
          'Wähle 512×512, 1024×1024 oder 2048×2048 Pixel pro Seite – vollständig lokal ohne Upload.',
        ],
      },
      {
        h2: 'Passend für gängige 3D- und Game-Engines',
        p: ['Die sechs Dateien folgen der Standardbenennung (posx, negx, posy, negy, posz, negz) für den direkten Einsatz als Skybox.'],
        list: ['Unity 6-Sided Skybox-Material', 'Three.js CubeTextureLoader', 'Hintergrund-Skyboxes in Unreal Engine und Godot', 'Schnelle Belichtungsvarianten aus einer einzigen .hdr-Datei'],
      },
      {
        h2: 'Format- und Farbtiefenhinweis',
        p: ['Unterstützt werden Radiance .hdr und reguläre 2:1-Bilder; OpenEXR (.exr) wird nicht unterstützt. Die sechs Ausgabedateien sind tonemappte 8-Bit-PNG-Bilder und enthalten keine 32-Bit-Lichtdaten.'],
      },
    ],
    ja: [
      {
        h2: '.HDR環境マップを6面キューブマップへ一括変換',
        p: [
          '2:1のRadiance .hdrパノラマを読み込み、ブラウザ上で露出とACESトーンマッピングを調整してから、6枚の正方形キューブ面をZIPで書き出します。',
          '各面の解像度は512×512・1024×1024・2048×2048から選択でき、すべてローカル処理のためアップロード不要です。',
        ],
      },
      {
        h2: '主要ゲームエンジン・WebGLに対応',
        p: ['書き出される6面は標準命名（posx / negx / posy / negy / posz / negz）で、スカイボックスにそのまま組み込めます。'],
        list: ['Unityの6-Sided Skyboxマテリアル', 'Three.jsのCubeTextureLoader', 'Unreal Engine・Godotの背景スカイボックス', '露出違いのスカイボックスを1つの.hdrから量産'],
      },
      {
        h2: '対応形式とビット深度について',
        p: ['Radiance .hdrおよび通常の2:1画像に対応しており、OpenEXR（.exr）は非対応です。出力はトーンマップ済みの8ビットPNGとなるため、物理ライティング用途には元の.hdrファイルを残してください。'],
      },
    ],
  },
  'minecraft-panorama-maker': {
    zh: [
      {
        h2: '一键制作 Minecraft 标题画面全景资源包',
        p: [
          '把任意 2:1 等距柱状全景图拖入工具，浏览器会按 Minecraft 标题界面方向自动切出 panorama_0.png 到 panorama_5.png 六张立方体面，并连同 pack.mcmeta 打包成可直接安装的资源包 ZIP。',
          '全程本地切图，免费且无水印，适合 Java 版（含 1.21）自定义主菜单背景。',
        ],
      },
      {
        h2: '安装到游戏的 3 个步骤',
        p: ['下载压缩包后无需手动重命名或调整贴图方向，直接放入游戏目录即可生效。'],
        list: ['点击下载 Minecraft Resource Pack ZIP（内含 panorama_0.png 至 panorama_5.png 与 pack.mcmeta）', '将 ZIP 复制到 .minecraft/resourcepacks/ 目录', '在游戏「选项 → 资源包」中启用即可替换主菜单旋转背景'],
      },
      {
        h2: '画质与比例建议',
        p: ['请使用完整的 2:1 球面全景图（例如 4096×2048），普通广角或非 2:1 截图在标题画面旋转时会出现接缝或拉伸。如需更低内存占用，可先在切图选项中选择合适的单面分辨率。'],
      },
    ],
    es: [
      {
        h2: 'Crea un paquete de panorama para el menú de Minecraft',
        p: [
          'Arrastra cualquier panorama equirrectangular 2:1 y el navegador cortará automáticamente las seis caras (panorama_0.png a panorama_5.png) con la orientación correcta de Minecraft, empaquetadas junto a pack.mcmeta en un ZIP listo para usar.',
          'Procesamiento 100 % local, gratis y sin marca de agua, compatible con Minecraft Java Edition (incluida la versión 1.21).',
        ],
      },
      {
        h2: 'Cómo instalarlo en 3 pasos',
        p: ['No necesitas renombrar archivos ni rotar caras manualmente: el archivo ZIP ya respeta la estructura oficial de recursos.'],
        list: ['Descarga el ZIP del paquete (panorama_0.png a panorama_5.png + pack.mcmeta)', 'Copia el ZIP en la carpeta .minecraft/resourcepacks/', 'Actívalo en Opciones → Paquetes de recursos dentro de Minecraft'],
      },
      {
        h2: 'Consejos de formato',
        p: ['Usa un panorama esférico completo en relación 2:1 (por ejemplo 4096×2048). Las capturas normales o recortadas mostrarán costuras o deformaciones al girar en la pantalla de título.'],
      },
    ],
    de: [
      {
        h2: 'Minecraft-Titelbildschirm-Panorama als Resource Pack erstellen',
        p: [
          'Ziehe ein beliebiges 2:1-Panorama ins Werkzeug: Der Browser schneidet automatisch alle sechs Seiten (panorama_0.png bis panorama_5.png) in der passenden Minecraft-Ausrichtung und packt sie samt pack.mcmeta in ein fertiges ZIP.',
          'Komplett lokal, kostenlos und ohne Wasserzeichen – geeignet für Minecraft Java Edition (inkl. 1.21).',
        ],
      },
      {
        h2: 'In 3 Schritten im Spiel aktivieren',
        p: ['Kein manuelles Umbenennen oder Drehen der Cubemap-Seiten nötig – das ZIP besitzt bereits die fertige Ordnerstruktur.'],
        list: ['Minecraft Resource Pack ZIP herunterladen (panorama_0.png bis panorama_5.png + pack.mcmeta)', 'ZIP-Datei in den Ordner .minecraft/resourcepacks/ legen', 'In Minecraft unter Optionen → Ressourcenpakete aktivieren'],
      },
      {
        h2: 'Hinweise zur Bildqualität',
        p: ['Verwende ein vollständiges 2:1-Sphärenpanorama (z. B. 4096×2048). Normale Screenshots oder nicht-2:1-Bilder erzeugen sichtbare Nähte oder Verzerrungen im drehenden Hauptmenü.'],
      },
    ],
    ja: [
      {
        h2: 'Minecraftタイトル画面用のパノラマパックを自動作成',
        p: [
          '2:1正距円筒パノラマ画像をドロップするだけで、Minecraftのタイトル背景仕様に合わせてpanorama_0.png〜panorama_5.pngの6面を自動分割し、pack.mcmeta入りのリソースパックZIPとして書き出します。',
          'すべてブラウザ内で完結し、無料・透かしなし。Java版（1.21対応）のカスタムタイトル背景にそのまま使えます。',
        ],
      },
      {
        h2: '導入手順（3ステップ）',
        p: ['ファイル名変更や面の回転作業は不要で、ダウンロードしたZIPをそのまま配置するだけで反映されます。'],
        list: ['MinecraftリソースパックZIP（panorama_0.png〜5.png＋pack.mcmeta）をダウンロード', 'ZIPファイルを .minecraft/resourcepacks/ フォルダへ移動', 'Minecraftの「設定 → リソースパック」から有効化'],
      },
      {
        h2: 'きれいな背景を作るコツ',
        p: ['完全な2:1比率の球面パノラマ（例：4096×2048）を使用してください。通常のスクリーンショットや2:1以外の画像では、回転時につなぎ目や歪みが発生します。'],
      },
    ],
  },
};

const PAGES = [
  {
    id: 'home',
    slug: '',
    translations: {
      en: {
        title: 'AI 360 Panorama Generator and VR Skybox Studio',
        description: 'Generate seamless 2:1 equirectangular 360 panoramas, cubemaps, and VR skyboxes with AI. Free online panorama viewer and image-to-360 converter.',
        keywords: 'ai panorama generator, 360 panorama generator, vr skybox ai, text to panorama, equirectangular 360, 360 photo creator',
        h1: 'AI 360 Panorama Generator & VR Skybox Studio',
        sub: 'Create seamless 360° equirectangular panoramas, cubemaps, and VR skyboxes in seconds.',
        faq: [
          { q: 'What is an AI 360 Panorama Generator?', a: 'An AI tool that generates seamless 2:1 equirectangular 360-degree panoramic images and VR skyboxes from natural text descriptions or 2D photos.' },
          { q: 'Is there a free 360 viewer included?', a: 'Yes. Every generated or uploaded panorama opens directly in our client-side WebGL viewer with no plugin or account required.' }
        ]
      },
      zh: {
        title: 'AI 360全景图生成器与全景制作工作室 — 免费全景查看器',
        description: 'AI 360度全景图生成器与在线全景制作工具：支持文本描述与参考图片一键生成无缝2:1等距柱状全景、VR天空盒与立方体贴图，并提供免上传本地WebGL全景查看器。',
        keywords: 'AI全景图生成器, 360全景查看器, 360全景AI生成, 文本生成全景图, AI生成VR天空盒, 360全景制作, 图片转全景AI, 免费全景制作, 大疆全景查看',
        h1: 'AI 360° 全景图生成器与制作工作室',
        sub: '使用 AI 从自然语言描述或参考照片生成无缝 2:1 等距柱状 360° 全景与 VR 天空盒；内置免上传本地 WebGL 全景查看器。',
        faq: [
          { q: '什么是AI 360全景图生成器？', a: '这是一款基于前沿深度学习的在线工具，能够根据自然语言描述或参考图片，生成标准的2:1等距柱状360度全景照片和VR游戏天空盒。' },
          { q: '是否包含免费的360全景查看器？', a: '是的。支持直接拖拽、粘贴(Ctrl+V)本地全景图在浏览器中平移漫游，完全在本地GPU渲染，绝不上传您的私人照片。' }
        ]
      },
      es: {
        title: 'Generador de Panoramas 360 con IA y Estudio VR — Visor Online',
        description: 'Generador de panoramas 360° con inteligencia artificial: crea panoramas esféricos 2:1, cubemaps y skyboxes VR a partir de texto o fotos con IA y visualízalos gratis.',
        keywords: 'generador de panorama con ia, fotos 360, visor 360 gratis, generador 360 panorama ia, skybox vr ia, texto a panorama ia, creador de panoramas 360, ver fotos 360',
        h1: 'Generador de Panoramas 360° con IA y Estudio VR',
        sub: 'Crea panoramas 360° equirrectangulares 2:1, cubemaps y skyboxes de realidad virtual con IA a partir de texto o fotos; incluye visor WebGL local gratuito.',
        faq: [
          { q: '¿Qué es un generador de panoramas 360 con IA?', a: 'Es una herramienta web que crea imágenes panorámicas esféricas 2:1 y skyboxes de realidad virtual a partir de texto o fotos normales.' },
          { q: '¿Incluye un visor 360 gratuito?', a: 'Sí. Puedes abrir e inspeccionar cualquier panorama directamente en el navegador con WebGL sin subir tus archivos a ningún servidor.' }
        ]
      },
      de: {
        title: 'KI 360° Panorama Generator & VR Skybox Studio — Kostenloser Viewer',
        description: 'KI 360° Panorama Generator und VR Studio: Erstelle nahtlose 2:1 Kugelpanoramen und Skyboxes mit KI aus Textprompts oder Fotos, inklusive lokalem WebGL-Viewer.',
        keywords: '360 panorama viewer, ki panorama generator, 360 panorama generator ki, 360 grad panorama, vr skybox ki, text zu panorama ki, 360 bild ersteller ki',
        h1: 'KI 360° Panorama Generator & VR Skybox Studio',
        sub: 'Erstelle nahtlose 2:1 Kugelpanoramen und VR-Skyboxes mit KI aus Text oder Referenzbildern; inklusive kostenlosem lokalem WebGL-Viewer ohne Upload.',
        faq: [
          { q: 'Was ist ein KI 360 Panorama Generator?', a: 'Ein Webtool, das aus Textprompts oder 2D-Fotos nahtlose 2:1 Kugelpanoramen und 3D-Skyboxes erzeugt.' },
          { q: 'Ist ein kostenloser 360 Viewer enthalten?', a: 'Ja, unser WebGL-Viewer läuft zu 100% lokal im Browser ohne Server-Uploads.' }
        ]
      },
      ja: {
        title: 'AI 360度パノラマ生成器＆VRスカイボックススタジオ — 無料ビューアー',
        description: 'AI 360度パノラマ生成器：テキスト指示や写真から2:1正距円筒パノラマやVRスカイボックスをAIで瞬時に作成。完全無料のローカルWebGLビューアーも搭載。',
        keywords: '360度 写真 閲覧, 全天球 画像 ビューアー, aiパノラマ生成器, 360度パノラマai作成, vrスカイボックス生成, テキストからパノラマai, 360写真作成, 360パノラマビューア',
        h1: 'AI 360° パノラマ生成器＆VRスタジオ',
        sub: 'テキストの指示や参照写真からAIでシームレスな2:1正距円筒360度パノラマやVR空間を生成。ローカルWebGLビューアーも完備。',
        faq: [
          { q: 'AI 360度パノラマ生成器とは何ですか？', a: 'テキストの説明や2D写真から、VRや3Dゲームエンジンで使用できる完全な360度正距円筒画像を生成するツールです。' },
          { q: '無料の360度ビューアーは付属していますか？', a: 'はい。ローカル表示では写真をアップロードせず閲覧できます。AI生成の参照写真はサービスに送信されます。' }
        ]
      }
    }
  },
  {
    id: 'viewer',
    slug: '360-panorama-viewer',
    translations: {
      en: {
        title: 'Free 360 Panorama Viewer Online — No Upload Required',
        description: 'Inspect and roam equirectangular 360 panoramas in real-time WebGL with Ctrl+V clipboard support, Little Planet view, and zero server uploads.',
        keywords: '360 panorama viewer, panorama viewer, panorama view, 360 viewer, view 360 photos, dji 360 viewer, insta360 online viewer, 360 photo viewer online free, photo sphere viewer, equirectangular viewer',
        h1: 'Free 360 Panorama Viewer Online',
        sub: 'Explore, rotate, and inspect 360° equirectangular panoramas directly in your browser. 100% private with local GPU rendering.',
        faq: [
          { q: 'Are my panorama photos uploaded to your server?', a: 'No. All rendering occurs locally on your device via WebGL. Your photos never leave your computer or phone.' },
          { q: 'Can I paste an image directly from the clipboard?', a: 'Yes! Simply press Ctrl+V (or Cmd+V on macOS) to instantly load and view a copied 360 panorama.' },
          { q: 'Which 360 cameras and drones are supported?', a: 'Any 2:1 equirectangular image works: DJI (Air, Mavic, and Mini sphere panoramas), Insta360 (X4, X3, ONE RS), Ricoh Theta (X, Z1), GoPro MAX, and mobile photo spheres.' }
        ]
      },
      zh: {
        title: '免费在线360全景图查看器 — 免上传/剪贴板Ctrl+V直接看',
        description: '完全免费的在线360度全景图查看器。纯前端WebGL实时平移缩放、小行星视角与剪贴板Ctrl+V直接打开，无需上传云端，隐私100%安全。',
        keywords: '360全景查看器, 全景图查看, 360看图工具, 在线全景照片播放器, 全景球查看器, 360度全景照片查看, 大疆全景图查看器, 大疆航拍全景, insta360在线查看, 免上传全景预览',
        h1: '免费在线 360° 全景图查看器',
        sub: '在浏览器中流畅漫游、旋转和检查360度等距柱状全景照片。本地GPU渲染，绝不上传文件。',
        faq: [
          { q: '全景照片会上传到服务器吗？', a: '完全不会。所有渲染过程通过浏览器WebGL直接在您的显卡上运行，照片不离开您的电脑或手机。' },
          { q: '支持剪贴板直接粘贴图片吗？', a: '支持！复制2:1全景图片后，在页面任意位置按下 Ctrl+V（Mac为Cmd+V）即可瞬间展开全景视图。' },
          { q: '支持查看大疆无人机与全景相机的照片吗？', a: '完全支持。将大疆(DJI Mini/Air/Mavic)拼接导出的球形全景或Insta360导出的2:1等距柱状JPG直接拖入页面，即可在本地GPU流畅漫游查看。' }
        ]
      },
      es: {
        title: 'Visor de Panoramas 360 Online Gratis — Sin Subir Archivos',
        description: 'Explora fotos 360° equirrectangulares en tiempo real con WebGL, modo Little Planet y soporte Ctrl+V. 100% privado sin subir a servidores.',
        keywords: 'fotos 360, ver fotos 360, visor de fotos 360, visor 360 gratis, visor panorama 360, como ver fotos 360 en pc, visor panoramico online, ver panorama 360',
        h1: 'Visor de Panoramas 360° Online Gratis',
        sub: 'Gira y navega por fotos panorámicas esféricas 360 al instante en tu navegador. 100% privado y seguro.',
        faq: [
          { q: '¿Mis fotos se suben a algún servidor?', a: 'No. El visor procesa la imagen completamente en la memoria de tu navegador mediante WebGL. Tus fotos nunca salen de tu dispositivo.' },
          { q: '¿Puedo pegar imágenes desde el portapapeles?', a: '¡Sí! Pulsa Ctrl+V (o Cmd+V en Mac) para cargar y ver cualquier panorama copiado inmediatamente.' },
          { q: '¿Es compatible con fotos de drones DJI y cámaras 360?', a: 'Sí. Puedes arrastrar cualquier panorama 2:1 de drones DJI (Mini, Air, Mavic) o cámaras Insta360 y Ricoh Theta para explorarlo al instante sin subir archivos.' }
        ]
      },
      de: {
        title: 'Kostenloser 360° Panorama Viewer Online — Ohne Upload',
        description: '360 Grad Kugelpanoramen direkt im Browser ansehen. Echtzeit-WebGL-Rendering, Little Planet Modus und Strg+V Zwischenablage-Unterstützung.',
        keywords: '360 panorama viewer, panorama viewer, 360 grad panorama, kugelpanorama viewer, 360 grad fotos ansehen, panorama betrachter, photo sphere betrachter, equirektangulaer viewer',
        h1: 'Kostenloser 360° Panorama Betrachter',
        sub: 'Navigiere und erkunde equirektanguläre 360° Panoramen ohne Installation und ohne Server-Upload.',
        faq: [
          { q: 'Werden meine Bilder auf einen Server geladen?', a: 'Nein. Das Rendering läuft vollständig clientseitig im WebGL-Speicher Ihres Browsers.' },
          { q: 'Unterstützt der Viewer das Einfügen per Zwischenablage?', a: 'Ja! Drücken Sie einfach Strg+V (Cmd+V auf Mac), um ein kopiertes Panorama direkt anzuzeigen.' },
          { q: 'Kann ich 360°-Fotos von DJI-Drohnen oder Kameras ansehen?', a: 'Ja. Jedes 2:1-Kugelpanorama von DJI-Drohnen (Mavic, Air, Mini) oder Kameras wie Insta360 und Ricoh Theta kann ohne Server-Upload sofort interaktiv betrachtet werden.' }
        ]
      },
      ja: {
        title: '無料オンライン360度パノラマビューアー — アップロード不要',
        description: '正距円筒図法360度パノラマ写真をブラウザで即座に閲覧。WebGLリアルタイム描画、リトルプラネット表示、Ctrl+V直接貼り付け対応。',
        keywords: '360度 写真 閲覧, 全天球 画像 ビューアー, 360パノラマビューア, 360度写真 見る, パノラマビューア オンライン, ブラウザで360度写真を見る, シータ 360 写真 パソコンで見る, 360ビューア無料',
        h1: '無料オンライン 360° パノラマビューアー',
        sub: 'アップロード不要。ブラウザ内で直接360度パノラマ写真を回転・拡大・探索できます。',
        faq: [
          { q: '写真データはサーバーに送信されますか？', a: 'いいえ。すべてのレンダリングはお使いの端末のGPU（WebGL）でローカル実行され、データは外部に送信されません。' },
          { q: 'クリップボードからの直接貼り付けに対応していますか？', a: 'はい。コピーしたパノラマ画像を画面上で Ctrl+V（Macは Cmd+V）するだけで即座に全天球表示されます。' },
          { q: 'DJIドローンや全天球カメラの写真に対応していますか？', a: 'はい、完全対応しています。DJIドローン（Mini/Air/Mavic）のパノラマやInsta360、RICOH THETAの2:1画像をドラッグするだけで、アップロードなしで即座に閲覧できます。' }
        ]
      }
    }
  },
  {
    id: 'globe',
    slug: 'photo-to-globe',
    translations: {
      en: {
        title: 'Map to Globe — Free 2D Image to 3D Rotating Globe Maker',
        description: 'Wrap 2D fantasy maps and equirectangular images onto interactive 3D revolving spheres. Free alternative to MapToGlobe with zero server uploads.',
        keywords: 'maptoglobe, maps to globe, globe maker, image to globe, globe generator, photo to globe, map to globe alternative, 2d map to 3d globe',
        h1: 'Map to Globe: 2D Image to 3D Rotating Sphere',
        sub: 'Transform fantasy world maps, textures, and panoramic photos into spinning 3D globes in real-time WebGL.',
        faq: [
          { q: 'Is this a free alternative to MapToGlobe?', a: 'Yes. It provides client-side spherical projection without uploading maps.' },
          { q: 'Can I export rotating videos or 3D models?', a: 'The globe rotates interactively. Use a screen recorder to capture it; this tool does not export 3D models.' }
        ]
      },
      zh: {
        title: '地图转地球(Map to Globe) — 免费2D图片转3D旋转地球制作器',
        description: '将2D平面地图或全景照片无缝包裹在交互式3D旋转球体上。可用于架空世界观建造与游戏地图球体化。',
        keywords: 'maptoglobe替代品, 地图转地球, 2D地图转3D球体, 地球仪制作器, 图片转地球, 架空世界地图球体化, 在线旋转地球仪',
        h1: 'Map to Globe: 2D平面地图转3D旋转球体',
        sub: '将世界地图、架空设定图或全景照片即时投射为3D可交互旋转地球仪。纯前端实时计算，免费无限制。',
        faq: [
          { q: '可以作为MapToGlobe的替代工具吗？', a: '可以。本工具在浏览器中完成球体映射，无需上传地图。' },
          { q: '适合世界观设定与DnD跑团地图吗？', a: '非常适合。无论是r/worldbuilding创作者还是DnD地下城主，都可以瞬间直观查看大陆两极与经纬度无缝闭合情况。' }
        ]
      },
      es: {
        title: 'Map to Globe — Convierte Mapas 2D en Globos Terráqueos 3D',
        description: 'Proyecta mapas 2D e imágenes equirrectangulares en esferas 3D giratorias e interactivas. Alternativa gratuita a MapToGlobe.',
        keywords: 'maptoglobe alternativa, crear globo terráqueo, mapa a globo 3d, imagen a esfera 3d, generador de globo online, mapa fantastico 3d',
        h1: 'Map to Globe: De Mapa 2D a Globo 3D Giratorio',
        sub: 'Convierte mapas de mundos fantásticos y texturas en esferas 3D interactivas con WebGL en tiempo real.',
        faq: [
          { q: '¿Es una alternativa a MapToGlobe?', a: 'Sí. Ofrece proyección esférica instantánea en el navegador sin esperas de servidor ni pérdida de calidad.' },
          { q: '¿Qué tipo de imágenes puedo usar?', a: 'Cualquier imagen 2:1 rectangular (JPG, PNG, WebP) de mapas mundiales reales o ficticios.' }
        ]
      },
      de: {
        title: 'Map to Globe — 2D Karten in 3D Rotierende Globen Verwandeln',
        description: 'Projiziere 2D-Weltkarten und equirektanguläre Bilder auf interaktive 3D-Kugeln. Kostenlose Alternative zu MapToGlobe.',
        keywords: 'maptoglobe alternative, karte zu globus, 2d karte auf 3d kugel, globus erstellen online, fantasy weltkarte globus',
        h1: 'Map to Globe: 2D Karte zu 3D Kugel',
        sub: 'Wickle Fantasy-Karten, Weltkarten und Texturen in Echtzeit um einen 3D-Globus.',
        faq: [
          { q: 'Ist dies eine MapToGlobe Alternative?', a: 'Ja! Unser Tool läuft direkt im Browser ohne Server-Warteschlangen und ohne Registrierung.' },
          { q: 'Werden meine Kartendateien gespeichert?', a: 'Nein, alle Berechnungen finden lokal auf Ihrer Grafikkarte statt.' }
        ]
      },
      ja: {
        title: 'Map to Globe — 2D地図を3D回転地球儀に変換する無料ツール',
        description: '2Dの世界地図やパノラマ画像をインタラクティブな3D回転球体に投影。MapToGlobeの無料代替ツールとして活用可能。',
        keywords: 'maptoglobe代替, 地図から地球儀, 2D地図を3D球体に, 架空地図地球儀化, 球体マップジェネレーター, 画像から3D地球儀',
        h1: 'Map to Globe: 2D地図から3D回転球体へ',
        sub: 'ファンタジー世界の地図やパノラマ写真を、ブラウザ上で瞬時に3D地球儀として立体化・回転表示。',
        faq: [
          { q: 'MapToGlobeの代替として使えますか？', a: 'はい！サービスの終了したMapToGlobeの完全な代替として、ローカルWebGLで高速に球体マッピングします。' },
          { q: '創作世界観やTRPGマップにも使えますか？', a: '最適です。大陸の極地での歪みや東西の繋がりを立体的に確認できます。' }
        ]
      },
      pt: {
        title: 'Map to Globe — Conversor Grátis de Mapa 2D para Globo 3D',
        description: 'Transforme mapas-múndi 2D, mapas de fantasia e imagens equirretangulares em um globo 3D interativo. Alternativa gratuita ao MapToGlobe, sem upload e com PNG transparente.',
        keywords: 'map to globe, maptoglobe alternativa, mapa para globo 3d, transformar mapa em globo, gerador de globo 3d online, imagem para esfera 3d, mapa de fantasia globo',
        h1: 'Map to Globe: Transforme Mapas 2D em Globo 3D Giratório',
        sub: 'Envolva mapas-múndi, continentes de RPG e fotos 360° em uma esfera 3D interativa no navegador — grátis, sem upload e sem marca d’água.',
        faq: [
          { q: 'Esta ferramenta é uma alternativa gratuita ao MapToGlobe?', a: 'Sim. A projeção esférica roda 100% localmente no navegador em WebGL, sem fila de servidor, sem cadastro e sem marca d’água.' },
          { q: 'Qual formato de imagem funciona melhor para criar um globo 3D?', a: 'Qualquer JPG, PNG ou WebP funciona, mas uma imagem equirretangular na proporção 2:1 (como 4096×2048) produz polos mais limpos e emenda contínua.' },
          { q: 'Posso exportar o globo 3D como imagem?', a: 'Sim. A ferramenta permite exportar uma captura em PNG com fundo transparente diretamente do navegador, além de ajustar rotação, iluminação e grade de coordenadas.' }
        ]
      }
    }
  },
  {
    id: 'cubemap',
    slug: 'cubemap-generator',
    translations: {
      en: {
        title: 'Cubemap Generator — Free 6-Sided Skybox Slicer Online',
        description: 'Convert 2:1 equirectangular 360 panoramas into 6 rectilinear cube faces (+X, -X, +Y, -Y, +Z, -Z). Free cubemaps download and one-click ZIP packaging for Unity and Unreal.',
        keywords: 'cubemap generator, panorama to cubemap, cubemaps free, free cubemaps, free cube map, equirectangular to cubemap, unity skybox slicer',
        h1: 'Cubemap Generator: Slice 360° Panoramas to 6 Cube Faces',
        sub: 'Slice 2:1 spherical panoramas into 6 rectilinear cube faces for Unity, Unreal Engine, and Three.js with instant ZIP export.',
        faq: [
          { q: 'Can I download free cubemaps without uploading?', a: 'Yes! Click any of our free skybox presets (Cosmic Nebula, Cyberpunk Metropolis, Tropical Sunset) to download the ready-sliced 6-face ZIP pack.' },
          { q: 'How are the cube faces named?', a: 'The ZIP archive contains posx.png, negx.png, posy.png, negy.png, posz.png, and negz.png matching standard Unity Skybox / 6-sided shader slots.' }
        ]
      },
      zh: {
        title: '立方体贴图生成器(Cubemap Generator) — 免费360全景切图为6面天空盒',
        description: '将2:1全景图在浏览器本地转换为6张PNG立方体贴图，支持256、512或1024像素分辨率和ZIP下载。含示例与Unity天空盒设置说明。',
        keywords: 'cubemap generator, 全景转cubemap, 免费cubemap下载, 立方体贴图生成器, 全景切图为6面, unity天空盒贴图切片, unreal cubemap',
        h1: '立方体贴图生成器：将360°全景切为6面天空盒',
        sub: '在浏览器本地将2:1全景图转换为6张PNG，按256、512或1024像素导出ZIP；切图无需上传、登录或AI积分。',
        faq: [
          { q: '无需上传可以直接下载免费立方体贴图包吗？', a: '可以。打开工具并选择示例，即可对照原图与6面预览并下载ZIP，无需上传自己的照片。' },
          { q: '支持导入Unity和虚幻引擎吗？', a: 'PNG可按坐标轴分配给Unity的6 Sided天空盒。ZIP不是Unreal的TextureCube资产；HDRI Backdrop应使用受支持的原始.hdr文件，PNG不保留HDR照明数值。' }
        ]
      },
      es: {
        title: 'Generador de Cubemaps — Divide Panoramas 360 en 6 Caras',
        description: 'Convierte panoramas 2:1 en seis PNG de 256, 512 o 1024 píxeles por cara. Conversión local gratuita, ejemplos, descarga ZIP y guía de skybox para Unity.',
        keywords: 'generador de cubemaps, panorama a cubemap, cubemaps gratis, equirrectangular a mapa cubico, skybox unity 6 caras',
        h1: 'Generador de Cubemaps: Panorama 360 a 6 Caras',
        sub: 'Convierte un panorama 2:1 en seis PNG de 256, 512 o 1024 píxeles por cara. Descarga el ZIP sin subir archivos ni iniciar sesión.',
        faq: [
          { q: '¿Puedo descargar cubemaps gratis?', a: 'Sí. Abre la herramienta y elige un ejemplo para comparar el panorama con las seis caras y descargar el ZIP sin subir fotos.' },
          { q: '¿Qué motores son compatibles?', a: 'Asigna los PNG por eje en el skybox 6 Sided de Unity. El ZIP no es un recurso TextureCube de Unreal; HDRI Backdrop requiere un archivo .hdr compatible. Los PNG no conservan los valores de iluminación HDR.' }
        ]
      },
      de: {
        title: 'Cubemap Generator — 360° Panoramen in 6 Würfelflächen Aufteilen',
        description: 'Wandle 2:1-Panoramen lokal in sechs PNGs mit 256, 512 oder 1024 Pixeln pro Fläche um. Kostenlos mit Beispielen, ZIP-Download und Unity-Anleitung.',
        keywords: 'cubemap generator, panorama zu cubemap, kostenlose cubemaps, equirektangulaer zu cubemap, unity skybox slicer',
        h1: 'Cubemap Generator: 360° Panorama zu 6 Würfelflächen',
        sub: 'Wandle ein vollständiges 2:1-Panorama lokal in sechs PNGs mit 256, 512 oder 1024 Pixeln pro Fläche um. ZIP-Download ohne Upload oder Anmeldung.',
        faq: [
          { q: 'Gibt es kostenlose Cubemaps zum Download?', a: 'Ja. Öffnen Sie das Werkzeug und wählen Sie ein Beispiel. Vergleichen Sie das Panorama mit den sechs Flächen und laden Sie das ZIP ohne eigene Fotos herunter.' },
          { q: 'Wie lauten die Dateinamen?', a: 'Die Dateien heißen posx.png, negx.png, posy.png, negy.png, posz.png und negz.png. Ordnen Sie sie nach Achsen zu. Das ZIP ist kein Unreal-TextureCube; HDRI Backdrop benötigt eine unterstützte .hdr-Datei. PNGs erhalten keine HDR-Lichtwerte.' }
        ]
      },
      ja: {
        title: 'キューブマップ生成器 — 360度パノラマを6面スカイボックスに分割',
        description: '2:1パノラマをブラウザ内で6枚のPNGに変換。各面256・512・1024ピクセル、無料サンプル、ZIP出力、Unity設定ガイドに対応。',
        keywords: 'キューブマップ生成器, パノラマからキューブマップ, 無料キューブマップ, スカイボックス分割, unityキューブマップ作成, unrealスカイボックス',
        h1: 'キューブマップ生成器：360°パノラマを6面に分割',
        sub: '完全な2:1パノラマを各面256・512・1024ピクセルの6枚のPNGに変換します。アップロードやログインなしでZIPを保存できます。',
        faq: [
          { q: '画像をアップロードせずに無料キューブマップを入手できますか？', a: 'はい。ツールを開いてサンプルを選ぶと、元のパノラマと6面を比較し、写真をアップロードせずにZIPを保存できます。' },
          { q: 'UnityやThree.jsに対応していますか？', a: 'PNGを軸に合わせてUnityの6 Sidedスカイボックスに割り当てます。ZIPはUnrealのTextureCubeではありません。HDRI Backdropには対応する元の.hdrを使用してください。PNGはHDR照明値を保持しません。' }
        ]
      }
    }
  },
  {
    id: 'photo360',
    slug: 'photo-to-360-converter',
    translations: {
      en: {
        title: 'Photo to 360 Converter AI — Convert 2D Images to 360 Panoramas',
        description: 'Transform normal 2D photos and wide architectural renders into spherical 360 equirectangular panoramas using reference-image AI generation.',
        keywords: 'convert image to 360, 360 image converter, how to make photo 360 degree, photo to 360 converter, 2d to 360 panorama, image to 360',
        h1: 'Photo to 360 Converter AI',
        sub: 'Convert ordinary 2D photos and wide landscape shots into immersive 360° panoramas with seam healing.',
        faq: [
          { q: 'How does photo to 360 conversion work?', a: 'Reference photos guide server-side AI generation of a new 2:1 panorama. Generated details may differ from the original scene.' },
          { q: 'Is this converter free?', a: 'AI generation requires credits; trial credits depend on availability. The local panorama viewer is free.' }
        ]
      },
      zh: {
        title: '照片转360全景图AI — 普通2D图片一键转换为360度全景',
        description: '将参考照片发送至AI服务，生成新的2:1等距柱状360度全景图。生成需要积分，细节可能与真实场景不同；可选边缘融合用于减轻接缝。',
        keywords: '图片转360全景, 普通照片做成全景图, 2D转360全景AI, 照片转全景图在线, 平面图片转球形全景, 免费图片转全景',
        h1: '照片转 360° 全景图 AI 工具',
        sub: '将普通的2D宽幅照片、建筑效果图转化为可在VR与全景播放器中环顾漫游的360度球形全景。',
        faq: [
          { q: '普通照片怎么转成360全景？', a: '参考照片会发送至AI生成服务，用于生成新的2:1全景图。AI补充的细节不一定与真实场景一致，生成需要积分。' },
          { q: '转换后的全景图可以在手机上查看吗？', a: '可以！直接在内置的360全景查看器中拖拽转动，或下载后发送至支持全景浏览的应用中。' }
        ]
      },
      es: {
        title: 'Conversor de Foto a 360 IA — Convierte Fotos 2D a Panoramas 360°',
        description: 'Envía fotos de referencia al servicio de IA para generar un panorama 2:1 nuevo. Requiere créditos; los detalles pueden variar. La fusión de bordes es opcional.',
        keywords: 'convertir imagen a 360, foto a 360 grados, conversor imagen 360, como hacer foto 360, 2d a panorama 360',
        h1: 'Conversor de Foto a Panorama 360° con IA',
        sub: 'Convierte fotos 2D estándar en experiencias inmersivas 360° listas para visores VR y redes sociales.',
        faq: [
          { q: '¿Cómo funciona la conversión de 2D a 360?', a: 'Las fotos de referencia se envían al servicio de IA para generar un panorama 2:1 nuevo. Los detalles generados pueden diferir de la escena real.' },
          { q: '¿Es gratuito?', a: 'La generación con IA requiere créditos y envía las referencias al servicio. El visor local es gratuito.' }
        ]
      },
      de: {
        title: 'Foto zu 360 Grad Konverter KI — 2D Bilder in 360° Panoramen',
        description: 'Erzeuge mit Referenzfotos über den KI-Dienst ein neues 2:1-Panorama. Die Generierung benötigt Guthaben; Details können abweichen. Kantenüberblendung ist optional.',
        keywords: 'bild in 360 umwandeln, foto zu 360 grad, 2d bild in panorama, 360 grad bild konverter kostenlos',
        h1: 'Foto zu 360° Panorama Konverter KI',
        sub: 'Nutze Referenzfotos für ein neues 360°-Panorama, das sich drehen und erkunden lässt. KI-generierte Details können von der realen Szene abweichen.',
        faq: [
          { q: 'Wie funktioniert die Konvertierung?', a: 'Referenzfotos werden an den KI-Dienst gesendet, der ein neues 2:1-Panorama erzeugt. Generierte Details können von der realen Szene abweichen.' },
          { q: 'Bleiben meine Fotos privat?', a: 'Für die KI-Generierung werden Referenzbilder an den Dienst gesendet. Nur der lokale Panorama-Viewer arbeitet ohne Upload.' }
        ]
      },
      ja: {
        title: '写真360度変換AI — 通常の2D写真を360°パノラマ画像に変換',
        description: '参照写真をAIサービスに送信し、新しい2:1正距円筒360度パノラマを生成します。AI生成にはクレジットが必要です。',
        keywords: '画像360変換, 写真を360度写真にする方法, 2Dから360度パノラマ, 写真360度変換オンライン, 無料360変換',
        h1: '写真から 360° パノラマ変換 AI',
        sub: '参照写真をAIサービスに送信して、新しい360度パノラマを生成します。生成された細部は実際の場面と異なる場合があります。',
        faq: [
          { q: '普通の写真を360度化できますか？', a: 'はい。参照写真をAIサービスに送信し、新しい2:1パノラマを生成します。生成された細部は実際の場面と異なる場合があります。' },
          { q: '無料で使用できますか？', a: 'AI生成にはクレジットが必要で、無料体験は利用状況によります。ローカル表示ツールは無料です。' }
        ]
      }
    }
  },
  {
    id: 'video',
    slug: '360-photo-to-video',
    translations: {
      en: {
        title: '360 Photo to Video Generator — Turn Panoramas to Videos',
        description: 'Convert any 360° equirectangular photo into a smooth rotating MP4 video. Perfect for TikTok, Instagram Reels, YouTube Shorts, and 360 product showcases.',
        keywords: '360 photo to video, turn panorama into video, 360 video maker, panoramic video rotation, tiktok 360 video',
        h1: '360° Photo to Video Generator',
        sub: 'Turn any 2:1 equirectangular panorama into a smooth rotating video clip locally in your browser.',
        faq: [
          { q: 'Does it upload my panorama?', a: 'No. Frames are rendered and recorded locally in your browser.' },
          { q: 'Which aspect ratios are supported?', a: 'Choose 16:9 landscape, 9:16 vertical for TikTok/Reels/Shorts, or 1:1 square.' }
        ]
      },
      zh: {
        title: '360全景转视频生成器 — 全景图一键转旋转短视频',
        description: '在浏览器本地将任意 2:1 等距柱状 360° 全景图导出为平滑旋转的 MP4/WebM 视频，支持 16:9、9:16 竖屏和 1:1 方形比例，免上传。',
        keywords: '360全景转视频, 全景图生成视频, 360度旋转视频制作, 抖音全景短视频, 全景视频生成器',
        h1: '360° 全景图转视频生成器',
        sub: '在浏览器本地把 2:1 全景图转换为平滑旋转视频，适配 TikTok、Reels、YouTube Shorts 与商品展示。',
        faq: [
          { q: '需要把全景照片上传到服务器吗？', a: '不需要。视频渲染和录制全部在浏览器本地完成，原图不会离开你的设备。' },
          { q: '支持哪些视频比例和格式？', a: '支持 16:9 横屏、9:16 竖屏和 1:1 方形，导出为 MP4 或 WebM（取决于浏览器编码支持）。' }
        ]
      },
      es: {
        title: 'Convertir Foto 360 a Vídeo — Generador de Vídeo Panorámico',
        description: 'Convierte cualquier panorama equirrectangular 2:1 en un vídeo rotatorio fluido MP4 o WebM en tu navegador. Ideal para TikTok, Reels y YouTube Shorts, sin subir archivos.',
        keywords: 'foto 360 a video, convertir panorama en video, creador video 360, video rotatorio 360, tiktok foto 360',
        h1: 'Generador de Foto 360° a Vídeo',
        sub: 'Convierte cualquier panorama 2:1 en un clip rotatorio fluido directamente en el navegador, sin subir tus archivos.',
        faq: [
          { q: '¿Tengo que subir mi foto al servidor?', a: 'No. Todo el renderizado WebGL y la grabación se realizan localmente en tu navegador.' },
          { q: '¿Qué formatos y proporciones admite?', a: 'Admite 16:9 horizontal, 9:16 vertical para Reels/TikTok/Shorts y 1:1 cuadrado, exportando MP4 o WebM según el navegador.' }
        ]
      },
      de: {
        title: '360° Foto zu Video Konverter — Panorama-Video Online erstellen',
        description: 'Verwandle jedes 2:1-Panorama direkt im Browser in ein flüssiges, rotierendes MP4- oder WebM-Video für TikTok, Reels, Shorts und Produkt-Showcases — ohne Upload.',
        keywords: '360 grad foto in video umwandeln, 360 grad video erstellen, panorama zu video, produktvideo 360 grad',
        h1: '360° Foto-zu-Video Konverter',
        sub: 'Erstelle aus jedem 2:1-Panorama direkt im Browser ein flüssiges Drehvideo für Social Media und Produktpräsentationen.',
        faq: [
          { q: 'Werden meine Panoramen hochgeladen?', a: 'Nein. Rendering und Videoaufnahme laufen vollständig lokal in deinem Browser.' },
          { q: 'Welche Formate werden unterstützt?', a: '16:9 Querformat, 9:16 Hochformat für Reels/TikTok/Shorts sowie 1:1 Quadrat als MP4 oder WebM je nach Browser.' }
        ]
      },
      ja: {
        title: '360度写真を動画に変換 — パノラマ回転動画ジェネレーター',
        description: '2:1正距円筒360度パノラマをブラウザ内で滑らかな回転動画（MP4/WebM）に変換。TikTok・Reels・YouTube Shortsや商品紹介に最適でアップロード不要。',
        keywords: '360度写真 動画変換, パノラマ 動画化, 360度回転動画, ショート動画 パノラマ',
        h1: '360° パノラマ動画ジェネレーター',
        sub: '2:1パノラマ写真をブラウザ上で滑らかな回転動画に変換します。アップロードやログインは不要です。',
        faq: [
          { q: '画像はサーバーに送信されますか？', a: 'いいえ。WebGL描画と録画はすべてブラウザ内で完結します。' },
          { q: 'どの比率で書き出せますか？', a: '16:9横長、9:16縦長（TikTok/Reels/Shorts向け）、1:1正方形に対応し、ブラウザに応じてMP4またはWebMで保存できます。' }
        ]
      }
    }
  },
  {
    id: 'metadata',
    slug: '360-metadata-injector',
    translations: {
      en: {
        title: '360 Photo Metadata Injector — Facebook & Street View',
        description: 'Inject official Google PhotoSphere XMP and EXIF metadata into 360° photos directly in your browser. Fix flat panorama uploads on Facebook and Street View.',
        keywords: '360 metadata injector, photosphere xmp injector, facebook 360 photo tool, gpano xmp, 360 exif tagger',
        h1: 'Free 360° Photo Metadata Injector',
        sub: 'Embed official Google PhotoSphere XMP (GPano) and EXIF tags locally so Facebook and Street View recognize your 360° photo.',
        faq: [
          { q: 'Why does Facebook show my 360 photo as flat?', a: 'Platforms check embedded PhotoSphere XMP (GPano) metadata; if an editor stripped it, the photo uploads flat.' },
          { q: 'Does it upload my photo?', a: 'No. Binary XMP injection runs 100% locally in your browser.' }
        ]
      },
      zh: {
        title: '360全景元数据注入工具 — 修复 Facebook 与街景无法识别全景图',
        description: '在浏览器本地向 360° 全景照片写入官方 Google PhotoSphere XMP（GPano）与 EXIF 元数据，解决上传 Facebook 或 Google 街景显示为平面图的问题。',
        keywords: '360元数据注入, 全景图EXIF写入, PhotoSphere XMP工具, Facebook 360无法识别, GPano元数据',
        h1: '免费 360° 全景元数据注入器',
        sub: '纯本地为 2:1 全景图写入 Google PhotoSphere XMP（GPano）标签，修复 Facebook 与 Google 街景识别问题。',
        faq: [
          { q: '为什么我的全景图传到社交平台变成了平面图？', a: '很多修图软件或 AI 生成会丢失 GPano XMP 标签，导致平台无法识别为球面全景。' },
          { q: '处理过程会上传照片或压缩画质吗？', a: '不会。工具在浏览器本地直接写入元数据包，不上传原图。' }
        ]
      },
      es: {
        title: 'Inyector de Metadatos 360° — Facebook y Google Street View',
        description: 'Inserta metadatos oficiales Google PhotoSphere XMP (GPano) y EXIF en fotos 360° directamente en tu navegador, sin subir archivos. Corrige panoramas que aparecen planos.',
        keywords: 'inyectar metadatos 360, exif foto 360, photosphere xmp, facebook foto 360 plana, gpano xmp',
        h1: 'Inyector de Metadatos para Fotos 360°',
        sub: 'Añade etiquetas Google PhotoSphere XMP (GPano) y EXIF en el navegador para que Facebook y Street View reconozcan tu panorama.',
        faq: [
          { q: '¿Por qué Facebook muestra mi panorama 360 como una foto plana?', a: 'Porque faltan las etiquetas GPano XMP que indican que es una proyección equirrectangular.' },
          { q: '¿Se suben mis fotos a internet?', a: 'No. La inyección de metadatos se ejecuta 100% en tu navegador.' }
        ]
      },
      de: {
        title: '360° Foto Metadaten Injector — Facebook & Street View',
        description: 'Schreibe offizielle Google PhotoSphere XMP (GPano) und EXIF-Metadaten lokal im Browser in 360°-Fotos — ohne Upload. Behebt flache Panorama-Uploads.',
        keywords: '360 metadaten injector, photosphere xmp, facebook 360 foto reparieren, gpano exif tagger',
        h1: 'Kostenloser 360° Foto Metadaten-Injector',
        sub: 'Fügt Google-PhotoSphere-XMP-Tags (GPano) lokal im Browser ein, damit Facebook und Street View dein 360°-Foto erkennen.',
        faq: [
          { q: 'Warum zeigt Facebook mein 360°-Foto nur flach an?', a: 'Bildbearbeitungsprogramme oder KI-Exporte entfernen oft die GPano-XMP-Felder, sodass die Plattform das Panorama nicht erkennt.' },
          { q: 'Werden meine Fotos hochgeladen?', a: 'Nein. Die Metadaten werden vollständig lokal im Browser geschrieben.' }
        ]
      },
      ja: {
        title: '360°メタデータ注入ツール — Facebook・Googleストリートビュー対応',
        description: 'ブラウザ上で360度パノラマ写真にGoogle PhotoSphere XMP（GPano）とEXIFメタデータを書き込み。Facebook等で平面表示になる問題を解決します。',
        keywords: '360度メタデータ, PhotoSphere XMP, GPano書き込み, Facebook 360度 認識しない, EXIF 360',
        h1: '無料 360° メタデータ注入ツール',
        sub: 'アップロード不要で2:1パノラマにGoogle PhotoSphere XMP（GPano）タグを埋め込み、Facebookやストリートビューで360度表示にします。',
        faq: [
          { q: 'なぜ360度写真が普通の平面写真として表示されるのですか？', a: '編集やAI生成の過程でGPano XMPメタデータが欠落すると、プラットフォーム側が球面パノラマと判定できません。' },
          { q: '写真はサーバーに送信されますか？', a: 'いいえ。メタデータの書き込みはすべてブラウザ内でローカル処理されます。' }
        ]
      }
    }
  },
  {
    id: 'hdri',
    slug: 'ai-hdri-generator',
    translations: {
      en: {
        title: 'AI HDRI Generator — 360° HDRI for Blender & Unreal',
        description: 'Generate 360° panoramas and skyboxes with AI. Export equirectangular images as Radiance .HDR for Blender; 8-bit sources retain their original dynamic range.',
        keywords: 'ai hdri generator, blender hdri ai, unreal engine skybox, 360 environment map, radiance hdr',
        h1: 'AI HDRI Generator: Create 360° Environment Maps',
        sub: 'Generate seamless 360° panoramas with AI and export Radiance .HDR files for Blender, Unreal Engine, and Unity.',
        faq: [
          { q: 'Does exporting .HDR create true 32-bit HDR lighting?', a: 'No. AI outputs are 8-bit images; exporting as .HDR preserves their original dynamic range without reconstructing physical high dynamic range.' },
          { q: 'Is AI HDRI generation free?', a: 'AI generation uses account credits; viewing and format export in the browser are free.' }
        ]
      },
      zh: {
        title: 'AI HDRI 环境贴图生成器 — 支持 Blender 与 Unreal Engine',
        description: '用 AI 生成 360° 全景天空盒与环境贴图，并支持导出为 Blender / Unreal Engine 使用的 Radiance .HDR 文件；AI 源图为 8 位色深，导出会保留原始动态范围。',
        keywords: 'AI HDRI生成器, Blender HDRI贴图, 360环境贴图生成, Unreal天空球, Radiance HDR导出',
        h1: 'AI HDRI 环境贴图生成器',
        sub: '输入场景光影描述生成 2:1 全景环境贴图，支持导出 Radiance .HDR 用于 Blender、Unreal 与 Unity（8 位 AI 图像保留原始动态范围）。',
        faq: [
          { q: '导出的 .HDR 文件是真正的 32 位高动态范围光照吗？', a: '不是。AI 生成的图像为 8 位色深，转换为 Radiance .HDR 时保留原始动态范围，不会凭空恢复真实 32-bit 光照数据。' },
          { q: '生成需要积分吗？', a: 'AI 生成需要账户积分（失败请求自动退还），本地预览与格式导出免费。' }
        ]
      },
      es: {
        title: 'Generador HDRI con IA — Mapas de Entorno 360° para Blender y Unreal',
        description: 'Genera panoramas 360° con IA y expórtalos como Radiance .HDR para Blender, Unreal Engine y Unity. Requiere créditos; las imágenes base de 8 bits conservan su rango dinámico original.',
        keywords: 'generador hdri ia, hdri para blender, mapa entorno 360, skybox unreal engine, radiance hdr',
        h1: 'Generador de HDRI 360° con IA',
        sub: 'Crea mapas de entorno 2:1 con IA y expórtalos en Radiance .HDR para Blender, Unreal y Unity (fuentes de 8 bits mantienen su rango original).',
        faq: [
          { q: '¿El archivo .HDR tiene rango dinámico real de 32 bits?', a: 'No. Las salidas de IA son imágenes de 8 bits; exportar a .HDR conserva su rango dinámico original sin reconstruir luminancia real.' },
          { q: '¿Es gratuito generar HDRI con IA?', a: 'La generación con IA requiere créditos de cuenta; la visualización y exportación local son gratuitas.' }
        ]
      },
      de: {
        title: 'KI HDRI Generator — 360° Umgebungskarten für Blender & Unreal',
        description: 'Erzeuge 360°-Panoramen mit KI und exportiere sie als Radiance .HDR für Blender, Unreal Engine und Unity. KI-Erzeugung benötigt Guthaben; 8-Bit-Quellen behalten ihren ursprünglichen Dynamikumfang.',
        keywords: 'ki hdri generator, blender hdri erstellen, 360 umgebungskarte, unreal skybox, radiance hdr',
        h1: 'KI HDRI Generator: 360° Umgebungskarten',
        sub: 'Erzeuge nahtlose 2:1-Umgebungskarten mit KI und exportiere .HDR-Dateien für Blender, Unreal Engine und Unity.',
        faq: [
          { q: 'Bietet der .HDR-Export echten 32-Bit-HDR-Kontrastumfang?', a: 'Nein. KI-Ergebnisse sind 8-Bit-Bilder; der Export als .HDR behält ihren ursprünglichen Dynamikumfang bei.' },
          { q: 'Ist die KI-Generierung kostenlos?', a: 'Für die KI-Generierung wird Kontoguthaben benötigt; lokale Vorschau und Format-Export sind kostenlos.' }
        ]
      },
      ja: {
        title: 'AI HDRIジェネレーター — Blender・Unreal向け360°環境マップ作成',
        description: 'AIで360度パノラマを生成し、Blender・Unreal Engine・Unity向けのRadiance .HDR形式で書き出し。生成にはクレジットが必要で、8ビット出力は元のダイナミックレンジを保持します。',
        keywords: 'AI HDRI生成, Blender 環境マップ, 360度スカイボックス, Unreal HDRI, Radiance HDR',
        h1: 'AI HDRIジェネレーター：360°環境マップ',
        sub: 'AIでシームレスな2:1パノラマを生成し、Blender・Unreal Engine・Unity向けにRadiance .HDRを書き出せます。',
        faq: [
          { q: '書き出した.HDRは本物の32ビットHDRライティングになりますか？', a: 'いいえ。AI生成画像は8ビットであり、.HDR書き出し時も元のダイナミックレンジをそのまま保持します。' },
          { q: 'AIによるHDRI生成は無料ですか？', a: 'AI生成にはクレジットが必要ですが、ブラウザ上でのプレビューと形式書き出しは無料です。' }
        ]
      }
    }
  },
  {
    id: 'hdri-viewer',
    slug: 'hdri-viewer',
    translations: {
      en: {
        title: 'HDRI Viewer Online — Free .HDR Viewer & Cubemap Export',
        description: 'Open and inspect 32-bit Radiance .HDR environment maps online. Exposure controls, Little Planet preview, and 6-face cubemap export in your browser.',
        keywords: 'hdri viewer, open hdr online, hdr panorama viewer, radiance hdr viewer, ibl environment map viewer',
        h1: 'HDRI Viewer Online — Free .HDR Viewer',
        sub: 'Open Radiance .hdr environment maps locally with -10 to +6 EV exposure, ACES tone mapping, and 6-face PNG cubemap export.',
        faq: [
          { q: 'Does HDRI Viewer upload my .hdr file?', a: 'No. Radiance .hdr decoding and WebGL rendering happen locally in your browser.' },
          { q: 'Is OpenEXR (.exr) supported?', a: 'Not currently. This viewer decodes Radiance .hdr as well as PNG, JPG, and WebP equirectangular images.' }
        ]
      },
      zh: {
        title: '在线 HDRI 查看器 — 免费 Radiance .HDR 预览与曝光调节',
        description: '在浏览器本地打开并检查 32 位 Radiance .HDR 环境贴图。支持 -10 至 +6 EV 曝光调节、ACES 色调映射与 6 面立方体贴图导出，免上传免费。',
        keywords: '在线HDRI查看器, HDR文件预览, Radiance HDR查看器, Blender环境贴图预览, HDR转立方体贴图',
        h1: '免费在线 HDRI 查看器（.HDR 预览）',
        sub: '免上传本地解码 Radiance .hdr 环境贴图，支持 -10 至 +6 EV 曝光调节、小行星视图及 6 面 PNG 立方体导出。',
        faq: [
          { q: '打开 .HDR 文件会上传到服务器吗？', a: '不会。所有 Radiance .hdr 解码、曝光色调映射与 WebGL 渲染均在你的浏览器本地完成。' },
          { q: '支持 OpenEXR (.exr) 格式吗？', a: '当前仅支持 Radiance .hdr 以及常规 PNG/JPG/WebP 等距柱状全景图，暂不支持 .exr 解码。' }
        ]
      },
      es: {
        title: 'Visor HDRI Online — Abrir .HDR Gratis y Exportar Cubemap',
        description: 'Abre e inspecciona mapas de entorno Radiance .HDR de 32 bits en tu navegador. Control de exposición, mapeo tonal ACES y exportación de cubemap sin subir archivos.',
        keywords: 'visor hdri online, abrir archivo hdr, visor radiance hdr, mapa entorno 360, hdr a cubemap',
        h1: 'Visor HDRI Online Gratis (.HDR)',
        sub: 'Inspecciona archivos Radiance .hdr localmente con exposición de -10 a +6 EV, mapeo tonal ACES y exportación a PNG o cubemap de 6 caras.',
        faq: [
          { q: '¿Se sube mi archivo .hdr al servidor?', a: 'No. La decodificación Radiance .hdr y el render WebGL se ejecutan localmente en tu navegador.' },
          { q: '¿Es compatible con archivos OpenEXR (.exr)?', a: 'No por ahora. Admite Radiance .hdr además de panoramas equirrectangulares PNG, JPG y WebP.' }
        ]
      },
      de: {
        title: 'HDRI Viewer Online — Kostenloser .HDR-Viewer & Cubemap-Export',
        description: 'Öffne und prüfe 32-Bit-Radiance-.HDR-Umgebungskarten lokal im Browser. Belichtungsregler (-10 bis +6 EV), ACES-Tonemapping und 6-Seiten-Cubemap-Export.',
        keywords: 'hdri viewer online, hdr datei öffnen, radiance hdr viewer, umgebungskarte vorschau, hdr zu cubemap',
        h1: 'Kostenloser HDRI Viewer Online (.HDR)',
        sub: 'Dekodiere Radiance-.hdr-Dateien lokal mit Belichtungssteuerung (-10 bis +6 EV), ACES-Tonemapping und PNG/Cubemap-Export.',
        faq: [
          { q: 'Wird meine .hdr-Datei hochgeladen?', a: 'Nein. Radiance-.hdr-Dekodierung und WebGL-Darstellung laufen vollständig lokal in deinem Browser.' },
          { q: 'Wird OpenEXR (.exr) unterstützt?', a: 'Derzeit nicht. Unterstützt werden Radiance .hdr sowie reguläre PNG-, JPG- und WebP-Panoramen.' }
        ]
      },
      ja: {
        title: 'HDRIビューアー オンライン — 無料.HDRプレビュー・露出調整',
        description: '32ビットRadiance .HDR環境マップをブラウザ上で無料プレビュー。-10〜+6 EVの露出調整、ACESトーンマッピング、6面キューブマップ書き出しに対応（アップロード不要）。',
        keywords: 'HDRIビューアー, HDR オンライン 表示, Radiance HDR ビューアー, 環境マップ 確認, HDR キューブマップ',
        h1: '無料HDRIビューアー（オンライン.HDR確認）',
        sub: 'Radiance .hdrファイルをアップロードせずローカル表示。-10〜+6 EVの露出調整やPNG・6面キューブマップ書き出しに対応。',
        faq: [
          { q: '.HDRファイルはサーバーにアップロードされますか？', a: 'いいえ。Radiance .hdrのデコードとWebGL描画はすべてブラウザ内でローカル処理されます。' },
          { q: 'OpenEXR（.exr）ファイルは開けますか？', a: '現在はRadiance .hdrとPNG・JPG・WebPの2:1パノラマに対応しており、.exrは非対応です。' }
        ]
      }
    }
  },
  {
    id: 'hdri-to-cubemap',
    slug: 'hdri-to-cubemap',
    translations: {
      en: {
        title: 'HDRI to Cubemap Converter — Convert .HDR to 6 PNG Faces',
        description: 'Decode a Radiance .hdr panorama, adjust exposure, and export six tone-mapped PNG cube faces as a ZIP. Free, local processing. OpenEXR is not supported.',
        keywords: 'hdri to cubemap, convert hdri to cubemap, hdri to 6 cube faces, radiance hdr cubemap slicer',
        h1: 'HDRI to Cubemap Converter (.HDR to 6 Faces)',
        sub: 'Decode Radiance .hdr locally, tune exposure, and export six 8-bit tone-mapped PNG cube faces in one ZIP.',
        faq: [
          { q: 'Are the exported cube faces 32-bit HDR?', a: 'No. The tool outputs six tone-mapped 8-bit PNG skybox faces (512, 1024, or 2048 px).' },
          { q: 'Does it support OpenEXR (.exr)?', a: 'No. OpenEXR is not supported; use Radiance .hdr or standard 2:1 panoramas.' }
        ]
      },
      zh: {
        title: 'HDRI 转 Cubemap 转换器 — 免费 .HDR 切 6 面 PNG 立方体贴图',
        description: '在浏览器本地解码 Radiance .hdr 全景图，调节曝光后一键导出 6 张色调映射 8 位 PNG 立方体面 ZIP。免费免上传，暂不支持 OpenEXR。',
        keywords: 'HDRI转Cubemap, HDR转立方体贴图, HDR切6面天空盒, Unity HDRI天空盒, Three.js Cubemap',
        h1: 'HDRI 转 Cubemap 立方体贴图转换器',
        sub: '本地解码 Radiance .hdr 并调节曝光，一键切出 6 张 8 位 PNG 天空盒面（ZIP 打包，不支持 OpenEXR）。',
        faq: [
          { q: '导出的 6 张立方体面是 32 位 HDR 吗？', a: '不是。导出结果为经过曝光与色调映射的 8-bit PNG 天空盒图片（可选 512、1024 或 2048 像素）。' },
          { q: '支持 OpenEXR (.exr) 转换吗？', a: '暂不支持 OpenEXR，仅支持 Radiance .hdr 及常规 2:1 全景图。' }
        ]
      },
      es: {
        title: 'Convertidor HDRI a Cubemap — .HDR a 6 Caras PNG Gratis',
        description: 'Decodifica un panorama Radiance .hdr, ajusta la exposición y exporta seis caras de cubemap PNG de 8 bits en ZIP. Gratis y local; OpenEXR no es compatible.',
        keywords: 'hdri a cubemap, convertir hdri a cubemap, hdr a 6 caras png, skybox unity, cubemap threejs',
        h1: 'Convertidor de HDRI a Cubemap (6 Caras PNG)',
        sub: 'Decodifica Radiance .hdr localmente, ajusta la exposición y descarga 6 caras PNG de 8 bits en un ZIP.',
        faq: [
          { q: '¿Las 6 caras exportadas son HDR de 32 bits?', a: 'No. Son imágenes PNG de 8 bits con mapeo tonal (512, 1024 o 2048 px) listas para skybox.' },
          { q: '¿Admite archivos OpenEXR (.exr)?', a: 'No. OpenEXR no es compatible; usa Radiance .hdr o panoramas 2:1 estándar.' }
        ]
      },
      de: {
        title: 'HDRI zu Cubemap Konverter — .HDR in 6 PNG-Seiten umwandeln',
        description: 'Dekodiere ein Radiance-.hdr-Panorama, stelle die Belichtung ein und exportiere sechs tonemappte 8-Bit-PNG-Cubemap-Seiten als ZIP. Kostenlos und lokal; kein OpenEXR.',
        keywords: 'hdri zu cubemap, hdr in cubemap umwandeln, hdr 6 seiten png, unity skybox, threejs cubemap',
        h1: 'HDRI zu Cubemap Konverter (6 PNG-Seiten)',
        sub: 'Dekodiere Radiance-.hdr lokal, passe die Belichtung an und lade 6 tonemappte 8-Bit-PNG-Seiten als ZIP herunter.',
        faq: [
          { q: 'Sind die exportierten Cubemap-Seiten 32-Bit-HDR?', a: 'Nein. Exportiert werden sechs tonemappte 8-Bit-PNG-Bilder (512, 1024 oder 2048 px) für Skyboxes.' },
          { q: 'Wird OpenEXR (.exr) unterstützt?', a: 'Nein. OpenEXR wird nicht unterstützt; bitte nutze Radiance .hdr oder normale 2:1-Panoramen.' }
        ]
      },
      ja: {
        title: 'HDRIからキューブマップ変換 — 無料.HDR→6面PNG書き出し',
        description: 'Radiance .hdrパノラマをブラウザでデコードし、露出調整後にトーンマップ済み6面PNGキューブマップをZIP書き出し。無料・ローカル処理（OpenEXR非対応）。',
        keywords: 'HDRI キューブマップ 変換, HDR 6面 分割, Unity スカイボックス 作成, Three.js キューブマップ',
        h1: 'HDRI→キューブマップ変換ツール（6面PNG）',
        sub: 'Radiance .hdrをローカルで露出調整し、8ビットPNGの6面スカイボックスをZIPで一括書き出しできます。',
        faq: [
          { q: '書き出される6面画像は32ビットHDRですか？', a: 'いいえ。トーンマップ済みの8ビットPNG画像（512 / 1024 / 2048 px）として出力されます。' },
          { q: 'OpenEXR（.exr）の変換に対応していますか？', a: 'いいえ。OpenEXRは非対応で、Radiance .hdrおよび通常の2:1パノラマに対応しています。' }
        ]
      }
    }
  },
  {
    id: 'minecraft-panorama-maker',
    slug: 'minecraft-panorama-maker',
    translations: {
      en: {
        title: 'Minecraft Panorama Maker — Free Title Screen Pack',
        description: 'Convert any 360° panorama into a Minecraft title screen resource pack (panorama_0.png to 5.png). Free, client-side, instant ZIP export.',
        keywords: 'minecraft panorama maker, minecraft title screen panorama, panorama_0 to 5 png, minecraft resource pack',
        h1: 'Minecraft Panorama Maker — Title Screen Resource Pack',
        sub: 'Slice any 2:1 panorama into panorama_0.png through panorama_5.png with pack.mcmeta in one ready-to-use ZIP.',
        faq: [
          { q: 'What files are inside the downloaded ZIP?', a: 'Six oriented cube face PNGs (panorama_0.png to panorama_5.png) plus pack.mcmeta ready for .minecraft/resourcepacks/.' },
          { q: 'Does it work with Minecraft 1.21?', a: 'Yes. Drop the ZIP into your resourcepacks folder and enable it in Options -> Resource Packs.' }
        ]
      },
      zh: {
        title: 'Minecraft 全景背景制作器 — 免费标题画面资源包生成',
        description: '将任意 360° 全景图一键转换为 Minecraft 标题画面资源包（panorama_0.png 至 panorama_5.png + pack.mcmeta）。免费本地处理，即时导出 ZIP。',
        keywords: 'Minecraft全景制作, 我的世界标题背景, panorama_0到5, Minecraft资源包生成器, Minecraft 1.21全景',
        h1: 'Minecraft 全景制作器（标题画面资源包）',
        sub: '一键将 2:1 全景图切分为 panorama_0.png 至 panorama_5.png 并打包 pack.mcmeta，放进 resourcepacks 即用。',
        faq: [
          { q: '下载的 ZIP 资源包里包含哪些文件？', a: '包含按游戏方向排好的 panorama_0.png 到 panorama_5.png 六张图，以及自动生成的 pack.mcmeta。' },
          { q: '怎么安装到 Minecraft Java 版？', a: '直接把 ZIP 放进 .minecraft/resourcepacks/ 文件夹，然后在游戏内「选项 → 资源包」启用即可。' }
        ]
      },
      es: {
        title: 'Creador de Panoramas para Minecraft — Pack de Menú Gratis',
        description: 'Convierte cualquier panorama 360° en un paquete de recursos para la pantalla de título de Minecraft (panorama_0.png a 5.png + pack.mcmeta). Gratis y local en ZIP.',
        keywords: 'creador panorama minecraft, fondo menu minecraft, panorama_0 a 5 png, resource pack minecraft 1.21',
        h1: 'Creador de Panoramas para Minecraft',
        sub: 'Corta cualquier panorama 2:1 en panorama_0.png a panorama_5.png con pack.mcmeta en un ZIP listo para instalar.',
        faq: [
          { q: '¿Qué archivos incluye el ZIP descargado?', a: 'Las seis caras orientadas (panorama_0.png a panorama_5.png) más pack.mcmeta listo para .minecraft/resourcepacks/.' },
          { q: '¿Funciona en Minecraft 1.21?', a: 'Sí. Coloca el ZIP en tu carpeta resourcepacks y actívalo en Opciones → Paquetes de recursos.' }
        ]
      },
      de: {
        title: 'Minecraft Panorama Maker — Kostenloses Titelbild-Pack',
        description: 'Wandle jedes 360°-Panorama in ein Minecraft-Titelbildschirm-Ressourcenpaket um (panorama_0.png bis 5.png + pack.mcmeta). Kostenlos, lokal und sofort als ZIP.',
        keywords: 'minecraft panorama maker, minecraft hintergrund erstellen, panorama_0 bis 5 png, minecraft resource pack 1.21',
        h1: 'Minecraft Panorama Maker (Titelbildschirm-Pack)',
        sub: 'Schneide jedes 2:1-Panorama in panorama_0.png bis panorama_5.png inklusive pack.mcmeta als fertiges ZIP.',
        faq: [
          { q: 'Welche Dateien enthält das heruntergeladene ZIP?', a: 'Alle sechs korrekt ausgerichteten PNG-Seiten (panorama_0.png bis panorama_5.png) plus pack.mcmeta für .minecraft/resourcepacks/.' },
          { q: 'Funktioniert das Paket mit Minecraft 1.21?', a: 'Ja. Einfach die ZIP-Datei in den Ordner resourcepacks kopieren und unter Optionen → Ressourcenpakete aktivieren.' }
        ]
      },
      ja: {
        title: 'Minecraftパノラマ作成ツール — 無料タイトル背景パック生成',
        description: '360°パノラマ画像をMinecraftタイトル画面用リソースパック（panorama_0.png〜5.png＋pack.mcmeta）に自動変換。無料・ローカル処理でZIPを即出力。',
        keywords: 'Minecraft パノラマ 作成, マイクラ タイトル背景, panorama_0 5 png, マインクラフト リソースパック 1.21',
        h1: 'Minecraftパノラマメーカー（タイトル背景作成）',
        sub: '2:1パノラマをpanorama_0.png〜panorama_5.pngへ自動分割し、pack.mcmeta付きリソースパックZIPを作成します。',
        faq: [
          { q: 'ダウンロードされるZIPには何が入っていますか？', a: '正しい向きに分割されたpanorama_0.png〜panorama_5.pngの6枚と、そのまま使えるpack.mcmetaが同梱されます。' },
          { q: 'Minecraft 1.21でも使えますか？', a: 'はい。ZIPを.minecraft/resourcepacks/に入れて、ゲーム内の「設定 → リソースパック」から有効化してください。' }
        ]
      }
    }
  }
];

function generateAlternateLinks(page) {
  const pageSlug = typeof page === 'string' ? page : page.slug;
  const pageLangs = typeof page === 'string' ? LANGUAGES : getPageLanguages(page);
  const links = [];
  for (const lang of pageLangs) {
    const pathPrefix = lang.code === 'en' ? '' : `/${lang.code}`;
    const fullSlug = pageSlug ? `${pageSlug}/` : '';
    const href = `${DOMAIN}${pathPrefix}/${fullSlug}`;
    links.push(`    <link rel="alternate" hreflang="${lang.code}" href="${href}" />`);
  }
  // x-default points to English
  const defaultHref = `${DOMAIN}/${pageSlug ? `${pageSlug}/` : ''}`;
  links.push(`    <link rel="alternate" hreflang="x-default" href="${defaultHref}" />`);
  return links.join('\n');
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

// Every public tool gets one crawlable link from every landing page, so Google and
// non-JS crawlers can reach pages that the React navigation only renders at runtime.
const SITE_LINKS = [
  { href: '/', label: 'AI 360° Panorama Generator' },
  { href: '/360-panorama-viewer/', label: '360° Panorama Viewer' },
  { href: '/cubemap-generator/', label: 'Cubemap Generator' },
  { href: '/cubemap-to-equirectangular/', label: 'Cubemap to Equirectangular' },
  { href: '/photo-to-360-converter/', label: 'Photo to 360 Converter' },
  { href: '/photo-to-globe/', label: 'Map to Globe' },
  { href: '/fantasy-map-to-globe/', label: 'Fantasy Map to Globe' },
  { href: '/skybox-generator/', label: 'AI Skybox Generator' },
  { href: '/ai-hdri-generator/', label: 'AI HDRI Generator' },
  { href: '/hdri-viewer/', label: 'HDRI Viewer' },
  { href: '/hdri-to-cubemap/', label: 'HDRI to Cubemap' },
  { href: '/360-metadata-injector/', label: '360° Metadata Injector' },
  { href: '/360-image-maker/', label: '360 Image Maker' },
  { href: '/360-photo-to-video/', label: '360 Photo to Video' },
  { href: '/360-product-video-generator/', label: 'Panorama Showcase Video' },
  { href: '/minecraft-panorama-maker/', label: 'Minecraft Panorama Maker' },
  { href: '/text-to-panorama-ai/', label: 'Text to Panorama AI' },
];

const SITE_LINK_GROUPS = [
  { title: 'All 360° panorama tools', links: SITE_LINKS },
  {
    title: 'Plans and guides',
    links: [
      { href: '/pricing/', label: 'Pricing and credits' },
      { href: '/skybox-ai-alternative/', label: 'Skybox AI alternative' },
      { href: '/showcase/', label: 'Panorama showcase' },
      { href: '/blog/', label: 'Guides and fixes' },
      { href: '/developers/', label: 'Embed and API' },
      { href: '/about/', label: 'About and open source' },
    ],
  },
];

function buildEnglishSiteLinks() {
  const groups = SITE_LINK_GROUPS.map(group => `<h2>${group.title}</h2>
          <ul>
${group.links.map(link => `            <li><a href="${link.href}">${link.label}</a></li>`).join('\n')}
          </ul>`).join('\n          ');
  return `<!-- site-links:start -->
        <nav class="site-links" aria-label="All pages">
          ${groups}
        </nav>
        <!-- site-links:end -->`;
}

function injectEnglishSiteLinks(html) {
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const stripped = html.replace(/\r?\n[ \t]*<!-- site-links:start -->[\s\S]*?<!-- site-links:end -->/g, '');
  if (!stripped.includes('</main>')) return stripped;
  const block = `      ${buildEnglishSiteLinks()}`.replace(/\n/g, eol);
  return stripped.replace(/(\r?\n)([ \t]*)<\/main>/, `$1${block}$1$2</main>`);
}

function buildHtmlPage(page, langObj) {
  const lang = langObj.code;
  const hasUiLocale = langObj.hasUiLocale !== false;
  const homePageExists = Object.hasOwn(PAGES[0].translations, lang);
  const homeHref = homePageExists ? `/${lang}/` : '/';
  const pageLangs = getPageLanguages(page);
  const t = page.translations[lang];
  const ui = LABELS[lang];
  const toolPath = `/${page.slug ? `${page.slug}/` : ''}`;
  const ctaHref = hasUiLocale ? `${toolPath}?lang=${lang}` : toolPath;
  const ctaAttrs = hasUiLocale ? ` hreflang="${lang}" rel="nofollow"` : ' hreflang="en"';
  const canonicalUrl = `${DOMAIN}/${lang}${toolPath}`;
  const usesCredits = page.id === 'home' || page.id === 'photo360' || page.id === 'hdri';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        '@id': `${canonicalUrl}#software`,
        name: t.title,
        description: t.description,
        applicationCategory: 'MultimediaApplication',
        operatingSystem: 'Web Browser',
        url: canonicalUrl,
        inLanguage: lang,
        ...(usesCredits ? {} : { offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } }),
      },
      {
        '@type': 'FAQPage',
        '@id': `${canonicalUrl}#faq`,
        inLanguage: lang,
        mainEntity: t.faq.map(item => ({
          '@type': 'Question', name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
    ],
  };
  // ponytail: keep indexable guides static; the query selects the tool's interface language.
  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="stylesheet" href="/blog/blog.css" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(t.title)}</title>
    <meta name="title" content="${escapeHtml(t.title)}" />
    <meta name="description" content="${escapeHtml(t.description)}" />
    <meta name="keywords" content="${escapeHtml(t.keywords)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${canonicalUrl}" />
    <meta name="theme-color" content="#040c1a" />
${generateAlternateLinks(page)}
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="${langObj.locale}" />
    <meta property="og:site_name" content="360 Panorama Viewer" />
    <meta property="og:url" content="${canonicalUrl}" />
    <meta property="og:title" content="${escapeHtml(t.title)}" />
    <meta property="og:description" content="${escapeHtml(t.description)}" />
    <meta property="og:image" content="${DOMAIN}/og-preview.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:url" content="${canonicalUrl}" />
    <meta name="twitter:title" content="${escapeHtml(t.title)}" />
    <meta name="twitter:description" content="${escapeHtml(t.description)}" />
    <meta name="twitter:image" content="${DOMAIN}/og-preview.png" />
    <script type="application/ld+json">${JSON.stringify(schema).replace(/</g, '\\u003c')}</script>
  </head>
  <body>
    <a class="skip-link" href="#content">${ui.skip}</a>
    <header class="topbar">
      <div class="wrap">
        <a class="brand" href="${homeHref}" lang="en">360 Panorama Viewer</a>
        <nav aria-label="${ui.languages}">
          ${pageLangs.map(l => `<a href="${l.code === 'en' ? toolPath : `/${l.code}${toolPath}`}" lang="${l.code}" hreflang="${l.code}"${l.code === lang ? ' aria-current="page"' : ''}>${l.name}</a>`).join('\n          ')}
        </nav>
      </div>
    </header>
    <main class="wrap" id="content">
      <h1>${escapeHtml(t.h1)}</h1>
      <p>${escapeHtml(t.sub)}</p>
      <div class="cta">
        <p>${ui.notice}</p>
        <a class="button" href="${ctaHref}"${ctaAttrs}>${ui.open}</a>
      </div>
      ${usesCredits ? `<p class="callout">${ui.ai}</p>` : ''}
      ${(PAGE_SECTIONS[page.id]?.[lang] || []).map((section, index) => `<section aria-labelledby="section-${index}">
        <h2 id="section-${index}">${escapeHtml(section.h2)}</h2>
        ${section.p.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`).join('\n        ')}
        ${section.list ? `<ul>
          ${section.list.map(item => `<li>${escapeHtml(item)}</li>`).join('\n          ')}
        </ul>` : ''}
      </section>`).join('\n      ')}
      <section aria-labelledby="faq">
        <h2 id="faq">${ui.faq}</h2>
        ${t.faq.map(item => `<h3>${escapeHtml(item.q)}</h3><p>${escapeHtml(item.a)}</p>`).join('\n        ')}
      </section>
      <section aria-labelledby="tools">
        <h2 id="tools">${ui.tools}</h2>
        <div class="grid">
          ${PAGES.filter(p => p.id !== page.id).map(p => {
            const hasLocalizedTool = Object.hasOwn(p.translations, lang);
            const cardHref = hasLocalizedTool ? `/${lang}/${p.slug ? `${p.slug}/` : ''}` : `/${p.slug ? `${p.slug}/` : ''}`;
            const cardText = hasLocalizedTool ? p.translations[lang] : p.translations.en;
            return `<a class="card" href="${cardHref}"><strong>${escapeHtml(cardText.h1)}</strong><span>${escapeHtml(cardText.sub)}</span></a>`;
          }).join('\n          ')}
        </div>
      </section>
    </main>
    <footer class="wrap">
      <nav aria-label="${ui.allTools}">
        <a href="${homeHref}">${ui.home}</a>
        <a href="/pricing/">${ui.pricing}</a>
        <a href="/blog/">${ui.blog}</a>
        <a href="/showcase/">${ui.showcase}</a>
        <a href="/developers/">${ui.developers}</a>
        <a href="/about/">${ui.about}</a>
      </nav>
    </footer>
  </body>
</html>`.replace(/^[ \t]+$/gm, '');
}

export function generateAllI18n() {
  let generatedCount = 0;
  const updatedUrls = new Set();

  // Generate for non-English languages (English has existing main templates)
  for (const page of PAGES) {
    for (const lang of getPageLanguages(page)) {
      if (lang.code === 'en') continue;

      const targetDir = page.slug
        ? path.join(rootDir, lang.code, page.slug)
        : path.join(rootDir, lang.code);

      fs.mkdirSync(targetDir, { recursive: true });
      const targetFile = path.join(targetDir, 'index.html');
      const rawContent = buildHtmlPage(page, lang);
      const existing = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, 'utf8') : null;
      const eol = existing && existing.includes('\r\n') ? '\r\n' : '\n';
      const content = eol === '\r\n' ? rawContent.replace(/\n/g, '\r\n') : rawContent;
      if (existing === null || existing !== content) {
        fs.writeFileSync(targetFile, content, 'utf8');
        updatedUrls.add(`${DOMAIN}/${lang.code}/${page.slug ? `${page.slug}/` : ''}`);
      }
      generatedCount++;
    }
  }

  console.log(`Generated ${generatedCount} multilingual i18n landing pages across ${ALL_LANGUAGES.length - 1} languages.`);
  for (const page of PAGES) {
    const englishPath = path.join(rootDir, page.slug, 'index.html');
    const original = fs.readFileSync(englishPath, 'utf8');
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    const html = original.replace(/\r?\n    <!-- Locale alternates -->[\s\S]*?<!-- End locale alternates -->/g, '');
    const alternates = `${eol}    <!-- Locale alternates -->${eol}${generateAlternateLinks(page).replace(/\n/g, eol)}${eol}    <!-- End locale alternates -->`;
    const content = injectEnglishSiteLinks(html.replace(/<link rel="canonical"[^>]+>/, match => match + alternates));
    if (original !== content) {
      fs.writeFileSync(englishPath, content, 'utf8');
      updatedUrls.add(`${DOMAIN}/${page.slug ? `${page.slug}/` : ''}`);
    }
  }
  injectSiteLinksIntoEnglishPages(updatedUrls);
  updateSitemapXml(updatedUrls);
}

// Pages outside PAGES (engines, metadata, showcase, developers, pricing) still need
// the same crawlable index so no tool page depends on runtime React navigation.
const SITE_LINK_SKIP_DIRS = new Set(['node_modules', 'dist', 'public', 'output', 'tests', 'scripts', 'server', 'src', 'docs', '.git', '.github', '.wrangler', '.playwright-cli', 'en']);

function injectSiteLinksIntoEnglishPages(updatedUrls) {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || SITE_LINK_SKIP_DIRS.has(entry.name) || /^[a-z]{2}$/.test(entry.name)) continue;
    const file = path.join(rootDir, entry.name, 'index.html');
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const content = injectEnglishSiteLinks(html);
    if (content !== html) {
      fs.writeFileSync(file, content, 'utf8');
      updatedUrls.add(`${DOMAIN}/${entry.name}/`);
    }
  }
}

function updateSitemapXml(updatedUrls) {
  const sitemapPath = path.join(rootDir, 'public', 'sitemap.xml');
  const modifiedAt = new Date().toISOString();
  const previousXml = fs.readFileSync(sitemapPath, 'utf8');
  const previousDates = new Map([...previousXml.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)].map(match => [match[1], match[2]]));
  const lastmod = url => updatedUrls.has(url) ? modifiedAt : previousDates.get(url) ?? modifiedAt;

  // All canonical pages including our new product-video and hdri-to-cubemap
  const canonicalUrls = [
    { slug: '', prio: '1.0', change: 'daily' },
    { slug: '360-panorama-viewer', prio: '0.95', change: 'daily' },
    { slug: 'photo-to-globe', prio: '0.9', change: 'weekly' },
    { slug: 'fantasy-map-to-globe', prio: '0.85', change: 'weekly' },
    { slug: 'cubemap-generator', prio: '0.9', change: 'weekly' },
    { slug: 'photo-to-360-converter', prio: '0.9', change: 'weekly' },
    { slug: '360-product-video-generator', prio: '0.9', change: 'weekly' },
    { slug: 'hdri-to-cubemap', prio: '0.9', change: 'weekly' },
    { slug: 'minecraft-panorama-maker', prio: '0.9', change: 'weekly' },
    { slug: 'ai-hdri-generator', prio: '0.9', change: 'weekly' },
    { slug: 'skybox-generator', prio: '0.9', change: 'weekly' },
    { slug: '360-image-maker', prio: '0.9', change: 'weekly' },
    { slug: '360-photo-to-video', prio: '0.9', change: 'weekly' },
    { slug: 'cubemap-to-equirectangular', prio: '0.85', change: 'weekly' },
    { slug: '360-metadata-injector', prio: '0.85', change: 'weekly' },
    { slug: 'hdri-viewer', prio: '0.85', change: 'weekly' },
    { slug: 'text-to-panorama-ai', prio: '0.85', change: 'weekly' },
    { slug: 'pricing', prio: '0.8', change: 'monthly' },
    { slug: 'skybox-ai-alternative', prio: '0.7', change: 'monthly' },
    { slug: 'developers', prio: '0.7', change: 'monthly' },
    { slug: 'showcase', prio: '0.7', change: 'daily' },
    { slug: 'blog', prio: '0.7', change: 'weekly' },
    { slug: 'blog/facebook-360-photo-not-working', prio: '0.6', change: 'monthly' },
    { slug: 'blog/equirectangular-projection-explained', prio: '0.6', change: 'monthly' },
    { slug: 'blog/how-to-make-a-360-panorama-without-a-360-camera', prio: '0.6', change: 'monthly' },
    { slug: 'blog/hdri-vs-ldr-environment-lighting', prio: '0.6', change: 'monthly' },
    { slug: 'blog/poly-haven-vs-ai-hdri-generator', prio: '0.7', change: 'monthly' },
    { slug: 'blog/kuula-momento360-vs-360-panorama-viewer', prio: '0.7', change: 'monthly' },
    { slug: 'blog/custom-minecraft-panorama-guide', prio: '0.7', change: 'monthly' },
    { slug: 'blog/wrap-fantasy-map-onto-3d-globe', prio: '0.7', change: 'monthly' },
    { slug: 'blog/seamless-ai-skybox-hdri-unity-blender', prio: '0.7', change: 'monthly' },
    { slug: 'blog/maptoglobe-alternative', prio: '0.7', change: 'monthly' },
    { slug: 'blog/panorama-to-skybox-threejs-unity', prio: '0.6', change: 'monthly' },
    { slug: 'about', prio: '0.6', change: 'monthly' },
    { slug: 'examples/panorama-skybox', prio: '0.5', change: 'monthly' },
  ];

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n`;
  xml += `        xmlns:xhtml="http://www.w3.org/1999/xhtml"\n`;
  xml += `        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n`;

  for (const item of canonicalUrls) {
    const i18nPage = PAGES.find(p => p.slug === item.slug);
    const pageLangs = i18nPage ? getPageLanguages(i18nPage) : [];
    const slugPart = item.slug ? `${item.slug}/` : '';
    const loc = `${DOMAIN}/${slugPart}`;

    xml += `  <url>\n`;
    xml += `    <loc>${loc}</loc>\n`;
    xml += `    <lastmod>${lastmod(loc)}</lastmod>\n`;
    xml += `    <changefreq>${item.change}</changefreq>\n`;
    xml += `    <priority>${item.prio}</priority>\n`;

    if (i18nPage) {
      for (const lang of pageLangs) {
        const prefix = lang.code === 'en' ? '' : `/${lang.code}`;
        xml += `    <xhtml:link rel="alternate" hreflang="${lang.code}" href="${DOMAIN}${prefix}/${slugPart}" />\n`;
      }
      xml += `    <xhtml:link rel="alternate" hreflang="x-default" href="${DOMAIN}/${slugPart}" />\n`;
    }

    xml += `  </url>\n`;

    // If i18n is supported, also emit each language URL into the sitemap
    if (i18nPage) {
      for (const lang of pageLangs) {
        if (lang.code === 'en') continue;
        const langLoc = `${DOMAIN}/${lang.code}/${slugPart}`;
        xml += `  <url>\n`;
        xml += `    <loc>${langLoc}</loc>\n`;
        xml += `    <lastmod>${lastmod(langLoc)}</lastmod>\n`;
        xml += `    <changefreq>${item.change}</changefreq>\n`;
        xml += `    <priority>${item.prio}</priority>\n`;
        for (const l of pageLangs) {
          const prefix = l.code === 'en' ? '' : `/${l.code}`;
          xml += `    <xhtml:link rel="alternate" hreflang="${l.code}" href="${DOMAIN}${prefix}/${slugPart}" />\n`;
        }
        xml += `    <xhtml:link rel="alternate" hreflang="x-default" href="${DOMAIN}/${slugPart}" />\n`;
        xml += `  </url>\n`;
      }
    }
  }

  xml += `</urlset>\n`;
  fs.writeFileSync(sitemapPath, xml, 'utf8');
  console.log(`Updated ${sitemapPath} with comprehensive multilingual and tool routes.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  generateAllI18n();
}
