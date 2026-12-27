import { SCENES, GRIDS } from './scenes.js';
import { TIP_GROUPS, REFERENCES } from './tips.js';
import {
  upVector, smooth, elevation, rollDeviation, flatTilt, coach, message, formatAngle,
  ROLL_TOL, DEG,
} from './angle.js';
import { loadPortrait, loadObjects, loadSegmenter } from './detect.js';
import { FILTERS, cssFilter, applyFilter } from './filters.js';
import { SKIN_FILTERS, NO_TONE, SkinRenderer, sampleSkin } from './skin.js';
import { faceFrame, smoothFrame, amounts } from './reshape.js';
import { POSES, POSE_GROUPS, poseSvg, matchPose } from './poses.js';
import {
  SubjectTracker, MANUAL, TABLETOP, looksLikeTable, classInfo, pickSubject, detectionAt, frameAdvice, cutSides, boxFromMask,
} from './subject.js';
import {
  analysePose, analyseFace, analyseLight, faceSize, sharpness, shotScore, advise, Stabiliser, HEIGHT_HINT, FACE,
  T as PORTRAIT,
} from './portrait.js';

// ── 介面設計參數 ─────────────────────────────
const SMOOTHING = 0.22;        // 感測器平滑係數
const FLAT_OK = 3;             // 圓形水平儀視為「已放平」的角度（度）
const BUBBLE_FULL = 15;        // 圓形水平儀滿刻度（度）
const SHAKE_LIMIT = 9;         // 轉動速率超過此值視為晃動（度／秒）
const SPEAK_GAP = 4000;        // 兩次語音提示的最短間隔（毫秒）
const SUB_ROTATE = 7000;       // 第二行提示輪播間隔（毫秒）
const TIMERS = [0, 3, 10];
const DETECT_GAP = 200;        // 兩次人物偵測的最短間隔（毫秒）
const DETECT_DUTY = 3;         // 偵測間隔至少是單次耗時的幾倍，避免畫面卡頓
const NO_PERSON_AFTER = 1500;  // 連續這麼久沒偵測到人才顯示「沒有偵測到人」（毫秒）
const SKIN_GAP = 700;          // 只為了取膚色而偵測臉部時的間隔（毫秒）
const SKIN_SIDES = [1280, 960, 640]; // 膚色濾鏡預覽的長邊上限（像素），手機跟不上時往下降
const FACE_HOLD = 400;         // 臉暫時沒偵測到時，臉型調整保持多久才淡出（毫秒）
const FACE_FADE = 250;         // 臉型調整淡入、淡出的時間（毫秒）
const SKIN_SLOW = 45;          // 平均每格超過這麼多毫秒就視為跟不上
const LIGHT_SIDE = 320;        // 分析臉部光線時，畫面縮小到長邊這麼多像素
const BURST = 5;               // 人像連拍張數，自動挑最好的一張
const BURST_GAP = 160;         // 連拍每張至少間隔（毫秒）
const PERSON_RUNS = 3;         // 自動場景連續幾次以人為主體，就切到人像
const PERSON_GONE = 8000;      // 由自動切過來的人像，多久沒看到人就切回自動（毫秒）
const TOAST_MS = 1700;         // 操作回饋顯示多久（毫秒）
const GLOW_MS = 2600;          // 點選後，主體亮起多久（毫秒）
const TAP_BOX_MS = 5000;       // 點選的主體外框與大小位置建議顯示多久（毫秒）
const RESEGMENT_AT = 12;       // 點選主體後，手機角度每改變這麼多度就重新量一次外框
const RESEGMENT_SCALE = 2.5;   // 重新量到的外框寬度與前次相差超過這個倍數就不採用

// 包成 Android App 時由原生端注入；在一般瀏覽器中為 null
const native = window.PhotoCoachNative || null;

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const $ = (id) => document.getElementById(id);
const make = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const ui = {
  stage: $('stage'), view: $('view'), video: $('video'), frame: $('frame'), grid: $('grid'),
  level: $('level'), levelLine: $('levelLine'), bubble: $('bubble'), bubbleDot: $('bubbleDot'),
  gauge: $('gauge'), band: $('gaugeBand'), marker: $('gaugeMarker'), read: $('gaugeRead'),
  scenes: $('scenes'), presets: $('presets'), hint: $('hint'),
  coach: $('coach'), main: $('coachMain'), sub: $('coachSub'), subTag: $('subTag'), subText: $('subText'),
  shutter: $('shutter'), gridName: $('gridName'), timerName: $('timerName'), voiceName: $('voiceName'),
  btnVoice: $('btnVoice'), countdown: $('countdown'), flash: $('flash'),
  welcome: $('welcome'), note: $('welcomeNote'),
  tips: $('tipsPanel'), tipCats: $('tipCats'), tipList: $('tipList'), tipSearch: $('tipSearch'),
  review: $('review'), reviewImg: $('reviewImg'), reviewMeta: $('reviewMeta'),
  btnShare: $('btnShare'), btnSave: $('btnSave'),
  toast: $('toast'), toastTitle: $('toastTitle'), toastText: $('toastText'), ring: $('tapRing'), thumb: $('subjectThumb'),
  topbar: document.querySelector('.topbar'), faceTools: $('faceTools'), compare: $('compare'),
  filters: $('filters'), btnFilter: $('btnFilter'), filterName: $('filterName'),
  skinView: $('skinView'), pip: $('posePip'), pipFigure: $('pipFigure'), pipScore: $('pipScore'),
  poses: $('posePanel'), poseList: $('poseList'), poseCats: $('poseCats'), poseGrid: $('poseGrid'), poseDetail: $('poseDetail'),
  poseFigure: $('poseFigure'), poseName: $('poseName'), poseSay: $('poseSay'), poseWhy: $('poseWhy'), poseUse: $('poseUse'),
  model: $('coachModel'), modelTag: $('modelTag'), modelText: $('modelText'), skeleton: $('skeleton'),
};

/** 開啟時沿用上次自己選的場景 */
const FIRST = SCENES.find((s) => s.id === readPref('scene')) || SCENES[0];

const state = {
  scene: FIRST,
  preset: FIRST.presets[0],
  grid: FIRST.grid,
  viaAuto: false,      // 目前的人像場景是由「自動」切過來的
  zoom: 1,
  canZoom: false,
  shooting: false,
  facing: 'environment',
  autoFront: false,
  stream: null,
  up: null,
  lastSensor: 0,
  shake: 0,
  elev: null,
  voice: false,
  timer: 0,
  busy: false,
  wasOk: null,
  offSince: 0,
  lastSpoken: 0,
  lastText: 0,
  subIndex: 0,
  tipCat: 'scene',
  photo: null,
  noticeUntil: 0,
  sensorNotice: false,
  started: false,
  filter: FILTERS[0],
  pose: null,          // 選用中的姿勢範例
  compare: false,      // 正按住「看原圖」
};

// ── 操作回饋 ─────────────────────────────────
let toastTimer = 0;

/** 在畫面中央短暫說明剛才按了什麼、會有什麼效果 */
function toast(title, text = '') {
  ui.toastTitle.textContent = title;
  ui.toastText.textContent = text;
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ui.toast.hidden = true; }, TOAST_MS);
}

/** 標示手指點到的位置；mode：busy 分析中、hit 選到了、miss 沒抓到 */
function showRing(mode, clientX, clientY) {
  if (clientX != null) {
    const r = ui.stage.getBoundingClientRect();
    ui.ring.style.left = `${clientX - r.left}px`;
    ui.ring.style.top = `${clientY - r.top}px`;
  }
  ui.ring.hidden = false;
  ui.ring.className = '';
  void ui.ring.offsetWidth; // 重新播放動畫
  ui.ring.className = mode;
}

// ── 場景、角度、格線 ─────────────────────────
function chip(label, pressed, onClick) {
  const b = make('button', 'chip', label);
  b.type = 'button';
  b.setAttribute('aria-pressed', String(pressed));
  b.addEventListener('click', onClick);
  return b;
}

function renderScenes() {
  ui.scenes.replaceChildren(...SCENES.map((s) => chip(s.name, s === state.scene, () => pickScene(s))));
}

/** 使用者自己點場景：記住選擇，下次開啟沿用 */
function pickScene(scene) {
  // 自動切到人像後又點回「自動」，代表這次不想拍人，先不再切換
  auto.stay = Boolean(scene.auto) && state.viaAuto;
  state.viaAuto = false;
  writePref('scene', scene.id);
  if (!ui.filters.hidden) toggleFilters(); // 收起美肌面板，露出新場景的拍法
  selectScene(scene);
  toast(scene.name, scene.auto ? '對準或點一下想拍的東西' : `拍法：${scene.presets.map((p) => p.name).join('、')}`);
}

function renderPresets() {
  if (state.scene.auto) {
    const chips = [chip(state.preset.name, !state.preset.pending, () => {})];
    if (auto.tracker.box || auto.manual) chips.push(chip('重新判斷', false, () => {
      restartSubject();
      toast('重新判斷', '對準或點一下想拍的東西');
    }));
    ui.presets.replaceChildren(...chips);
    return;
  }
  const chips = state.scene.presets.map((p) => chip(p.name, p === state.preset, () => {
    selectPreset(p);
    toast(p.name, describeRange(p));
  }));
  if (state.scene.person) {
    chips.push(chip(state.pose ? `姿勢：${state.pose.name}` : '姿勢範例', Boolean(state.pose), () => openPoses(state.pose)));
    if (state.canZoom) chips.push(chip('2 倍', state.zoom === 2, async () => {
      await setZoom(state.zoom === 2 ? 1 : 2);
      if (state.canZoom) toast(`${state.zoom} 倍`, state.zoom === 2 ? '退後一點拍，臉比較不變形' : '恢復一般倍率');
    }));
    const toggle = chip(det.on ? '人物偵測 開' : '人物偵測 關', det.on, toggleDetection);
    toggle.classList.add('toggle');
    chips.push(toggle);
  }
  ui.presets.replaceChildren(...chips);
}

function selectScene(scene) {
  state.scene = scene;
  state.grid = scene.grid;
  resetSubject();
  if (!scene.person && state.zoom !== 1) setZoom(1);
  if (!scene.person) state.pose = null;
  renderPip();
  syncBeauty();
  renderScenes();
  selectPreset(scene.presets[0]);
  drawGrid();
  syncDetection();

  // 自拍場景自動切到前鏡頭，離開時切回來
  if (!state.stream) return;
  if (scene.facing === 'user' && state.facing !== 'user') {
    state.autoFront = true;
    setFacing('user');
  } else if (scene.facing !== 'user' && state.autoFront) {
    state.autoFront = false;
    setFacing('environment');
  }
}

function selectPreset(preset) {
  state.preset = preset;
  state.subIndex = 0;
  state.wasOk = null;
  renderPresets();
  updateBand();
  showSub();
  if (!sensorLive()) showStaticCoach();
}

const GRID_LINES = {
  thirds: [[33.333, 0, 33.333, 100], [66.667, 0, 66.667, 100], [0, 33.333, 100, 33.333], [0, 66.667, 100, 66.667]],
  phi: [[38.197, 0, 38.197, 100], [61.803, 0, 61.803, 100], [0, 38.197, 100, 38.197], [0, 61.803, 100, 61.803]],
  diagonal: [[0, 0, 100, 100], [100, 0, 0, 100]],
  cross: [[50, 0, 50, 100], [0, 50, 100, 50]],
  off: [],
};

function drawGrid() {
  const ns = 'http://www.w3.org/2000/svg';
  ui.grid.replaceChildren(...GRID_LINES[state.grid].map(([x1, y1, x2, y2]) => {
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', x1); l.setAttribute('y1', y1);
    l.setAttribute('x2', x2); l.setAttribute('y2', y2);
    return l;
  }));
  ui.gridName.textContent = GRIDS.find((g) => g.id === state.grid).name;
}

function nextGrid() {
  const i = GRIDS.findIndex((g) => g.id === state.grid);
  const next = GRIDS[(i + 1) % GRIDS.length];
  state.grid = next.id;
  drawGrid();
  toast(`格線：${next.name}`, next.note);
}

// ── 濾鏡 ─────────────────────────────────────
// 顏色濾鏡：預覽用 CSS filter，存檔時用同一組公式算像素。
// 膚色濾鏡：預覽與存檔都用 WebGL，只調整皮膚。
const ALL_FILTERS = [FILTERS[0], ...SKIN_FILTERS.map((f) => ({ ...f, ops: [] })), ...FILTERS.slice(1)];
const filterOn = (f) => f.ops.length > 0 || Boolean(f.skin);

function renderFilters() {
  ui.filters.replaceChildren(...ALL_FILTERS.map((f) => chip(f.name, f === state.filter, () => {
    setFilter(f);
    if (state.filter === f) toast(f.name, f.note);
  })));
}

function setFilter(filter) {
  state.filter = filter;
  ui.video.style.filter = cssFilter(filter.ops);
  writePref('filter', filter.id);
  renderFilters();
  syncBeauty();
}

// ── 臉型調整 ─────────────────────────────────
/** 滑桿值 0–100，會記住 */
const beauty = { size: savedLevel('size'), slim: savedLevel('slim') };
/** 即時追蹤的臉：frame 平滑後的位置、strength 目前強度（淡入淡出用） */
const track = { found: null, at: -Infinity, seen: -Infinity, next: 0, cost: 0, frame: null, strength: 0, drawnAt: 0 };

function savedLevel(key) {
  const v = Number(readPref(`face-${key}`));
  return v >= 0 && v <= 100 ? v : 0;
}

/** 以人臉為主的場景才提供臉型調整，其他場景不必一直找臉 */
const faceScene = () => Boolean(state.scene.person) || state.facing === 'user' || state.scene.id === 'group';
const reshaping = () => faceScene() && (beauty.size > 0 || beauty.slim > 0);
/** 需要用 WebGL 重畫畫面（膚色或臉型） */
const usesGl = () => Boolean(state.filter.skin) || reshaping();

/** 場景、鏡頭、濾鏡或滑桿改變後，讓按鈕、滑桿與預覽跟上 */
function syncBeauty() {
  const face = faceScene();
  const open = !ui.filters.hidden;
  ui.faceTools.hidden = !open || !face;
  ui.topbar.classList.toggle('beauty', open && face);
  for (const [key, id] of [['size', 'faceSize'], ['slim', 'faceSlim']]) {
    $(id).value = String(beauty[key]);
    $(`${id}Out`).textContent = String(beauty[key]);
  }
  ui.filterName.textContent = filterOn(state.filter) ? state.filter.name : face ? '美肌' : '濾鏡';
  ui.btnFilter.classList.toggle('on', filterOn(state.filter) || reshaping());
  ui.skinView.style.filter = cssFilter(state.filter.ops); // 重畫的畫面蓋在影像上，顏色濾鏡也要套到它
  if (!usesGl()) ui.skinView.hidden = true;
  skinGl.drawn = -1; // 立即重畫，不等下一格影像
  syncDetection();
}

function setBeauty(key, value) {
  beauty[key] = value;
  writePref(`face-${key}`, String(value));
  syncBeauty();
}

/** 在目前這一格影像上找臉，讓變形和畫面同步；找臉較慢的手機會自動隔幾格才找一次 */
function trackFace(v, now) {
  const engine = det.engines.portrait;
  if (engine && now >= track.next) {
    const t0 = performance.now();
    track.found = engine.face(v);
    const t1 = performance.now();
    track.cost += (t1 - t0 - track.cost) * 0.2;
    track.at = t1;
    if (track.found) {
      const fresh = faceFrame(track.found.points, v.videoWidth / v.videoHeight);
      if (fresh) {
        track.frame = smoothFrame(now - track.seen < FACE_HOLD ? track.frame : null, fresh);
        track.seen = now;
      }
    }
    // 沒看到臉時放慢，避免白費電力
    track.next = t1 + (now - track.seen > 2000 ? 500 : track.cost);
  }
  const target = track.frame && now - track.seen < FACE_HOLD ? 1 : 0;
  const move = Math.min(100, now - track.drawnAt) / FACE_FADE;
  track.drawnAt = now;
  track.strength = target ? Math.min(1, track.strength + move) : Math.max(0, track.strength - move);
}

/** 目前的臉型強度，乘上淡入淡出 */
function warpNow() {
  const a = amounts(beauty);
  return { size: a.size * track.strength, slim: a.slim * track.strength };
}

/** 取得目前影像的臉：即時追蹤中就直接用它的結果，不重複運算 */
function faceOf(v) {
  if (reshaping() && performance.now() - track.at < 250) return track.found;
  return det.engines.portrait.face(v);
}

function bindBeauty() {
  for (const [key, id] of [['size', 'faceSize'], ['slim', 'faceSlim']]) {
    $(id).addEventListener('input', (e) => setBeauty(key, Number(e.target.value)));
  }
  const compare = (on) => {
    if (state.compare === on) return;
    state.compare = on;
    ui.video.style.filter = on ? 'none' : cssFilter(state.filter.ops);
    ui.skinView.style.visibility = on ? 'hidden' : '';
  };
  ui.compare.addEventListener('pointerdown', () => compare(true));
  for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) ui.compare.addEventListener(t, () => compare(false));
  ui.compare.addEventListener('contextmenu', (e) => e.preventDefault());
}

/** 目前畫面中這個人的膚色與範圍，由臉部與人體偵測更新 */
const look = { centre: null, faceWidth: 0.2, box: null };
const skinGl = { view: null, photo: null, drawn: -1, level: 0, last: 0, gap: 0, frames: 0 };

/** 預覽跟不上時降低解析度；拍下的照片不受影響，仍是原尺寸 */
function paceSkin(now) {
  const gap = now - skinGl.last;
  skinGl.last = now;
  if (gap > 400) { // 剛開始或中斷過，不列入計算
    skinGl.frames = 0;
    return;
  }
  skinGl.frames += 1;
  skinGl.gap = skinGl.frames === 1 ? gap : skinGl.gap + (gap - skinGl.gap) * 0.08;
  if (skinGl.frames > 40 && skinGl.gap > SKIN_SLOW && skinGl.level < SKIN_SIDES.length - 1) {
    skinGl.level += 1;
    skinGl.frames = 0;
    skinGl.drawn = -1;
  }
}

/** 由臉部網格取膚色；img 為縮小的畫面像素 */
function measureSkin(points, img) {
  const faceWidth = Math.abs(points[FACE.right].x - points[FACE.left].x);
  const spots = [FACE.cheekLeft, FACE.cheekRight, FACE.forehead].map((i) => points[i]);
  return { faceWidth, centre: sampleSkin(img, spots, Math.max(1.5, faceWidth * img.width * 0.08)) };
}

function updateLook(points, img) {
  const m = measureSkin(points, img);
  look.faceWidth = m.faceWidth;
  if (!m.centre) return;
  const k = look.centre ? 0.3 : 1; // 平滑更新，避免色調閃動
  const old = look.centre || m.centre;
  look.centre = { cb: old.cb + (m.centre.cb - old.cb) * k, cr: old.cr + (m.centre.cr - old.cr) * k };
}

/** 人物範圍：所有看得到的關節點，四周留一些空間；沒有人時不限制 */
function personBox(lm) {
  const p = lm.filter((q) => q.visibility > PORTRAIT.visible);
  if (p.length < 5) return null;
  const xs = p.map((q) => q.x);
  const ys = p.map((q) => q.y);
  return [Math.min(...xs) - 0.1, Math.min(...ys) - 0.14, Math.max(...xs) + 0.1, Math.max(...ys) + 0.08];
}

function skinFailed(err) {
  console.warn('膚色濾鏡失敗', err);
  skinGl.view = null;
  skinGl.photo = null;
  beauty.size = 0;
  beauty.slim = 0;
  setFilter(FILTERS[0]);
  notify('這支手機無法使用膚色濾鏡與臉型調整，已改回原樣。', 5000);
}

/** 每一幀把套用膚色與臉型調整的畫面疊在相機畫面上 */
function drawSkin(now) {
  const v = ui.video;
  if (!usesGl() || v.readyState < 2 || !v.videoWidth || state.shooting) return;
  paceSkin(now);
  try {
    if (!skinGl.view || skinGl.view.lost) {
      if (skinGl.view) {                       // WebGL 環境遺失後需要新的畫布
        const fresh = ui.skinView.cloneNode();
        ui.skinView.replaceWith(fresh);
        ui.skinView = fresh;
      }
      skinGl.view = new SkinRenderer(ui.skinView);
    }
    if (v.currentTime === skinGl.drawn && !ui.skinView.hidden) return; // 沒有新畫面
    skinGl.drawn = v.currentTime;
    const warp = reshaping();
    if (warp) trackFace(v, now);
    const k = Math.min(1, SKIN_SIDES[skinGl.level] / Math.max(v.videoWidth, v.videoHeight));
    skinGl.view.render(v, Math.round(v.videoWidth * k), Math.round(v.videoHeight * k), state.filter.skin || NO_TONE, {
      ...look, face: warp ? track.frame : null, warp: warp ? warpNow() : null,
    });
    ui.skinView.classList.toggle('mirror', state.facing === 'user');
    ui.skinView.hidden = false;
  } catch (err) {
    skinFailed(err);
  }
}

/** 對拍下的照片套用膚色與臉型調整；points 為這張照片的臉部網格，沒有就在照片上重新找臉 */
function applySkin(canvas, points) {
  try {
    if (!points && det.engines.portrait) points = (det.engines.portrait.face(canvas) || {}).points || null;
    if (!skinGl.photo || skinGl.photo.lost) skinGl.photo = new SkinRenderer(document.createElement('canvas'));
    const gl = skinGl.photo;
    if (Math.max(canvas.width, canvas.height) > gl.maxSide) throw new Error('照片超過 WebGL 可處理的大小');
    const own = points ? measureSkin(points, lightFrame(canvas)) : null;
    const face = reshaping() ? (points && faceFrame(points, canvas.width / canvas.height)) || track.frame : null;
    gl.render(canvas, canvas.width, canvas.height, state.filter.skin || NO_TONE, {
      ...look, ...(own && own.centre ? own : {}), face, warp: face ? amounts(beauty) : null,
    });
    canvas.getContext('2d').drawImage(gl.canvas, 0, 0);
    gl.canvas.width = 1; // 用完即釋放大畫布
  } catch (err) {
    skinFailed(err);
  }
}

function toggleFilters() {
  const open = ui.filters.hidden;
  ui.filters.hidden = !open;
  ui.btnFilter.setAttribute('aria-expanded', String(open));
  syncBeauty();
}

// ── 第二行提示：姿勢 → 原因 → 場景技巧 輪播 ──
function subItems() {
  return [
    ['姿勢', state.preset.pose],
    ['原因', state.preset.why],
    ...state.scene.tips.map((t) => ['技巧', t]),
  ];
}

function showSub() {
  const items = subItems();
  const [tag, text] = items[state.subIndex % items.length];
  ui.subTag.textContent = tag;
  ui.subText.textContent = text;
}

function nextSub() {
  state.subIndex += 1;
  showSub();
}

// ── 角度的文字描述 ───────────────────────────
function describeAngle(elev) {
  const n = Math.round(elev);
  if (n === 0) return '鏡頭水平';
  return n > 0 ? `鏡頭往上 ${n}°` : `鏡頭往下 ${-n}°`;
}

function describeRange({ min, max }) {
  if (max <= 0) return `鏡頭往下 ${-max}°～${-min}°`;
  if (min >= 0) return `鏡頭往上 ${min}°～${max}°`;
  return `往下 ${-min}° 到往上 ${max}°`;
}

// ── 角度尺 ───────────────────────────────────
const pct = (deg) => ((90 - Math.max(-90, Math.min(90, deg))) / 180) * 100;

function updateBand() {
  ui.band.hidden = Boolean(state.preset.pending);
  const top = pct(state.preset.max);
  const height = Math.max(2.5, pct(state.preset.min) - top);
  ui.band.style.top = `${Math.min(top, 100 - height)}%`;
  ui.band.style.height = `${height}%`;
}

/** 主指示固定一行；較長的句子改用小一點的字 */
function setMain(text) {
  if (ui.main.textContent === text) return;
  ui.main.textContent = text;
  ui.main.classList.toggle('long', text.length > 15);
}

function showStaticCoach() {
  ui.coach.classList.remove('ok');
  ui.shutter.classList.remove('ready');
  setMain(state.preset.pending ? '對準要拍的東西' : `${state.scene.name}・${state.preset.name}`);
}

// ── 感測器 ───────────────────────────────────
const sensorLive = () => state.up !== null && performance.now() - state.lastSensor < 2000;

/** iOS 需在點擊事件內要求權限；其他平台沒有這個步驟，直接視為允許 */
async function askPermission(Evt) {
  if (!Evt) return false;
  if (typeof Evt.requestPermission !== 'function') return true;
  try {
    return (await Evt.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

function onOrientation(e) {
  if (e.beta == null || e.gamma == null) return;
  const u = upVector(e.beta, e.gamma);
  state.up = state.up ? smooth(state.up, u, SMOOTHING) : u;
  state.lastSensor = performance.now();
  if (state.sensorNotice) {
    state.sensorNotice = false;
    state.noticeUntil = 0;
    showHint('');
  }
}

function onMotion(e) {
  const r = e.rotationRate;
  if (!r || r.alpha == null) return;
  const speed = Math.hypot(r.alpha, r.beta, r.gamma);
  state.shake += (speed - state.shake) * 0.15;
}

function screenAngle() {
  const a = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
  return a * DEG;
}

// ── 每一幀更新畫面 ───────────────────────────
function tick(now) {
  requestAnimationFrame(tick);
  if (!state.stream) return;
  drawSkin(now);

  if (!sensorLive()) {
    ui.gauge.hidden = true;
    ui.level.hidden = true;
    ui.bubble.hidden = true;
    state.elev = null;
    return;
  }

  const elev = elevation(state.up, state.facing);
  const roll = rollDeviation(state.up);
  const c = coach(elev, roll, state.preset);
  state.elev = elev;

  ui.gauge.hidden = false;
  ui.marker.style.top = `${pct(elev)}%`;
  ui.gauge.classList.toggle('ok', c.pitch === 0 && !state.preset.pending);

  if (c.steep) {
    // 俯拍／仰拍：圓形水平儀，氣泡往偏高的一側移動
    ui.level.hidden = true;
    ui.bubble.hidden = false;
    const t = screenAngle();
    const sx = state.up.x * Math.cos(t) - state.up.y * Math.sin(t);
    const sy = state.up.x * Math.sin(t) + state.up.y * Math.cos(t);
    const k = 51 / Math.sin(BUBBLE_FULL * DEG);
    const len = Math.hypot(sx, sy) * k;
    const f = len > 51 ? 51 / len : 1;
    ui.bubbleDot.style.transform = `translate(${sx * k * f}px, ${-sy * k * f}px)`;
    ui.bubble.classList.toggle('ok', flatTilt(state.up) <= FLAT_OK);
  } else {
    ui.bubble.hidden = true;
    ui.level.hidden = false;
    ui.levelLine.style.transform = `rotate(${roll.toFixed(2)}deg)`;
    ui.level.classList.toggle('ok', Math.abs(roll) <= ROLL_TOL);
  }

  if (now - state.lastText > 120) {
    state.lastText = now;
    ui.read.textContent = formatAngle(elev);
    setMain(state.preset.pending ? '對準要拍的東西，我來算角度' : message(c));
    ui.coach.classList.toggle('ok', c.ok && !state.preset.pending);
    ui.shutter.classList.toggle('ready', c.ok && !state.preset.pending);
  }

  if (!state.preset.pending) announce(c, now);
}

function announce(c, now) {
  if (c.ok) {
    if (state.wasOk !== true) {
      speak('角度到位');
      if (native) native.haptic();
      else if (navigator.vibrate) navigator.vibrate(30);
    }
  } else {
    if (state.wasOk !== false) state.offSince = now;
    if (now - state.offSince > 1200 && now - state.lastSpoken > SPEAK_GAP) speak(message(c));
  }
  state.wasOk = c.ok;
}

const canSpeak = Boolean(native) || 'speechSynthesis' in window;

function speak(text) {
  if (!state.voice || !canSpeak) return;
  const words = text.replace(/°/g, '度');
  if (native) {
    native.speak(words);
  } else {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(words);
    u.lang = 'zh-TW';
    speechSynthesis.speak(u);
  }
  state.lastSpoken = performance.now();
}

function stopSpeaking() {
  if (native) native.stopSpeaking();
  else if ('speechSynthesis' in window) speechSynthesis.cancel();
}

// ── 偵測迴圈：人像場景看姿勢，自動場景看主體的大小與位置 ─────
const det = {
  on: readPref('detect') !== 'off',
  engines: { portrait: null, objects: null },
  failed: { portrait: false, objects: false },
  running: false,
  cycle: 0,
  pose: null,          // 最近一次的人體偵測結果
  face: { eyesClosed: false, lookingAway: false, size: null },
  light: {},
  closedRuns: 0,
  lastPerson: 0,
  framing: null,
  advice: [],          // 目前顯示中的建議
  index: 0,
  spoken: '',
  shown: '',
  stable: new Stabiliser(),
};

function readPref(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writePref(key, value) {
  try { localStorage.setItem(key, value); } catch { /* 無法儲存偏好設定時照常運作 */ }
}

/** 目前場景需要哪一種偵測；不需要時為 null */
function detectMode() {
  if (state.scene.auto) return 'objects';
  if (state.scene.person && det.on) return 'portrait';
  return usesGl() ? 'skin' : null; // 只為膚色與臉型調整找臉，不給建議
}

/** 各種偵測用到的模型 */
const ENGINE = { portrait: 'portrait', skin: 'portrait', objects: 'objects' };

function wantDetection() {
  const mode = detectMode();
  return state.started && Boolean(state.stream) && mode !== null && !det.failed[ENGINE[mode]]
    && document.visibilityState === 'visible';
}

function toggleDetection() {
  det.on = !det.on;
  det.failed.portrait = false;
  writePref('detect', det.on ? 'on' : 'off');
  toast(det.on ? '人物偵測開啟' : '人物偵測關閉', det.on ? '會看對方的取景、姿勢和光線' : '不再給人像建議，也不連拍選片');
  renderPresets();
  syncDetection();
}

/** 場景、開關、相機狀態改變時呼叫：需要就啟動偵測迴圈，不需要就清掉畫面 */
function syncDetection() {
  if (wantDetection()) {
    if (!det.running) {
      det.running = true;
      runDetection();
    }
  } else {
    clearDetection();
  }
  renderModel();
}

function clearDetection() {
  det.pose = null;
  det.framing = null;
  det.advice = [];
  det.closedRuns = 0;
  det.face = { eyesClosed: false, lookingAway: false, size: null };
  det.light = {};
  det.stable.reset();
  drawSkeleton(null);
}

const DETECT_NAME = { portrait: '人物偵測', objects: '物體辨識' };

async function loadEngine(mode) {
  if (mode === 'objects') return loadObjects();
  // 網址加上 ?delegate=CPU 或 ?delegate=GPU 可強制指定人像的推論方式（除錯用）
  const forced = new URLSearchParams(location.search).get('delegate');
  return loadPortrait(forced === 'CPU' || forced === 'GPU' ? forced : undefined);
}

function disableDetection(mode, reason) {
  det.failed[mode] = true;
  clearDetection();
  notify(`${DETECT_NAME[mode]}${reason}，其他功能不受影響。`, 6000);
}

/** 偵測迴圈：每一輪依目前場景決定跑哪一種偵測，不需要時結束 */
async function runDetection() {
  let errors = 0;
  while (wantDetection()) {
    const mode = detectMode();
    const kind = ENGINE[mode];
    if (!det.engines[kind]) {
      try {
        det.engines[kind] = await loadEngine(kind);
        // 先把點選用的模型載好，第一次點畫面就不用等
        if (kind === 'objects') setTimeout(() => loadSegmenter().catch(() => {}), 1500);
      } catch (err) {
        console.warn(`${DETECT_NAME[kind]}載入失敗`, err);
        disableDetection(kind, '無法啟動');
      }
      continue; // 載入期間場景可能已改變，重新判斷
    }
    if (state.shooting) { // 連拍選片時把運算資源讓出來
      await wait(100);
      continue;
    }
    const t0 = performance.now();
    try {
      if (mode === 'objects') detectSubject(t0);
      else if (mode === 'skin') detectSkin();
      else detectOnce(t0);
      errors = 0;
    } catch (err) {
      console.warn(`${DETECT_NAME[kind]}發生錯誤`, err);
      errors += 1;
      if (errors >= 5) disableDetection(kind, '發生錯誤，已停用');
    }
    await wait(Math.max(mode === 'skin' ? SKIN_GAP : DETECT_GAP, (performance.now() - t0) * DETECT_DUTY));
  }
  det.running = false;
  clearDetection();
  renderModel();
}

function detectSkin() {
  const v = ui.video;
  if (v.readyState < 2 || !v.videoWidth) return;
  const found = faceOf(v);
  look.box = null;
  if (found) updateLook(found.points, lightFrame(v));
}

function detectOnce(now) {
  const v = ui.video;
  if (v.readyState < 2 || !v.videoWidth) return;
  det.cycle += 1;

  // 人體與臉部輪流偵測，每一輪只跑一個模型
  if (det.cycle % 2 === 0 && det.pose) {
    const found = faceOf(v);
    const face = analyseFace(found && found.scores);
    det.closedRuns = face.eyesClosed ? det.closedRuns + 1 : 0;
    // 連續兩次都閉眼才算，單純眨眼不提醒
    det.face = {
      eyesClosed: det.closedRuns >= 2,
      lookingAway: face.lookingAway,
      size: found ? faceSize(found.points, v.videoWidth / v.videoHeight) : null,
    };
    det.light = {};
    if (found) {
      const img = lightFrame(v);
      det.light = analyseLight(img, found.points);
      updateLook(found.points, img);
    }
  } else {
    det.pose = det.engines.portrait.pose(v);
    if (det.pose) det.lastPerson = now;
    else if (state.viaAuto && now - det.lastPerson > PERSON_GONE) {
      state.viaAuto = false;
      selectScene(SCENES.find((s) => s.auto));
      return;
    }
    drawSkeleton(det.pose);
    look.box = det.pose ? personBox(det.pose.landmarks) : null;
    scorePose();
  }

  if (!det.pose) {
    det.stable.update([]);
    det.advice = [];
    det.framing = null;
    det.face = { eyesClosed: false, lookingAway: false, size: null };
    det.light = {};
    det.closedRuns = 0;
  } else {
    const live = sensorLive();
    const f = analysePose(det.pose.landmarks, det.pose.world, v.videoWidth / v.videoHeight);
    const advice = advise(f, {
      elev: live ? state.elev : null,
      roll: live ? rollDeviation(state.up) : null,
      presetId: state.preset.id,
      mirrored: state.facing === 'user',
      face: det.face,
      light: det.light,
      zoom: state.zoom,
      canZoom: state.canZoom && state.zoom === 1,
    }).filter((a) => !a.ok);
    const list = withPose(advice);
    const active = det.stable.update([...list.map((a) => a.id), `framing:${f.framing}`]);
    det.advice = list.filter((a) => active.has(a.id));
    if (active.has(`framing:${f.framing}`)) det.framing = f.framing;
  }
  renderModel();
}

// ── 姿勢範例 ─────────────────────────────────
/** 照範例擺姿勢時，不再另外提醒的一般姿勢建議 */
const POSTURE = new Set(['squareOn', 'armsTight', 'shoulderTilt', 'lookingAway', 'lookRoom']);
/** 比姿勢更該先處理的問題 */
const URGENT = new Set(['eyesClosed', 'backlit', 'faceClipped', 'tooClose', 'headCut']);
const match = { score: null, fix: null, done: false };

/** 依最新的人體偵測結果更新相似度 */
function scorePose() {
  if (!state.pose) return;
  const r = det.pose ? matchPose(state.pose, det.pose.landmarks, ui.video.videoWidth / ui.video.videoHeight) : null;
  if (r) {
    match.score = match.score == null ? r.score : match.score + (r.score - match.score) * 0.5;
    match.fix = r.fix;
  } else {
    match.score = null;
    match.fix = null;
  }
  const done = Boolean(r) && r.done;
  if (done && !match.done) {
    speak('姿勢擺好了');
    if (native) native.haptic();
  }
  match.done = done;
  renderPip();
}

/** 把姿勢修正放進建議清單：排在光線、裁切之後，其他建議之前 */
function withPose(advice) {
  if (!state.pose) return advice;
  const list = advice.filter((a) => !POSTURE.has(a.id));
  const fix = match.fix && !match.done ? [{ id: `pose:${match.fix}`, text: `姿勢：請對方${match.fix}` }] : [];
  return [...list.filter((a) => URGENT.has(a.id)), ...fix, ...list.filter((a) => !URGENT.has(a.id))];
}

/** 取景畫面上的姿勢小圖與相似度 */
function renderPip() {
  const p = state.pose;
  ui.pip.hidden = !p;
  if (!p) return;
  if (ui.pip.dataset.pose !== p.id) {
    ui.pip.dataset.pose = p.id;
    ui.pipFigure.innerHTML = poseSvg(p); // 內容全部由程式內的姿勢資料產生
  }
  const text = match.done ? '擺好了' : match.score != null ? `像 ${Math.round(match.score * 100)}%` : '看圖擺';
  if (ui.pipScore.textContent !== text) ui.pipScore.textContent = text;
  ui.pip.classList.toggle('ok', match.done);
}

function usePose(pose) {
  state.pose = pose;
  state.viaAuto = false; // 選了姿勢就是要拍人，不再自動切走
  Object.assign(match, { score: null, fix: null, done: false });
  det.stable.reset();
  renderPresets();
  renderPip();
}

let poseCat = POSE_GROUPS[0].id;

function openPoses(pose = null) {
  ui.poses.hidden = false;
  if (pose) showPose(pose);
  else showPoseList();
}

function showPoseList() {
  ui.poseDetail.hidden = true;
  ui.poseList.hidden = false;
  ui.poseCats.replaceChildren(...POSE_GROUPS.map((g) => chip(g.name, g.id === poseCat, () => { poseCat = g.id; showPoseList(); })));
  ui.poseGrid.replaceChildren(...POSES.filter((p) => p.group === poseCat).map((p) => {
    const card = make('button', 'pose-card');
    card.type = 'button';
    card.setAttribute('aria-pressed', String(p === state.pose));
    const figure = make('span');
    figure.innerHTML = poseSvg(p);
    card.append(figure, make('span', '', p.name));
    card.addEventListener('click', () => showPose(p));
    return card;
  }));
}

/** 單一姿勢的大圖，可以直接把手機轉給對方看 */
function showPose(pose) {
  ui.poseList.hidden = true;
  ui.poseDetail.hidden = false;
  ui.poseDetail.dataset.pose = pose.id;
  poseCat = pose.group;
  ui.poseFigure.innerHTML = poseSvg(pose);
  ui.poseName.textContent = pose.name;
  ui.poseSay.replaceChildren(...pose.say.map((t) => make('li', '', t)));
  ui.poseWhy.textContent = pose.why;
  ui.poseUse.textContent = pose === state.pose ? '不用範例了' : '照這個姿勢拍';
}

const shownPose = () => POSES.find((p) => p.id === ui.poseDetail.dataset.pose);

function bindPoses() {
  $('closePoses').addEventListener('click', () => { ui.poses.hidden = true; });
  $('poseBack').addEventListener('click', showPoseList);
  $('poseNext').addEventListener('click', () => showPose(POSES[(POSES.indexOf(shownPose()) + 1) % POSES.length]));
  ui.poseUse.addEventListener('click', () => {
    const p = shownPose();
    usePose(p === state.pose ? null : p);
    ui.poses.hidden = true;
    toast(state.pose ? `姿勢：${p.name}` : '不用姿勢範例', state.pose ? '照左上小圖擺，會顯示像幾成' : '');
  });
  ui.pip.addEventListener('click', () => openPoses(state.pose));
}

const lightCanvas = document.createElement('canvas');
const lightCtx = lightCanvas.getContext('2d', { willReadFrequently: true });

/** 縮小的畫面像素，供臉部光線分析 */
function lightFrame(v) {
  const vw = v.videoWidth || v.width;
  const vh = v.videoHeight || v.height;
  const k = LIGHT_SIDE / Math.max(vw, vh);
  const w = Math.round(vw * k);
  const h = Math.round(vh * k);
  if (lightCanvas.width !== w || lightCanvas.height !== h) {
    lightCanvas.width = w;
    lightCanvas.height = h;
  }
  lightCtx.drawImage(v, 0, 0, w, h);
  return lightCtx.getImageData(0, 0, w, h);
}

// ── 自動場景：依主體的大小與位置算角度 ───────
const auto = {
  stay: false,         // 使用者表示這次不拍人，不自動切到人像
  personRuns: 0,
  tracker: new SubjectTracker(),
  dets: [],            // 最近一次的偵測結果，供點選時比對
  manual: false,       // 主體是使用者點選、偵測模型不認得的東西
  manualUntil: 0,
  measuredAt: null,    // 點選主體最近一次量外框時的手機仰角
  analysing: false,
  tapped: false,       // 主體是使用者點選的
  onTable: false,      // 點選時畫面看起來是餐桌
  glow: null,          // 點選分割得到的輪廓圖
  glowUntil: 0,
  thumbOf: '',         // 縮圖目前對應的主體
  epoch: 0,            // 每次換主體加一，讓進行中的點選分析知道自己已過期
};

const PENDING = SCENES.find((s) => s.auto).presets[0];

function resetSubject() {
  auto.tracker.reset();
  auto.dets = [];
  auto.manual = false;
  auto.measuredAt = null;
  auto.analysing = false;
  auto.personRuns = 0;
  auto.tapped = false;
  auto.glow = null;
  auto.glowUntil = 0;
  auto.epoch += 1;
}

function restartSubject() {
  resetSubject();
  det.advice = [];
  det.stable.reset();
  drawSubject(null);
  syncSubject();
  renderModel();
}

function sensorContext(now) {
  const live = sensorLive() && state.elev != null;
  return {
    now,
    elev: live ? state.elev : null,
    roll: live ? rollDeviation(state.up) : 0,
    aspect: ui.video.videoWidth / ui.video.videoHeight,
  };
}

/** 建議有變動時，把它套用成目前的角度目標 */
function syncSubject() {
  const next = auto.tracker.rec || PENDING;
  if (state.preset === next) {
    renderPresets();
    return;
  }
  selectPreset(next);
  if (!next.pending) speak(`${classInfo(auto.tracker.cls).name}，建議${next.name}`);
}

function detectSubject(now) {
  const v = ui.video;
  if (v.readyState < 2 || !v.videoWidth || auto.analysing) return;

  if (auto.manual) {
    followManual(now);
  } else {
    auto.dets = det.engines.objects.detect(v);
    auto.tracker.update(pickSubject(auto.dets, auto.tracker.lost ? null : auto.tracker), sensorContext(now));
    if (switchToPortrait(now)) return;
  }
  syncSubject();
  updateFrameAdvice(now);
  renderModel();
}

/** 主體是人時，改用人像場景的完整建議（取景、姿勢、光線）；人離開後會自動切回來 */
function switchToPortrait(now) {
  const { cls, lost } = auto.tracker;
  auto.personRuns = cls === 'person' && !lost ? auto.personRuns + 1 : 0;
  if (auto.stay || auto.personRuns < PERSON_RUNS || det.failed.portrait || !det.on) return false;
  state.viaAuto = true;
  det.lastPerson = now + 5000; // 人像模型載入需要時間，先不算進「沒看到人」
  selectScene(SCENES.find((s) => s.person));
  notify('看到人了，已切到「人像」', 3000);
  return true;
}

/** 點選的主體沒有辦法連續追蹤：手機換了角度才在畫面中央重新量一次，讓形狀推算更準 */
function followManual(now) {
  const ctx = sensorContext(now);
  const moved = ctx.elev != null && auto.measuredAt != null && Math.abs(ctx.elev - auto.measuredAt) >= RESEGMENT_AT;
  if (moved && state.shake < SHAKE_LIMIT && auto.segmenter) {
    auto.measuredAt = ctx.elev;
    const box = segmentAt({ x: 0.5, y: 0.5 });
    const before = auto.tracker.box;
    const k = box ? box.w / before.w : 0;
    if (box && k < RESEGMENT_SCALE && k > 1 / RESEGMENT_SCALE && !Object.values(cutSides(box)).some(Boolean)) {
      auto.tracker.update({ cls: auto.tracker.cls, score: 1, box }, ctx);
      auto.manualUntil = now + TAP_BOX_MS;
      return;
    }
  }
  if (auto.tracker.box) auto.tracker.settle();
}

function segmentAt(point, glow = false) {
  const { mask, width, height } = auto.segmenter.segment(ui.video, point);
  const box = boxFromMask(mask, width, height);
  if (glow && box) auto.glow = glowFrom(mask, width, height);
  return box;
}

/** 把分割遮罩畫成半透明的亮色塊，邊緣加亮，讓人一眼看出選到什麼 */
function glowFrom(mask, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const on = (x, y) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] > 0.5;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!on(x, y)) continue;
      const edge = !on(x - 3, y) || !on(x + 3, y) || !on(x, y - 3) || !on(x, y + 3);
      img.data.set([255, 197, 61, edge ? 255 : 105], (y * width + x) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** 卡片上的主體縮圖：換主體時從畫面裁一張，之後一直看得到選的是什麼 */
function updateThumb() {
  const { box, cls, lost } = auto.tracker;
  const show = Boolean(state.scene.auto) && Boolean(box);
  ui.thumb.hidden = !show;
  if (!show) { auto.thumbOf = ''; return; }
  const key = `${auto.epoch}:${classInfo(cls).name}`;
  if (key === auto.thumbOf || lost || !ui.video.videoWidth) return;
  auto.thumbOf = key;
  const { videoWidth: vw, videoHeight: vh } = ui.video;
  const side = Math.min(Math.max(box.w * vw, box.h * vh) * 1.12, vw, vh);
  const x = Math.max(0, Math.min(vw - side, (box.x + box.w / 2) * vw - side / 2));
  const y = Math.max(0, Math.min(vh - side, (box.y + box.h / 2) * vh - side / 2));
  const c = ui.thumb.getContext('2d');
  c.setTransform(state.facing === 'user' ? -1 : 1, 0, 0, 1, state.facing === 'user' ? ui.thumb.width : 0, 0);
  c.drawImage(ui.video, x, y, side, side, 0, 0, ui.thumb.width, ui.thumb.height);
}

/** 使用者在畫面上點一下：先看有沒有認得的物體，沒有就用分割模型抓出外框 */
async function pickAt(clientX, clientY) {
  if (!state.stream || !ui.video.videoWidth || state.busy) return;
  const r = ui.frame.getBoundingClientRect();
  let x = (clientX - r.left) / r.width;
  const y = (clientY - r.top) / r.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  if (state.facing === 'user') x = 1 - x; // 前鏡頭預覽是鏡像
  if (!state.scene.auto) {
    showRing('hit', clientX, clientY);
    toast(state.scene.person ? '人像會自動看人，不用點' : '這個場景不用點畫面', '要點選主體，請切到「自動」');
    return;
  }
  if (auto.analysing) return;

  const hit = auto.manual ? null : detectionAt(auto.dets.filter((d) => d.cls !== 'dining table'), { x, y });
  if (!auto.manual) auto.onTable = looksLikeTable(auto.dets);
  showRing(hit ? 'hit' : 'busy', clientX, clientY);
  restartSubject();
  auto.tapped = true;
  const now = performance.now();
  if (hit) {
    auto.glowUntil = now + GLOW_MS;
    auto.tracker.update(hit, sensorContext(now));
    syncSubject();
    updateFrameAdvice(now);
    renderModel();
    return;
  }

  const { epoch } = auto;
  auto.analysing = true;
  renderModel();
  let box = null;
  try {
    auto.segmenter = await loadSegmenter();
    await nextPaint(); // 分割會佔用畫面約零點幾秒，先讓「分析中」顯示出來
    if (epoch !== auto.epoch || !state.stream) return;
    box = segmentAt({ x, y }, true);
  } catch (err) {
    console.warn('點選分析失敗', err);
  } finally {
    if (epoch === auto.epoch) auto.analysing = false;
  }
  if (box) {
    const t = performance.now();
    const ctx = sensorContext(t);
    auto.manual = true;
    auto.manualUntil = t + TAP_BOX_MS;
    auto.glowUntil = t + GLOW_MS;
    auto.measuredAt = ctx.elev;
    showRing('hit');
    auto.tracker.update({ cls: auto.onTable ? TABLETOP : MANUAL, score: 1, box }, ctx);
    syncSubject();
    updateFrameAdvice(t);
  } else if (epoch === auto.epoch) {
    auto.tapped = false;
    showRing('miss');
    toast('這裡抓不到東西', '請點在主體的中央');
  }
  renderModel();
}

const nextPaint = () => new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 0)); });

/** 大小與位置的建議，並畫出主體外框 */
function updateFrameAdvice(now) {
  const { box, lost, rec } = auto.tracker;
  const visible = box && !lost && (!auto.manual || now < auto.manualUntil);
  if (!visible) {
    det.advice = [];
    det.stable.update([]);
    drawSubject(null);
    return;
  }
  const list = frameAdvice(box, {
    angleOk: state.wasOk === true,
    steep: Boolean(rec) && rec.max <= -60,
    mirrored: state.facing === 'user',
  });
  if (auto.manual) {
    det.advice = list;
  } else {
    const active = det.stable.update(list.map((a) => a.id));
    det.advice = list.filter((a) => active.has(a.id));
  }
  const fresh = now < auto.glowUntil; // 剛點選：先讓人看清楚選到什麼
  const { name } = classInfo(auto.tracker.cls);
  const label = !auto.tapped ? name : auto.manual ? '已選這個' : `已選：${name}`;
  drawSubject(box, label, det.advice.length === 0, fresh ? auto.glow || 'fill' : null);
}

/** 教練卡片上「主體」那一行的文字 */
function subjectLine() {
  const { box, lost, rec, cls, needLower } = auto.tracker;
  if (auto.analysing) return { text: '正在分析你點的東西…' };
  if (!det.engines.objects) return { text: '物體辨識載入中…' };
  if (!box) return { text: looksLikeTable(auto.dets) ? '看起來是餐桌：點一下想拍的那道菜' : '還沒認出主體：放到畫面中央，或直接點它' };

  const { name } = classInfo(cls);
  if (det.advice.length) {
    const n = det.advice.length;
    const i = det.index % n;
    return { text: `${name}：${det.advice[i].text}${n > 1 ? `（${i + 1}/${n}）` : ''}`, tone: 'warn' };
  }
  if (!rec) {
    if (!sensorLive()) return { text: `${name}：沒有手機傾斜資料，無法推算角度`, tone: 'warn' };
    if (needLower) return { text: `${name}：從這麼高看不出高矮，先把手機放低到斜 45° 左右`, tone: 'warn' };
    return { text: `${name}：先讓它完整入鏡、手機拿正，才量得到大小` };
  }
  if (lost) return { text: `${name}：暫時看不到，先照建議角度移動` };
  if (auto.manual && performance.now() >= auto.manualUntil) return { text: `${name}：建議${rec.name}。要換就點別的東西`, tone: 'good' };
  if (state.wasOk) return { text: `${name}：大小和位置剛好`, tone: 'good' };
  return { text: `${name}：建議${rec.name}`, tone: 'good' };
}

/** 教練卡片上「模特兒」那一行的文字 */
function portraitLine() {
  if (!det.engines.portrait) return { text: '人物偵測載入中…' };
  if (det.advice.length) {
    const n = det.advice.length;
    const i = det.index % n;
    return { text: det.advice[i].text + (n > 1 ? `（${i + 1}/${n}）` : ''), tone: 'warn' };
  }
  if (det.pose && det.framing) return { text: HEIGHT_HINT[det.framing], tone: 'good' };
  if (!det.pose && performance.now() - det.lastPerson > NO_PERSON_AFTER) return { text: '畫面中沒有偵測到人' };
  return { text: '偵測中…' };
}

/** 更新教練卡片上的偵測結果那一行 */
function renderModel() {
  const mode = detectMode();
  const show = state.started && mode !== null && mode !== 'skin' && !det.failed[ENGINE[mode]];
  ui.model.hidden = !show;
  ui.coach.classList.toggle('with-model', show);
  if (!show) {
    det.shown = '';
    return;
  }

  updateThumb();
  const { text, tone = '' } = mode === 'objects' ? subjectLine() : portraitLine();
  if (text === det.shown) return;
  det.shown = text;
  ui.modelTag.textContent = mode === 'objects' ? '主體' : '模特兒';
  ui.modelText.textContent = text;
  ui.modelTag.className = tone ? `tag ${tone}` : 'tag';

  // 有新的建議時播報一次（不搶在角度提示之後馬上講）
  const top = det.advice[0];
  if (top && top.text !== det.spoken && performance.now() - state.lastSpoken > SPEAK_GAP) {
    det.spoken = top.text;
    speak(top.text);
  } else if (!top) {
    det.spoken = '';
  }
}

/** 在取景畫面上框出主體，讓拍攝者知道有沒有抓對 */
function drawSubject(box, name = '', good = false, glow = null) {
  const c = ui.skeleton;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  if (!box) return;
  const unit = Math.max(c.width, c.height) / 400;
  const x = box.x * c.width;
  const y = box.y * c.height;
  const w = box.w * c.width;
  const h = box.h * c.height;
  const arm = Math.min(w, h) * 0.22;
  const colour = good && !glow ? '#62e38f' : '#ffc53d';

  if (glow === 'fill') {
    ctx.fillStyle = 'rgba(255, 197, 61, 0.35)';
    ctx.fillRect(x, y, w, h);
  } else if (glow) {
    ctx.drawImage(glow, 0, 0, c.width, c.height);
  }

  ctx.lineWidth = 2 * unit;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = colour;
  ctx.beginPath();
  for (const [px, py, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
    ctx.moveTo(px + sx * arm, py);
    ctx.lineTo(px, py);
    ctx.lineTo(px, py + sy * arm);
  }
  ctx.stroke();

  // 名稱標籤：畫布在前鏡頭時整個鏡像，文字要先翻回來
  const size = 11 * unit;
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const tw = ctx.measureText(name).width + size;
  const th = size * 1.6;
  const mirrored = state.facing === 'user';
  const lx = Math.max(0, Math.min(c.width - tw, mirrored ? x + w - tw : x));
  const ly = y - th - 3 * unit >= 0 ? y - th - 3 * unit : y + 3 * unit;
  ctx.save();
  if (mirrored) {
    ctx.translate(lx + tw, ly);
    ctx.scale(-1, 1);
  } else {
    ctx.translate(lx, ly);
  }
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, tw, th);
  ctx.fillStyle = '#17130a';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, size / 2, th / 2);
  ctx.restore();
}

const BONES = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
];

/** 在取景畫面上畫出偵測到的骨架，讓拍攝者知道偵測有沒有抓對人 */
function drawSkeleton(pose) {
  const c = ui.skeleton;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  if (!pose) return;
  const lm = pose.landmarks;
  const ok = (p) => p && p.visibility > PORTRAIT.visible;
  const unit = Math.max(c.width, c.height) / 400;

  ctx.lineWidth = 1.5 * unit;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
  ctx.beginPath();
  for (const [a, b] of BONES) {
    if (!ok(lm[a]) || !ok(lm[b])) continue;
    ctx.moveTo(lm[a].x * c.width, lm[a].y * c.height);
    ctx.lineTo(lm[b].x * c.width, lm[b].y * c.height);
  }
  ctx.stroke();

  ctx.fillStyle = '#ffc53d';
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    if (!ok(lm[i])) continue;
    ctx.beginPath();
    ctx.arc(lm[i].x * c.width, lm[i].y * c.height, 2.2 * unit, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ── 相機 ─────────────────────────────────────
function stopStream() {
  if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
  state.stream = null;
}

/**
 * 開啟相機。優先用 4:3：多數手機感光元件的原生比例，拍到的範圍最大，直拿時也能完整放進畫面。
 * 依序嘗試：相機原生的 4:3 → 由瀏覽器裁出的 4:3 → 不限比例。
 */
async function openCamera() {
  const base = { facingMode: { ideal: state.facing }, frameRate: { ideal: 30 } };
  const wide = { width: { min: 1600, ideal: 3264 }, height: { ideal: 2448 }, aspectRatio: { min: 1.3, max: 1.36 } };
  const tries = [
    { ...base, ...wide, resizeMode: { exact: 'none' } },
    { ...base, ...wide },
    { ...base, width: { ideal: 3840 }, height: { ideal: 2160 } },
  ];
  for (let i = 0; ; i++) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: false, video: tries[i] });
    } catch (err) {
      // 只有「條件不符」才換下一組；權限被拒等其他錯誤直接回報
      if (i === tries.length - 1 || !/Overconstrained|ConstraintNotSatisfied|TypeError/.test(err.name)) throw err;
    }
  }
}

async function startCamera() {
  stopStream();
  const stream = await openCamera();
  state.stream = stream;
  ui.video.srcObject = stream;
  ui.video.classList.toggle('mirror', state.facing === 'user');
  ui.skeleton.classList.toggle('mirror', state.facing === 'user');
  await initZoom();
  await ui.video.play().catch(() => {});
  layoutFrame();
  track.frame = null; // 換鏡頭後重新找臉
  syncBeauty();
}

/** 相機支援變焦時才提供「2 倍」；重新開啟相機後沿用目前倍率 */
async function initZoom() {
  const track = state.stream.getVideoTracks()[0];
  const caps = track && track.getCapabilities ? track.getCapabilities() : {};
  state.canZoom = Boolean(caps.zoom) && caps.zoom.min <= 1 && caps.zoom.max >= 2;
  if (!state.canZoom) state.zoom = 1;
  else if (state.zoom !== 1) await setZoom(state.zoom);
  renderPresets();
}

async function setZoom(zoom) {
  const track = state.stream && state.stream.getVideoTracks()[0];
  if (!track) return;
  try {
    await track.applyConstraints({ advanced: [{ zoom }] });
    state.zoom = zoom;
  } catch {
    state.canZoom = false;
    state.zoom = 1;
    notify('這支手機的瀏覽器不能切換倍率，請退後拍再裁切。', 4000);
  }
  renderPresets();
}

async function setFacing(facing) {
  if (facing !== state.facing) state.zoom = 1;
  state.facing = facing;
  state.wasOk = null;
  try {
    await startCamera();
  } catch (err) {
    notify(cameraError(err), 8000);
  }
}

function cameraError(err) {
  if (!window.isSecureContext) return '相機只能在 HTTPS 網址下使用，請用 https:// 開頭的網址開啟。';
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return '這個瀏覽器不支援相機，請改用 Safari 或 Chrome。';
  switch (err && err.name) {
    case 'NotAllowedError': return native
      ? '相機權限被拒絕。請到手機的「設定 → 應用程式 → 拍照教練 → 權限」允許相機，再重新開啟。'
      : '相機權限被拒絕。請到瀏覽器的網站設定允許相機，再重新整理頁面。';
    case 'NotFoundError': return '找不到相機。請確認這台裝置有相機。';
    case 'NotReadableError': return '相機正被其他 App 使用，請關閉後再試。';
    default: return '無法開啟相機，請重新整理頁面再試一次。';
  }
}

/** 把整張影像完整放進影像區（#view），格線與水平儀對齊影像：看到的範圍就是拍到的範圍 */
function layoutFrame() {
  const vw = ui.video.videoWidth;
  const vh = ui.video.videoHeight;
  const area = ui.view.getBoundingClientRect();
  if (!vw || !vh || !area.width || !area.height) return;
  const stage = ui.stage.getBoundingClientRect();
  const s = Math.min(area.width / vw, area.height / vh);
  const w = vw * s;
  const h = vh * s;
  const rect = {
    left: `${area.left - stage.left + (area.width - w) / 2}px`,
    top: `${area.top - stage.top + (area.height - h) / 2}px`,
    width: `${w}px`,
    height: `${h}px`,
  };
  Object.assign(ui.frame.style, rect);
  Object.assign(ui.video.style, rect);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  ui.skeleton.width = Math.round(w * dpr);
  ui.skeleton.height = Math.round(h * dpr);
}

async function keepAwake() {
  try {
    if ('wakeLock' in navigator) await navigator.wakeLock.request('screen');
  } catch { /* 省電模式下可能被拒絕，不影響使用 */ }
}

// ── 畫面分析：曝光與晃動提示 ─────────────────
const probe = document.createElement('canvas');
probe.width = 64;
probe.height = 48;
const probeCtx = probe.getContext('2d', { willReadFrequently: true });

function exposureHint() {
  if (ui.video.readyState < 2) return '';
  probeCtx.drawImage(ui.video, 0, 0, 64, 48);
  const d = probeCtx.getImageData(0, 0, 64, 48).data;
  let sum = 0, bright = 0, centre = 0, cN = 0, edge = 0, eN = 0;
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 64; x++) {
      const i = (y * 64 + x) * 4;
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; // ITU-R BT.601 亮度
      sum += lum;
      if (lum >= 250) bright++;
      if (x >= 20 && x < 44 && y >= 14 && y < 34) { centre += lum; cN++; } else { edge += lum; eN++; }
    }
  }
  const n = 64 * 48;
  const mean = sum / n;
  if (bright / n > 0.15) return '亮部過曝：避開強光源，或換個方向取景';
  // 人像場景已經直接分析臉部，不再用畫面中央粗估逆光
  if (!det.pose && edge / eN > 120 && centre / cN < 0.55 * (edge / eN)) return '可能逆光：主體偏暗，換個方向或讓主體面向光源';
  if (mean < 40) return '畫面偏暗：靠近光源，並找支撐物穩住手機';
  return '';
}

const HINT_MS = 4000; // 同一則提示最多顯示多久，之後收起來，不一直擋在影像上（毫秒）
let hintSince = 0;

function showHint(text) {
  const now = performance.now();
  if (ui.hint.textContent !== text) {
    ui.hint.textContent = text;
    hintSince = now;
  }
  ui.hint.hidden = !text || (now - hintSince > HINT_MS && now > state.noticeUntil);
}

/** 顯示一則需要停留一段時間的通知，期間不被曝光提示蓋掉 */
function notify(text, ms) {
  state.noticeUntil = performance.now() + ms;
  showHint(text);
}

function refreshHint() {
  if (!state.stream || state.busy || performance.now() < state.noticeUntil) return;
  showHint(state.shake > SHAKE_LIMIT ? '手機晃動中，穩住再按快門' : exposureHint());
}

// ── 拍照 ─────────────────────────────────────
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function grabFrame() {
  const canvas = document.createElement('canvas');
  canvas.width = ui.video.videoWidth;
  canvas.height = ui.video.videoHeight;
  canvas.getContext('2d').drawImage(ui.video, 0, 0);
  return canvas;
}

const cropCanvas = document.createElement('canvas');
cropCanvas.width = 96;
cropCanvas.height = 96;
const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });

/** 臉部（沒有臉時為畫面中央）的清晰度 */
function faceSharpness(canvas, points) {
  let [x, y, w, h] = [0.35, 0.35, 0.3, 0.3];
  if (points) {
    const { left, right, top, chin } = FACE;
    x = points[left].x; w = points[right].x - x;
    y = points[top].y; h = points[chin].y - y;
  }
  cropCtx.drawImage(canvas, x * canvas.width, y * canvas.height, Math.max(1, w * canvas.width), Math.max(1, h * canvas.height), 0, 0, 96, 96);
  return sharpness(cropCtx.getImageData(0, 0, 96, 96));
}

/** 人像連拍，邊拍邊評分，只留下目前最好的一張，避免佔用太多記憶體 */
async function captureBest(engine) {
  state.shooting = true;
  notify('連拍中，手機先別動', 1500);
  let best = null;
  let bestScore = -Infinity;
  let bestFace = null;
  try {
    for (let i = 0; i < BURST; i++) {
      const t0 = performance.now();
      const canvas = grabFrame();
      let found = null;
      let score = -Infinity;
      try {
        found = engine.face(canvas);
        score = shotScore(found && found.scores, faceSharpness(canvas, found && found.points));
      } catch (err) {
        console.warn('選片評分失敗', err);
      }
      const loser = !best || score > bestScore ? best : canvas;
      if (loser !== canvas) {
        best = canvas;
        bestScore = score;
        bestFace = found;
      }
      if (loser) loser.width = 0; // 立即釋放落選照片的記憶體
      if (i < BURST - 1) await wait(Math.max(0, BURST_GAP - (performance.now() - t0)));
    }
  } finally {
    state.shooting = false;
    state.noticeUntil = 0;
    showHint('');
  }
  const closed = Boolean(bestFace) && analyseFace(bestFace.scores).eyesClosed;
  return { canvas: best, points: bestFace && bestFace.points, note: closed ? '眼睛可能閉著，建議重拍' : `連拍 ${BURST} 張選最佳` };
}

async function shoot() {
  if (state.busy || !state.stream || !ui.video.videoWidth) return;
  state.busy = true;
  ui.shutter.disabled = true;
  try {
    for (let s = state.timer; s > 0; s--) {
      ui.countdown.hidden = false;
      ui.countdown.textContent = String(s);
      await wait(1000);
    }
    ui.countdown.hidden = true;

    ui.flash.classList.remove('go');
    void ui.flash.offsetWidth;
    ui.flash.classList.add('go');
    const engine = state.scene.person && det.on ? det.engines.portrait : null;
    const { canvas, note = '', points = null } = engine ? await captureBest(engine) : { canvas: grabFrame() };

    if (usesGl()) applySkin(canvas, points);

    if (state.filter.ops.length) {
      const ctx = canvas.getContext('2d');
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      applyFilter(image.data, state.filter.ops);
      ctx.putImageData(image, 0, 0);
    }

    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.95));
    if (blob) openReview(blob, canvas.width, canvas.height, note);
  } finally {
    state.busy = false;
    ui.shutter.disabled = false;
  }
}

function fileName() {
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  return `photo-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`;
}

function openReview(blob, w, h, note = '') {
  closeReview();
  const file = new File([blob], fileName(), { type: 'image/jpeg' });
  state.photo = { file, url: URL.createObjectURL(blob) };
  ui.reviewImg.src = state.photo.url;
  const angle = state.elev == null ? '' : `・${describeAngle(state.elev)}`;
  // iPhone 的「下載」會存到「檔案」而不是相簿，提醒可以長按照片直接存
  const iosTip = isIOS && !native ? '・長按照片可「儲存到照片」' : '';
  const tone = [
    filterOn(state.filter) && `${state.filter.name}濾鏡`,
    reshaping() && beauty.size > 0 && `小臉 ${beauty.size}`,
    reshaping() && beauty.slim > 0 && `瘦臉 ${beauty.slim}`,
  ].filter(Boolean).map((t) => `・${t}`).join('');
  const subject = state.scene.auto && auto.tracker.cls ? `（${classInfo(auto.tracker.cls).name}）` : '';
  ui.reviewMeta.textContent = `${state.scene.name}${subject}／${state.preset.name}${angle}${tone}${note && `・${note}`}・${w} × ${h}${iosTip}`;
  ui.btnShare.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
  ui.btnSave.disabled = false;
  ui.btnSave.textContent = native ? '存到相簿' : '下載照片';
  ui.review.hidden = false;
}

function closeReview() {
  if (state.photo) URL.revokeObjectURL(state.photo.url);
  state.photo = null;
  ui.review.hidden = true;
  ui.reviewImg.removeAttribute('src');
}

function savePhoto() {
  if (!state.photo) return;
  if (native) {
    ui.btnSave.disabled = true;
    ui.btnSave.textContent = '儲存中…';
    const reader = new FileReader();
    reader.onload = () => native.savePhoto(String(reader.result).split(',')[1], state.photo.file.name);
    reader.onerror = () => window.onNativePhotoSaved('無法讀取照片');
    reader.readAsDataURL(state.photo.file);
    return;
  }
  const a = make('a');
  a.href = state.photo.url;
  a.download = state.photo.file.name;
  document.body.append(a);
  a.click();
  a.remove();
}

/** 原生端存檔完成後呼叫；error 為 null 代表成功 */
window.onNativePhotoSaved = (error) => {
  if (error) {
    ui.btnSave.disabled = false;
    ui.btnSave.textContent = '再試一次';
    ui.reviewMeta.textContent = `儲存失敗：${error}`;
  } else {
    ui.btnSave.textContent = '已存到相簿';
    ui.reviewMeta.textContent = '已存到相簿的 Pictures／PhotoCoach 資料夾';
  }
};

/** Android 返回鍵：有開著的面板就先關閉，回傳 true 表示已處理 */
window.onNativeBack = () => {
  if (!ui.review.hidden) { closeReview(); return true; }
  if (!ui.tips.hidden) { ui.tips.hidden = true; return true; }
  if (!ui.poses.hidden) {
    if (ui.poseDetail.hidden) ui.poses.hidden = true;
    else showPoseList();
    return true;
  }
  return false;
};

async function sharePhoto() {
  if (!state.photo) return;
  try {
    await navigator.share({ files: [state.photo.file] });
  } catch { /* 使用者取消分享 */ }
}

// ── 技巧庫 ───────────────────────────────────
function tipCategories() {
  return [
    { id: 'scene', name: `本場景：${state.scene.name}` },
    ...TIP_GROUPS.map((g) => ({ id: g.id, name: g.name })),
    { id: 'refs', name: '延伸閱讀' },
  ];
}

function sceneTips() {
  const presets = state.scene.auto ? [state.preset] : state.scene.presets;
  return [
    ...presets.filter((p) => !p.pending).map((p) => [`${p.name}（${describeRange(p)}）`, `${p.pose}${p.why}`]),
    ...state.scene.tips.map((t) => ['', t]),
  ];
}

function tipCard([title, body], cls = 'tip') {
  const card = make('article', cls);
  if (title) card.append(make('h4', '', title));
  card.append(make('p', '', body));
  return card;
}

function tipGroup(name, tips, cls) {
  const sec = make('section', 'tip-group');
  sec.append(make('h3', '', name), ...tips.map((t) => tipCard(t, cls)));
  return sec;
}

function renderTips() {
  const q = ui.tipSearch.value.trim().toLowerCase();
  ui.tipCats.replaceChildren(...tipCategories().map((c) => chip(c.name, !q && c.id === state.tipCat, () => {
    state.tipCat = c.id;
    ui.tipSearch.value = '';
    renderTips();
    ui.tipList.scrollTop = 0;
  })));

  const out = [];
  if (q) {
    const hit = ([title, body]) => (title + body).toLowerCase().includes(q);
    for (const g of TIP_GROUPS) {
      const found = g.tips.filter(hit);
      if (found.length) out.push(tipGroup(g.name, found));
    }
    for (const s of SCENES) {
      const found = s.tips.filter((t) => t.toLowerCase().includes(q)).map((t) => ['', t]);
      if (found.length) out.push(tipGroup(`場景：${s.name}`, found));
    }
    if (!out.length) out.push(make('p', 'empty', `找不到「${ui.tipSearch.value.trim()}」相關的技巧，換個關鍵字試試。`));
  } else if (state.tipCat === 'scene') {
    out.push(tipGroup(`${state.scene.name}的建議角度與要點`, sceneTips()));
  } else if (state.tipCat === 'refs') {
    out.push(make('p', 'note', '技巧庫的內容是攝影通則的整理；角度引導區間是依這些通則設定的介面參數，不是量測數據。想深入了解可以讀以下教科書：'));
    out.push(tipGroup('延伸閱讀', REFERENCES.map((r) => ['', r]), 'tip ref'));
  } else {
    const g = TIP_GROUPS.find((x) => x.id === state.tipCat);
    out.push(tipGroup(g.name, g.tips));
  }
  ui.tipList.replaceChildren(...out);
}

function openTips() {
  state.tipCat = 'scene';
  ui.tipSearch.value = '';
  renderTips();
  ui.tips.hidden = false;
  ui.tipList.scrollTop = 0;
}

// ── 啟動 ─────────────────────────────────────
async function start() {
  const btn = $('start');
  btn.disabled = true;
  ui.note.classList.remove('error');

  // 動作感測器權限必須在點擊事件內先要求（兩者共用同一個系統授權）
  const motionOk = await askPermission(window.DeviceOrientationEvent);
  await askPermission(window.DeviceMotionEvent);
  try {
    await startCamera();
  } catch (err) {
    ui.note.textContent = cameraError(err);
    ui.note.classList.add('error');
    btn.disabled = false;
    return;
  }

  // 一律掛上監聽：未授權時瀏覽器只是不送事件，下方會改顯示說明
  window.addEventListener('deviceorientation', onOrientation);
  window.addEventListener('devicemotion', onMotion);
  state.started = true;
  ui.welcome.hidden = true;
  keepAwake();
  syncDetection();
  if (state.scene.facing === 'user') selectScene(state.scene);

  // 1.5 秒內沒有感測器資料：告知只剩格線與文字指引
  setTimeout(() => {
    if (!sensorLive()) {
      showStaticCoach();
      state.sensorNotice = true;
      notify(motionOk
        ? '這台裝置沒有傾斜感測器，無法即時量角度；仍可使用格線與技巧提示。'
        : '未取得動作感測器權限，無法即時量角度；仍可使用格線與技巧提示。', 8000);
    }
  }, 1500);
}

function bind() {
  bindPoses();
  bindBeauty();
  document.addEventListener('touchstart', () => {}, { passive: true }); // iOS 要有這個監聽，按下的樣式才會生效
  $('start').addEventListener('click', start);
  $('browseTips').addEventListener('click', openTips);
  $('openTips').addEventListener('click', openTips);
  $('closeTips').addEventListener('click', () => { ui.tips.hidden = true; });
  ui.tipSearch.addEventListener('input', renderTips);

  ui.sub.addEventListener('click', nextSub);
  ui.btnFilter.addEventListener('click', toggleFilters);
  $('btnGrid').addEventListener('click', nextGrid);
  $('btnTimer').addEventListener('click', () => {
    state.timer = TIMERS[(TIMERS.indexOf(state.timer) + 1) % TIMERS.length];
    ui.timerName.textContent = state.timer ? `${state.timer} 秒` : '定時';
    $('btnTimer').classList.toggle('on', state.timer > 0);
    toast(state.timer ? `定時 ${state.timer} 秒` : '定時關閉', state.timer ? `按快門後 ${state.timer} 秒才拍` : '按快門立刻拍');
  });
  ui.btnVoice.addEventListener('click', () => {
    state.voice = !state.voice;
    ui.btnVoice.setAttribute('aria-pressed', String(state.voice));
    ui.voiceName.textContent = state.voice ? '語音 開' : '語音 關';
    toast(state.voice ? '語音開啟' : '語音關閉', state.voice ? '會唸出角度和建議' : '');
    if (state.voice) {
      state.wasOk = null;
      speak('語音引導已開啟');
    } else {
      stopSpeaking();
    }
  });
  $('btnFlip').addEventListener('click', () => {
    state.autoFront = false;
    setFacing(state.facing === 'user' ? 'environment' : 'user');
    toast(state.facing === 'user' ? '前鏡頭' : '後鏡頭');
  });
  ui.shutter.addEventListener('click', shoot);

  ui.btnSave.addEventListener('click', savePhoto);
  ui.btnShare.addEventListener('click', sharePhoto);
  $('btnBack').addEventListener('click', closeReview);

  ui.video.addEventListener('loadedmetadata', layoutFrame);
  ui.video.addEventListener('resize', layoutFrame);
  // 選單展開、轉向、網址列收合都會改變影像區大小
  new ResizeObserver(layoutFrame).observe(ui.view);

  // 離開畫面時釋放相機（讓其他 App 可用），回來時重新開啟
  document.addEventListener('visibilitychange', () => {
    if (!state.started) return;
    if (document.visibilityState === 'visible') {
      keepAwake();
      setFacing(state.facing);
    } else {
      stopStream();
      stopSpeaking();
      syncDetection();
    }
  });
  ui.video.addEventListener('click', (e) => pickAt(e.clientX, e.clientY));
  ui.model.addEventListener('click', () => { det.index += 1; renderModel(); });
}

renderScenes();
setFilter(ALL_FILTERS.find((f) => f.id === readPref('filter')) || FILTERS[0]);
renderPresets();
drawGrid();
updateBand();
showSub();
showStaticCoach();
bind();
requestAnimationFrame(tick);
setInterval(refreshHint, 700);
setInterval(() => { if (state.stream && ui.tips.hidden && ui.poses.hidden && ui.review.hidden) nextSub(); }, SUB_ROTATE);

if (!native && 'serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
