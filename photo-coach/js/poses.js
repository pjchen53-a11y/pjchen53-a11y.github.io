// 人像姿勢範例：資料、人形圖繪製、與即時姿勢的比對（純函式，不碰 DOM）。
//
// 每個姿勢用關節角度描述，人形圖和比對用的是同一份資料。
// 單位：頭高 = 1，y 朝下，地面為 0。角度（度）以「垂直往下」為 0，往畫面右側為正。
// r／l 指模特兒自己的右／左；正面時右手在畫面左側。

export const POSE_GROUPS = [
  { id: 'stand', name: '站姿' },
  { id: 'half', name: '半身' },
  { id: 'sit', name: '坐姿' },
  { id: 'move', name: '動態' },
];

const LEN = { upper: 1.3, fore: 1.12, thigh: 1.85, shin: 1.8, torso: 2.25, neck: 0.36 };
const HALF = { shoulder: 0.78, hip: 0.4 };

/**
 * fig 欄位：
 *  hip 髖部中心；lean 軀幹傾斜（正 = 往右倒）；turn 身體側轉（1 = 正面，越小越側）
 *  tilt 頭部傾斜；look 臉的朝向（-1 看左、0 看鏡頭、1 看右）
 *  rArm／lArm [上臂角度, 前臂角度, 上臂長度比例, 前臂長度比例]；rLeg／lLeg 同理
 *  back 畫在軀幹後面的肢體；feet [右腳, 左腳] 腳尖方向（-1 左、1 右，或直接給位移 [x, y]）；props 道具
 */
export const POSES = [
  {
    id: 'weight', group: 'stand', name: '重心放後腳',
    say: ['重心放在一隻腳，另一隻腳輕輕往前踩', '一手叉腰，另一手自然放下', '肩膀放鬆，看鏡頭'],
    why: '身體出現曲線，叉腰留出空隙，腰線比較明顯。',
    fig: { hip: [-0.12, -3.85], lean: 3, turn: 0.86, tilt: -5, look: 0, rArm: [-48, 50, 0.95, 0.9], lArm: [14, 6], rLeg: [-3, 1], lLeg: [17, 3], feet: [-1, 1] },
  },
  {
    id: 'pocket', group: 'stand', name: '手插口袋',
    say: ['拇指留在口袋外面', '手肘稍微往外打開', '一腳往前半步，膝蓋放鬆'],
    why: '手有地方放，看起來自在；露出拇指才不會像把手藏起來。',
    fig: { hip: [0, -3.85], lean: -2, turn: 0.95, tilt: 3, look: 0.3, rArm: [-24, 17], lArm: [24, -17], rLeg: [-9, -4], lLeg: [8, 6], feet: [-1, 1], pockets: true },
  },
  {
    id: 'cross', group: 'stand', name: '交叉腿站',
    say: ['一腳交叉到另一腳前面，腳尖點地', '一手輕握另一手的手肘', '身體側一點，臉轉回來'],
    why: '腿部線條變細長，手臂動作溫和，適合文靜的感覺。',
    fig: { hip: [0, -3.88], lean: 2, turn: 0.82, tilt: 6, look: -0.2, rArm: [-10, 86], lArm: [9, 3], rLeg: [12, 9], lLeg: [-6, -4], feet: [1, -1], backLegs: ['lLeg'] },
  },
  {
    id: 'wall', group: 'stand', name: '靠牆',
    say: ['背輕輕靠牆，一腳往後踩在牆上', '手插口袋或放在身側', '頭轉過來看鏡頭，或看向遠方'],
    why: '有依靠身體就會放鬆，彎起的膝蓋讓畫面有變化。',
    fig: { hip: [0.42, -3.75], lean: 5, turn: 0.55, tilt: -4, look: -0.5, rArm: [-20, 16], lArm: [14, -10], rLeg: [-9, -5], lLeg: [-28, 43, 1, 0.9], feet: [-1, [0.02, 0.4]], back: ['lArm'], backLegs: ['lLeg'], props: ['wall'] },
  },
  {
    id: 'lookback', group: 'stand', name: '側身回眸',
    say: ['身體轉向旁邊，不要動', '只有頭轉回來看鏡頭', '下巴靠近肩膀，肩膀放低'],
    why: '身體與臉的方向不同，脖子和肩膀的線條最好看。',
    fig: { hip: [0, -3.85], lean: -5, turn: 0.58, tilt: 9, look: -0.4, rArm: [-32, 40, 0.95, 0.85], lArm: [4, 26], rLeg: [6, 1], lLeg: [-6, -18], feet: [1, 1], back: ['lArm'], backLegs: ['lLeg'] },
  },
  {
    id: 'hair', group: 'half', name: '輕撥頭髮',
    say: ['一手輕輕碰耳後的頭髮，不要用力抓', '手肘往外，不要擋到臉', '另一手自然放下'],
    why: '手靠近臉能把視線帶到表情；動作要輕，像正要把頭髮撥開。',
    fig: { hip: [0, -3.85], lean: -2, turn: 0.9, tilt: 8, look: 0.15, rArm: [-12, -4], lArm: [100, -116, 0.78, 0.92], rLeg: [-3, -1], lLeg: [5, 2], feet: [-1, 1] },
  },
  {
    id: 'chin', group: 'half', name: '托腮',
    say: ['手背輕輕靠近下巴，不要真的壓上去', '另一手橫放，托住手肘', '身體往前傾一點'],
    why: '臉的周圍有手當框，適合特寫；壓到臉頰會變形，輕碰就好。',
    fig: { hip: [0, -3.85], lean: 4, turn: 0.88, tilt: -7, look: 0, rArm: [-10, 84, 0.95, 1], lArm: [6, -158, 0.86, 1.02], rLeg: [-3, -1], lLeg: [4, 2], feet: [-1, 1], front: ['lArm', 'rArm'] },
  },
  {
    id: 'folded', group: 'half', name: '抱胸',
    say: ['雙手輕輕交疊，不要夾緊', '肩膀往下放，下巴微收', '身體側一點，不要完全正對'],
    why: '自信、俐落，適合形象照；肩膀聳起來就會變得防備。',
    fig: { hip: [0, -3.85], lean: 0, turn: 0.95, tilt: 0, look: 0, rArm: [-15, 74, 0.95, 1.05], lArm: [15, -68, 0.95, 1.05], rLeg: [-6, -3], lLeg: [6, 3], feet: [-1, 1] },
  },
  {
    id: 'cup', group: 'half', name: '捧杯子',
    say: ['雙手捧著杯子，放在胸口高度', '手肘離開身體一點', '看杯子、看旁邊、再看鏡頭各拍一張'],
    why: '手有事做最自然，咖啡廳裡最好用的姿勢。',
    fig: { hip: [0, -3.85], lean: 0, turn: 0.9, tilt: 6, look: 0.35, rArm: [-18, 118, 1, 0.78], lArm: [18, -118, 1, 0.78], rLeg: [-3, -1], lLeg: [4, 2], feet: [-1, 1], props: ['cup'] },
  },
  {
    id: 'chair', group: 'sit', name: '側坐椅子',
    say: ['只坐椅子前三分之一，背打直', '身體朝側面，臉轉回鏡頭', '前面那隻腳伸長，腳尖往前'],
    why: '坐滿椅子大腿會壓扁變粗；坐前緣、腿往外伸，比例才會長。',
    fig: { hip: [0.55, -2.2], lean: -3, turn: 0.6, tilt: 4, look: -0.35, rArm: [-24, -44, 0.95, 0.9], lArm: [6, -30], rLeg: [-72, -26], lLeg: [-80, 8, 0.92, 1], feet: [-1, -1], back: ['lArm'], backLegs: ['lLeg'], props: ['chair'] },
  },
  {
    id: 'steps', group: 'sit', name: '坐階梯',
    say: ['膝蓋打開與肩同寬，身體往前傾', '手肘靠在膝蓋上，雙手輕握', '眼睛看鏡頭，下巴往前一點'],
    why: '身體往前傾，臉離鏡頭最近、成為重點，輕鬆又有精神。',
    fig: { hip: [0, -1.95], lean: 0, turn: 1, tilt: 0, look: 0, rArm: [-22, 34, 0.95, 0.95], lArm: [22, -34, 0.95, 0.95], rLeg: [-62, 4, 0.55, 0.92], lLeg: [62, -4, 0.55, 0.92], feet: [-1, 1], torsoScale: 0.86, props: ['steps'] },
  },
  {
    id: 'knees', group: 'sit', name: '席地抱膝',
    say: ['側坐在地上，膝蓋立起來', '雙手輕輕環住小腿', '頭靠近膝蓋，轉過來看鏡頭'],
    why: '身體縮成小小一團，草地、海邊都適合；手機記得降到對方眼睛高度。',
    fig: { hip: [0.75, -0.42], lean: -10, turn: 0.55, tilt: -8, look: -0.35, rArm: [-36, -10, 0.95, 0.62], lArm: [-44, -2, 0.95, 0.55], rLeg: [-138, -18, 0.95, 0.88], lLeg: [-128, -10, 0.92, 0.86], feet: [-1, -1], back: ['lArm'], backLegs: ['lLeg'] },
  },
  {
    id: 'walk', group: 'move', name: '自然走路',
    say: ['慢慢往前走，不用看鏡頭', '步伐比平常小一點，手自然擺動', '來回走三趟，我會一直拍'],
    why: '走動時表情最放鬆；抓腳步張開、後腳跟離地的瞬間。',
    fig: { hip: [0, -3.72], lean: -3, turn: 0.6, tilt: 0, look: -0.75, rArm: [28, -4], lArm: [-26, -60], rLeg: [-25, -10], lLeg: [20, 42], feet: [-1, [0.28, 0.32]], back: ['lArm'], backLegs: ['lLeg'] },
  },
  {
    id: 'open', group: 'move', name: '張開雙手',
    say: ['雙手往兩側打開，像要擁抱風', '手指放鬆，不要打直', '抬頭深呼吸，閉眼也可以'],
    why: '適合海邊、草原、山頂；人放小一點，留天空給畫面。',
    fig: { hip: [0, -3.85], lean: 0, turn: 0.95, tilt: -4, look: 0.2, rArm: [-104, -116], lArm: [104, 116], rLeg: [-8, -5], lLeg: [8, 5], feet: [-1, 1] },
  },
];

const RAD = Math.PI / 180;
const go = ([x, y], deg, len) => [x + Math.sin(deg * RAD) * len, y + Math.cos(deg * RAD) * len];

/** 關節位置（頭高單位） */
export function joints(fig) {
  const hip = fig.hip;
  const chest = go(hip, 180 - fig.lean, LEN.torso * (fig.torsoScale || 1)); // 往上走
  const sh = HALF.shoulder * fig.turn;
  const hp = HALF.hip * Math.max(0.55, fig.turn);
  const c = Math.cos(fig.lean * RAD); const s = Math.sin(fig.lean * RAD);
  const j = {
    chest,
    rShoulder: [chest[0] - sh * c, chest[1] - sh * s], lShoulder: [chest[0] + sh * c, chest[1] + sh * s],
    rHip: [hip[0] - hp, hip[1]], lHip: [hip[0] + hp, hip[1]],
  };
  for (const k of ['r', 'l']) {
    const [ua, fa, us = 1, fs = 1] = fig[`${k}Arm`];
    j[`${k}Elbow`] = go(j[`${k}Shoulder`], ua, LEN.upper * us);
    j[`${k}Wrist`] = go(j[`${k}Elbow`], fa, LEN.fore * fs);
    j[`${k}Hand`] = go(j[`${k}Wrist`], fa, 0.24);
    const [ta, sa, ts = 1, ss = 1] = fig[`${k}Leg`];
    j[`${k}Knee`] = go(j[`${k}Hip`], ta, LEN.thigh * ts);
    j[`${k}Ankle`] = go(j[`${k}Knee`], sa, LEN.shin * ss);
  }
  j.neck = go(chest, 180 - fig.lean, LEN.neck);
  j.head = go(j.neck, 180 - fig.lean - fig.tilt, 0.5);
  return j;
}

// ── 繪圖 ─────────────────────────────────────
const n = (v) => Math.round(v * 1000) / 1000;
const pt = ([x, y]) => `${n(x)} ${n(y)}`;

/** 兩端粗細不同的肢段輪廓 */
function limb(a, ra, b, rb) {
  const dx = b[0] - a[0]; const dy = b[1] - a[1];
  const d = Math.hypot(dx, dy) || 1e-6;
  const base = Math.atan2(dy, dx);
  const off = Math.acos(Math.max(-1, Math.min(1, (ra - rb) / d)));
  const on = (p, r, t) => [p[0] + r * Math.cos(t), p[1] + r * Math.sin(t)];
  const big = ra >= rb ? [1, 0] : [0, 1];
  return `M${pt(on(a, ra, base + off))}A${ra} ${ra} 0 ${big[0]} 1 ${pt(on(a, ra, base - off))}`
    + `L${pt(on(b, rb, base - off))}A${rb} ${rb} 0 ${big[1]} 1 ${pt(on(b, rb, base + off))}Z`;
}
const between = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function arm(j, k, fig) {
  const s = j[`${k}Shoulder`]; const e = j[`${k}Elbow`]; const w = j[`${k}Wrist`]; const h = j[`${k}Hand`];
  const hidden = fig.pockets ? '' : `<path class="skin" d="${limb(w, 0.12, h, 0.1)}"/>`;
  return `<g class="arm">${hidden}<path class="skin" d="${limb(e, 0.165, w, 0.115)}"/><path class="skin" d="${limb(between(s, e, 0.4), 0.18, e, 0.165)}"/>`
    + `<path class="top" d="${limb(s, 0.235, between(s, e, 0.62), 0.22)}"/></g>`;
}

function leg(j, k, fig) {
  const h = j[`${k}Hip`]; const kn = j[`${k}Knee`]; const a = j[`${k}Ankle`];
  const dir = fig.feet[k === 'r' ? 0 : 1];
  const heel = [a[0] - (Array.isArray(dir) ? 0 : dir * 0.05), a[1] + 0.12];
  const toe = Array.isArray(dir) ? [a[0] + dir[0], a[1] + dir[1]] : [a[0] + dir * 0.42, a[1] + 0.2];
  return `<g class="leg"><path class="shoe" d="${limb(heel, 0.15, toe, 0.09)}"/>`
    + `<path class="pants" d="${limb(kn, 0.225, a, 0.135)}"/><path class="pants" d="${limb(h, 0.31, kn, 0.225)}"/></g>`;
}

function torso(j, fig) {
  const w = Math.max(0.5, fig.turn);
  const { rShoulder: a, lShoulder: b, rHip: c, lHip: d, chest } = j;
  const hip = [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2];
  const waist = between(chest, hip, 0.62);
  const ww = 0.5 * w + 0.06;
  return `<path class="top" d="M${pt([a[0] - 0.14, a[1] + 0.02])}Q${pt([a[0] - 0.02, a[1] - 0.22])} ${pt([chest[0] - 0.2, chest[1] - 0.24])}`
    + `L${pt([chest[0] + 0.2, chest[1] - 0.24])}Q${pt([b[0] + 0.02, b[1] - 0.22])} ${pt([b[0] + 0.14, b[1] + 0.02])}`
    + `Q${pt([b[0] + 0.1, between(b, d, 0.35)[1]])} ${pt([waist[0] + ww, waist[1]])}`
    + `Q${pt([waist[0] + ww + 0.02, between(waist, hip, 0.5)[1]])} ${pt([d[0] + 0.36, d[1] + 0.14])}`
    + `Q${pt([hip[0], hip[1] + 0.3])} ${pt([c[0] - 0.36, c[1] + 0.14])}`
    + `Q${pt([waist[0] - ww - 0.02, between(waist, hip, 0.5)[1]])} ${pt([waist[0] - ww, waist[1]])}`
    + `Q${pt([a[0] - 0.1, between(a, c, 0.35)[1]])} ${pt([a[0] - 0.14, a[1] + 0.02])}Z"/>`;
}

function head(j, fig) {
  const [x, y] = j.head;
  const t = n(fig.lean + fig.tilt);
  const l = fig.look;
  const fx = l * 0.15;                                 // 五官隨臉的朝向移動
  const eye = 0.14 * (1 - Math.abs(l) * 0.35);
  const near = l > 0 ? -1 : 1;                         // 瀏海分線靠哪一側
  return `<g transform="translate(${n(x)} ${n(y)}) rotate(${t})">`
    + `<path class="hair" d="M-.44 .1C-.52-.42-.3-.62 0-.62S.52-.42 .44 .1C.46 .34 .4 .46 .33 .5L-.33 .5C-.4 .46-.46 .34-.44 .1Z"/>`
    + `<path class="skin flat" d="M${n(fx * 0.5 - 0.33)}-.12C${n(fx * 0.5 - 0.35)} .24 ${n(fx * 0.5 - 0.17)} .5 ${n(fx * 0.5)} .5S${n(fx * 0.5 + 0.35)} .24 ${n(fx * 0.5 + 0.33)}-.12C${n(fx * 0.5 + 0.2)}-.4 ${n(fx * 0.5 - 0.2)}-.4 ${n(fx * 0.5 - 0.33)}-.12Z"/>`
    + `<path class="hair flat" d="M-.4 .02C-.42-.4-.22-.55 0-.55S.42-.4 .4 .02C.3-.06 ${n(0.22 * near + 0.02)}-.2 ${n(0.12 * near)}-.32C${n(-0.02 * near)}-.18-.24-.08-.4 .02Z"/>`
    + `<g class="face"><circle cx="${n(fx - eye)}" cy=".07" r=".036"/><circle cx="${n(fx + eye)}" cy=".07" r=".036"/>`
    + `<path d="M${n(fx * 1.15 - 0.085)} .29Q${n(fx * 1.15)} .35 ${n(fx * 1.15 + 0.085)} .29"/></g></g>`;
}

const PROPS = {
  wall: () => '<path class="prop" d="M1.04-12H9V.12H1.04Z"/>',
  chair: () => '<path class="prop" d="M-.35-1.72H1.35V-1.5H1.2V.1H1.02V-1.5H0V.1H-.18V-1.5H-.35ZM1.18-1.72V-4.1H1.36V-1.72Z"/>',
  steps: () => '<path class="prop" d="M-9-1.5H9V.12H-9Z"/><path class="line" d="M-9-1.5H9M-9-.75H9"/>',
};
const cup = (j) => {
  const x = (j.rHand[0] + j.lHand[0]) / 2; const y = (j.rHand[1] + j.lHand[1]) / 2;
  return `<path class="cup" d="M${n(x - 0.19)} ${n(y - 0.28)}H${n(x + 0.19)}L${n(x + 0.14)} ${n(y + 0.16)}H${n(x - 0.14)}Z"/>`;
};

const CARD = 3 / 4;                                    // 圖卡寬高比

/** 依姿勢實際範圍取景：全身留地面，半身切在髖部下方，寬高比固定 */
function viewBox(pose, j) {
  const half = pose.group === 'half';
  const list = Object.entries(j).filter(([k]) => !half || !/Knee|Ankle/.test(k)).map(([, p]) => p);
  const xs = list.map((p) => p[0]); const ys = list.map((p) => p[1]);
  const pad = 0.55;
  let x0 = Math.min(...xs) - pad; let x1 = Math.max(...xs) + pad;
  const top = Math.min(...ys, j.head[1] - 0.65) - 0.35;
  const bottom = half ? pose.fig.hip[1] + 0.35 : 0.5;
  let h = bottom - top;
  let w = x1 - x0;
  const mid = (x0 + x1) / 2;
  if (w < h * CARD) w = h * CARD; else h = w / CARD;
  x0 = mid - w / 2; x1 = mid + w / 2;
  return [x0, bottom - h, w, h];
}

/** 人形圖的 SVG。樣式由外層 CSS（.pose-figure）決定 */
export function poseSvg(pose) {
  const { fig } = pose;
  const j = joints(fig);
  const back = fig.back || [];
  const backLegs = fig.backLegs || [];
  const props = fig.props || [];
  const legs = ['lLeg', 'rLeg'].sort((a, b) => backLegs.includes(b) - backLegs.includes(a));
  const arms = fig.front || ['lArm', 'rArm'];
  const v = viewBox(pose, j);
  return `<svg class="pose-figure" viewBox="${v.map(n).join(' ')}" role="img" aria-label="${pose.name}姿勢示意圖">`
    + (pose.group === 'half' ? '' : `<ellipse class="shadow" cx="${n((j.rAnkle[0] + j.lAnkle[0] + fig.hip[0]) / 3)}" cy=".22" rx="${n(1.3 + Math.abs(j.rAnkle[0] - j.lAnkle[0]) / 2)}" ry=".15"/>`)
    + props.filter((p) => PROPS[p]).map((p) => PROPS[p]()).join('')
    + arms.filter((a) => back.includes(a)).map((a) => arm(j, a[0], fig)).join('')
    + legs.map((l) => leg(j, l[0], fig)).join('')
    + `<path class="skin" d="${limb([j.chest[0], j.chest[1] - 0.05], 0.19, j.neck, 0.165)}"/>`
    + torso(j, fig) + head(j, fig)
    + (props.includes('cup') ? cup(j) : '')
    + arms.filter((a) => !back.includes(a)).map((a) => arm(j, a[0], fig)).join('')
    + '</svg>';
}

// ── 與即時姿勢比對 ───────────────────────────
/** 比對的肢段：[名稱, 起點, 終點] */
const SEGMENTS = [
  ['rUpper', 'rShoulder', 'rElbow'], ['rFore', 'rElbow', 'rWrist'],
  ['lUpper', 'lShoulder', 'lElbow'], ['lFore', 'lElbow', 'lWrist'],
  ['rThigh', 'rHip', 'rKnee'], ['rShin', 'rKnee', 'rAnkle'],
  ['lThigh', 'lHip', 'lKnee'], ['lShin', 'lKnee', 'lAnkle'],
];
const SPOT = {
  rShoulder: 12, lShoulder: 11, rElbow: 14, lElbow: 13, rWrist: 16, lWrist: 15,
  rHip: 24, lHip: 23, rKnee: 26, lKnee: 25, rAnkle: 28, lAnkle: 27,
};
export const M = {
  zeroAt: 70,       // 肢段角度相差這麼多度時該段得 0 分
  fixAt: 25,        // 相差超過此角度（度）才提示修正
  matched: 0.8,     // 相似度達到此值，且沒有任何一段相差超過 offAt（度），才算擺好了
  offAt: 35,
  short: 0.6,       // 範例中朝向鏡頭、看起來變短的肢段（長度比例低於此值）不比對
  visible: 0.5,     // 關節可見度門檻
  minSegments: 3,   // 至少要比到幾段才給分數
};

const swap = (k) => (k[0] === 'r' ? 'l' : 'r') + k.slice(1);
const wrap = (d) => ((d + 540) % 360) - 180;
const angleOf = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]) / RAD;

/** 範例姿勢中可比對的肢段角度；mirror 為左右相反的版本 */
function targets(pose, mirror) {
  const { fig } = pose;
  const j = joints(fig);
  const out = {};
  for (const [name, a, b] of SEGMENTS) {
    const isLeg = /Thigh|Shin/.test(name);
    if (isLeg && pose.group === 'half') continue;
    const spec = fig[`${name[0]}${isLeg ? 'Leg' : 'Arm'}`];
    const scale = spec[/Upper|Thigh/.test(name) ? 2 : 3] ?? 1;
    if (scale < M.short) continue;
    const deg = angleOf(j[a], j[b]);
    out[mirror ? swap(name) : name] = mirror ? -deg : deg;
  }
  return out;
}

/** 把一段肢體從目前角度調到目標角度的說法 */
function fixText(name, now, want) {
  const side = name[0] === 'r' ? '右' : '左';
  const part = { Upper: '手肘', Fore: '手掌', Thigh: '膝蓋', Shin: '小腿' }[name.slice(1)];
  const rise = Math.cos(now * RAD) - Math.cos(want * RAD);       // 正 = 末端要往上
  const outward = (Math.sin(want * RAD) - Math.sin(now * RAD)) * (name[0] === 'r' ? -1 : 1); // 正 = 往身體外側
  if (Math.abs(rise) >= Math.abs(outward)) return `${side}${part}${rise > 0 ? '抬高' : '放低'}一點`;
  return `${side}${part}${outward > 0 ? '往外打開' : '往身體靠近'}一點`;
}

/**
 * 比對即時偵測的關節（33 點，影像比例座標）與範例。左右相反也算對，取較像的一邊。
 * 回傳 { score 0–1, done 是否擺好了, fix 修正說法或 null }；看得到的肢段太少時回傳 null。
 */
export function matchPose(pose, lm, aspect) {
  const at = (k) => { const p = lm[SPOT[k]]; return p && p.visibility > M.visible ? [p.x * aspect, p.y] : null; };
  const now = {};
  for (const [name, a, b] of SEGMENTS) {
    const p = at(a); const q = at(b);
    if (p && q) now[name] = angleOf(p, q);
  }
  let best = null;
  for (const mirror of [false, true]) {
    const want = targets(pose, mirror);
    let sum = 0; let count = 0; let worst = null; let most = 0;
    for (const [name, deg] of Object.entries(want)) {
      if (now[name] == null) continue;
      const diff = Math.abs(wrap(now[name] - deg));
      sum += Math.max(0, 1 - diff / M.zeroAt);
      count += 1;
      most = Math.max(most, diff);
      // 先調上臂與大腿：它們沒到位時，前臂與小腿再怎麼調也對不上
      const urgency = diff * (/Upper|Thigh/.test(name) ? 1.4 : 1);
      if (diff > M.fixAt && (!worst || urgency > worst.urgency)) worst = { name, urgency, deg };
    }
    if (count < M.minSegments) continue;
    const score = sum / count;
    if (!best || score > best.score) best = { score, done: score >= M.matched && most <= M.offAt, fix: worst ? fixText(worst.name, now[worst.name], worst.deg) : null };
  }
  return best;
}
