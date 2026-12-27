// 膚色濾鏡：只調整皮膚，衣服、頭髮、背景不動。
//
// 做法：把每個像素轉成亮度 Y 與色度 (Cb, Cr)，以它和「這個人自己的膚色」在色度平面上的距離
// 決定要調多少。膚色由臉部網格的臉頰與額頭取樣得到，所以不同膚色、不同色溫的光線都適用；
// 還沒偵測到臉時，使用文獻中膚色色度範圍的中心（Chai & Ngan, 1999）。
//
// 預覽與存檔都用同一個 WebGL 著色器。toneSkin() 是相同公式的 JavaScript 版本，供測試比對。
// 所有參數都是介面設計上的選擇。

import { RESHAPE_GLSL, frontness } from './reshape.js';

/** 每種膚色濾鏡的參數（以 0–1 為滿刻度）
 *  even：把不均勻的膚色往平均膚色拉近的比例；lift：中間調提亮的幅度（負值變深）
 *  cb、cr：色度偏移（cr 正 = 偏紅，cb 負 = 偏黃）；smooth：柔化細紋的比例 */
export const SKIN_FILTERS = [
  { id: 'skin-natural', name: '自然膚色', note: '膚色更均勻，看起來最自然', skin: { even: 0.45, lift: 0.04, cb: 0, cr: 0, smooth: 0 } },
  { id: 'skin-bright', name: '透亮', note: '只提亮皮膚', skin: { even: 0.35, lift: 0.12, cb: 0.004, cr: -0.004, smooth: 0.2 } },
  { id: 'skin-rosy', name: '紅潤', note: '皮膚帶一點血色', skin: { even: 0.35, lift: 0.06, cb: 0.003, cr: 0.018, smooth: 0.15 } },
  { id: 'skin-soft', name: '柔膚', note: '柔化細紋，保留五官', skin: { even: 0.4, lift: 0.05, cb: 0, cr: 0, smooth: 0.6 } },
  { id: 'skin-tan', name: '小麥色', note: '健康的小麥膚色', skin: { even: 0.3, lift: -0.07, cb: -0.016, cr: 0.01, smooth: 0.1 } },
];

/** 不調膚色，只做臉型調整時用 */
export const NO_TONE = { even: 0, lift: 0, cb: 0, cr: 0, smooth: 0 };

/** 預設膚色中心：Cb 77–127、Cr 133–173 的中點（Chai & Ngan, 1999），換成以 0 為中性的 0–1 刻度 */
export const DEFAULT_SKIN = { cb: 102 / 255 - 0.5, cr: 153 / 255 - 0.5 };

const REACH = 0.72;                  // 影響範圍的外緣 = 膚色離中性灰的距離 × 此比例，確保灰、白、黑不受影響
const MIN_REACH = 0.03;
const MAX_REACH = 0.078;
const CORE = 0.55;                   // 外緣的這個比例以內完全套用，之間漸變
const UNMEASURED = 0.5;             // 還沒量到這個人的膚色、使用預設中心時，效果減為這個比例，避免不均勻的斑塊
const SIGMA = 0.07;                  // 柔化時，亮度差超過這個尺度的鄰點幾乎不參與，藉此保留輪廓
export const SOFT_RADIUS = 0.035;    // 柔化半徑 = 臉寬 × 此比例
export const BOX_FADE = 0.06;        // 人物範圍邊緣的漸變寬度（畫面比例）

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const step = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** 膚色中心 → 影響範圍的外緣半徑 */
export const reachOf = ({ cb, cr }) => Math.max(MIN_REACH, Math.min(MAX_REACH, REACH * Math.hypot(cb, cr)));

export function toYcc(r, g, b) {
  return [0.299 * r + 0.587 * g + 0.114 * b, -0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b];
}

/** 皮膚程度 0–1 */
export function skinMask(y, cb, cr, centre) {
  const reach = reachOf(centre);
  const d = Math.hypot(cb - centre.cb, cr - centre.cr);
  return (1 - step(reach * CORE, reach, d)) * step(0.04, 0.12, y);
}

/** 單一像素的膚色調整（不含柔化）；r、g、b 為 0–1 */
export function toneSkin([r, g, b], p, centre = DEFAULT_SKIN, weight = 1) {
  let [y, cb, cr] = toYcc(r, g, b);
  const m = skinMask(y, cb, cr, centre) * weight;
  cb += (centre.cb - cb) * p.even * m + p.cb * m;
  cr += (centre.cr - cr) * p.even * m + p.cr * m;
  y += p.lift * m * 4 * y * (1 - y);
  return [clamp01(y + 1.402 * cr), clamp01(y - 0.344136 * cb - 0.714136 * cr), clamp01(y + 1.772 * cb)];
}

/**
 * 由畫面像素與臉部網格取這個人的膚色中心。取兩頰與額頭，排除過暗、過曝的像素後取中位數。
 * img 為 { data, width, height }，spots 為 [{ x, y }]（畫面比例），radius 為取樣半徑（像素）。
 */
export function sampleSkin({ data, width, height }, spots, radius) {
  const cbs = []; const crs = [];
  for (const s of spots) {
    const cx = s.x * width; const cy = s.y * height;
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, cy + radius); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, cx + radius); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > radius * radius) continue;
        const i = (y * width + x) * 4;
        const [l, cb, cr] = toYcc(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
        if (l > 0.08 && l < 0.96) { cbs.push(cb); crs.push(cr); }
      }
    }
  }
  if (cbs.length < 8) return null;
  const median = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  const c = { cb: median(cbs), cr: median(crs) };
  // 皮膚一定偏紅偏黃；取到遮住臉的東西或極端色光時不採用
  return c.cr > 0.01 && c.cb < 0.02 ? c : null;
}

const VERT = `attribute vec2 p; varying vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `precision highp float;
varying vec2 uv;
uniform sampler2D tex;
uniform vec2 centre;   // 膚色中心 (Cb, Cr)
uniform float reach;
uniform vec4 tone;     // even, lift, cb, cr
uniform float soft;
uniform vec2 radius;   // 柔化半徑（畫面比例）
uniform vec4 box;      // 人物範圍 x0, y0, x1, y1（左上為原點）
${RESHAPE_GLSL}

vec3 ycc(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(-0.168736, -0.331264, 0.5)), dot(c, vec3(0.5, -0.418688, -0.081312)));
}
float skin(vec3 k) {
  return (1.0 - smoothstep(reach * ${CORE.toFixed(4)}, reach, distance(k.yz, centre))) * smoothstep(0.04, 0.12, k.x);
}
void main() {
  vec2 q = reshape(vec2(uv.x, 1.0 - uv.y));    // 先決定從原畫面哪裡取色，之後的膚色判斷都在原畫面座標
  vec2 at = vec2(q.x, 1.0 - q.y);
  vec3 k = ycc(texture2D(tex, at).rgb);
  vec2 lo = smoothstep(box.xy - ${BOX_FADE.toFixed(4)}, box.xy, q);
  vec2 hi = 1.0 - smoothstep(box.zw, box.zw + ${BOX_FADE.toFixed(4)}, q);
  float inside = lo.x * lo.y * hi.x * hi.y;
  float m = skin(k) * inside;

  if (soft > 0.0 && m > 0.0) {
    vec3 sum = k; float total = 1.0;
    for (int i = 0; i < 24; i++) {
      float f = float(i);
      float a = f * 2.399963;                    // 黃金角螺旋取樣
      vec2 d = vec2(cos(a), sin(a)) * sqrt((f + 0.5) / 24.0) * radius;
      vec3 n = ycc(texture2D(tex, at + d).rgb);
      float e = (n.x - k.x) / ${SIGMA.toFixed(4)};
      float w = exp(-0.5 * e * e) * skin(n);
      sum += n * w; total += w;
    }
    k = mix(k, sum / total, soft * m);
  }

  k.yz += (centre - k.yz) * tone.x * m + tone.zw * m;
  k.x += tone.y * m * 4.0 * k.x * (1.0 - k.x);
  gl_FragColor = vec4(clamp(vec3(k.x + 1.402 * k.z, k.x - 0.344136 * k.y - 0.714136 * k.z, k.x + 1.772 * k.y), 0.0, 1.0), 1.0);
}`;

/** 以 WebGL 套用膚色濾鏡；建立失敗（不支援 WebGL）時丟出錯誤 */
export class SkinRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.lost = false;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('不支援 WebGL');
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || '著色器編譯失敗');
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || '著色器連結失敗');
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    this.u = Object.fromEntries(['centre', 'reach', 'tone', 'soft', 'radius', 'box', 'aspect', 'faceA', 'faceB', 'warp'].map((n) => [n, gl.getUniformLocation(prog, n)]));
    this.maxSide = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }

  /**
   * 把 source（video 或 canvas）套用後畫到自己的畫布，大小為 width × height。
   * look：{ centre 膚色中心（還沒量到時為 null）, faceWidth 臉寬（畫面寬度的比例）, box 人物範圍 [x0, y0, x1, y1],
   *   face 臉的位置（faceFrame() 的結果，沒有臉時為 null）, warp { size, slim } 臉型強度（amounts() 的結果）}
   */
  render(source, width, height, p, { centre = null, faceWidth = 0.2, box = null, face = null, warp = null } = {}) {
    const { gl, u, canvas } = this;
    const c = centre || DEFAULT_SKIN;
    const k = centre ? 1 : UNMEASURED;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
    gl.uniform2f(u.centre, c.cb, c.cr);
    gl.uniform1f(u.reach, reachOf(c));
    gl.uniform4f(u.tone, p.even * k, p.lift * k, p.cb * k, p.cr * k);
    gl.uniform1f(u.soft, p.smooth * k);
    const r = faceWidth * SOFT_RADIUS;
    gl.uniform2f(u.radius, r, (r * width) / height);
    gl.uniform4f(u.box, ...(box || [-1, -1, 2, 2]));
    const f = warp && face;
    gl.uniform1f(u.aspect, width / height);
    gl.uniform4f(u.faceA, ...(f ? [face.x, face.y, face.ux, face.uy] : [0, 0, 1, 0]));
    gl.uniform3f(u.faceB, ...(f ? [face.wl, face.wr, face.h] : [1, 1, 1]));
    gl.uniform2f(u.warp, f ? warp.size : 0, f ? warp.slim * frontness(face) : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
