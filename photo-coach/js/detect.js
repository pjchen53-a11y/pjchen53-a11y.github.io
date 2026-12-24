// 偵測：載入 MediaPipe 推論引擎與模型（都在 App 內，不連網），對相機畫面做人體、臉部與物體偵測。
// 各功能的模型分開載入，沒用到的場景不會載入。
// 引擎與模型由 scripts/fetch-vendor.sh 下載到 web/vendor/mediapipe/。

// 以這個模組的位置為基準算出絕對網址：動態 import 與 fetch 的相對路徑基準不同
const BASE = new URL('../vendor/mediapipe', import.meta.url).href;

// CPU 推論時，送進模型前先把畫面縮到長邊這麼多像素。
// 模型本身的輸入只有 256 像素左右，原尺寸（可達 3840 × 2160）只會拖慢讀取。
const CPU_INPUT_SIDE = 640;

/** iPhone／iPad（含偽裝成 Mac 的 iPadOS） */
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** 包成「只載入一次」；失敗時下次呼叫會重試 */
function once(create) {
  let loading = null;
  return (...args) => {
    if (!loading) loading = create(...args).catch((err) => { loading = null; throw err; });
    return loading;
  };
}

const loadRuntime = once(async () => {
  const vision = await import(`${BASE}/vision_bundle.js`);
  const fileset = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
  return { vision, fileset };
});

let lastTs = 0;
/** 引擎要求時間戳嚴格遞增 */
function stamp() {
  lastTs = Math.max(lastTs + 1, Math.round(performance.now()));
  return lastTs;
}

/** 產生一個把畫面縮小到長邊 CPU_INPUT_SIDE 的函式；偵測結果以比例值使用，不受縮放影響 */
function shrinker() {
  const small = document.createElement('canvas');
  const ctx = small.getContext('2d');
  return (video) => {
    const w = video.videoWidth || video.width;
    const h = video.videoHeight || video.height;
    const k = Math.min(1, CPU_INPUT_SIDE / Math.max(w, h));
    const sw = Math.round(w * k);
    const sh = Math.round(h * k);
    if (small.width !== sw || small.height !== sh) {
      small.width = sw;
      small.height = sh;
    }
    ctx.drawImage(video, 0, 0, sw, sh);
    return small;
  };
}

// ── 人像：人體姿態與臉部 ─────────────────────
export const loadPortrait = once(async (preferred) => {
  const { vision, fileset } = await loadRuntime();

  const build = async (delegate) => {
    const options = (model) => ({
      baseOptions: { modelAssetPath: `${BASE}/${model}`, delegate },
      runningMode: 'VIDEO',
    });
    const pose = await vision.PoseLandmarker.createFromOptions(fileset, {
      ...options('pose_landmarker_lite.task'), numPoses: 1,
    });
    const face = await vision.FaceLandmarker.createFromOptions(fileset, {
      ...options('face_landmarker.task'), numFaces: 1, outputFaceBlendshapes: true,
    });
    return { pose, face, delegate };
  };

  // Android 與桌面優先用 GPU，建立失敗就退回 CPU。
  // iOS 的 Safari 預設用 CPU：GPU 路徑沒有在 iPhone 上驗證過，CPU 較保守。
  let engine;
  if (preferred === 'CPU' || (preferred !== 'GPU' && isIOS)) {
    engine = await build('CPU');
  } else {
    try {
      engine = await build('GPU');
    } catch {
      engine = await build('CPU');
    }
  }

  const shrink = shrinker();
  const input = (video) => (engine.delegate === 'CPU' ? shrink(video) : video);

  return {
    delegate: engine.delegate,

    /** 回傳 { landmarks, world }；畫面中沒有人時回傳 null */
    pose(video) {
      const r = engine.pose.detectForVideo(input(video), stamp());
      if (!r.landmarks || !r.landmarks.length) return null;
      return { landmarks: r.landmarks[0], world: r.worldLandmarks ? r.worldLandmarks[0] : null };
    },

    /** 回傳 { scores: { 名稱: 分數 }, points: 臉部網格 }；沒有偵測到臉時回傳 null */
    face(video) {
      const r = engine.face.detectForVideo(input(video), stamp());
      const shapes = r.faceBlendshapes && r.faceBlendshapes[0];
      if (!shapes || !r.faceLandmarks[0]) return null;
      const scores = {};
      for (const c of shapes.categories) scores[c.categoryName] = c.score;
      return { scores, points: r.faceLandmarks[0] };
    },
  };
});

// ── 物體：種類與外框 ─────────────────────────
// 固定用 CPU：int8 模型在 GPU 上不會報錯，但什麼都偵測不到。
export const loadObjects = once(async () => {
  const { vision, fileset } = await loadRuntime();
  const detector = await vision.ObjectDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${BASE}/efficientdet_lite0.tflite`, delegate: 'CPU' },
    runningMode: 'VIDEO', scoreThreshold: 0.35, maxResults: 8,
  });
  const shrink = shrinker();

  return {
    /** 回傳 [{ cls, score, box }]，box 為影像寬高的比例 */
    detect(video) {
      const img = shrink(video);
      const r = detector.detectForVideo(img, stamp());
      const out = [];
      for (const d of r.detections) {
        const c = d.categories[0];
        const b = d.boundingBox;
        if (!c || !b || !/^[a-z]/.test(c.categoryName)) continue; // 標籤檔中的 ??? 為保留項目
        const x = Math.max(0, b.originX / img.width);
        const y = Math.max(0, b.originY / img.height);
        const w = Math.min(1, (b.originX + b.width) / img.width) - x;
        const h = Math.min(1, (b.originY + b.height) / img.height) - y;
        if (w > 0 && h > 0) out.push({ cls: c.categoryName, score: c.score, box: { x, y, w, h } });
      }
      return out;
    },
  };
});

// ── 點選分割：抓出使用者點的任何東西 ─────────
export const loadSegmenter = once(async () => {
  const { vision, fileset } = await loadRuntime();
  const segmenter = await vision.InteractiveSegmenterLegacy.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${BASE}/magic_touch.tflite`, delegate: 'CPU' },
    outputConfidenceMasks: true, outputCategoryMask: false,
  });
  const shrink = shrinker();

  return {
    /** point 為影像寬高的比例；回傳 { mask, width, height }，mask 每像素 0–1 */
    segment(video, point) {
      const r = segmenter.segment(shrink(video), { keypoint: point });
      const m = r.confidenceMasks[0];
      const result = { mask: m.getAsFloat32Array().slice(), width: m.width, height: m.height };
      r.close();
      return result;
    },
  };
});
