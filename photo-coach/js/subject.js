// 依畫面中主體的大小與位置推算建議拍攝角度（純函式與狀態類別，不碰 DOM）。
//
// 幾何模型：把主體看成寬 W、高 H、深 D 的物體，從水平往下 θ 角看它（遠距近似），
//   畫面上的外框高寬比  r = (H/W)·cosθ + (D/W)·sinθ
// θ 由手機傾斜角與主體在畫面中的上下位置得到，r 由偵測外框得到，因此可以反推
// h = H/W 與 d = D/W。手機在不同角度看過同一個主體後，兩者會越估越準。
//
// 建議角度取「正面與頂面的投影面積總和最大」的角度：H·cosθ + D·sinθ 對 θ 微分為零，
//   θ* = atan(D/H)
// 扁平物趨近 90°（正上方俯拍）、方正物約 45°、瘦高物趨近水平，與攝影慣例一致。
//
// 以下數值都是介面設計參數，不是量測數據。

export const S = {
  longSideFov: 65,     // 假設相機畫面長邊的視角（度）。瀏覽器不提供實際值，只用來修正主體不在畫面中央時的角度
  edge: 0.012,         // 外框距畫面邊緣小於此比例視為被切到
  small: 0.3,          // 主體較長的一邊佔畫面比例低於此值，建議靠近
  big: 0.92,           // 高於此值，建議退後
  offCentre: 0.24,     // 主體中心偏離畫面中央超過此比例時提醒移動
  binSize: 5,          // 觀測角度每幾度歸為一組
  depthPrior: 0.04,    // 「深度與寬度相近」這個假設的權重（一組觀測的權重為 1）；調低會更快認出薄的東西，但更怕雜訊
  heightPrior: 0.1,    // 物體種類的典型高寬比假設的權重；種類可能認錯，所以以量到的外框為主
  minHeightInfo: 0.2,  // 觀測累積的 cos²θ 低於此值時，從這麼高的角度看不出高度
  maxRoll: 12,         // 手機歪斜超過此角度（度）時不採計外框比例
  flatAt: 72,          // θ* 高於此角度（度）視為扁平，建議正上方俯拍
  foodFlat: 0.12,      // 餐點高度低於寬度的此比例，建議正上方俯拍
  foodTall: 0.65,      // 高於此比例，建議低角度側拍；介於中間建議斜 45°
  tallRatio: 1.8,      // 高度達深度的這個倍數視為瘦高，建議接近水平
  halfBand: 8,         // 一般建議區間的半寬（度）
  switchAt: 10,        // 新舊建議的中心差超過此角度（度）才考慮更換
  switchAfter: 4,      // 連續幾次都傾向新建議才更換，避免指示跳動
  subjectSwitch: 4,    // 連續幾次看到不同主體才換主體
  keepLost: 20000,     // 主體暫時看不到時，建議保留多久（毫秒）
};

const DEG = 180 / Math.PI;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ── 物體種類（EfficientDet-Lite0 的 80 類 COCO 標籤） ──
// 欄位：[中文名稱, 類型, 典型高寬比（可省略，只在看不出高度時當參考）]
// 類型 person／animal／vehicle／front／round 有固定的建議角度；shape 由形狀推算角度；
// food 依高矮分三種拍法。食物的細項（披薩、蛋糕…）常被認錯，所以一律叫「餐點」，不依名稱決定角度。
// 貓和狗常被模型互相認錯，而建議角度相同，所以都顯示「寵物」。
const KINDS = {
  person: ['人', 'person'],
  bird: ['鳥', 'animal'], cat: ['寵物', 'animal'], dog: ['寵物', 'animal'], horse: ['馬', 'animal'],
  sheep: ['羊', 'animal'], cow: ['牛', 'animal'], elephant: ['大象', 'animal'], bear: ['熊', 'animal'],
  zebra: ['斑馬', 'animal'], giraffe: ['長頸鹿', 'animal'], 'teddy bear': ['玩偶', 'animal'],
  bicycle: ['腳踏車', 'vehicle'], car: ['汽車', 'vehicle'], motorcycle: ['機車', 'vehicle'],
  airplane: ['飛機', 'vehicle'], bus: ['公車', 'vehicle'], train: ['火車', 'vehicle'],
  truck: ['卡車', 'vehicle'], boat: ['船', 'vehicle'],
  'traffic light': ['紅綠燈', 'front'], 'fire hydrant': ['消防栓', 'front'],
  'stop sign': ['停車標誌', 'front'], 'parking meter': ['停車計時器', 'front'],
  tv: ['螢幕', 'front'], clock: ['時鐘', 'front'], refrigerator: ['冰箱', 'front'],
  oven: ['烤箱', 'front'], microwave: ['微波爐', 'front'], toilet: ['馬桶', 'front'],
  bench: ['長椅', 'front'], chair: ['椅子', 'front'], couch: ['沙發', 'front'],
  sandwich: ['餐點', 'food'], 'hot dog': ['餐點', 'food'], cake: ['餐點', 'food'],
  bottle: ['瓶子', 'shape', 2.5], 'wine glass': ['酒杯', 'shape', 2.2], vase: ['花瓶', 'shape', 1.8],
  umbrella: ['雨傘', 'shape'], 'potted plant': ['盆栽', 'shape', 1.4], cup: ['杯子', 'shape', 1.1],
  pizza: ['餐點', 'food'], book: ['書', 'shape', 0.1], keyboard: ['鍵盤', 'shape', 0.08],
  'cell phone': ['手機', 'shape', 0.08], remote: ['遙控器', 'shape', 0.1], mouse: ['滑鼠', 'shape', 0.4],
  knife: ['刀子', 'shape', 0.05], fork: ['叉子', 'shape', 0.05], spoon: ['湯匙', 'shape', 0.08],
  scissors: ['剪刀', 'shape', 0.05], toothbrush: ['牙刷', 'shape', 0.08], frisbee: ['飛盤', 'shape', 0.1],
  tie: ['領帶', 'shape', 0.05], skis: ['滑雪板', 'shape', 0.05], snowboard: ['滑雪單板', 'shape', 0.05],
  skateboard: ['滑板', 'shape', 0.2], surfboard: ['衝浪板', 'shape', 0.08],
  'baseball bat': ['球棒', 'shape', 0.08], 'tennis racket': ['網球拍', 'shape', 0.05],
  bowl: ['餐點', 'food'], banana: ['香蕉', 'shape', 0.3], apple: ['蘋果', 'round'],
  orange: ['柳橙', 'round'], broccoli: ['餐點', 'food'], carrot: ['餐點', 'food'],
  donut: ['餐點', 'food'], laptop: ['筆記型電腦', 'shape', 0.7], toaster: ['烤吐司機', 'shape'],
  sink: ['水槽', 'shape', 0.3], bed: ['床', 'shape', 0.4], 'dining table': ['桌子', 'shape', 0.6],
  backpack: ['背包', 'shape'], handbag: ['手提包', 'shape'], suitcase: ['行李箱', 'shape'],
  'sports ball': ['球', 'round'], kite: ['風箏', 'shape'], 'baseball glove': ['棒球手套', 'shape'],
  'hair drier': ['吹風機', 'shape'],
};

/** 常當成背景或擺放面的物體，畫面中有其他東西時不優先當主體 */
const SURFACES = new Set(['bed', 'couch', 'bench', 'chair', 'sink', 'fork', 'knife', 'spoon']);

export const KNOWN_CLASSES = Object.keys(KINDS);
export const MANUAL = 'manual'; // 使用者點選、偵測模型不認得的主體
export const TABLETOP = 'tabletop'; // 同上，但看得出是在餐桌上
const FOOD = 'food';
const TABLE = 'dining table';

/** 畫面看起來是不是餐桌：認出桌子、食物或餐具 */
export function looksLikeTable(dets) {
  return dets.some((d) => d.cls === TABLE || classInfo(d.cls).kind === 'food' || /^(fork|knife|spoon|cup|wine glass)$/.test(d.cls));
}

/** 物體種類 → { name, kind, ratio } */
export function classInfo(cls) {
  if (cls === FOOD) return { name: '餐點', kind: 'food', ratio: null };
  if (cls === TABLETOP) return { name: '你點的主體', kind: 'food', ratio: null };
  const k = KINDS[cls];
  if (!k) return { name: cls === MANUAL ? '你點的主體' : '主體', kind: 'shape', ratio: null };
  return { name: k[0], kind: k[1], ratio: k[2] ?? null };
}

// ── 外框工具（座標皆為影像寬高的比例，左上為原點） ──
export function iou(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

const holds = (b, p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;

/** 外框碰到畫面哪些邊 */
export function cutSides(b) {
  return {
    left: b.x <= S.edge, right: b.x + b.w >= 1 - S.edge,
    top: b.y <= S.edge, bottom: b.y + b.h >= 1 - S.edge,
  };
}
const isCut = (b) => Object.values(cutSides(b)).some(Boolean);

/** 使用者點的位置落在哪個偵測結果上；重疊時取最小的外框 */
export function detectionAt(dets, point) {
  const hit = dets.filter((d) => holds(d.box, point));
  return hit.sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0] || null;
}

/** 從偵測結果挑主體：越大、越靠近中央越優先；已在追蹤的主體有加成，避免跳來跳去 */
export function pickSubject(dets, prev = null) {
  let best = null;
  let bestScore = 0;
  for (const d of dets) {
    if (d.cls === TABLE) continue; // 桌子是背景，想拍的是桌上的東西
    const cx = d.box.x + d.box.w / 2 - 0.5;
    const cy = d.box.y + d.box.h / 2 - 0.5;
    let s = Math.sqrt(d.box.w * d.box.h) * Math.exp(-(cx * cx + cy * cy) / 0.12) * d.score;
    if (SURFACES.has(d.cls)) s *= 0.25;
    if (prev && prev.box && iou(prev.box, d.box) > 0.3) s *= 2;
    if (s > bestScore) { best = d; bestScore = s; }
  }
  return best;
}

// ── 形狀推算 ─────────────────────────────────
/** 從水平往下看主體的角度（度）：手機往下傾的角度，加上主體在畫面中偏下的角度 */
export function viewAngle(elev, box, aspect) {
  const long = Math.max(aspect, 1);              // 以影像高度為 1，長邊的長度
  const focal = long / 2 / Math.tan(S.longSideFov / 2 / DEG);
  const off = box.y + box.h / 2 - 0.5;
  return -elev + Math.atan(off / focal) * DEG;
}

/** 累積不同角度的觀測，以帶先驗的最小平方法估計 h = H/W、d = D/W */
export class ShapeEstimator {
  constructor() { this.bins = new Map(); }

  /** theta：往下看的角度（度，負值代表由下往上看）；ratio：外框高／寬（同一尺度） */
  add(theta, ratio) {
    const t = Math.abs(theta);
    if (t > 90 || !(ratio > 0)) return;
    const key = Math.round(t / S.binSize);
    const b = this.bins.get(key);
    if (b) {
      b.n += 1;
      const k = Math.max(1 / b.n, 0.15);          // 先取平均，之後緩慢更新
      b.t += (t - b.t) * k;
      b.r += (ratio - b.r) * k;
    } else {
      this.bins.set(key, { n: 1, t, r: ratio });
    }
  }

  /** 回傳 { h, d }；資料不足以判斷高度時回傳 null。typical 為該種類的典型高寬比（可為 null） */
  solve(typical = null) {
    let hh = 0; let hd = 0; let dd = S.depthPrior;
    let bh = 0; let bd = S.depthPrior;            // 先驗：深度與寬度相近（d = 1）
    for (const { t, r } of this.bins.values()) {
      const c = Math.cos(t / DEG);
      const s = Math.sin(t / DEG);
      hh += c * c; hd += c * s; dd += s * s;
      bh += c * r; bd += s * r;
    }
    if (typical == null && hh < S.minHeightInfo) return null;
    if (typical != null) { hh += S.heightPrior; bh += S.heightPrior * typical; }
    const det = hh * dd - hd * hd;
    if (det <= 0) return null;
    let h = (bh * dd - bd * hd) / det;
    let d = (bd * hh - bh * hd) / det;
    if (h < 0) { h = 0; d = bd / dd; }
    if (d < 0.05) { d = 0.05; h = Math.max(0, (bh - hd * d) / hh); }
    return { h, d };
  }
}

// ── 建議角度 ─────────────────────────────────
const LEVEL = {
  person: {
    min: -5, max: 5, name: '平視',
    pose: '把手機舉到與對方眼睛同高，保持直立。',
    why: '鏡頭與眼睛同高，比例最自然。想要姿勢建議請切到「人像」場景。',
  },
  animal: {
    min: -8, max: 8, name: '與眼睛同高',
    pose: '蹲下或趴下，把手機降到牠的眼睛高度。',
    why: '進入牠的視角，表情與眼神最完整。',
  },
  vehicle: {
    min: -5, max: 8, name: '低角度平拍',
    pose: '蹲低，把手機降到車頭燈左右的高度。',
    why: '低一點的視角讓車身有份量，輪廓也不會被壓扁。',
  },
  front: {
    min: -8, max: 5, name: '正面平視',
    pose: '把手機移到與它中心同高，正對著拍。',
    why: '重點在正面，正對著拍線條才不會變形。',
  },
  round: {
    min: -53, max: -37, name: '往下約 45°',
    pose: '手機舉到主體斜上方往下拍，讓主體留在畫面中央。',
    why: '圓球形的東西從哪個角度看輪廓都一樣，斜 45° 能同時帶到主體和它所在的桌面或地面。',
  },
};

/** 餐點的三種拍法，與「美食」場景一致 */
const FOOD_SHOTS = {
  flat: {
    min: -90, max: -80, name: '正上方俯拍',
    pose: '把手機移到餐點正上方，螢幕朝上放平。',
    why: '扁平的餐點從正上方看，擺盤最完整。',
  },
  mid: {
    min: -55, max: -35, name: '斜拍 45°',
    pose: '像坐著用餐時的視線，從斜上方往下拍。',
    why: '碗盤裝的餐點，斜 45° 能同時看到正面的份量和頂面的料。',
  },
  tall: {
    min: -25, max: -5, name: '低角度側拍',
    pose: '把手機降到接近桌面，略高於餐點往下拍。',
    why: '有高度的餐點重點在側面的層次，太高只看得到頂面。',
  },
};

/**
 * 依種類與形狀產生建議。shape 為 { h, d } 或 null。
 * 回傳可直接當成角度預設使用的物件；資料不足時回傳 null。
 */
export function recommend(cls, shape) {
  const { kind } = classInfo(cls);
  if (kind === 'food') {
    const ratio = shape ? shape.h / Math.max(shape.d, 0.5) : null; // 量不到高矮時用最通用的斜 45°
    const type = ratio == null || (ratio >= S.foodFlat && ratio < S.foodTall) ? 'mid' : ratio < S.foodFlat ? 'flat' : 'tall';
    return { id: `food-${type}`, orbit: true, ...FOOD_SHOTS[type] };
  }
  if (kind !== 'shape') return { id: `auto-${kind}`, orbit: true, ...LEVEL[kind] };
  if (!shape) return null;

  const { h, d } = shape;
  const best = Math.atan2(d, h) * DEG;
  const size = `估計高度約為寬度的 ${h < 0.05 ? '0' : h.toFixed(1)} 倍`;

  if (best >= S.flatAt) {
    return {
      id: 'auto-flat', orbit: true, min: -90, max: -80, name: '正上方俯拍',
      pose: '把手機移到主體正上方，螢幕朝上放平。',
      why: `${size}，屬於扁平的東西，從正上方看得最完整。`,
    };
  }
  if (h >= S.tallRatio * d) {
    return {
      id: 'auto-tall', orbit: true, min: -15, max: 0, name: '接近平視',
      pose: '把手機降到主體中間的高度，保持直立。',
      why: `${size}，屬於瘦高的東西，接近平視垂直線才不會變形。`,
    };
  }
  const centre = clamp(Math.round(best / 5) * 5, 30, 70);
  return {
    id: 'auto-mid', orbit: true, min: -centre - S.halfBand, max: -centre + S.halfBand,
    name: `往下約 ${centre}°`,
    pose: '手機舉到主體斜上方往下拍，讓主體留在畫面中央。',
    why: `${size}，往下約 ${centre}° 能同時看到正面與頂面。`,
  };
}

const centreOf = (r) => (r.min + r.max) / 2;

/**
 * 追蹤一個主體：累積形狀觀測、投票決定種類、讓建議穩定不跳動。
 * 每次偵測後呼叫 update()，再讀取 rec（目前建議）、box、cls、lost。
 */
export class SubjectTracker {
  constructor() { this.reset(); }

  reset() {
    this.votes = new Map();
    this.shape = new ShapeEstimator();
    this.box = null;
    this.cls = null;
    this.rec = null;
    this.lost = false;
    this.lastSeen = 0;
    this.needLower = false;
    this.pending = 0;
    this.strangers = 0;
  }

  /** det：{ cls, score, box } 或 null；ctx：{ now, elev, roll, aspect }，沒有感測器時 elev 為 null */
  update(det, { now, elev = null, roll = 0, aspect }) {
    if (!det) {
      this.lost = true;
      if (this.box && now - this.lastSeen > S.keepLost) this.reset();
      return;
    }

    const cls = classInfo(det.cls).kind === 'food' && det.cls !== TABLETOP ? FOOD : det.cls;
    // 換了一個東西：種類沒見過、位置也對不上，連續數次才算
    if (this.box && !this.votes.has(cls) && iou(this.box, det.box) < 0.2) {
      this.strangers += 1;
      if (this.strangers < S.subjectSwitch) return;
      this.reset();
    }
    this.strangers = 0;

    this.votes.set(cls, (this.votes.get(cls) || 0) + det.score);
    this.cls = [...this.votes].sort((a, b) => b[1] - a[1])[0][0];
    this.box = det.box;
    this.lost = false;
    this.lastSeen = now;

    // 被畫面切到、或手機歪斜時，外框比例不可信，不採計
    const steep = elev != null && Math.abs(elev) > 60;
    if (elev != null && !isCut(det.box) && (steep || Math.abs(roll) <= S.maxRoll)) {
      this.shape.add(viewAngle(elev, det.box, aspect), det.box.h / (det.box.w * aspect));
    }
    this.settle();
  }

  settle() {
    const info = classInfo(this.cls);
    const shape = info.kind === 'shape' || info.kind === 'food' ? this.shape.solve(info.ratio) : null;
    const next = recommend(this.cls, shape);
    this.needLower = !next && this.shape.bins.size > 0;
    if (!next) return;
    if (!this.rec) { this.rec = next; this.pending = 0; return; }

    const differs = next.id !== this.rec.id
      ? Math.abs(centreOf(next) - centreOf(this.rec)) >= 5
      : Math.abs(centreOf(next) - centreOf(this.rec)) > S.switchAt;
    this.pending = differs ? this.pending + 1 : 0;
    if (this.pending >= S.switchAfter) { this.rec = next; this.pending = 0; }
  }
}

// ── 大小與位置的建議 ─────────────────────────
/**
 * ctx：{ angleOk 角度是否已到位, steep 是否為俯拍, mirrored 是否為前鏡頭鏡像預覽 }
 * 回傳 [{ id, text }]，重要的排前面；沒有問題時為空陣列。
 */
export function frameAdvice(box, { angleOk = false, steep = false, mirrored = false } = {}) {
  const out = [];
  const add = (id, text) => out.push({ id, text });
  const cut = cutSides(box);
  const size = Math.max(box.w, box.h);
  const [left, right] = mirrored ? ['右', '左'] : ['左', '右'];
  const [up, down] = steep ? ['前', '後'] : ['上', '下'];

  if (size > S.big || (cut.left && cut.right) || (cut.top && cut.bottom)) {
    add('tooBig', '主體太滿：退後一點，四周留一些空間');
    return out;
  }
  if (cut.left) add('cut', `主體左右被切到：手機往${left}移`);
  else if (cut.right) add('cut', `主體左右被切到：手機往${right}移`);
  else if (cut.top) add('cut', `主體被切到：手機往${up}移，或退後一點`);
  else if (cut.bottom) add('cut', `主體被切到：手機往${down}移，或退後一點`);
  if (out.length) return out;

  if (size < S.small) add('tooSmall', `主體只佔畫面約 ${Math.round(size * 100)}%：再靠近一點`);

  const dx = box.x + box.w / 2 - 0.5;
  const dy = box.y + box.h / 2 - 0.5;
  if (Math.abs(dx) > S.offCentre) add('offX', `主體太偏${dx < 0 ? left : right}：手機往${dx < 0 ? left : right}移一點`);
  // 角度還沒到位時，調整角度本來就會讓主體上下移動，先不提醒
  if (angleOk && Math.abs(dy) > S.offCentre) {
    const side = dy < 0 ? up : down;
    add('offY', `主體太偏${dy < 0 ? '上' : '下'}：角度不變，手機往${side}平移`);
  }
  return out;
}

/** 由分割遮罩（每像素 0–1 的信心值）求主體外框，去掉邊緣 1% 的雜點；抓不到合理主體時回傳 null */
export function boxFromMask(mask, width, height, threshold = 0.5) {
  const cols = new Uint32Array(width);
  const rows = new Uint32Array(height);
  let n = 0;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (mask[i] > threshold) { cols[x]++; rows[y]++; n++; }
    }
  }
  const area = n / (width * height);
  if (area < 0.003 || area > 0.85) return null;
  const range = (hist) => {
    const trim = n * 0.01;
    let lo = 0; let hi = hist.length - 1;
    for (let sum = hist[lo]; sum <= trim; sum += hist[lo]) lo++;
    for (let sum = hist[hi]; sum <= trim; sum += hist[hi]) hi--;
    return [lo, hi + 1];
  };
  const [x0, x1] = range(cols);
  const [y0, y1] = range(rows);
  return { x: x0 / width, y: y0 / height, w: (x1 - x0) / width, h: (y1 - y0) / height };
}
