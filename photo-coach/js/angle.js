// 角度計算（純函式，不碰 DOM，可用 node --test 驗證）
//
// 座標定義依 W3C DeviceOrientation 規範：裝置 x 軸朝螢幕右側、y 軸朝螢幕上緣、
// z 軸垂直螢幕朝向使用者。旋轉矩陣 R = Rz(alpha)·Rx(beta)·Ry(gamma)，
// 「世界向上」在裝置座標的分量即 R 的第三列，與 alpha 無關。

export const DEG = Math.PI / 180;

/** 水平容許誤差（度）：超過就提示轉正。屬於介面設計參數。 */
export const ROLL_TOL = 1.5;

/** 仰角絕對值超過此值時，畫面內已沒有可靠的水平參考，改用圓形水平儀。 */
export const STEEP = 60;

/** beta、gamma（度）→ 世界向上的單位向量（裝置座標） */
export function upVector(beta, gamma) {
  const b = beta * DEG;
  const g = gamma * DEG;
  return {
    x: -Math.cos(b) * Math.sin(g),
    y: Math.sin(b),
    z: Math.cos(b) * Math.cos(g),
  };
}

/** 指數平滑後重新正規化，消除感測器抖動 */
export function smooth(prev, next, k) {
  const x = prev.x + (next.x - prev.x) * k;
  const y = prev.y + (next.y - prev.y) * k;
  const z = prev.z + (next.z - prev.z) * k;
  const n = Math.hypot(x, y, z) || 1;
  return { x: x / n, y: y / n, z: z / n };
}

/**
 * 鏡頭光軸相對水平面的仰角（度）。0 = 水平，-90 = 垂直朝下，+90 = 垂直朝上。
 * 後鏡頭光軸為 -z，前鏡頭為 +z。
 */
export function elevation(up, facing = 'environment') {
  const s = Math.max(-1, Math.min(1, up.z));
  const rear = -Math.asin(s) / DEG;
  return facing === 'user' ? -rear : rear;
}

/**
 * 畫面相對「最近的直幅或橫幅」的旋轉偏差（度，-45 ~ 45）。
 * 正值 = 手機右側偏高（被逆時針轉了），需要順時針轉回來。
 */
export function rollDeviation(up) {
  const r = Math.atan2(up.x, up.y) / DEG;
  return r - 90 * Math.round(r / 90);
}

/** 手機平面偏離水平的角度（度），用於俯拍時的圓形水平儀 */
export function flatTilt(up) {
  return Math.asin(Math.min(1, Math.hypot(up.x, up.y))) / DEG;
}

/**
 * 比對目前角度與預設目標區間。
 * pitch：仰角需修正量（正 = 鏡頭往上）；roll：需旋轉量（負 = 順時針）。
 */
export function coach(elev, roll, preset) {
  let pitch = 0;
  if (elev < preset.min) pitch = preset.min - elev;
  else if (elev > preset.max) pitch = preset.max - elev;

  const steep = Math.abs(elev) > STEEP;
  const rollFix = !steep && Math.abs(roll) > ROLL_TOL ? -roll : 0;

  return {
    pitch,
    roll: rollFix,
    steep,
    overhead: preset.max <= -75,
    orbit: Boolean(preset.orbit),
    ok: pitch === 0 && rollFix === 0,
  };
}

const whole = (v) => Math.max(1, Math.round(Math.abs(v)));

/** 把修正量寫成一句給拍攝者的指示 */
export function message(c) {
  if (c.ok) return '角度到位，可以拍了';
  const parts = [];
  if (c.pitch) {
    const n = whole(c.pitch);
    if (c.overhead) parts.push(`手機再放平 ${n}°`);
    // orbit：角度是針對畫面中的主體算的，手機要跟著移動，只轉手腕主體會跑出畫面
    else if (c.orbit) parts.push(c.pitch > 0 ? `手機放低，鏡頭抬平 ${n}°` : `手機舉高，往下傾 ${n}°`);
    else parts.push(c.pitch > 0 ? `鏡頭再往上抬 ${n}°` : `鏡頭再往下壓 ${n}°`);
  }
  if (c.roll) {
    const n = whole(c.roll);
    parts.push(c.roll < 0 ? `順時針轉正 ${n}°` : `逆時針轉正 ${n}°`);
  }
  return parts.join('，');
}

/** 仰角顯示字串，例如 +12°、−45°、0° */
export function formatAngle(v) {
  const n = Math.round(v);
  if (n === 0) return '0°';
  return (n > 0 ? '+' : '−') + Math.abs(n) + '°';
}
