/* 二十四節氣：太陽位置計算。3D 圖在 orbit.js */

// 從黃經 0 度（春分）起，每 15 度一個節氣
const TERMS = ["春分", "清明", "穀雨", "立夏", "小滿", "芒種", "夏至", "小暑", "大暑", "立秋", "處暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至", "小寒", "大寒", "立春", "雨水", "驚蟄"];
const TILT = 23.44;
const DAY = 86400000;
const DEG = Math.PI / 180;
const turn360 = (v) => ((v % 360) + 360) % 360;

// 太陽視黃經（度），Meeus《Astronomical Algorithms》第 25 章的低精度公式，誤差約 0.01 度
function sunLongitude(date) {
  const T = (date / DAY + 2440587.5 + 69 / 86400 - 2451545) / 36525;
  const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * DEG;
  const center = (1.914602 - 0.004817 * T) * Math.sin(M) + (0.019993 - 0.000101 * T) * Math.sin(2 * M) + 0.000289 * Math.sin(3 * M);
  const node = (125.04 - 1934.136 * T) * DEG;
  return turn360(280.46646 + 36000.76983 * T + 0.0003032 * T * T + center - 0.00569 - 0.00478 * Math.sin(node));
}

// 離 near 最近的一次、太陽走到第 i 個節氣的時刻
function termTime(i, near) {
  let time = +near;
  for (let n = 0; n < 6; n++) {
    const off = turn360(i * 15 - sunLongitude(time) + 180) - 180;
    time += (off / 360) * 365.2422 * DAY;
  }
  return new Date(time);
}

// 從今天起，下一次到第 i 個節氣的時刻
function nextTerm(i) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const time = termTime(i, today);
  return time < today ? termTime(i, +today + 300 * DAY) : time;
}

// 這一天所在的節氣；交節氣當天就算新的節氣
function termOf(date) {
  const endOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1) - 1;
  return Math.floor(sunLongitude(endOfDay) / 15);
}
