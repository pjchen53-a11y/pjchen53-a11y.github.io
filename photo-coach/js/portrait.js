// 人像建議（純函式，不碰 DOM）：把人體關節與臉部偵測結果換成給拍攝者的建議。
//
// 輸入是 MediaPipe Pose Landmarker 的 33 個關節點：x、y 為影像寬高的比例（左上為原點），
// visibility 為 0–1 的可見度；world 為以髖部中點為原點的三維座標（公尺，y 朝下）。
// 「左／右」指被拍者自己的左右。
//
// 以下門檻都是介面設計參數，依攝影慣例與少量範例影像設定，不是量測數據。

export const LM = {
  nose: 0, lEye: 2, rEye: 5, lEar: 7, rEar: 8,
  lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28, lFoot: 31, rFoot: 32,
};

export const T = {
  visible: 0.5,          // 關節可見度門檻
  headTopFactor: 1.0,    // 頭頂 ≈ 鼻子往上「鼻子到肩線的垂直距離 × 此係數」（依兩張範例影像校正的近似）
  headCut: 0.01,         // 頭頂距畫面上緣小於此比例視為切到頭
  closeEyeTop: 0.18,     // 特寫時眼睛高於此位置視為切得太多
  headroom: 0.22,        // 半身／特寫的頭頂留白上限
  headroomFull: 0.30,    // 全身的頭頂留白上限
  tooSmall: 0.45,        // 全身時人佔畫面高度低於此比例視為太小
  kneeCut: 0.85,         // 膝蓋低於此位置且腳不在畫面內，視為切在膝蓋附近
  ankleCut: 0.92,        // 腳踝低於此位置且腳尖不在畫面內，視為切在腳踝
  turned: 0.2,           // 頭部左右轉向的判斷門檻（鼻子相對兩耳中點的偏移／頭部尺度）
  lookRoom: 0.45,        // 視線前方空間小於畫面寬度的此比例時提醒
  squareOn: 12,          // 肩線與鏡頭平面夾角小於此角度（度）視為身體正對鏡頭
  shoulderTilt: 10,      // 肩線傾斜超過此角度（度）提醒
  armVertical: 15,       // 上臂與垂直線夾角小於此角度（度）視為下垂
  armStraight: 155,      // 手肘角度大於此角度（度）視為伸直
  armClose: 0.25,        // 手肘水平偏離肩膀小於「肩寬 × 此比例」視為貼身
  thighLowered: 45,      // 大腿與垂直線夾角大於此角度（度）視為坐著或蹲低
  blink: 0.55,           // 閉眼分數門檻
  gaze: 0.6,             // 視線偏移分數門檻
  highAngle: -15,        // 鏡頭仰角低於此值（度）視為由上往下拍
  lowAngle: 12,          // 鏡頭仰角高於此值（度）視為由下往上拍
  levelRoll: 2,          // 手機水平偏差在此範圍內才判斷肩線傾斜
  eyesLow: 0.48,         // 半身／特寫時眼睛低於畫面高度的此比例，建議放到上方三分之一線
  faceTooBig: 0.3,       // 臉長（髮際到下巴）佔畫面長邊超過此比例（以 1 倍鏡頭計），視為拍得太近
  splitStops: 1.3,       // 左右臉頰受光相差超過幾級（EV）視為明暗差太大
  faceClipped: 0.25,     // 臉部取樣點過曝（≥ 250）的比例上限
  backClipped: 0.25,     // 逆光：臉旁背景過曝的比例下限
  backlitFace: 110,      // 逆光：臉部平均亮度低於此值（0–255）
};

const DEG = 180 / Math.PI;
const seen = (p) => Boolean(p) && p.visibility > T.visible;
const inFrame = (p) => seen(p) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** 三點夾角（度），b 為頂點；x 以 aspect 換成與 y 相同的尺度 */
function jointAngle(a, b, c, aspect) {
  const v1 = [(a.x - b.x) * aspect, a.y - b.y];
  const v2 = [(c.x - b.x) * aspect, c.y - b.y];
  const n = Math.hypot(...v1) * Math.hypot(...v2);
  if (!n) return 180;
  return Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / n))) * DEG;
}

/** 手臂是否伸直下垂並貼著身體 */
function armHanging(shoulder, elbow, wrist, shoulderWidth, aspect) {
  if (!seen(shoulder) || !inFrame(elbow) || !seen(wrist)) return false;
  const dx = Math.abs(elbow.x - shoulder.x) * aspect;
  const dy = elbow.y - shoulder.y;
  if (dy <= 0 || wrist.y <= elbow.y) return false;
  const fromVertical = Math.atan2(dx, dy) * DEG;
  return fromVertical < T.armVertical
    && jointAngle(shoulder, elbow, wrist, aspect) > T.armStraight
    && dx < T.armClose * shoulderWidth;
}

/** 大腿與垂直線的夾角（度），用三維座標，面向鏡頭坐著也量得到 */
function thighAngle(hip, knee) {
  const v = [knee.x - hip.x, knee.y - hip.y, knee.z - hip.z];
  const n = Math.hypot(...v);
  return n ? Math.acos(Math.max(-1, Math.min(1, v[1] / n))) * DEG : 0;
}

/**
 * 由關節點整理出取景與姿勢特徵。
 * @param lm     影像座標的 33 個關節點
 * @param world  三維座標的 33 個關節點（可為 null）
 * @param aspect 影像寬／高
 */
export function analysePose(lm, world, aspect) {
  const p = (name) => lm[LM[name]];
  const nose = p('nose');
  const lS = p('lShoulder');
  const rS = p('rShoulder');
  const shouldersSeen = seen(lS) && seen(rS);

  const anyIn = (...names) => names.some((n) => inFrame(p(n)));
  let framing = 'close';
  if (anyIn('lAnkle', 'rAnkle')) framing = 'full';
  else if (anyIn('lKnee', 'rKnee')) framing = 'knee';
  else if (anyIn('lHip', 'rHip')) framing = 'half';

  const f = {
    framing,
    headTop: null, eyeY: null, noseX: seen(nose) ? nose.x : null,
    bodyHeight: null, turn: 0, bodyYaw: null, shoulderTilt: null,
    armsTight: false, lowered: false, kneeCut: false, ankleCut: false,
  };

  if (seen(p('lEye')) && seen(p('rEye'))) f.eyeY = mid(p('lEye'), p('rEye')).y;

  if (seen(nose) && shouldersSeen) {
    const neck = mid(lS, rS);
    const scale = neck.y - nose.y; // 鼻子到肩線的垂直距離，當作頭部尺度
    if (scale > 0) {
      f.headTop = nose.y - T.headTopFactor * scale;
      if (seen(p('lEar')) && seen(p('rEar'))) {
        f.turn = ((nose.x - mid(p('lEar'), p('rEar')).x) * aspect) / scale;
      }
    }
  }

  if (shouldersSeen) {
    const dx = (lS.x - rS.x) * aspect;
    const dy = lS.y - rS.y;
    const width = Math.hypot(dx, dy);
    const tilt = Math.atan2(dy, dx) * DEG;
    f.shoulderTilt = Math.abs(tilt > 90 ? tilt - 180 : tilt < -90 ? tilt + 180 : tilt);
    f.armsTight = armHanging(lS, p('lElbow'), p('lWrist'), width, aspect)
      && armHanging(rS, p('rElbow'), p('rWrist'), width, aspect);
    if (world) {
      const a = world[LM.lShoulder];
      const b = world[LM.rShoulder];
      f.bodyYaw = Math.atan2(Math.abs(a.z - b.z), Math.abs(a.x - b.x)) * DEG;
    }
  }

  if (framing === 'full' && f.headTop != null) {
    const ankles = ['lAnkle', 'rAnkle'].map(p).filter(inFrame).map((a) => a.y);
    f.bodyHeight = Math.max(...ankles) - f.headTop;
    f.ankleCut = Math.max(...ankles) > T.ankleCut && !anyIn('lFoot', 'rFoot');
  }
  if (framing === 'knee') {
    const knees = ['lKnee', 'rKnee'].map(p).filter(inFrame).map((k) => k.y);
    f.kneeCut = Math.max(...knees) > T.kneeCut;
  }

  if (world && seen(p('lHip')) && seen(p('rHip')) && seen(p('lKnee')) && seen(p('rKnee'))) {
    f.lowered = thighAngle(world[LM.lHip], world[LM.lKnee]) > T.thighLowered
      && thighAngle(world[LM.rHip], world[LM.rKnee]) > T.thighLowered;
  }
  return f;
}

/** 由臉部 blendshape 分數判斷閉眼與視線；scores 為 { 名稱: 分數 } 或 null */
export function analyseFace(scores) {
  if (!scores) return { eyesClosed: false, lookingAway: false };
  const s = (k) => scores[k] || 0;
  const eyesClosed = s('eyeBlinkLeft') > T.blink && s('eyeBlinkRight') > T.blink;
  const sideways = Math.max(
    Math.min(s('eyeLookOutLeft'), s('eyeLookInRight')),
    Math.min(s('eyeLookInLeft'), s('eyeLookOutRight')),
  );
  const vertical = Math.max(
    Math.min(s('eyeLookUpLeft'), s('eyeLookUpRight')),
    Math.min(s('eyeLookDownLeft'), s('eyeLookDownRight')),
  );
  return { eyesClosed, lookingAway: !eyesClosed && Math.max(sideways, vertical) > T.gaze };
}

// ── 臉部光線 ─────────────────────────────────
/** 臉部網格（478 點）中用到的點；左右以影像為準 */
export const FACE = { top: 10, chin: 152, left: 234, right: 454, cheekLeft: 50, cheekRight: 280, forehead: 151 };

/** 臉長（髮際到下巴）佔影像長邊的比例；pts 為臉部網格，座標為影像比例 */
export function faceSize(pts, aspect) {
  const a = pts[FACE.top];
  const b = pts[FACE.chin];
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y) / Math.max(aspect, 1);
}

const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; // ITU-R BT.601

/** 以 (cx, cy) 為中心、半徑 r 像素的圓內統計：平均亮度、平均線性光量、過曝比例 */
function patch(img, cx, cy, r) {
  const { data, width, height } = img;
  let n = 0; let sum = 0; let linear = 0; let clipped = 0;
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(height - 1, cy + r); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(width - 1, cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      const l = luma(data, (y * width + x) * 4);
      n += 1;
      sum += l;
      linear += (l / 255) ** 2.2; // 近似 sRGB 解碼，比較受光量時要用線性值
      if (l >= 250) clipped += 1;
    }
  }
  return n ? { mean: sum / n, linear: linear / n, clipped: clipped / n } : null;
}

/**
 * 分析臉上的光。img 為縮小後的畫面 { data, width, height }（RGBA），pts 為臉部網格。
 * 左右明暗差是同一張臉自己比，不受膚色影響；逆光要求背景真的過曝，避免把深膚色誤判為逆光。
 */
export function analyseLight(img, pts) {
  const at = (i) => ({ x: pts[i].x * img.width, y: pts[i].y * img.height });
  const l = at(FACE.left); const r = at(FACE.right);
  const faceW = Math.hypot(r.x - l.x, r.y - l.y);
  const radius = Math.max(1.5, faceW * 0.08);
  const spots = [FACE.cheekLeft, FACE.cheekRight, FACE.forehead].map((i) => { const p = at(i); return patch(img, p.x, p.y, radius); });
  if (faceW < 12 || spots.some((s) => !s)) return { backlit: false, clipped: false, split: false, stops: 0 };

  const [cl, cr] = spots;
  const mean = spots.reduce((s, p) => s + p.mean, 0) / spots.length;
  const clipped = spots.reduce((s, p) => s + p.clipped, 0) / spots.length;
  const stops = Math.abs(Math.log2((cl.linear + 1e-4) / (cr.linear + 1e-4)));

  // 背景：臉的左右兩側、從畫面頂端到下巴，避開頭髮
  const chin = at(FACE.chin).y;
  let n = 0; let blown = 0;
  for (let y = 0; y < Math.min(img.height, chin); y += 2) {
    for (let x = 0; x < img.width; x += 2) {
      if (x > l.x - faceW * 0.5 && x < r.x + faceW * 0.5) continue;
      n += 1;
      if (luma(img.data, (y * img.width + x) * 4) >= 250) blown += 1;
    }
  }
  return {
    stops,
    split: stops > T.splitStops,
    clipped: clipped > T.faceClipped,
    backlit: n > 50 && blown / n > T.backClipped && mean < T.backlitFace,
  };
}

// ── 連拍選片 ─────────────────────────────────
/** 臉部清晰度：灰階拉普拉斯的平均強度，越大越清楚。img 為裁切並縮放到固定大小的臉部 */
export function sharpness({ data, width, height }) {
  let sum = 0; let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      sum += Math.abs(4 * luma(data, i) - luma(data, i - 4) - luma(data, i + 4)
        - luma(data, i - width * 4) - luma(data, i + width * 4));
      n += 1;
    }
  }
  return n ? sum / n : 0;
}

/**
 * 替一張照片打分數，越高越好：睜眼最重要，其次是清晰、看鏡頭、笑容。
 * scores 為臉部 blendshape 分數（沒偵測到臉時為 null），sharp 為 sharpness() 的結果。
 */
export function shotScore(scores, sharp) {
  const clear = 0.5 * Math.log2(1 + sharp);
  if (!scores) return clear - 4;
  const s = (k) => scores[k] || 0;
  const blink = Math.max(s('eyeBlinkLeft'), s('eyeBlinkRight'));
  const open = 1 - Math.max(0, Math.min(1, (blink - 0.35) / 0.3)); // 0.35 以下視為全開，0.65 以上視為閉眼
  const smile = (s('mouthSmileLeft') + s('mouthSmileRight')) / 2;
  const away = analyseFace(scores).lookingAway ? 1 : 0;
  return 3 * open + clear - 0.7 * away + 0.6 * smile;
}

export const FRAMING_NAME = { full: '全身', knee: '七分身', half: '半身', close: '特寫' };

export const HEIGHT_HINT = {
  full: '全身取景：手機放在對方腰部高度並保持直立，腿部比例最自然',
  knee: '七分身取景：手機放在對方胸口到腰部的高度',
  half: '半身取景：手機放在對方胸口高度',
  close: '特寫取景：手機與對方眼睛同高或略高',
};

/**
 * 依特徵產生建議，重要的排前面。
 * ctx：{ elev, roll（度，沒有感測器時為 null）, presetId, mirrored, face, light, zoom, canZoom }
 * 回傳 [{ id, text, ok }]；沒有問題時回傳一則 ok: true 的取景提示。
 */
export function advise(f, ctx = {}) {
  const {
    elev = null, roll = null, presetId = 'eye', mirrored = false, face = {}, light = {}, zoom = 1, canZoom = false,
  } = ctx;
  const levelPreset = presetId === 'eye';
  const out = [];
  const add = (id, text) => out.push({ id, text, ok: false });

  if (face.eyesClosed) add('eyesClosed', '對方閉眼了，等睜開眼睛再拍');

  // 光線與距離對臉的影響最大，排在構圖與姿勢前面
  if (light.backlit) add('backlit', '逆光，臉太暗：請對方轉向光源，或你換到另一側拍');
  else if (light.clipped) add('faceClipped', '臉上有過曝的亮塊：離開直射的陽光，移到陰影或屋簷下');
  else if (light.split && Math.abs(f.turn) <= T.turned) {
    add('splitLight', '左右臉明暗差很大：請對方把臉轉向亮的一邊。刻意要側光就不用改');
  }
  if (face.size != null && face.size / zoom > T.faceTooBig) {
    add('tooClose', canZoom
      ? '離臉太近，鼻子會顯大：退後一步，再按「2 倍」'
      : '離臉太近，鼻子會顯大：退後一步，拍完再裁切');
  }

  if (f.headTop != null) {
    const cut = f.framing === 'close'
      ? f.eyeY != null && f.eyeY < T.closeEyeTop
      : f.headTop < T.headCut;
    if (cut) {
      add('headCut', levelPreset
        ? '頭頂被切到：把手機舉高一點，或退後一步'
        : '頭頂被切到：鏡頭往上一點，或退後一步');
    }
  }

  if (f.kneeCut) add('kneeCut', '畫面切在膝蓋附近：退後拍到腳，或靠近改切在大腿中段');
  if (f.ankleCut) add('ankleCut', '腳被切掉：退後一步，讓腳完整入鏡');

  if (f.framing === 'full' && f.bodyHeight != null && f.bodyHeight < T.tooSmall) {
    add('tooSmall', '人在畫面中太小：靠近一點，或改拍半身');
  } else if (f.headTop != null && f.headTop > (f.framing === 'full' ? T.headroomFull : T.headroom)) {
    add('headroom', levelPreset
      ? '頭頂留白太多：把手機放低一點（保持直立，不要往下傾），或再靠近'
      : '頭頂留白太多：鏡頭往下一點，或再靠近');
  } else if ((f.framing === 'half' || f.framing === 'close') && f.eyeY != null && f.eyeY > T.eyesLow) {
    add('eyesLow', '眼睛太低：把眼睛放到畫面上方三分之一的線附近');
  }

  if (Math.abs(f.turn) > T.turned && f.noseX != null) {
    const front = f.turn < 0 ? f.noseX : 1 - f.noseX;
    if (front < T.lookRoom) {
      // 臉朝影像左側時，把人放到畫面右側；前鏡頭預覽是鏡像，左右相反
      const side = (f.turn < 0) !== mirrored ? '右' : '左';
      add('lookRoom', `視線前方空間不夠：把對方放到畫面${side}側一點`);
    }
  }

  if (elev != null) {
    if (f.lowered && elev < T.highAngle && presetId !== 'high') {
      add('loweredHigh', '對方坐著或蹲低：你也蹲低，把手機降到對方眼睛高度');
    } else if ((f.framing === 'close' || f.framing === 'half') && elev > T.lowAngle && presetId !== 'low') {
      add('lowClose', '由下往上拍臉，下巴與鼻孔會被放大：把手機舉到對方眼睛高度');
    }
  }

  if (f.bodyYaw != null && f.bodyYaw < T.squareOn && f.framing !== 'close') {
    add('squareOn', '身體正對鏡頭，肩膀顯寬：可請對方側轉約 30–45°');
  }
  if (f.armsTight) add('armsTight', '手臂緊貼身體：請對方手叉腰，或讓手肘離開身體一點');
  if (f.shoulderTilt != null && f.shoulderTilt > T.shoulderTilt && roll != null && Math.abs(roll) <= T.levelRoll) {
    add('shoulderTilt', `肩膀一高一低（約 ${Math.round(f.shoulderTilt)}°）：不是刻意的姿勢就請對方把肩膀放平`);
  }
  if (face.lookingAway || (Math.abs(f.turn) > T.turned && !out.some((a) => a.id === 'lookRoom'))) {
    add('lookingAway', '對方沒有看鏡頭：想拍眼神交流就請對方看過來');
  }

  if (!out.length) out.push({ id: 'ok', text: HEIGHT_HINT[f.framing], ok: true });
  return out;
}

/**
 * 讓建議穩定下來：連續出現 on 次才顯示，連續消失 off 次才移除，避免畫面閃動。
 * 閉眼這類瞬間狀態可用較小的次數。
 */
export class Stabiliser {
  constructor(on = 3, off = 4, quick = { eyesClosed: [2, 2] }) {
    this.on = on;
    this.off = off;
    this.quick = quick;
    this.count = new Map();
    this.active = new Set();
  }

  /** 傳入這一輪偵測到的 id 清單，回傳目前應顯示的 id 集合 */
  update(ids) {
    const now = new Set(ids);
    for (const id of new Set([...now, ...this.count.keys()])) {
      const [on, off] = this.quick[id] || [this.on, this.off];
      const c = this.count.get(id) || 0;
      if (now.has(id)) {
        const next = c >= 0 ? c + 1 : 1;
        this.count.set(id, next);
        if (next >= on) this.active.add(id);
      } else {
        const next = c <= 0 ? c - 1 : -1;
        this.count.set(id, next);
        if (-next >= off) {
          this.active.delete(id);
          this.count.delete(id);
        }
      }
    }
    return this.active;
  }

  reset() {
    this.count.clear();
    this.active.clear();
  }
}
