// 人物偵測：載入 MediaPipe 推論引擎與模型（都在 App 內，不連網），對相機畫面做人體與臉部偵測。
// 引擎與模型由 scripts/fetch-vendor.sh 下載到 web/vendor/mediapipe/。

// 以這個模組的位置為基準算出絕對網址：動態 import 與 fetch 的相對路徑基準不同
const BASE = new URL('../vendor/mediapipe', import.meta.url).href;

// CPU 推論時，送進模型前先把畫面縮到長邊這麼多像素。
// 模型本身的輸入只有 256 像素左右，原尺寸（可達 3840 × 2160）只會拖慢讀取。
const CPU_INPUT_SIDE = 640;

/** iPhone／iPad（含偽裝成 Mac 的 iPadOS） */
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let loading = null;

/** 載入一次後重複使用；失敗時下次呼叫會重試 */
export function loadDetector(preferred) {
  if (!loading) loading = create(preferred).catch((err) => { loading = null; throw err; });
  return loading;
}

async function create(preferred) {
  const vision = await import(`${BASE}/vision_bundle.js`);
  const fileset = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);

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

  let lastTs = 0;
  const stamp = () => {
    // 引擎要求時間戳嚴格遞增
    lastTs = Math.max(lastTs + 1, Math.round(performance.now()));
    return lastTs;
  };

  // CPU 推論前先縮小畫面；關節點座標是比例值，不受縮放影響
  const small = document.createElement('canvas');
  const smallCtx = small.getContext('2d');
  const input = (video) => {
    if (engine.delegate !== 'CPU') return video;
    const w = video.videoWidth || video.width;
    const h = video.videoHeight || video.height;
    const k = Math.min(1, CPU_INPUT_SIDE / Math.max(w, h));
    const sw = Math.round(w * k);
    const sh = Math.round(h * k);
    if (small.width !== sw || small.height !== sh) {
      small.width = sw;
      small.height = sh;
    }
    smallCtx.drawImage(video, 0, 0, sw, sh);
    return small;
  };

  return {
    delegate: engine.delegate,

    /** 回傳 { landmarks, world }；畫面中沒有人時回傳 null */
    pose(video) {
      const r = engine.pose.detectForVideo(input(video), stamp());
      if (!r.landmarks || !r.landmarks.length) return null;
      return { landmarks: r.landmarks[0], world: r.worldLandmarks ? r.worldLandmarks[0] : null };
    },

    /** 回傳 { 名稱: 分數 } 的臉部 blendshape；沒有偵測到臉時回傳 null */
    face(video) {
      const r = engine.face.detectForVideo(input(video), stamp());
      const shapes = r.faceBlendshapes && r.faceBlendshapes[0];
      if (!shapes) return null;
      const scores = {};
      for (const c of shapes.categories) scores[c.categoryName] = c.score;
      return scores;
    },
  };
}
