// 臉型調整：小臉（整個頭部等比例縮小）與瘦臉（只收臉頰與下顎的輪廓）。純函式，不碰 DOM。
//
// 做法是「反向映射」：對輸出畫面的每一點，算出要從原畫面的哪裡取色。
// 位移由臉的中心向外平滑遞減到 0，所以不會破圖；同一套公式有 GLSL 與 JavaScript 兩個版本，
// JavaScript 版供測試驗證（不會摺疊、五官不動、實際縮小多少）。
//
// 座標：以影像高度為 1（x 乘上寬高比），左上為原點。強度與範圍都是介面設計參數。

export const R = {
  size: 0.16,          // 小臉滑桿 100 時，取樣往外放大的比例（頭部約縮小 14%）
  slim: 0.26,          // 瘦臉滑桿 100 時，輪廓往內收的幅度（相對半臉寬）
  headIn: 1.35,        // 小臉：半徑 1 = 臉的輪廓；這個範圍內（含頭髮、耳朵）等比例縮小
  headOut: 2.5,        // 小臉：到這個範圍外完全不動
  headUp: 0.18,        // 頭部中心比臉部中心高一些（相對半臉長）
  sideOn: [0.45, 0.8], // 側臉程度（左右半臉寬的不對稱度）在這之間逐漸取消瘦臉，避免側臉變形
  edge: 0.05,          // 靠近畫面邊緣逐漸不變形，避免邊緣拉絲；緩衝寬度 = edge + edgeFace × 半臉長
  edgeFace: 0.7,       // 臉越大位移越大，緩衝要跟著加寬才不會摺疊
};

/** 臉部網格中用到的點：髮際、下巴、影像左側與右側的臉緣 */
const TOP = 10; const CHIN = 152; const LEFT = 234; const RIGHT = 454;

const step = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * 由臉部網格取得臉的位置、方向與大小。pts 為影像比例座標。
 * 回傳 { x, y 中心, ux, uy 臉的右方單位向量, wl, wr 左右半臉寬, h 半臉長 }
 */
export function faceFrame(pts, aspect) {
  const p = (i) => [pts[i].x * aspect, pts[i].y];
  const t = p(TOP); const c = p(CHIN); const l = p(LEFT); const r = p(RIGHT);
  const len = Math.hypot(c[0] - t[0], c[1] - t[1]);
  if (len < 1e-4) return null;
  const vx = (c[0] - t[0]) / len; const vy = (c[1] - t[1]) / len; // 臉的下方
  const ux = vy; const uy = -vx;                                   // 臉的右方
  const x = (t[0] + c[0]) / 2; const y = (t[1] + c[1]) / 2;
  const along = (q) => (q[0] - x) * ux + (q[1] - y) * uy;
  const wl = Math.max(1e-4, -along(l)); const wr = Math.max(1e-4, along(r));
  return { x, y, ux, uy, wl, wr, h: len / 2 };
}

/** 平滑臉的位置：幾乎不動時多平滑去抖，移動快時緊跟，避免拖尾 */
export function smoothFrame(old, now) {
  if (!old) return now;
  const move = Math.hypot(now.x - old.x, now.y - old.y) / now.h;
  const k = Math.min(1, 0.3 + move * 8);
  const out = {};
  for (const key of Object.keys(now)) out[key] = old[key] + (now[key] - old[key]) * k;
  const n = Math.hypot(out.ux, out.uy) || 1;
  out.ux /= n; out.uy /= n;
  return out;
}

/** 側臉時取消瘦臉的比例：1 = 正面，0 = 側臉 */
export const frontness = (f) => 1 - step(R.sideOn[0], R.sideOn[1], Math.abs(f.wl - f.wr) / (f.wl + f.wr));

/** 滑桿值（0–100）→ 著色器用的強度 */
export const amounts = ({ size = 0, slim = 0 }) => ({ size: (size / 100) * R.size, slim: (slim / 100) * R.slim });

/** 輸出畫面的一點 (x, y) → 要取樣的原畫面位置。a 為 amounts() 的結果 */
export function sourceOf([x, y], f, a, aspect) {
  const e = Math.min(x, aspect - x, y, 1 - y);
  const guard = step(0, R.edge + R.edgeFace * f.h, e);
  const vx = -f.uy; const vy = f.ux;
  let dx = x - f.x; let dy = y - f.y;

  // 瘦臉：只沿著臉的左右方向移動
  const along = dx * f.ux + dy * f.uy;
  const down = (dx * vx + dy * vy) / f.h;
  const half = along < 0 ? f.wl : f.wr;
  const lx = Math.abs(along) / half;
  const g = step(0.3, 0.95, lx) * (1 - step(1.0, 1.9, lx));
  const v = step(-0.35, 0.4, down) * (1 - step(1.0, 1.7, down));
  const shift = Math.sign(along) * half * a.slim * frontness(f) * g * v * guard;
  dx += f.ux * shift; dy += f.uy * shift;

  // 小臉：以頭部中心等比例縮小
  const w = (f.wl + f.wr) / 2;
  const hx = dx + vx * f.h * R.headUp; const hy = dy + vy * f.h * R.headUp;
  const r = Math.hypot((hx * f.ux + hy * f.uy) / w, (hx * vx + hy * vy) / f.h);
  const k = a.size * (1 - step(R.headIn, R.headOut, r)) * guard;
  return [f.x + dx + hx * k, f.y + dy + hy * k];
}

const g = (v) => v.toFixed(4);

/** GLSL 版本：vec2 reshape(vec2 q)，q 與回傳值都是以影像比例表示、左上為原點 */
export const RESHAPE_GLSL = `
uniform float aspect;
uniform vec4 faceA;    // 中心 x, y、右方向量 ux, uy
uniform vec3 faceB;    // wl, wr, h
uniform vec2 warp;     // 小臉、瘦臉強度（瘦臉已乘上側臉係數）
vec2 reshape(vec2 q) {
  if (warp.x <= 0.0 && warp.y <= 0.0) return q;
  vec2 p = vec2(q.x * aspect, q.y);
  float guard = smoothstep(0.0, ${g(R.edge)} + ${g(R.edgeFace)} * faceB.z, min(min(p.x, aspect - p.x), min(p.y, 1.0 - p.y)));
  vec2 u = faceA.zw;
  vec2 v = vec2(-u.y, u.x);
  vec2 d = p - faceA.xy;
  float along = dot(d, u);
  float down = dot(d, v) / faceB.z;
  float halfw = along < 0.0 ? faceB.x : faceB.y;
  float lx = abs(along) / halfw;
  float gx = smoothstep(0.3, 0.95, lx) * (1.0 - smoothstep(1.0, 1.9, lx));
  float gy = smoothstep(-0.35, 0.4, down) * (1.0 - smoothstep(1.0, 1.7, down));
  d += u * sign(along) * halfw * warp.y * gx * gy * guard;
  vec2 h = d + v * faceB.z * ${g(R.headUp)};
  float r = length(vec2(dot(h, u) / ((faceB.x + faceB.y) * 0.5), dot(h, v) / faceB.z));
  d += h * warp.x * (1.0 - smoothstep(${g(R.headIn)}, ${g(R.headOut)}, r)) * guard;
  p = faceA.xy + d;
  return vec2(p.x / aspect, p.y);
}`;
