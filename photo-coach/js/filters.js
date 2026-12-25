// 顏色濾鏡（純函式，不碰 DOM）。
//
// 每個濾鏡是一串 CSS 濾鏡函式（saturate、contrast、brightness、sepia、grayscale）。
// 預覽時直接把同名的 CSS filter 套在相機畫面上；存檔時用下面的 applyFilter 逐像素計算。
// 兩邊用的是同一組公式（W3C Filter Effects 規範定義的色彩矩陣，在 sRGB 空間運算），
// 所以拍下來的照片與預覽一致，也不依賴瀏覽器是否支援 canvas 的 filter 屬性。
//
// 各濾鏡的參數是介面設計上的選擇，可直接修改數字。

export const FILTERS = [
  { id: 'none', name: '原色', note: '不套用濾鏡', ops: [] },
  { id: 'vivid', name: '鮮豔', note: '顏色更鮮明', ops: [['saturate', 1.4], ['contrast', 1.05]] },
  { id: 'soft', name: '柔和', note: '淡雅、低對比', ops: [['saturate', 0.8], ['contrast', 0.9], ['brightness', 1.06]] },
  { id: 'warm', name: '暖調', note: '偏黃的溫暖色調', ops: [['sepia', 0.3], ['saturate', 1.3]] },
  { id: 'vintage', name: '復古', note: '褪色的老照片感', ops: [['sepia', 0.5], ['contrast', 0.9], ['brightness', 1.05]] },
  { id: 'punch', name: '高對比', note: '明暗更強烈', ops: [['contrast', 1.3], ['saturate', 1.1]] },
  { id: 'mono', name: '黑白', note: '去掉顏色', ops: [['grayscale', 1]] },
  { id: 'noir', name: '黑白高對比', note: '強烈的黑白光影', ops: [['grayscale', 1], ['contrast', 1.35], ['brightness', 1.05]] },
  { id: 'sepia', name: '棕褐', note: '棕色的懷舊色調', ops: [['sepia', 0.85]] },
];

export const findFilter = (id) => FILTERS.find((f) => f.id === id) || FILTERS[0];

/** 轉成 CSS filter 字串，例如 "saturate(1.4) contrast(1.05)"；沒有濾鏡時為 "none" */
export function cssFilter(ops) {
  return ops.length ? ops.map(([name, v]) => `${name}(${v})`).join(' ') : 'none';
}

/**
 * 單一函式的色彩矩陣，3 列 × 4 欄（最後一欄為位移，以 0–1 為單位），依 Filter Effects 規範。
 * 回傳長度 12 的陣列：[rr, rg, rb, r位移, gr, gg, gb, g位移, br, bg, bb, b位移]
 */
export function opMatrix([name, v]) {
  switch (name) {
    case 'brightness':
      return [v, 0, 0, 0, 0, v, 0, 0, 0, 0, v, 0];
    case 'contrast': {
      const o = 0.5 - 0.5 * v;
      return [v, 0, 0, o, 0, v, 0, o, 0, 0, v, o];
    }
    case 'saturate':
      return [
        0.213 + 0.787 * v, 0.715 - 0.715 * v, 0.072 - 0.072 * v, 0,
        0.213 - 0.213 * v, 0.715 + 0.285 * v, 0.072 - 0.072 * v, 0,
        0.213 - 0.213 * v, 0.715 - 0.715 * v, 0.072 + 0.928 * v, 0,
      ];
    case 'grayscale': {
      const k = 1 - Math.min(1, Math.max(0, v));
      return [
        0.2126 + 0.7874 * k, 0.7152 - 0.7152 * k, 0.0722 - 0.0722 * k, 0,
        0.2126 - 0.2126 * k, 0.7152 + 0.2848 * k, 0.0722 - 0.0722 * k, 0,
        0.2126 - 0.2126 * k, 0.7152 - 0.7152 * k, 0.0722 + 0.9278 * k, 0,
      ];
    }
    case 'sepia': {
      const k = 1 - Math.min(1, Math.max(0, v));
      return [
        0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k, 0,
        0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k, 0,
        0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k, 0,
      ];
    }
    default:
      throw new Error(`不支援的濾鏡函式：${name}`);
  }
}

/**
 * 把濾鏡套用到 RGBA 像素陣列（就地修改，不動透明度）。
 * 與 CSS 相同：依序套用每個函式，每一步的結果都限制在 0–255。
 */
export function applyFilter(data, ops) {
  if (!ops.length) return data;
  const steps = ops.map((op) => {
    const m = opMatrix(op);
    m[3] *= 255; m[7] *= 255; m[11] *= 255;
    return m;
  });
  const clamp = (x) => (x < 0 ? 0 : x > 255 ? 255 : x);
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];
    for (let s = 0; s < steps.length; s++) {
      const m = steps[s];
      const nr = clamp(m[0] * r + m[1] * g + m[2] * b + m[3]);
      const ng = clamp(m[4] * r + m[5] * g + m[6] * b + m[7]);
      const nb = clamp(m[8] * r + m[9] * g + m[10] * b + m[11]);
      r = nr; g = ng; b = nb;
    }
    data[i] = r;       // Uint8ClampedArray 會自動四捨五入
    data[i + 1] = g;
    data[i + 2] = b;
  }
  return data;
}
