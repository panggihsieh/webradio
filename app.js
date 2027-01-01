"use strict";

const $ = (id) => document.getElementById(id);

// 建立元素；文字一律走 textContent，使用者輸入不會被當成 HTML。
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("aria-")) node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children);
  return node;
}

// 24×24 線條圖示
const stroke = (paths) => `<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;
function svg(paths) {
  const holder = el("span");
  holder.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
  return holder.firstChild;
}

/* ---------- 本機儲存 ---------- */

const STORE_KEY = "webradio-dashboard";
const state = {
  title: "大南五甲邦基師",
  hours: "24",
  theme: "mono",
  county: "嘉義縣",
  town: "梅山鄉",
  spot: null, // 鄉鎮內的地點 [名稱, 緯度, 經度]；null 表示整個鄉鎮
  placeDefault: 2, // 預設地點的版本：1 奮起湖、2 梅山鄉
  home: null, // 我的家 { county, town, spot: 地點名稱 | "", at: [緯度, 經度] }
  volume: 55,
  muted: false,
  station: null, // 目前電台的網址
  current: null, // 目前電台的完整資料，熱門名單換掉它時還能繼續聽
  custom: [], // [{ name, url }]
  stars: {}, // 收藏：{ 網址: 電台資料 }
  plays: {}, // 收聽次數：{ 網址: 次數 }
  events: [], // [{ id, date: "YYYY-MM-DD", time: "HH:MM" | "", text }]
  // text 是提醒文字；sound 是 eagle 大冠鷲、frogs 蛙鳴、voice 語音唸出、silent 靜音只顯示文字
  alarms: [
    { time: "06:30", on: false, text: "", sound: "eagle" },
    { time: "07:00", on: false, text: "", sound: "eagle" },
    { time: "22:00", on: false, text: "", sound: "eagle" },
  ],
  alarmVolume: 70,
  chime: "0", // 整點報時：0 關、1 只在 7–22 時、2 全天
  keepAwake: true,
  translate: true, // 字幕自動翻譯
  timerSound: "eagle",
  jog: 30, // 超慢跑幾分鐘
  jogVolume: 60,
  sleep: 30, // 播放幾分鐘後自動停止；0 是一直播
  mood: null, // 今日心情 { date: "YYYY-MM-DD", id }
  timer: null, // 倒數中是 { end: 結束時刻 }；暫停是 { left: 剩餘毫秒 }，還沒開始則多一個 ready
  forecast: null, // { place, at, daily }
};
try {
  const stored = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
  if (stored.town && !("spot" in stored)) stored.spot = null; // 舊版沒有地點這一層
  // 還停在舊預設地點奮起湖的裝置，換成梅山鄉；只換這一次，之後自己選的都保留
  if (!stored.placeDefault && stored.town === "竹崎鄉" && stored.spot?.[0] === "奮起湖") Object.assign(stored, { town: "梅山鄉", spot: null });
  Object.assign(state, stored);
  // 舊版的鳥叫和蟲鳴已換成大冠鷲和蛙鳴
  const renamed = { birds: "eagle", insects: "frogs" };
  state.timerSound = renamed[state.timerSound] || state.timerSound;
  for (const alarm of state.alarms) alarm.sound = renamed[alarm.sound] || alarm.sound;
} catch {
  // 儲存內容毀損或瀏覽器停用儲存時，使用預設值
}
function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    // 無痕模式或空間不足時，這次的變更只留到關閉頁面
  }
}

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const DAY_CLASS = { 0: "sun", 6: "sat" }; // 週日紅、週六綠
const pad = (n) => String(n).padStart(2, "0");
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/* ---------- 標題 ---------- */

function renderTitle() {
  $("title").textContent = state.title;
  document.title = state.title;
}
function editTitle() {
  $("titleInput").value = state.title;
  $("title").hidden = true;
  $("titleInput").hidden = false;
  $("titleInput").focus();
  $("titleInput").select();
}
function closeTitle(keep) {
  if ($("titleInput").hidden) return;
  const text = $("titleInput").value.trim();
  if (keep && text) {
    state.title = text;
    save();
  }
  $("titleInput").hidden = true;
  $("title").hidden = false;
  renderTitle();
}
$("title").onclick = editTitle;
$("titleInput").onblur = () => closeTitle(true);
$("titleInput").onkeydown = (e) => {
  if (e.isComposing) return; // 注音選字時的 Enter 不算送出
  if (e.key === "Enter") closeTitle(true);
  if (e.key === "Escape") closeTitle(false);
};

/* ---------- 時鐘與農曆 ---------- */

// 各家瀏覽器給的農曆格式不同：日期可能是「24」或「廿四」，月份可能是「11」「冬月」或「十一月」，閏月是「6bis」或「閏六月」
const lunarFormats = ["en-u-ca-chinese-nu-latn", "zh-TW-u-ca-chinese"].map((locale) => new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric" }));
const LUNAR_MONTHS = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月(冬月)", "十二月(臘月)"];
function lunarNumber(text = "") {
  const digits = text.normalize("NFKC").match(/\d+/);
  if (digits) return Number(digits[0]);
  const plain = text.replace(/[閏闰初月日]/g, "").replace("正", "一").replace("冬", "十一").replace(/[臘腊]/, "十二").replace("廿", "二十").replace("卅", "三十");
  const [, tens, ten, ones] = plain.match(/^([一二三]?)(十?)([一二三四五六七八九]?)$/) || [];
  const value = (c) => "一二三四五六七八九".indexOf(c) + 1;
  if (ten) return (tens ? value(tens) : 1) * 10 + (ones ? value(ones) : 0);
  return tens || ones ? value(tens || ones) : NaN;
}
function lunar(date) {
  for (const format of lunarFormats) {
    if (format.resolvedOptions().calendar !== "chinese") continue;
    const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]));
    const [month, day] = [lunarNumber(parts.month), lunarNumber(parts.day)];
    if (LUNAR_MONTHS[month - 1] && day >= 1 && day <= 30) return { month: (/bis|[閏闰]/i.test(parts.month) ? "閏" : "") + LUNAR_MONTHS[month - 1], day };
  }
  return null; // 這個瀏覽器沒有農曆
}

const digits = [...document.querySelectorAll(".digit")];
let shownMinute = "";
let shownDay = "";
function tick(force) {
  const now = new Date();
  checkAlarms(now);
  checkTimer();
  if (jogging) checkJog();
  checkSleep();
  const minute = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const day = dateKey(now);
  if (force || minute !== shownMinute) {
    shownMinute = minute;
    renderAlarmButton();
    const hour = state.hours === "12" ? now.getHours() % 12 || 12 : now.getHours();
    [...(pad(hour) + pad(now.getMinutes()))].forEach((c, i) => digits[i].replaceChildren(el("span", { textContent: c })));
    $("clock").dateTime = minute;
    $("ampm").hidden = state.hours !== "12";
    $("ampm").textContent = now.getHours() < 12 ? "上午" : "下午";
  }
  if (day !== shownDay) {
    const followToday = !shownDay || `${viewYear}-${pad(viewMonth + 1)}` === shownDay.slice(0, 7);
    shownDay = day;
    const l = lunar(now);
    $("lunarMonth").textContent = l ? l.month : "";
    $("lunarDay").textContent = l ? `${l.day}日` : "—";
    $("lunarTerm").textContent = TERMS[termOf(now)];
    renderMood();
    if (followToday) showToday();
    else renderCalendar();
    loadForecast();
  }
}

/* ---------- 今日心情 ---------- */

// 黑白細線的臉，選的是網路上最常用的幾種表情；眼睛多半閉著，線條較柔和
const SMILING = '<path d="M7.300 10.400q1.450-1.900 2.900 0M13.800 10.400q1.450-1.900 2.900 0"/>';
const RESTING = '<path d="M7.300 9.900q1.450 1.300 2.900 0M13.800 9.900q1.450 1.300 2.900 0"/>';
const BLACK = 'fill="currentColor" stroke-width=".5"';
// [代號, 名稱, 臉的線條]
const MOODS = [
  ["happy", "開心", `${SMILING}<path d="M8.400 14.300q3.600 3.200 7.200 0"/>`],
  ["laugh", "笑到哭", `${SMILING}<path d="M8 13.600q4 1 8 0-.6 4-4 4t-4-4z"/><path ${BLACK} d="M6 11.300q-2.300 1.700-1 3.200 1.700.3 1-3.200zM18 11.300q2.300 1.700 1 3.200-1.700.3-1-3.200z"/>`],
  ["love", "幸福", `${RESTING}<path d="M9.300 14.300q2.700 2.300 5.400 0"/><path ${BLACK} d="M5.500 14.900c-1.100-.8-1.500-1.400-1.500-1.900a.8.8 0 0 1 1.500-.3.800.8 0 0 1 1.500.3c0 .5-.4 1.100-1.500 1.900zM18.500 14.900c-1.100-.8-1.500-1.400-1.500-1.900a.8.8 0 0 1 1.500-.3.800.8 0 0 1 1.500.3c0 .5-.4 1.100-1.500 1.900z"/>`],
  ["cool", "酷", `<path ${BLACK} d="M6.300 9h4.900l-.3 1.600a2.100 2.100 0 0 1-4.200 0zM12.800 9h4.900l-.4 1.600a2.100 2.100 0 0 1-4.200 0z"/><path d="M4.300 9h15.400M9.500 15.700q3 1.200 5-1"/>`],
  ["calm", "平靜", `${RESTING}<path d="M10 15.200q2 .8 4 0"/>`],
  ["think", "思考", '<path d="M7.300 7.900q1.300-1 2.700-.5M14.200 6.800q1.500-.6 2.700.5M9 9.900v.8M15.300 9.900v.8M10.500 14.600q2-.9 4 0"/><path d="M7.300 20.300v-3.100q0-1.100 1-1.100t1 1.100l3.300-.2q1 .1 1 .9t-1 .9l-1.200.1"/>'],
  ["plead", "拜託", `<path ${BLACK} fill-rule="evenodd" d="M8.700 8.700a2 2.200 0 1 1 0 4.400 2 2.200 0 0 1 0-4.400zm-.5 1a.7.7 0 1 0 0 1.400.7.7 0 0 0 0-1.400zM15.300 8.700a2 2.200 0 1 1 0 4.400 2 2.200 0 0 1 0-4.400zm-.5 1a.7.7 0 1 0 0 1.400.7.7 0 0 0 0-1.400z"/><path d="M6.700 7.300q1.200-.2 2.100-1.100M17.300 7.300q-1.200-.2-2.100-1.100M10.700 16.300q1.300-.9 2.600 0"/>`],
  ["tired", "想睡", `${RESTING}<path d="M17.300 1.700h4l-4 4.300h4"/><ellipse cx="12" cy="15.600" rx="1.300" ry="1.500"/>`, true],
  ["sad", "大哭", `${RESTING}<path d="M7.700 12.600v4.700M16.300 12.600v4.700"/><path d="M9.700 17.200q0-2.700 2.300-2.700t2.300 2.700q-2.300-.9-4.600 0z"/>`],
  ["angry", "生氣", '<path d="M7.200 8.500l3 1.600M16.800 8.500l-3 1.600M9.200 11.600v.5M14.800 11.600v.5M9.300 16.300q2.700-2.100 5.400 0"/>'],
  ["shock", "嚇到", '<circle cx="8.800" cy="10" r="1.500"/><circle cx="15.200" cy="10" r="1.500"/><path d="M7.200 6.800q1.300-.9 2.600-.4M16.800 6.800q-1.300-.9-2.600-.4"/><ellipse cx="12" cy="16" rx="1.700" ry="2.200"/>'],
  ["sick", "不舒服", '<path d="M7.700 9.100l2.200 1.200-2.200 1.200M16.300 9.100l-2.200 1.200 2.200 1.200M8.600 15.700q1.130-1.400 2.270 0t2.270 0 2.270 0"/>'],
];
// 圓框留一個缺口，像用毛筆畫的圓；想睡的缺口較大，留給 Z
const moodFace = (lines, gap) => {
  const face = svg(stroke(`<path d="${gap ? "M14.300 2.800A9.500 9.500 0 1 0 21 9.100" : "M14.800 2.900A9.500 9.500 0 1 0 19.300 5.900"}"/>${lines}`));
  face.classList.add("face");
  return face;
};
// 沒有自己選的時候，依今天的天氣和節氣所在的季節選：[春, 夏, 秋, 冬]
const AUTO_MOODS = {
  sun: ["happy", "cool", "happy", "love"],
  partly: ["love", "happy", "happy", "happy"],
  cloud: ["calm", "calm", "think", "calm"],
  overcast: ["calm", "calm", "think", "tired"],
  fog: ["think", "think", "think", "tired"],
  drizzle: ["calm", "calm", "think", "tired"],
  lightrain: ["calm", "calm", "think", "tired"],
  rain: ["plead", "plead", "plead", "plead"],
  heavyrain: ["sad", "sad", "sad", "sad"],
  sleet: ["sick", "sick", "sick", "sick"],
  snow: ["shock", "shock", "shock", "shock"],
  thunder: ["angry", "angry", "angry", "angry"],
  hail: ["shock", "shock", "shock", "shock"],
};
const TERM_DAY_MOODS = { 立春: "laugh", 冬至: "love" }; // 交節氣當天優先：立春迎新、冬至吃湯圓
let todayWeather = null; // 今天的 WMO 天氣代碼
function autoMood() {
  const now = new Date();
  const term = termOf(now);
  const firstDay = termOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)) !== term;
  if (firstDay && TERM_DAY_MOODS[TERMS[term]]) return { id: TERM_DAY_MOODS[TERMS[term]], why: `今天${TERMS[term]}` };
  if (todayWeather === null) return null;
  const [, text, name] = describe(todayWeather);
  return { id: AUTO_MOODS[name][Math.floor(((term + 3) % 24) / 6)], why: `今天${text}、節氣${TERMS[term]}` };
}
function renderMood() {
  const mine = state.mood?.date === dateKey(new Date()) ? state.mood.id : null;
  const auto = autoMood();
  const id = mine || auto?.id;
  const [, name, lines, gap] = MOODS.find((m) => m[0] === id) || MOODS[0];
  $("openMood").replaceChildren(moodFace(lines, gap));
  $("openMood").classList.toggle("unset", !id);
  $("openMood").title = mine ? `今日心情：${name}` : auto ? `今日心情：${name}（依${auto.why}自動選，點一下可以改）` : "選擇今日心情";
  $("openMood").setAttribute("aria-label", $("openMood").title);
  for (const button of $("moods").children) {
    button.setAttribute("aria-pressed", button.dataset.id === mine);
    button.classList.toggle("auto", !mine && button.dataset.id === id);
  }
  const autoName = auto && MOODS.find((m) => m[0] === auto.id)[1];
  $("moodAuto").textContent = auto ? `${auto.why}，自動選「${autoName}」。` : "還沒有天氣資料，先自己選一個。";
  $("moodReset").hidden = !mine;
}
$("moodReset").onclick = () => {
  state.mood = null;
  save();
  renderMood();
  $("moodDialog").close();
};
$("moods").append(
  ...MOODS.map(([id, name, lines, gap]) => {
    const button = el("button", { type: "button" }, el("span", {}, moodFace(lines, gap)), name);
    button.dataset.id = id;
    button.onclick = () => {
      const chosen = button.getAttribute("aria-pressed") === "true";
      state.mood = chosen ? null : { date: dateKey(new Date()), id };
      save();
      renderMood();
      $("moodDialog").close();
    };
    return button;
  }),
);
/* ---------- 需要時才載入的程式 ---------- */
const APP_VERSION = new URL(document.currentScript.src).search;
const loadScript = (src) =>
  new Promise((resolve, reject) => {
    const script = el("script", { src: src + APP_VERSION, async: false, onload: resolve, onerror: () => reject(new Error(src)) });
    document.head.append(script);
  });
// 3D 地圖、地球儀和節氣圖共用的程式
let mapCode = null;
function needMapCode() {
  mapCode ??= Promise.all([loadScript("data/map.js"), loadScript("map.js")]).catch((error) => {
    mapCode = null; // 下次再試
    throw error;
  });
  return mapCode;
}

/* ---------- 二十四節氣：點農曆才載入 3D 太陽與地球 ---------- */
let orbit = null;
let solarDate = null; // 正在看的時刻；null 表示今天
// 台灣（北緯 23.7 度）的白天長度，單位是分鐘
function daylight(declination) {
  const [lat, dec] = [23.7 * DEG, declination * DEG];
  return (Math.acos((Math.sin(-0.833 * DEG) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec))) / DEG) * 8;
}
async function showSolar(date, term, jump) {
  solarDate = date;
  const when = date || new Date();
  const longitude = term === undefined ? sunLongitude(when) : term * 15;
  const now = term ?? termOf(when);
  const declination = Math.asin(Math.sin(TILT * DEG) * Math.sin(longitude * DEG)) / DEG;
  const minutes = Math.round(daylight(declination));
  const trend = { 0: "晝夜大約等長", 6: "北半球白天最長", 12: "晝夜大約等長", 18: "北半球白天最短" }[term] || (longitude > 270 || longitude < 90 ? "北半球白天漸長" : "北半球白天漸短");
  const facing = Math.abs(declination) < 0.1 ? "赤道" : `${declination > 0 ? "北" : "南"}緯 ${Math.abs(declination).toFixed(1)} 度`;
  $("solarTitle").textContent = `${date ? "" : "今天 · "}${TERMS[now]}`;
  $("solarText").textContent = `${when.getFullYear()}年${when.getMonth() + 1}月${when.getDate()}日，太陽直射${facing}，${trend}。台灣白天約 ${Math.floor(minutes / 60)} 小時 ${minutes % 60} 分。`;
  try {
    orbit ??= needMapCode().then(() => createOrbit($("solarStage"), (i) => showSolar(nextTerm(i), i)));
    const view = await orbit;
    view.show(longitude, now, Boolean(date), jump || matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (error) {
    console.error(error);
    orbit = null;
    $("solarStage").replaceChildren(el("p", { className: "empty", textContent: "3D 圖載入失敗，請檢查網路後再試一次。" }));
  }
}
function stepTerm(by) {
  const from = solarDate || new Date();
  // 差不到一小時就當成正好在節氣上
  const at = sunLongitude(from) / 15;
  const exact = Math.abs(at - Math.round(at)) < 0.003;
  const i = by > 0 ? (exact ? Math.round(at) + 1 : Math.ceil(at)) : exact ? Math.round(at) - 1 : Math.floor(at);
  const term = ((i % 24) + 24) % 24;
  showSolar(termTime(term, +from + by * 8 * DAY), term);
}
$("openSolar").onclick = () => {
  $("solarDialog").showModal();
  showSolar(null, undefined, true);
};
$("solarPrev").onclick = () => stepTerm(-1);
$("solarNext").onclick = () => stepTerm(1);
$("solarToday").onclick = () => showSolar(null);

$("openMood").onclick = () => $("moodDialog").showModal();

/* ---------- 月曆 ---------- */

let viewYear = 0;
let viewMonth = 0;
function showToday() {
  const now = new Date();
  viewYear = now.getFullYear();
  viewMonth = now.getMonth();
  renderCalendar();
}
function moveMonth(step) {
  const d = new Date(viewYear, viewMonth + step, 1);
  viewYear = d.getFullYear();
  viewMonth = d.getMonth();
  renderCalendar();
}
function renderCalendar() {
  const now = new Date();
  const today = dateKey(now);
  const isThisMonth = viewYear === now.getFullYear() && viewMonth === now.getMonth();
  $("calTitle").replaceChildren(`${viewYear} 年`, el("span", { className: "disc", textContent: viewMonth + 1 }), "月");
  $("weekdays").replaceChildren(
    ...WEEK.map((w, i) => el("span", { textContent: w, className: `${DAY_CLASS[i] || ""} ${isThisMonth && i === now.getDay() ? "on" : ""}` })),
  );

  const busy = new Map();
  for (const e of state.events) busy.set(e.date, (busy.get(e.date) || 0) + 1);
  const cells = [];
  const last = new Date(viewYear, viewMonth + 1, 0).getDate();
  for (let n = 1; n <= last; n++) {
    const date = new Date(viewYear, viewMonth, n);
    const key = dateKey(date);
    const count = busy.get(key);
    const button = el("button", {
      type: "button",
      textContent: n,
      className: `${DAY_CLASS[date.getDay()] || ""} ${key === today ? "disc" : ""} ${count ? "has" : ""}`,
      onclick: () => openEvents(key),
      "aria-label": `${viewMonth + 1}月${n}日 週${WEEK[date.getDay()]}${count ? `，${count} 個行程` : ""}`,
    });
    if (key === today) button.setAttribute("aria-current", "date");
    if (n === 1) button.style.gridColumnStart = date.getDay() + 1;
    cells.push(button);
  }
  $("days").replaceChildren(...cells);
  $("openEvents").textContent = busy.get(today) ? `行程 ${busy.get(today)}` : "行程";
}
$("prevMonth").onclick = () => moveMonth(-1);
$("nextMonth").onclick = () => moveMonth(1);
$("calTitle").onclick = showToday;

/* ---------- 電台播放 ---------- */

const HLS_SRC = "https://cdn.jsdelivr.net/npm/hls.js@1.6.13/dist/hls.light.min.js";
const HLS_HASH = "sha384-6zVopFZ6MnadnshQ07Vs8phFH+j+4/Ug+8qEZUIrwOiEv3+rW6ndNweevq1hUH93";
const CONNECT_TIMEOUT = 15000;
const MAX_RETRY = 3;

const audio = new Audio();
let hls = null;
let ringing = false;
let silentRing = false; // 靜音鬧鐘不打斷電台
let session = 0; // 每次播放或停止就加一，舊連線的事件因此失效
let status = "stopped"; // stopped | loading | playing | error
let retries = 0;
let countPlay = false; // 真的播出聲音才算一次收聽
let timer = 0;
let sleepEnd = 0; // 定時停止的時刻；0 是沒有在倒數
let sleepDone = false; // 是定時到了才停的

// 古典電台另外標出類型，例如「歌劇 · 法國」
const placeOf = (s) => (s.kind ? `${s.kind} · ${s.area}` : s.area);
const OLD_GROUPS = { "世界熱門 50": "世界綜合", 全球古典: "古典音樂", 印度音樂: "世界綜合", 電子舞曲: "世界綜合" }; // 舊版存下來的分類名稱
let top50 = { updated: "", stations: [] }; // 每天由 GitHub Actions 更新
const customStations = () => state.custom.map((s) => ({ ...s, group: "我的電台", area: "自行新增", custom: true }));
// 所有不重複的電台；收藏或正在聽的電台就算掉出熱門名單也保留
function allStations() {
  const kept = [...Object.values(state.stars), state.current]
    .filter(Boolean)
    .map((s) => ({ ...s, group: OLD_GROUPS[s.group] || s.group }));
  const byUrl = new Map();
  for (const s of [...customStations(), ...STATIONS, ...top50.stations, ...kept]) if (!byUrl.has(s.url)) byUrl.set(s.url, s);
  return [...byUrl.values()];
}
const currentStation = () => allStations().find((s) => s.url === state.station) || STATIONS[0];
const stationData = ({ name, url, area, group, cc, city, hls }) => ({ name, url, area, group, ...(cc && { cc }), ...(city && { city }), ...(hls && { hls }) });
function selectStation(url) {
  state.station = url;
  state.current = stationData(currentStation());
  save();
}

function renderRadio() {
  const s = currentStation();
  const text = { stopped: sleepDone ? "定時已到，停止播放" : "未播放", loading: "連線中…", playing: "播放中", error: "無法播放，請換一台或稍後再試" }[status];
  $("radioMeta").textContent = `${s.group} · ${placeOf(s)} / ${text}`;
  $("stationArea").textContent = $("radioMeta").textContent;
  $("radioName").textContent = s.name;
  const starred = Boolean(state.stars[s.url]);
  $("radioStar").setAttribute("aria-pressed", starred);
  $("radioStar").setAttribute("aria-label", `收藏 ${s.name}`);
  $("radioStar").title = starred ? "取消收藏" : "收藏";
  $("radioStar").replaceChildren(starIcon(starred));
  const active = status === "playing" || status === "loading";
  document.body.classList.toggle("active", active);
  document.body.classList.toggle("playing", status === "playing");
  $("play").setAttribute("aria-label", active ? "停止" : "播放");
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: song || s.name, artist: song ? s.name : `${s.group} · ${placeOf(s)}` });
    navigator.mediaSession.playbackState = active ? "playing" : "paused";
  }
  if (typeof captions !== "undefined") syncCaptions();
}
function setStatus(next) {
  status = next;
  renderRadio();
  renderSleep();
  if (jogging) levelBeat();
  closePlaceSoon();
}

/* 正在播放的曲名：電台要有提供、而且允許網頁讀取才拿得到，拿不到就不顯示 */
const SONG_EVERY = 25000;
const RADIO_FRANCE = { francemusique: 4, fip: 7, francemusiquebaroque: 408, francemusiqueopera: 409 };
let song = "";
let songTimer = 0;
let songSession = -1;
const songSource = {}; // 網址 → 讀得到曲名的方法；null 表示都試過了

async function getText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}
const getJson = async (url) => JSON.parse(await getText(url));
const songOf = (artist, title) => [artist, title].filter(Boolean).join(" - ");

// 串流裡夾帶的曲名：每隔 icy-metaint 個位元組插一段，讀到第一段就斷線
async function readIcy(url) {
  const control = new AbortController();
  const limit = setTimeout(() => control.abort(), 8000);
  try {
    const response = await fetch(url, { headers: { "Icy-MetaData": "1" }, signal: control.signal });
    const every = Number(response.headers.get("icy-metaint"));
    if (!response.ok || !every || every > 65536) throw new Error("icy");
    const reader = response.body.getReader();
    let data = new Uint8Array(0);
    while (data.length <= every || data.length < every + 1 + data[every] * 16) {
      const { done, value } = await reader.read();
      if (done) throw new Error("icy");
      const joined = new Uint8Array(data.length + value.length);
      joined.set(data);
      joined.set(value, data.length);
      data = joined;
    }
    const block = data.subarray(every + 1, every + 1 + data[every] * 16);
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(block);
    } catch {
      text = new TextDecoder("windows-1252").decode(block);
    }
    return text.match(/StreamTitle='(.*?)';/)?.[1] || "";
  } finally {
    clearTimeout(limit);
    control.abort();
  }
}
// 依網址列出可以試的方法，越前面越省流量
function songReaders(url) {
  const { origin, hostname, pathname } = new URL(url);
  const last = pathname.split("/").filter(Boolean).pop() || "";
  const french = hostname === "icecast.radiofrance.fr" && RADIO_FRANCE[last.split("-")[0]];
  if (french) {
    return [
      async () => {
        const now = Date.now() / 1000;
        const steps = Object.values((await getJson(`https://api.radiofrance.fr/livemeta/pull/${french}`)).steps);
        const step = steps.filter((s) => s.start <= now && now < s.end).sort((a, b) => b.depth - a.depth)[0];
        return step ? songOf(step.composers || step.authors, step.title) : "";
      },
    ];
  }
  if (hostname.endsWith(".stream.laut.fm")) {
    return [
      async () => {
        const { artist, title } = await getJson(`https://api.laut.fm/station/${last}/current_song`);
        return songOf(artist?.name, title);
      },
    ];
  }
  if (hostname.endsWith(".streamtheworld.com")) {
    return [
      async () => {
        const mount = encodeURIComponent(last.replace(/\.\w+$/, ""));
        const xml = await getText(`https://np.tritondigital.com/public/nowplaying?mountName=${mount}&numberToFetch=1&eventType=track`);
        const list = [...new DOMParser().parseFromString(xml, "text/xml").querySelectorAll("property")];
        const of = (name) => list.find((p) => p.getAttribute("name") === name)?.textContent.trim();
        return songOf(of("track_artist_name"), of("cue_title"));
      },
    ];
  }
  const readers = [];
  const azura = pathname.match(/^\/listen\/([^/]+)\//);
  if (azura) readers.push(async () => (await getJson(`${origin}/api/nowplaying/${azura[1]}`)).now_playing.song.text);
  readers.push(async () => {
    const sources = [(await getJson(`${origin}/status-json.xsl`)).icestats.source].flat();
    return sources.find((s) => s?.listenurl?.endsWith(pathname)).title || "";
  });
  readers.push(() => readIcy(url));
  return readers;
}
const SITE = /https?:|www\.|\.(com|net|org|fm)\b/i;
// 去掉廣告網址、編號和電台自己的名字
function cleanSong(text, station) {
  const plain = (/&#?\w+;/.test(text) ? new DOMParser().parseFromString(text, "text/html").documentElement.textContent : text)
    .split(/\s+\|\s+/)
    .filter((part) => !SITE.test(part))
    .join(" | ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–*]+|[\s\-–*]+$/g, "");
  if (!/\p{L}/u.test(plain)) return "";
  return plain.toLowerCase() === station.name.toLowerCase() ? "" : plain;
}
async function readSong(station) {
  const { url } = station;
  if (songSource[url] === null || station.hls || /\.m3u8($|\?)/i.test(url)) return null;
  for (const read of songSource[url] ? [songSource[url]] : songReaders(url)) {
    try {
      const text = cleanSong(String((await read()) || ""), station);
      songSource[url] = read;
      return text;
    } catch {
      // 這個方法不行，換下一個
    }
  }
  songSource[url] ??= null;
  return songSource[url] ? song : null; // 之前讀得到、這次斷線，就先留著舊的
}
async function pollSong(id) {
  const text = await readSong(currentStation());
  if (id !== session || text === null) return;
  showSong(text);
  songTimer = setTimeout(() => pollSong(id), SONG_EVERY);
}
function showSong(text) {
  if (text === song) return;
  song = text;
  const line = $("radioSong");
  const inner = line.firstElementChild;
  inner.textContent = text && `♪ ${text}`;
  line.title = text;
  line.hidden = !text;
  document.body.classList.toggle("has-song", Boolean(text));
  // 太長的曲名左右慢慢捲動
  const extra = inner.scrollWidth - line.clientWidth;
  line.classList.toggle("long", extra > 0);
  inner.style.setProperty("--shift", `${(-extra / line.clientWidth) * 100}cqw`);
  inner.style.setProperty("--time", `${4 + extra / 25}s`);
  renderRadio();
}

let hlsLoader = null;
function loadHls() {
  hlsLoader ??= new Promise((resolve, reject) => {
    const script = el("script", { src: HLS_SRC, integrity: HLS_HASH, crossOrigin: "anonymous" });
    script.onload = () => resolve(window.Hls);
    script.onerror = () => {
      hlsLoader = null;
      script.remove();
      reject(new Error("hls.js"));
    };
    document.head.append(script);
  });
  return hlsLoader;
}

function disconnect() {
  session++;
  clearTimeout(timer);
  clearTimeout(songTimer);
  showSong("");
  hls?.destroy();
  hls = null;
  audio.pause();
  audio.removeAttribute("src");
  audio.load(); // 直播要真的斷線，否則暫停後仍會繼續下載
}
function stop() {
  disconnect();
  retries = 0;
  sleepEnd = 0;
  setStatus("stopped");
}
async function connect() {
  disconnect();
  const id = session;
  const { url, hls: isHls } = currentStation();
  // 字幕要讀取聲音，得用允許跨網站讀取的方式連線
  audio.crossOrigin = typeof captions !== "undefined" && captions.on && captions.ready && !captions.feeds && !captions.blocked.has(url) ? "anonymous" : null;
  setStatus("loading");
  timer = setTimeout(() => fail(id), CONNECT_TIMEOUT);
  audio.onplaying = () => {
    if (id !== session) return;
    clearTimeout(timer);
    retries = 0;
    if (countPlay) {
      countPlay = false;
      state.plays[url] = (state.plays[url] || 0) + 1;
      save();
    }
    setStatus("playing");
    if (songSession !== id) {
      songSession = id;
      pollSong(id);
    }
  };
  audio.onwaiting = () => {
    if (id !== session) return;
    clearTimeout(timer);
    timer = setTimeout(() => fail(id), CONNECT_TIMEOUT);
    setStatus("loading");
  };
  audio.onerror = audio.onended = () => fail(id);
  try {
    if (isHls || /\.m3u8($|\?)/i.test(url)) {
      const Hls = await loadHls().catch(() => null);
      if (id !== session) return;
      if (Hls?.isSupported()) {
        hls = new Hls();
        hls.on(Hls.Events.ERROR, (_, data) => data.fatal && fail(id));
        hls.loadSource(url);
        hls.attachMedia(audio);
      } else {
        audio.src = url; // iPhone 的 Safari 內建支援
      }
    } else {
      audio.src = url;
    }
    await audio.play();
  } catch (error) {
    if (error.name !== "AbortError") fail(id);
  }
}
function fail(id) {
  if (id !== session) return;
  if (audio.crossOrigin && !hls && status === "loading" && retries === 1) captions.blocked.add(currentStation().url); // 可能是這一台不准網頁讀取，改回一般連線
  disconnect();
  if (retries < MAX_RETRY) {
    retries++;
    setStatus("loading");
    timer = setTimeout(connect, 1500 * retries);
  } else {
    retries = 0;
    sleepEnd = 0;
    setStatus("error");
  }
}
function start(url) {
  retries = 0;
  countPlay = true;
  sleepDone = false;
  if (!sleepEnd) startSleep(); // 換台時繼續原來的倒數
  if (url) selectStation(url);
  connect();
}
function step(offset) {
  const list = allStations();
  const at = list.findIndex((s) => s.url === currentStation().url);
  const next = list[(at + offset + list.length) % list.length];
  if (status === "stopped") {
    selectStation(next.url);
    renderRadio();
  } else {
    playWithPlace(next);
  }
}
/* 定時停止：開始播放就倒數，時間到停止播放；點別的時間就改，再點一次取消 */
const SLEEP_TIMES = [10, 20, 30, 60, 180, 240];
const startSleep = () => (sleepEnd = state.sleep ? Date.now() + state.sleep * 60000 : 0);
function renderSleep() {
  for (const button of $("sleep").children) {
    const on = Number(button.dataset.minutes) === state.sleep;
    const left = on && sleepEnd ? timeText(Math.max(0, sleepEnd - Date.now())) : "";
    button.setAttribute("aria-pressed", on);
    button.classList.toggle("counting", Boolean(left));
    button.lastChild.textContent = left || button.dataset.name;
  }
}
function checkSleep() {
  if (!sleepEnd) return;
  if (Date.now() < sleepEnd) return renderSleep();
  sleepDone = true;
  stop();
}
audio.addEventListener("timeupdate", () => sleepEnd && Date.now() >= sleepEnd && checkSleep()); // 背景分頁的計時器較慢，播放中另外檢查
const toggle = () => (status === "playing" || status === "loading" ? stop() : playWithPlace(currentStation()));
$("play").onclick = toggle;
$("radioStar").onclick = () => toggleStar(currentStation());
$("prevStation").onclick = () => step(-1);
$("nextStation").onclick = () => step(1);
$("placePrev").onclick = () => step(-1);
$("placeNext").onclick = () => step(1);
if ("mediaSession" in navigator) {
  const on = (name, fn) => navigator.mediaSession.setActionHandler(name, fn);
  on("play", () => start());
  on("pause", stop);
  on("stop", stop);
  on("previoustrack", () => step(-1));
  on("nexttrack", () => step(1));
}

function renderVolume() {
  audio.volume = state.volume / 100;
  audio.muted = state.muted || (ringing && !silentRing); // 鬧鐘響時電台先靜音，響完接著播
  $("volume").value = state.volume;
  $("volume").style.setProperty("--v", `${state.volume}%`);
  $("volKnob").style.setProperty("--v", `${state.volume}%`);
  $("volText").textContent = `${state.volume}%`;
  $("mute").setAttribute("aria-pressed", state.muted);
  $("mute").title = state.muted ? "取消靜音" : "靜音";
  if (jogging) levelBeat();
}
function setVolume(value) {
  state.volume = Math.min(100, Math.max(0, value));
  state.muted = false;
  save();
  renderVolume();
}
// 調整時圓點左上方出現手指，停手後消失；按著不放就一直顯示
let knobTimer = 0;
let knobHeld = false;
function touchKnob() {
  $("volKnob").classList.add("adjusting");
  clearTimeout(knobTimer);
  if (!knobHeld) knobTimer = setTimeout(() => $("volKnob").classList.remove("adjusting"), 900);
}
$("volume").onpointerdown = () => {
  knobHeld = true;
  touchKnob();
};
for (const type of ["pointerup", "pointercancel"]) {
  addEventListener(type, () => {
    if (!knobHeld) return;
    knobHeld = false;
    touchKnob();
  });
}
function adjustVolume(value) {
  setVolume(value);
  touchKnob();
}
$("volume").oninput = (e) => adjustVolume(Number(e.target.value));
$("volDown").onclick = () => adjustVolume(state.volume - 5);
$("volUp").onclick = () => adjustVolume(state.volume + 5);
$("mute").onclick = () => {
  state.muted = !state.muted;
  save();
  renderVolume();
};

const BARS = [46, 10, 42, 36, 18, 46, 20, 38, 42, 12, 46, 30, 28, 46, 14, 40, 38];
const BAR_COLORS = ["#cc3218", "#e07a1f", "#c99700", "#2f9e5b", "#1593a5", "#2f6fc4"];
$("bars").append(
  ...BARS.map((height, i) => {
    const bar = el("i");
    bar.style.setProperty("--h", height);
    bar.style.setProperty("--c", BAR_COLORS[i % BAR_COLORS.length]);
    bar.style.setProperty("--t", `${0.35 + ((i * 7) % 5) * 0.09}s`);
    return bar;
  }),
);

/* ---------- 選台 ---------- */

const STAR_PATH = '<path d="M12 3.200l2.700 5.600 6.100.8-4.500 4.200 1.100 6.100L12 17l-5.400 2.900 1.100-6.100L3.200 9.600l6.100-.8z"';
const starIcon = (starred) => svg(starred ? `${STAR_PATH}/>` : stroke(`${STAR_PATH}/>`));
const MINE_GROUP = "常用"; // 按過星號的電台
const GLOBE_GROUP = "地球儀選台";
const GLOBE_ICON = stroke('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3.800 6 3.800 9s-.8 6-3.800 9c-3-3-3.800-6-3.800-9S9 6 12 3z"/>');
// 內建電台的國家：地區開頭不是外國名稱的都是台灣電台
const AREA_CODES = { 英國: "GB", 德國: "DE", 瑞士: "CH", 法國: "FR", 荷蘭: "NL", 日本: "JP", 美國: "US" };
const countryOf = (s) => {
  if (s.cc || s.area === "國際" || s.group === "我的電台") return s.cc;
  return Object.entries(AREA_CODES).find(([name]) => s.area.startsWith(name))?.[1] || "TW";
};
const countryName = new Intl.DisplayNames(["zh-Hant-TW"], { type: "region" });
let globe = null;
let globeCountry = "";
function stationCountries() {
  const counts = {};
  for (const s of allStations()) {
    const code = countryOf(s);
    if (COUNTRY_AT[code]) counts[code] = (counts[code] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([code, count]) => ({ code, count, name: countryName.of(code), at: COUNTRY_AT[code] }))
    .sort((a, b) => b.count - a.count);
}
function pickCountry(code) {
  globeCountry = code;
  globe?.select(code);
  renderStations();
}
function renderCountries() {
  $("countries").replaceChildren(
    ...stationCountries().map((c) =>
      el("button", { type: "button", className: "box", "aria-pressed": c.code === globeCountry, textContent: `${c.name} ${c.count}`, onclick: () => pickCountry(c.code) }),
    ),
  );
}
async function openGlobe() {
  globeCountry = countryOf(currentStation()) || "TW";
  showGroup(GLOBE_GROUP);
  $("globe").hidden = false;
  try {
    await needMapCode();
    globe ??= await createGlobe($("globe"), pickCountry);
    globe.show(stationCountries());
    globe.select(globeCountry);
  } catch {
    $("globe").hidden = true; // 不支援 3D 或離線時，用下方的國家按鈕選
  }
}
// 點了電台：先跳出地球儀標出國家，同時開始連線；看完後地球儀慢慢縮小消失。
// 全程約 12 秒：拉近 6.2（慢慢放大，讓學生看清楚位置）、停留 3.4、縮回整顆地球 1.4、視窗縮小 1（連線慢時會等到開始播放才倒數）
const PLACE_TIME = 3400;
const GROW_TIME = 1000;
// 知道城市就拉近到城市；不知道的只標國家
function stationSpot(s, code) {
  const country = countryName.of(code);
  if (COUNTY_SHAPES[s.city]) {
    const points = COUNTY_SHAPES[s.city].map(([outer]) => outer).sort((a, b) => b.length - a.length)[0];
    const range = (k) => [Math.min(...points.map((p) => p[k])), Math.max(...points.map((p) => p[k]))];
    const [[west, east], [south, north]] = [range(0), range(1)];
    return { name: s.city, at: [(south + north) / 2, (west + east) / 2], span: Math.max(1, (north - south) * 1.7), detailed: true, county: s.city };
  }
  if (code === "TW") return { name: country, at: [23.7, 120.95], span: 5, detailed: true };
  if (CITY_AT[s.city]) return { name: s.city === country ? country : `${country} ${s.city}`, at: CITY_AT[s.city], span: 5, detailed: true };
  const [lat, lon, span] = COUNTRY_AT[code];
  return { name: country, at: [lat, lon], span, detailed: false };
}
const FLY_TIME = 6200;
const BACK_TIME = 1400;
let placeView = null;
let placeGlobe = null;
let placeReady = false;
let placeTimer = 0;
let placeRequest = 0;
// 慢慢放大或縮小；回傳動畫要花的時間
function scalePlace(growing) {
  const dialog = $("stationDialog");
  for (const animation of dialog.getAnimations()) animation.cancel();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  const frames = [{ transform: "scale(.05)", opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: "none", opacity: 1 }];
  dialog.animate(frames, { duration: GROW_TIME, easing: "ease-in-out", direction: growing ? "normal" : "reverse", fill: "forwards" });
  return GROW_TIME;
}
// 開始倒數後就一定會關，中途緩衝或斷線也不取消，才不會留下縮小的視窗擋住畫面
function closePlaceSoon() {
  if (placeTimer || !placeReady || status !== "playing") return;
  const shrink = () => {
    placeTimer = setTimeout(() => $("stationDialog").close(), scalePlace(false));
  };
  placeTimer = setTimeout(() => {
    if (!placeView || matchMedia("(prefers-reduced-motion: reduce)").matches) return shrink();
    placeView.flyBack(BACK_TIME); // 先縮回整顆地球，視窗再縮小消失
    placeTimer = setTimeout(shrink, BACK_TIME);
  }, PLACE_TIME);
}
function playWithPlace(s) {
  $("stationsDialog").close();
  const code = countryOf(s);
  if (COUNTRY_AT[code]) showStationPlace(s, code);
  else $("stationDialog").close(); // 自己加的電台不知道在哪一國
  start(s.url);
}
async function showStationPlace(s, code) {
  clearTimeout(placeTimer);
  placeTimer = 0;
  placeReady = false;
  $("stationPlace").textContent = s.name;
  $("stationGlobe").hidden = false;
  const opened = $("stationDialog").open;
  if (!opened) $("stationDialog").showModal();
  const grown = new Promise((resolve) => setTimeout(resolve, scalePlace(true)));
  if (opened) for (const animation of $("stationDialog").getAnimations()) animation.finish(); // 換台時已經是最大，不必重來
  const request = ++placeRequest;
  try {
    placeGlobe ??= needMapCode().then(() => createGlobe($("stationGlobe"), () => {}, true));
    const globe = await placeGlobe;
    placeView = globe;
    if (request !== placeRequest) return;
    const spot = stationSpot(s, code);
    if (!opened) globe.reset();
    globe.show([{ code, name: spot.name, at: spot.at }]);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 分頁在背景時動畫會停住，所以另外設時間上限
    await Promise.race([
      globe.flyTo(code, spot.span, { ...spot, time: still ? 0 : FLY_TIME }),
      new Promise((resolve) => setTimeout(resolve, FLY_TIME + 500)),
    ]);
  } catch {
    placeGlobe = null;
    $("stationGlobe").hidden = true;
  }
  if (!opened) await grown; // 放大並拉近之後才開始算停留時間
  if (request !== placeRequest) return;
  placeReady = true;
  closePlaceSoon();
}
$("stationDialog").addEventListener("close", () => {
  if ($("stationDialog").open) return; // 關掉後馬上又點了別台
  clearTimeout(placeTimer);
  placeTimer = 0;
  placeReady = false;
});
const listens = (s) => state.plays[s.url] || 0;
// 加星的排最前面，其餘依自己的收聽次數；沒聽過的熱門電台維持點播數排序
const byHabit = (list) => [...list].sort((a, b) => Boolean(state.stars[b.url]) - Boolean(state.stars[a.url]) || listens(b) - listens(a));
// 分類字卡固定照這個順序；每一類裡面才依收藏和收聽次數排
const GROUP_ORDER = ["我的電台", "兒童", "古典音樂", "新聞與交通", "New Age", "台灣音樂與綜合", "流行熱門", "世界綜合", "爵士與輕鬆", "樂器獨奏", "搖滾與懷舊"];
function stationGroups() {
  const groups = { [MINE_GROUP]: byHabit(allStations().filter((s) => state.stars[s.url])) }; // 沒有收藏也要有這張字卡
  const sorted = {};
  for (const s of byHabit(allStations())) (sorted[s.group] ??= []).push(s);
  for (const list of Object.values(sorted)) list.sort((a, b) => (a.first || 99) - (b.first || 99)); // first：固定排在那一類的第幾個
  for (const group of GROUP_ORDER) if (sorted[group]) groups[group] = sorted[group];
  return { ...groups, ...sorted };
}
function toggleStar(s) {
  if (state.stars[s.url]) delete state.stars[s.url];
  else state.stars[s.url] = stationData(s);
  save();
  renderRadio();
  renderStations();
  [...$("stationList").querySelectorAll(".star")].find((b) => b.dataset.url === s.url)?.focus();
}

// 第一層是分類的大字卡，點進去才是電台的小字卡；搜尋時直接列出所有符合的電台
let openGroup = "";
function groupCard(group, stations, current) {
  const card = el(
    "button",
    { type: "button", className: "group-card", onclick: () => showGroup(group) },
    group,
    el("small", { textContent: `${stations.length} 台` }),
  );
  if (stations.some((s) => s.url === current)) card.setAttribute("aria-current", "true");
  return card;
}
function stationCard(s, current) {
  const pick = el(
    "button",
    {
      type: "button",
      className: "pick",
      onclick: () => playWithPlace(s),
    },
    s.name,
    el("small", { textContent: s.custom ? new URL(s.url).hostname : placeOf(s) }),
  );
  if (s.url === current) pick.setAttribute("aria-current", "true");
  const starred = Boolean(state.stars[s.url]);
  const star = el(
    "button",
    { type: "button", className: "star", "aria-pressed": starred, "aria-label": `收藏 ${s.name}`, onclick: () => toggleStar(s) },
    starIcon(starred),
  );
  star.dataset.url = s.url;
  const card = el("div", { className: "station-card" }, pick, star);
  if (s.custom) {
    card.append(el("button", { type: "button", className: "del", textContent: "刪除", "aria-label": `刪除 ${s.name}`, onclick: () => removeStation(s) }));
  }
  return card;
}
function renderStations() {
  const query = $("stationSearch").value.trim().toLowerCase();
  const current = currentStation().url;
  const groups = stationGroups();
  if (!groups[openGroup] && openGroup !== GLOBE_GROUP) openGroup = "";
  const onGlobe = openGroup === GLOBE_GROUP && !query;
  $("globeBox").hidden = !onGlobe;
  if (onGlobe) renderCountries();
  $("backToGroups").hidden = !openGroup || Boolean(query);
  $("addStation").hidden = $("backup").hidden = Boolean(openGroup || query);
  $("stationsTitle").textContent = query ? "搜尋結果" : openGroup || "選台";

  if (!openGroup && !query) {
    const { [MINE_GROUP]: starred, ...otherGroups } = groups;
    const starredCard = groupCard(MINE_GROUP, starred, current);
    starredCard.classList.add("wide");
    starredCard.prepend(starIcon(true));
    $("stationList").className = "group-cards";
    $("stationList").replaceChildren(
      starredCard,
      el("button", { type: "button", className: "group-card wide", onclick: openGlobe }, svg(GLOBE_ICON), GLOBE_GROUP),
      ...Object.entries(otherGroups).map(([group, list]) => groupCard(group, list, current)),
      ...(top50.updated
        ? [el("p", { className: "note", textContent: `各分類含世界熱門 50 台（Radio Browser 近一天點播數，${top50.updated} 更新並檢查過可播放）。` })]
        : []),
    );
    return;
  }
  const found = query
    ? byHabit(allStations()).filter((s) => `${s.name} ${s.group} ${placeOf(s)}`.toLowerCase().includes(query))
    : onGlobe
      ? byHabit(allStations().filter((s) => countryOf(s) === globeCountry))
      : groups[openGroup];
  $("stationList").className = "station-cards";
  $("stationList").replaceChildren(
    ...(found.length ? found.map((s) => stationCard(s, current)) : [el("p", { className: "empty", textContent: openGroup === MINE_GROUP && !query ? "還沒有常用電台。在任何電台旁邊按一下星號，就會出現在這裡。" : "找不到符合的電台。" })]),
  );
}
function showGroup(group) {
  openGroup = group;
  renderStations();
  $("stationsDialog").scrollTop = 0;
  (group ? $("backToGroups") : $("stationList").firstChild).focus();
}
$("backToGroups").onclick = () => showGroup("");
function removeStation(station) {
  if (!confirm(`要刪除「${station.name}」嗎？`)) return;
  if (currentStation().url === station.url) {
    stop();
    state.station = null;
    state.current = null;
  }
  delete state.stars[station.url];
  delete state.plays[station.url];
  state.custom = state.custom.filter((s) => s.url !== station.url);
  save();
  renderRadio();
  renderStations();
}
// 回傳 { url } 或 { error }
function checkStationUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return { error: "請輸入完整網址，例如 https://example.com/live.mp3" };
  }
  if (!/^https?:$/.test(url.protocol)) return { error: "網址要以 https:// 開頭。" };
  if (url.protocol === "http:" && location.protocol === "https:") {
    return { error: "瀏覽器會擋下 http:// 的串流，請改用 https:// 網址。" };
  }
  if (/\.(pls|m3u|asx|xspf)$/i.test(url.pathname)) {
    return { error: "這是播放清單檔。請用記事本打開它，改貼裡面的串流網址。" };
  }
  if (allStations().some((s) => s.url === url.href)) return { error: "這個網址已經在電台清單裡。" };
  return { url: url.href };
}
$("stationForm").onsubmit = (e) => {
  e.preventDefault();
  const { url, error } = checkStationUrl($("stationUrl").value.trim());
  $("stationError").textContent = error || "";
  if (error) return $("stationUrl").focus();
  state.custom.push({ name: $("stationName").value.trim() || new URL(url).hostname, url });
  e.target.reset();
  $("addStation").open = false;
  $("stationsDialog").close();
  start(url);
};
// 名單抓不到時，其他分類照常使用
fetch("data/top50.json", { cache: "no-cache" })
  .then((response) => (response.ok ? response.json() : Promise.reject()))
  .then((list) => {
    top50 = list;
    renderRadio();
    if ($("stationsDialog").open) renderStations();
  })
  .catch(() => {});
$("stationSearch").oninput = renderStations;
$("openStations").onclick = () => {
  $("addStation").open = $("backup").open = false;
  openGroup = "";
  $("stationSearch").value = "";
  $("stationError").textContent = "";
  renderStations();
  $("stationsDialog").showModal();
};

/* ---------- 天氣 ---------- */

const CLOUD = '<path class="drift" d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 11.1 3.5 3.5 0 0 0 7 18z"/>';
const HIGH_CLOUD = '<path class="drift" d="M7 14.5h10a3.7 3.7 0 0 0 .5-7.35A5.7 5.7 0 0 0 6.5 8.2 3.2 3.2 0 0 0 7 14.5z"/>';
// 一滴一滴分開畫，動畫才能錯開落下
const drops = (paths) => paths.map((d, i) => `<path class="drop" style="--i:${i}" d="${d}"/>`).join("");
const ICONS = {
  sun: '<circle cx="12" cy="12" r="4.5"/><path class="rays" d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"/>',
  // 晴時多雲：太陽前面有一朵雲飄過
  partly: '<g class="sunny"><circle cx="15.500" cy="8.500" r="3.800"/><path class="rays" d="M15.500 1v1.600M8 8.500h1.600M21.400 8.500H23M10.200 3.200l1.100 1.100M20.800 3.200l-1.100 1.100M20.800 13.800l-1.100-1.100"/></g><path class="front" d="M5.500 21h9a3.700 3.700 0 0 0 .5-7.350A5.400 5.400 0 0 0 4.700 14.800 3.150 3.150 0 0 0 5.500 21z"/>',
  cloud: CLOUD,
  // 陰天：兩朵實心烏雲前後交錯飄過
  overcast: '<path class="dark back" d="M10.500 12h9a3.300 3.300 0 0 0 .5-6.560A5 5 0 0 0 10.200 6.300 2.900 2.900 0 0 0 10.500 12z"/><path class="dark" d="M6 19.500h10.500a4.100 4.100 0 0 0 .6-8.150A6.200 6.200 0 0 0 5 12.400 3.600 3.600 0 0 0 6 19.500z"/>',
  fog: `${HIGH_CLOUD}<path class="mist" d="M4 18h16"/><path class="mist back" d="M7 21.5h10"/>`,
  drizzle: `${HIGH_CLOUD}${drops(["M8 17.5l-.7 1.5", "M12.5 17.5l-.7 1.5", "M17 17.5l-.7 1.5", "M10 21l-.4 1", "M14.500 21l-.4 1"])}`,
  // 小雨、中雨、大雨：雨滴越來越多、越快，大雨是實心烏雲
  lightrain: `${HIGH_CLOUD}${drops(["M9.800 17.800l-1.400 3.500", "M15.800 17.800l-1.400 3.500"])}`,
  rain: `${HIGH_CLOUD}${drops(["M7.500 17.500l-1.700 4.300", "M11.500 17.500l-1.700 4.300", "M15.500 17.500l-1.700 4.300", "M19.500 17.500l-1.700 4.300"])}`,
  heavyrain: `${HIGH_CLOUD.replace("drift", "drift full")}<g stroke-width="2.100">${drops(["M6.500 17.200l-2.200 5.500", "M9.800 17.200l-2.200 5.500", "M13.100 17.200l-2.200 5.500", "M16.400 17.200l-2.200 5.500", "M19.700 17.200l-2.200 5.500"])}</g>`,
  // 凍雨：雨滴之間有小冰晶
  sleet: `${HIGH_CLOUD}${drops(["M7.500 17.500l-1.500 4", "M19 17.500l-1.500 4"])}<path class="ice" stroke-width="1.200" d="M12.600 16.700v5.600M10.200 18.100l4.800 2.800M15 18.100l-4.800 2.800"/>`,
  snow: `${HIGH_CLOUD}<g stroke-width="2.600">${drops(["M8 18v.01", "M12 18v.01", "M16 18v.01", "M10 21.500v.01", "M14 21.500v.01"])}</g>`,
  thunder: `${HIGH_CLOUD}<path class="bolt" d="M12.500 14.500l-2.500 4h4l-2.500 4"/>${drops(["M6.800 17.800l-1.500 3.800", "M19 17.800l-1.500 3.800"])}`,
  // 雷雨冰雹：落下的是冰粒
  hail: `${HIGH_CLOUD}<path class="bolt" d="M12.500 14.500l-2.500 4h4l-2.500 4"/>${["6 18", "18.300 18", "7.500 21.500", "17 21.500"].map((at, i) => `<circle class="drop" style="--i:${i}" cx="${at.split(" ")[0]}" cy="${at.split(" ")[1]}" r="1.250"/>`).join("")}`,
  thermo: '<path d="M10 13.500V5a2 2 0 0 1 4 0v8.500a4.200 4.200 0 1 1-4 0z"/><path d="M12 9v8" stroke-width="2.600"/><circle cx="12" cy="17.300" r="1.300"/>',
};
function icon(name) {
  const holder = el("span");
  holder.innerHTML = `<svg class="i-${name}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return holder.firstChild;
}
// WMO 天氣代碼
const WMO = [
  [[0], "晴", "sun"],
  [[1], "晴時多雲", "partly"],
  [[2], "多雲", "cloud"],
  [[3], "陰", "overcast"],
  [[45, 48], "霧", "fog"],
  [[51, 53, 55], "毛毛雨", "drizzle"],
  [[56, 57, 66, 67], "凍雨", "sleet"],
  [[61, 80], "小雨", "lightrain"],
  [[63, 81], "中雨", "rain"],
  [[65, 82], "大雨", "heavyrain"],
  [[71, 73, 75, 77, 85, 86], "下雪", "snow"],
  [[95], "雷雨", "thunder"],
  [[96, 99], "雷雨冰雹", "hail"],
];
const describe = (code) => WMO.find(([codes]) => codes.includes(code)) || [[], "—", "cloud"];

function forecastMessage(text, retry) {
  const p = el("p", { className: "msg", textContent: text });
  if (retry) p.append(el("button", { type: "button", className: "box", textContent: "重試", onclick: () => loadForecast(true) }));
  $("forecast").replaceChildren(p);
}
function renderForecast({ daily }) {
  const today = dateKey(new Date());
  todayWeather = daily.weather_code[daily.time.indexOf(today)] ?? null;
  renderMood();
  const cards = daily.time.map((time, i) => {
    const [y, m, d] = time.split("-").map(Number);
    const week = `週${WEEK[new Date(y, m - 1, d).getDay()]}`;
    const [, text, name] = describe(daily.weather_code[i]);
    const low = Math.round(daily.temperature_2m_min[i]);
    const high = Math.round(daily.temperature_2m_max[i]);
    return el(
      "div",
      { className: "day" },
      el("p", { textContent: `${time === today ? "今天" : `${pad(m)}/${pad(d)}`} ${week}` }),
      el("p", {}, icon(name), text),
      el("p", { className: "temp" }, icon("thermo"), el("span", { className: "low", textContent: low }), "–", el("span", { className: "high", textContent: `${high}°C` })),
    );
  });
  $("forecast").replaceChildren(...cards);
}
let forecastRequest = 0;
async function loadForecast(force) {
  const id = ++forecastRequest;
  const place = state.county + state.town + (state.spot?.[0] || "");
  const cached = state.forecast;
  const usable = cached?.place === place && cached.daily.time[0] === dateKey(new Date());
  if (usable) renderForecast(cached);
  else forecastMessage("讀取天氣中…");
  if (usable && !force && Date.now() - cached.at < 30 * 60000) return;

  const [, lat, lon] = state.spot || TOWNS[state.county].find(([name]) => name === state.town);
  const query = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    daily: "weather_code,temperature_2m_max,temperature_2m_min",
    timezone: "Asia/Taipei",
    forecast_days: 4,
  });
  try {
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(response.status);
    const { daily } = await response.json();
    if (id !== forecastRequest) return;
    state.forecast = { place, at: Date.now(), daily };
    save();
    renderForecast(state.forecast);
  } catch {
    if (id === forecastRequest && !usable) forecastMessage("目前無法取得天氣。", true);
  }
}
function renderPlace() {
  const place = state.spot ? state.town + state.spot[0] : state.county + state.town;
  $("openMap").textContent = `${place} ▾ 四日預報`;
}

let map = null; // 全台縣市
let townMap = null; // 縣市內的鄉鎮
let spotMap = null; // 鄉鎮內的地點
let picked = { county: "", town: "", spots: [] };
function pickCounty(county) {
  picked.county = county;
  picked.town = "";
  picked.townView = picked.spotView = null;
  map?.select(county);
  showHome();
  $("townTitle").textContent = county;
  $("townList").replaceChildren(
    ...TOWNS[county].map(([town]) => {
      const button = el("button", { type: "button", className: "box", textContent: town, onclick: () => pickTown(town) });
      if (county === state.county && town === state.town) button.setAttribute("aria-current", "true");
      return button;
    }),
  );
  $("townDialog").showModal();
  showTownMap(county);
}
// 下層地圖載入失敗時就收起來，照樣能用下方的清單選
async function showTownMap(county) {
  try {
    const shapes = await loadCounty("shapes", county);
    if (!shapes[TOWNS[county][0][0]]) throw new Error("shapes");
    await needMapCode();
    $("townMap").hidden = false;
    townMap ??= await createMap($("townMap"), pickTown);
    if (picked.county !== county) return;
    picked.townView = areaView(shapes);
    townMap.show(picked.townView);
    townMap.select(county === state.county ? state.town : null);
    showHome();
  } catch {
    $("townMap").hidden = true;
  }
}
async function showSpotMap(county, town, spots) {
  try {
    const [shapes, villages] = await Promise.all([loadCounty("shapes", county), loadCounty("villages", county)]);
    if (!shapes[town]) throw new Error("shapes");
    await needMapCode();
    $("spotMap").hidden = false;
    spotMap ??= await createMap($("spotMap"), chooseSpot);
    if (picked.county !== county || picked.town !== town) return;
    picked.villages = villages[town] || {};
    const hasVillages = Object.keys(picked.villages).length > 0;
    picked.spotView = areaView(hasVillages ? picked.villages : { [town]: shapes[town] }, spots, shapes[town]);
    spotMap.show(picked.spotView);
    markSpot();
  } catch {
    $("spotMap").hidden = true;
  }
}
/* 我的家：各層地圖都標出來，並用文字說明相對位置 */
const homeName = () => `${state.home.county}${state.home.town}${state.home.spot}`;
const DIRECTIONS = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
// 從 a 看 b 的方向和直線距離
function bearing([latA, lonA], [latB, lonB]) {
  const north = (latB - latA) * 111;
  const east = (lonB - lonA) * 111.3 * Math.cos((((latA + latB) / 2) * Math.PI) / 180);
  const km = Math.hypot(north, east);
  const way = DIRECTIONS[(Math.round(Math.atan2(east, north) / (Math.PI / 4)) + 8) % 8];
  return { km, text: `${way}方，直線約 ${km < 10 ? km.toFixed(1) : Math.round(km)} 公里` };
}
const townAt = (county, town) => TOWNS[county].find(([name]) => name === town).slice(1);
function countyAt(county) {
  const towns = TOWNS[county];
  return [1, 2].map((k) => towns.reduce((sum, t) => sum + t[k], 0) / towns.length);
}
function pickedPlace() {
  const spot = picked.spots.find(([name]) => name === picked.choice);
  return { county: picked.county, town: picked.town, spot: spot?.[0] || "", at: spot ? [spot[1], spot[2]] : townAt(picked.county, picked.town) };
}
function showHome() {
  const { home } = state;
  const point = home && [home.at[1], home.at[0]];
  if (map) map.setHome(home && taiwanView().locate(point, home.county), home?.county);
  $("mapHome").textContent = home ? `我的家：${homeName()}` : "選好地點後可以按「設為我的家」，地圖上就會標出來。";
  if (!picked.county) return;

  const sameCounty = home?.county === picked.county;
  if (townMap && picked.townView) townMap.setHome(sameCounty ? picked.townView.locate(point, home.town) : null, home?.town);
  $("townHome").textContent = !home
    ? ""
    : sameCounty
      ? `我的家：${home.town}${home.spot}`
      : `我的家（${homeName()}）在${picked.county}的${bearing(countyAt(picked.county), home.at).text}。`;
  if (!picked.town) return;

  const sameTown = sameCounty && home.town === picked.town;
  if (spotMap && picked.spotView) spotMap.setHome(sameTown ? picked.spotView.locate(point, "") : null);
  const place = pickedPlace();
  const isHome = sameTown && home.spot === place.spot;
  $("spotHome").textContent = !home ? "" : isHome ? "這裡就是我的家。" : `${place.spot || place.town}在我的家（${sameTown ? home.spot || home.town : homeName()}）的${bearing(home.at, place.at).text}。`;
  $("setHome").textContent = isHome ? "取消我的家" : "設為我的家";
  $("setHome").setAttribute("aria-pressed", isHome);
}
$("setHome").onclick = () => {
  state.home = $("setHome").getAttribute("aria-pressed") === "true" ? null : pickedPlace();
  save();
  showHome();
};

// 在地圖上標出地點，並把它所在的村里塗色當作大概範圍
function markSpot() {
  const spot = picked.spots.find(([name]) => name === picked.choice);
  const village = spot && areaContaining(picked.villages || {}, [spot[2], spot[1]]);
  spotMap?.select(picked.choice, village);
  $("spotNote").textContent = village
    ? `${spot[0]}位在${picked.town}${village}。塗色處是${village}的範圍，只表示大概位置，不是${spot[0]}的正式界線。`
    : "點地圖上的小點，或從下方清單選地點，會標出它所在的村里。";
  showHome();
}
// 從地圖或清單選了一個地點
function chooseSpot(name) {
  picked.choice = name === picked.town ? "" : name;
  $("placeSearch").value = "";
  renderSpots();
  markSpot();
}

const countyFiles = {}; // 每個縣市的地點（places）和界線（shapes）只下載一次
function loadCounty(kind, county) {
  const path = `data/${kind}/${Object.keys(TOWNS).indexOf(county)}.json`;
  countyFiles[path] ??= fetch(path)
    .then((response) => (response.ok ? response.json() : Promise.reject()))
    .catch(() => {
      delete countyFiles[path];
      return {};
    });
  return countyFiles[path];
}
async function pickTown(town) {
  const { county } = picked;
  picked.town = town;
  picked.spots = [];
  picked.villages = {};
  picked.spotView = null;
  $("spotNote").textContent = "";
  $("placeTitle").textContent = `${town}：選擇地點`;
  $("placeSearch").value = "";
  $("placeSearch").hidden = true;
  const here = county === state.county && town === state.town;
  picked.choice = (here && state.spot?.[0]) || "";
  renderSpots();
  $("placeDialog").showModal();
  const spots = (await loadCounty("places", county))[town] || [];
  if (picked.county !== county || picked.town !== town) return;
  picked.spots = spots;
  $("placeSearch").hidden = !spots.length;
  renderSpots();
  showSpotMap(county, town, spots);
}
function renderSpots() {
  const query = $("placeSearch").value.trim();
  const option = (value, text) =>
    el(
      "label",
      {},
      el("input", { type: "radio", name: "spot", value, defaultChecked: value === picked.choice, onchange: () => ((picked.choice = value), markSpot()) }),
      el("span", { textContent: text }),
    );
  const names = picked.spots.map(([name]) => name).filter((name) => name.includes(query));
  $("placeList").replaceChildren(
    ...(query ? [] : [option("", `整個${picked.town}`)]),
    ...names.map((name) => option(name, name)),
    ...(query && !names.length ? [el("p", { className: "empty", textContent: "找不到這個地點。" })] : []),
  );
}
$("placeSearch").oninput = renderSpots;
$("openMap").onclick = async () => {
  $("mapDialog").showModal();
  try {
    await needMapCode();
    if (!map) {
      map = await createMap($("map"), pickCounty);
      map.show(taiwanView());
    }
    map.select(state.county);
    showHome();
  } catch {
    // 地圖載入失敗（離線或不支援 3D）時，改用縣市按鈕
    const buttons = Object.keys(TOWNS).map((name) =>
      el("button", { type: "button", className: "box", textContent: name, onclick: () => pickCounty(name) }),
    );
    $("map").replaceChildren(
      el("p", { className: "empty", textContent: "3D 地圖無法載入，請直接點選縣市。" }),
      el("div", { className: "towns" }, ...buttons),
    );
  }
};
$("townDialog").onclose = () => map?.select(state.county);
$("placeForm").onsubmit = (e) => {
  e.preventDefault();
  state.county = picked.county;
  state.town = picked.town;
  state.spot = picked.spots.find(([name]) => name === picked.choice) || null;
  save();
  renderPlace();
  for (const id of ["placeDialog", "townDialog", "mapDialog"]) $(id).close();
  loadForecast();
};
if (!TOWNS[state.county]?.some(([name]) => name === state.town)) {
  state.county = "嘉義縣";
  state.town = "竹崎鄉";
  state.spot = null;
}

/* ---------- 行程 ---------- */

function renderEvents() {
  const date = $("eventDate").value || dateKey(new Date());
  const sorted = [...state.events].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const label = (key) => {
    const [y, m, d] = key.split("-").map(Number);
    return `${m}月${d}日 週${WEEK[new Date(y, m - 1, d).getDay()]}`;
  };
  const row = (e, withDate) =>
    el(
      "div",
      { className: "row" },
      el("div", {}, el("small", { textContent: [withDate && label(e.date), e.time || "整天"].filter(Boolean).join(" ") }), e.text),
      el("button", {
        type: "button",
        className: "del",
        textContent: "刪除",
        "aria-label": `刪除 ${e.text}`,
        onclick: () => {
          state.events = state.events.filter((x) => x.id !== e.id);
          save();
          renderEvents();
          renderCalendar();
        },
      }),
    );
  const same = sorted.filter((e) => e.date === date);
  const later = sorted.filter((e) => e.date > date);
  $("eventList").replaceChildren(
    el("h3", { textContent: label(date) }),
    ...(same.length ? same.map((e) => row(e)) : [el("p", { className: "empty", textContent: "這天沒有行程。" })]),
    ...(later.length ? [el("h3", { textContent: "之後的行程" }), ...later.map((e) => row(e, true))] : []),
  );
}
function openEvents(date) {
  $("eventForm").reset();
  $("eventDate").value = date;
  renderEvents();
  $("eventsDialog").showModal();
}
$("openEvents").onclick = () => openEvents(dateKey(new Date()));
$("eventDate").onchange = renderEvents;
$("eventForm").onsubmit = (e) => {
  e.preventDefault();
  const text = $("eventText").value.trim();
  if (!text) return;
  state.events.push({ id: `${Date.now()}-${Math.random()}`, date: $("eventDate").value, time: $("eventTime").value, text });
  save();
  $("eventText").value = "";
  $("eventTime").value = "";
  renderEvents();
  renderCalendar();
};

/* ---------- 鬧鐘 ---------- */

const BELL_ICON = '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 2h-15zM10 21h4M12 5V3"/></g>';
const bell = new Audio();
bell.preload = "auto";
let bellReady = false; // 瀏覽器要使用者點過畫面，才允許之後自動出聲
let checkedMinute = 0;
let wakeLock = null;

const alarmsWanted = () => state.chime !== "0" || state.alarms.some((a) => a.on);
let jogging = false; // 超慢跑進行中，由 jog.js 控制
const bellWanted = () => alarmsWanted() || Boolean(state.timer?.end) || jogging;

const RING_TIME = 60000;
const TRY_TEXT = { eagle: "試聽大冠鷲", frogs: "試聽蛙鳴" };
let ringTimer = 0;
let speaking = null;
let trying = false; // 正在試聽

function playBell(file) {
  bell.src = `sounds/${file}.mp3`;
  bell.volume = state.alarmVolume / 100;
  bell.muted = false;
  ringing = true;
  silentRing = false;
  renderVolume();
  return bell.play();
}
function stopBell() {
  clearTimeout(ringTimer);
  bell.pause();
  ringing = false;
  silentRing = false;
  trying = false;
  speaking = null;
  window.speechSynthesis?.cancel();
  renderVolume();
  for (const button of document.querySelectorAll("[data-try]")) button.textContent = TRY_TEXT[button.dataset.try];
}
bell.onended = () => {
  stopBell();
  $("ringDialog").close();
};
bell.onerror = () => ringing && stopBell();

function chineseVoice() {
  const voices = window.speechSynthesis?.getVoices().filter((v) => /^zh/i.test(v.lang)) || [];
  const taiwan = voices.filter((v) => /TW|Hant/i.test(v.lang));
  return taiwan.find((v) => v.localService) || taiwan[0] || voices[0];
}
chineseVoice(); // 先問一次，瀏覽器才會開始載入語音清單

// 重複唸到停止為止；唸不出來（出錯、沒開始就結束、遲遲不開始）就呼叫 onFail
function speak(text, onFail) {
  const voice = chineseVoice();
  if (!voice) return onFail();
  const say = () => {
    const line = new SpeechSynthesisUtterance(text);
    line.voice = voice;
    line.lang = voice.lang;
    line.rate = 0.9;
    line.volume = state.alarmVolume / 100;
    let started = false;
    const failed = () => ringing && speaking === line && onFail();
    line.onstart = () => (started = true);
    line.onend = () => (started ? setTimeout(() => ringing && speaking === line && say(), 1500) : failed());
    line.onerror = failed;
    setTimeout(() => started || failed(), 5000);
    speaking = line;
    speechSynthesis.speak(line);
  };
  speechSynthesis.cancel();
  say();
}

function ring(title, { text = "", sound = "eagle", spoken = title } = {}) {
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  if (ringing) stopBell();
  $("ringTime").textContent = title;
  $("ringText").textContent = text;
  $("ringNote").hidden = true;
  $("ringDialog").showModal();

  const nature = () => {
    speaking = null;
    clearTimeout(ringTimer);
    playBell(sound === "frogs" ? "frogs" : "eagle").catch((error) => {
      if (error.name === "AbortError") return;
      stopBell();
      $("ringNote").hidden = false;
    });
  };
  if (sound !== "voice" && sound !== "silent") return nature();
  ringing = true;
  silentRing = sound === "silent";
  renderVolume();
  ringTimer = setTimeout(() => $("ringDialog").close(), RING_TIME);
  if (sound === "voice") speak([spoken, text].filter(Boolean).join("，"), nature);
}
function ringAlarm(alarm) {
  const [hour, minute] = alarm.time.split(":").map(Number);
  ring(alarm.time, { text: alarm.text, sound: alarm.sound, spoken: `現在時間，${hour}點${minute ? `${minute}分` : "整"}` });
}
// 背景分頁的計時器可能慢一兩分鐘，所以把中間略過的分鐘也補查
function checkAlarms(now) {
  const minute = Math.floor(now / 60000);
  if (minute === checkedMinute) return;
  const from = checkedMinute && minute - checkedMinute <= 3 && minute > checkedMinute ? checkedMinute + 1 : minute;
  const first = !checkedMinute;
  checkedMinute = minute;
  if (first) return; // 剛打開網頁的那一分鐘不響
  for (let m = from; m <= minute; m++) {
    const at = new Date(m * 60000);
    const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
    const alarm = state.alarms.find((a) => a.on && a.time === time);
    if (alarm) return ringAlarm(alarm);
    const chime = state.chime === "2" || (state.chime === "1" && at.getHours() >= 7 && at.getHours() <= 22);
    if (chime && !ringing && at.getMinutes() === 0) return void playBell("eagle-short").catch(stopBell);
  }
}

// 趁使用者點畫面時先無聲播放一次，之後鬧鐘才能自動出聲
function prepareBell() {
  if (bellReady || ringing || !bellWanted()) return;
  bellReady = true;
  if (window.speechSynthesis) {
    const hush = new SpeechSynthesisUtterance(" ");
    hush.volume = 0;
    speechSynthesis.speak(hush);
  }
  bell.src = "sounds/eagle.mp3";
  bell.muted = true;
  bell
    .play()
    .then(() => {
      if (!ringing) bell.pause();
    })
    .catch(() => {
      if (!ringing) bellReady = false;
    })
    .finally(renderAlarmButton);
}
document.addEventListener("click", prepareBell);

async function updateWakeLock() {
  const wanted = ((state.keepAwake && bellWanted()) || jogging) && !document.hidden;
  if (!wanted) {
    wakeLock?.release();
    wakeLock = null;
  } else if (!wakeLock || wakeLock.released) {
    wakeLock = (await navigator.wakeLock?.request("screen").catch(() => null)) || null;
  }
}

function renderAlarmButton() {
  const times = state.alarms.filter((a) => a.on).map((a) => a.time);
  const now = new Date();
  const current = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  times.sort();
  const next = times.find((t) => t > current) || times[0];
  const text = jogging ? timeText(jogLeft()) : !alarmsWanted() ? "" : !bellReady ? "點一下" : next || "整點";
  $("openAlarms").replaceChildren(svg(BELL_ICON), el("span", { textContent: text }));
  $("openAlarms").classList.toggle("on", alarmsWanted() || jogging);
  $("openAlarms").setAttribute("aria-label", next ? `鬧鐘，下一次 ${next}` : "鬧鐘");
}
function alarmsChanged() {
  save();
  renderAlarmButton();
  updateWakeLock();
}
const ALARM_ICONS = {
  sunrise: '<path d="M3 18h18M6.500 18a5.500 5.500 0 0 1 11 0M12 4v5M9.500 6.500L12 4l2.500 2.500M4 11.500l1.700 1.200M20 11.500l-1.700 1.200"/>',
  sun: ICONS.sun,
  moon: '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"/>',
};
function alarmIcon(time) {
  const hour = Number(time.slice(0, 2));
  const name = hour >= 4 && hour < 7 ? "sunrise" : hour >= 7 && hour < 18 ? "sun" : "moon";
  return svg(stroke(ALARM_ICONS[name]));
}
function renderAlarmCards() {
  $("alarmCards").replaceChildren(
    ...state.alarms.map((alarm, i) =>
      el(
        "button",
        {
          type: "button",
          className: "alarm-card",
          "aria-pressed": alarm.on,
          onclick: () => {
            alarm.on = !alarm.on;
            alarmsChanged();
            renderAlarmCards();
            $("alarmCards").children[i].focus();
          },
        },
        alarmIcon(alarm.time),
        el("strong", { textContent: alarm.time }),
        el("small", { textContent: alarm.on ? "已開" : "已關" }),
        ...(alarm.text ? [el("span", { textContent: alarm.text })] : []),
      ),
    ),
  );
}
const ALARM_SOUNDS = { eagle: "大冠鷲", frogs: "蛙鳴", voice: "語音唸出", silent: "靜音，只顯示文字" };
function alarmForm(alarm, i) {
  const label = `第 ${i + 1} 組鬧鐘的`;
  const time = el("input", { type: "time", value: alarm.time, "aria-label": `${label}時間` });
  const sound = el("select", { "aria-label": `${label}聲音` });
  sound.append(...Object.entries(ALARM_SOUNDS).map(([value, textContent]) => el("option", { value, textContent })));
  sound.value = alarm.sound || "eagle";
  const text = el("input", {
    type: "text",
    value: alarm.text || "",
    maxLength: 40,
    placeholder: "提醒文字，例如：該出門了",
    autocomplete: "off",
    "aria-label": `${label}提醒文字`,
  });
  const update = () => {
    if (time.value) alarm.time = time.value;
    alarm.sound = sound.value;
    alarm.text = text.value.trim();
    alarmsChanged();
    renderAlarmCards();
  };
  time.onblur = () => {
    time.value ||= alarm.time;
    update();
  };
  sound.onchange = text.oninput = update;
  const test = el("button", { type: "button", className: "box", textContent: "試響", "aria-label": `試響第 ${i + 1} 組鬧鐘`, onclick: () => ringAlarm(alarm) });
  return el("div", {}, time, sound, text, test);
}
/* 超慢跑：節拍、計時和動畫都在 jog.js，點字卡才載入 */
const JOG_ICON = stroke('<circle cx="14.500" cy="4" r="2"/><path d="M13 8.500l-1.500 5.500 3.500 2.500-.5 5M11.500 14l-2 3.500H5.500M13 8.500L9 9.500l-1.500 3M13 8.500l2.500 3 3-.5M2.500 7.500h3M2 11h2.500"/>');
let jogCode = null;
function renderJogCard(problem = "") {
  const [name, note] = jogging ? [timeText(jogLeft()), "超慢跑進行中"] : ["超慢跑", problem || "每分鐘 180 步的節拍"];
  $("openJog").replaceChildren(svg(JOG_ICON), el("strong", { textContent: name }), el("small", { textContent: note }));
  $("openJog").classList.toggle("on", jogging);
}
$("openJog").onclick = async () => {
  try {
    await (jogCode ??= loadScript("jog.js"));
  } catch {
    jogCode = null; // 下次再試
    return renderJogCard("載入失敗，請再點一次");
  }
  openJog();
};
function renderAlarms() {
  renderJogCard();
  renderAlarmCards();
  $("alarmForms").replaceChildren(...state.alarms.map(alarmForm));
  $("chime").value = state.chime;
  $("alarmVolume").value = state.alarmVolume;
  $("alarmVolumeText").textContent = `${state.alarmVolume}%`;
  $("keepAwake").checked = state.keepAwake;
}
$("openAlarms").onclick = () => {
  renderAlarms();
  $("alarmsDialog").showModal();
};
$("chime").onchange = (e) => {
  state.chime = e.target.value;
  alarmsChanged();
  prepareBell();
};
$("alarmVolume").oninput = (e) => {
  state.alarmVolume = Number(e.target.value);
  $("alarmVolumeText").textContent = `${state.alarmVolume}%`;
  bell.volume = state.alarmVolume / 100;
  save();
};
$("keepAwake").onchange = (e) => {
  state.keepAwake = e.target.checked;
  alarmsChanged();
};
for (const button of document.querySelectorAll("[data-try]")) {
  button.onclick = () => {
    const again = trying && button.textContent === "停止試聽";
    stopBell();
    if (again) return;
    trying = true;
    button.textContent = "停止試聽";
    playBell(`${button.dataset.try}-short`).catch((error) => error.name !== "AbortError" && stopBell());
  };
}
// 關閉事件會晚一點才到，那時可能已經換成別的聲音，所以各視窗只停自己的聲音
for (const id of ["alarmsDialog", "timerDialog"]) $(id).onclose = () => trying && !$(id).open && stopBell();
$("ringDialog").onclose = () => ringing && !trying && !$("ringDialog").open && stopBell();
$("ringStop").onclick = () => {
  stopBell();
  $("ringDialog").close();
};

/* ---------- 倒數計時器 ---------- */

const TIMER_ICON = stroke('<path d="M6 3h12M6 21h12M7.500 3v3.500L12 12l4.500-5.500V3M7.500 21v-3.500L12 12l4.500 5.500V21"/>');
const TIMER_MAX = 24 * 3600000;
// [名稱, 毫秒, 鐘面上塗滿的比例]
const TIMER_STEPS = [
  ["1 秒", 1000, 0],
  ["30 秒", 30000, 0.5],
  ["1 分", 60000, 1 / 60],
  ["5 分", 300000, 5 / 60],
  ["10 分", 600000, 10 / 60],
  ["1 小時", 3600000, 1],
];
function dialIcon(part) {
  const angle = 2 * Math.PI * part;
  const [x, y] = [12 + 7 * Math.sin(angle), 13 - 7 * Math.cos(angle)].map((n) => n.toFixed(2));
  const fill =
    part === 1 ? '<circle cx="12" cy="13" r="7" fill="currentColor"/>' : part ? `<path d="M12 13V6A7 7 0 ${part > 0.5 ? 1 : 0} 1 ${x} ${y}z" fill="currentColor"/>` : "";
  return svg(fill + stroke(`<circle cx="12" cy="13" r="8.500"/><path d="M10 2h4M12 2v2.500${part ? "" : "M12 13V7.500"}"/>`));
}

const timerMs = () => (!state.timer ? 0 : state.timer.end ? Math.max(0, state.timer.end - Date.now()) : state.timer.left);
function timeText(ms) {
  const seconds = Math.ceil(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours ? `${hours}:${pad(minutes)}` : pad(minutes)}:${pad(seconds % 60)}`;
}
const timerText = () => timeText(timerMs());
function renderTimer() {
  const { timer } = state;
  $("timerLeft").textContent = timerText();
  $("openTimer").lastChild.textContent = timer && !timer.ready ? timerText() : "";
  $("timerGo").textContent = timer?.end ? "暫停" : timer && !timer.ready ? "繼續" : "開始";
  $("timerGo").setAttribute("aria-disabled", !timer);
}
function setTimer(timer) {
  state.timer = timer;
  save();
  renderTimer();
  updateWakeLock();
}
// 倒數中或暫停時也可以再加時間
function addTime(ms) {
  const { timer } = state;
  const add = Math.min(ms, TIMER_MAX - timerMs());
  if (timer?.end) setTimer({ end: timer.end + add });
  else setTimer({ ...(timer || { ready: true }), left: timerMs() + add });
}
function checkTimer() {
  if (!state.timer?.end) return;
  const late = Date.now() - state.timer.end;
  if (late > 3 * 60000) return setTimer(null); // 網頁關閉期間早已結束，不再補響
  if (late >= 0 && (!ringing || trying)) {
    setTimer(null);
    return ring("時間到", { sound: state.timerSound });
  }
  renderTimer();
}
// 一小時以內用鐘面塗滿的比例表示，幾小時的把數字寫在鐘面裡
const hourIcon = (hours) => svg(`${stroke('<circle cx="12" cy="12" r="10.800"/>')}<text x="12" y="18" text-anchor="middle" font-size="17" font-weight="700" fill="currentColor">${hours}</text>`);
$("sleep").append(
  ...SLEEP_TIMES.map((minutes) => {
    const [name, whole] = minutes < 60 ? [`${minutes}分`, `${minutes} 分鐘`] : ["小時", `${minutes / 60} 小時`];
    const button = el("button", { type: "button", className: "box", title: `播放 ${whole}後自動停止；再點一次取消`, "aria-label": `播放 ${whole}後停止` }, minutes < 60 ? dialIcon(minutes / 60) : hourIcon(minutes / 60), el("span"));
    button.dataset.minutes = minutes;
    button.dataset.name = name;
    button.onclick = () => {
      state.sleep = state.sleep === minutes ? 0 : minutes;
      save();
      if (status === "playing" || status === "loading") startSleep();
      renderSleep();
    };
    return button;
  }),
);
renderSleep();
$("openTimer").append(svg(TIMER_ICON), el("span"));
$("openTimer").setAttribute("aria-label", "倒數計時器");
$("timerAdd").append(
  ...TIMER_STEPS.map(([name, ms, part]) =>
    el("button", { type: "button", "aria-label": `加 ${name}`, onclick: () => addTime(ms) }, dialIcon(part), `＋${name}`),
  ),
);
$("timerGo").onclick = () => {
  if (!state.timer) return;
  setTimer(state.timer.end ? { left: Math.max(1000, timerMs()) } : { end: Date.now() + timerMs() });
};
$("timerReset").onclick = () => setTimer(null);
$("timerSound").querySelector(`[value="${state.timerSound}"]`).checked = true;
$("timerSound").onchange = (e) => {
  state.timerSound = e.target.value;
  save();
};
$("openTimer").onclick = () => {
  renderTimer();
  $("timerDialog").showModal();
};

/* ---------- 設定 ---------- */

const PALETTE_ICON = stroke(
  '<path d="M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.700-2.200-.4-1.500.5-2.800 2.200-2.800H18a3 3 0 0 0 3-3c0-5.500-4-10-9-10z"/>',
) + '<circle cx="7.500" cy="12" r="1.400"/><circle cx="10" cy="7.700" r="1.400"/><circle cx="15" cy="7.900" r="1.400"/>';
// [代號, 名稱, 圖示顏色, 底色, 圖示]
const THEMES = [
  ["mono", "黑白", "#111111", "#ffffff", stroke('<rect x="5" y="2.500" width="14" height="19" rx="2"/><path d="M8.500 7h7M8.500 10.500h7M8.500 14h4.500"/>')],
  ["scifi", "科幻", "#22e6ff", "#0a1030", stroke('<path d="M12 2.500c3.500 2.500 4.500 6.500 4.500 10.500l-2 3h-5l-2-3c0-4 1-8 4.500-10.500zM7.500 12L4 15.500V19l5-3M16.500 12l3.500 3.500V19l-5-3M12 18.500V22"/><circle cx="12" cy="9.500" r="1.800"/>')],
  ["night", "夜間", "#82786a", "#000000", '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"/>'],
];
function applyTheme() {
  if (!THEMES.some(([id]) => id === state.theme)) state.theme = "mono";
  const root = document.documentElement;
  root.dataset.theme = state.theme;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue("--top").trim();
  for (const button of $("themes").children) button.setAttribute("aria-pressed", button.dataset.id === state.theme);
}
$("openTheme").append(svg(PALETTE_ICON));
$("ringIcon").append(svg(BELL_ICON));
$("themes").append(
  ...THEMES.map(([id, name, color, background, paths]) => {
    const tile = el("span", {}, svg(paths));
    tile.style.color = color;
    tile.style.background = background;
    const button = el(
      "button",
      {
        type: "button",
        onclick: () => {
          state.theme = id;
          save();
          applyTheme();
        },
      },
      tile,
      name,
    );
    button.dataset.id = id;
    return button;
  }),
);
$("openQr").onclick = () => $("qrDialog").showModal();
$("closeInapp").onclick = () => delete document.documentElement.dataset.inapp;
$("openTheme").onclick = () => $("themeDialog").showModal();
$("setHours").value = state.hours;
$("setHours").onchange = (e) => {
  state.hours = e.target.value;
  save();
  tick(true);
};
$("openSettings").onclick = () => $("settingsDialog").showModal();

for (const dialog of document.querySelectorAll("dialog")) {
  dialog.querySelector("[data-close]")?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => e.target === dialog && e.offsetY < 0 && dialog.close());
}

/* ---------- 匯出和匯入這台的設定 ---------- */

// 天氣暫存和進行中的倒數只屬於這台，不搬
const { forecast: _forecast, timer: _timer, ...PORTABLE } = state;
function backupText() {
  const settings = Object.fromEntries(Object.keys(PORTABLE).map((key) => [key, state[key]]));
  return JSON.stringify({ app: "webradio", version: APP_VERSION.slice(3), exported: new Date().toISOString(), settings }, null, 2);
}
// 匯入的內容可能被改過或不完整，每一項都檢查過才用，不合的略過，這台維持原來的值
const isText = (v, max = 300) => typeof v === "string" && v.length <= max;
const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isPercent = (v) => Number.isInteger(v) && v >= 0 && v <= 100;
const isFlag = (v) => typeof v === "boolean";
const isSound = (v) => ["eagle", "frogs"].includes(v);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isStream = (v) => {
  try {
    return isText(v, 2000) && /^https?:$/.test(new URL(v).protocol);
  } catch {
    return false;
  }
};
const isStation = (s) =>
  isObject(s) && isStream(s.url) && [s.name, s.area, s.group].every((v) => isText(v)) && (s.cc === undefined || /^[A-Z]{2}$/.test(s.cc)) && (s.city === undefined || isText(s.city));
const isTown = (county, town) => isText(county) && Object.hasOwn(TOWNS, county) && TOWNS[county].some(([name]) => name === town);
const isPoint = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
const keep = (test) => (list) => (Array.isArray(list) ? list.filter(test) : undefined);
const keepEntries = (test) => (map) => (isObject(map) ? Object.fromEntries(Object.entries(map).filter(test)) : undefined);
const only = (test) => (v) => (test(v) ? v : undefined);
const IMPORTS = {
  title: only((v) => isText(v, 14) && v.trim()),
  hours: only((v) => ["12", "24"].includes(v)),
  theme: only((v) => THEMES.some(([id]) => id === v)),
  spot: only((v) => v === null || (Array.isArray(v) && isText(v[0]) && isPoint(v[1], v[2]))),
  placeDefault: only(Number.isInteger),
  home: only((v) => v === null || (isObject(v) && isTown(v.county, v.town) && isText(v.spot) && Array.isArray(v.at) && isPoint(...v.at))),
  volume: only(isPercent),
  muted: only(isFlag),
  station: only((v) => v === null || isStream(v)),
  current: only((v) => v === null || isStation(v)),
  custom: keep((s) => isObject(s) && isText(s.name) && isStream(s.url)),
  stars: keepEntries(([url, s]) => isStation(s) && s.url === url),
  plays: keepEntries(([url, count]) => isStream(url) && Number.isInteger(count) && count > 0),
  events: keep((e) => isObject(e) && isText(e.id) && isDate(e.date) && (e.time === "" || isTime(e.time)) && isText(e.text, 1000)),
  alarms: keep((a) => isObject(a) && isTime(a.time) && isFlag(a.on) && isText(a.text ?? "", 1000) && ["eagle", "frogs", "voice", "silent", undefined].includes(a.sound)),
  alarmVolume: only(isPercent),
  chime: only((v) => ["0", "1", "2"].includes(v)),
  keepAwake: only(isFlag),
  translate: only(isFlag),
  timerSound: only(isSound),
  jog: only((v) => [20, 30, 40, 60].includes(v)),
  jogVolume: only(isPercent),
  sleep: only((v) => v === 0 || SLEEP_TIMES.includes(v)),
  mood: only((v) => v === null || (isObject(v) && isDate(v.date) && MOODS.some(([id]) => id === v.id))),
};
function readBackup(text) {
  let data;
  try {
    data = JSON.parse(text.trim());
  } catch {
    throw new Error("內容不完整或不是設定檔，請重新複製一次。");
  }
  if (data?.app !== "webradio" || !isObject(data.settings)) throw new Error("這不是網路收音機匯出的設定。");
  const settings = {};
  for (const [key, check] of Object.entries(IMPORTS)) {
    const value = key in data.settings ? check(data.settings[key]) : undefined;
    if (value !== undefined) settings[key] = value;
  }
  // 縣市和鄉鎮要一起換，地點也跟著
  if (isTown(data.settings.county, data.settings.town)) Object.assign(settings, { county: data.settings.county, town: data.settings.town });
  else delete settings.spot;
  return settings;
}
const backupNote = (text, error) => {
  $("backupNote").textContent = text;
  $("backupNote").classList.toggle("error", Boolean(error));
};
const IMPORTED_KEY = "webradio-imported";
function importBackup(text) {
  let settings;
  try {
    if (!text.trim()) throw new Error("還沒有內容。請先貼上，或選擇 JSON 檔。");
    settings = readBackup(text);
  } catch (error) {
    return backupNote(error.message, true);
  }
  const count = (key) => Object.keys(settings[key] || {}).length;
  const place = settings.county ? `、氣象地點 ${settings.county}${settings.town}${settings.spot?.[0] || ""}` : "";
  const summary = `常用電台 ${count("stars")} 台、自己加的電台 ${count("custom")} 台、行事曆 ${count("events")} 件、鬧鐘 ${count("alarms")} 個${place}`;
  if (!confirm(`要匯入嗎？\n${summary}，以及配色等其他設定。\n\n這台原來的設定會被取代，無法復原。`)) return backupNote("沒有匯入，這台的設定不變。");
  Object.assign(state, settings);
  save();
  try {
    sessionStorage.setItem(IMPORTED_KEY, `匯入完成：${summary}。`);
  } catch {
    // 不能暫存時只是少一句完成訊息
  }
  location.reload(); // 重新整理，全部畫面才會套用新設定
}
$("backupCopy").onclick = async () => {
  const text = backupText();
  try {
    await navigator.clipboard.writeText(text);
    backupNote("已複製。到另一台打開這個網站的「選台」，在這裡按「從剪貼簿貼上」。");
  } catch {
    $("backupText").value = text;
    $("backupText").select();
    backupNote("瀏覽器不讓網頁直接複製。內容已放在上面的框並選取，請自己複製。", true);
  }
};
$("backupSave").onclick = () => {
  const url = URL.createObjectURL(new Blob([backupText()], { type: "application/json" }));
  const link = el("a", { href: url, download: `webradio-settings-${dateKey(new Date())}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  backupNote("已開始下載。把檔案傳到另一台，再按「選擇 JSON 檔」。");
};
$("backupPaste").onclick = async () => {
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    $("backupText").focus();
    return backupNote("瀏覽器不讓網頁讀取剪貼簿。請在上面的框長按（電腦按 Ctrl+V）貼上，再按「匯入」。", true);
  }
  $("backupText").value = text;
  importBackup(text);
};
$("backupOpen").onclick = () => $("backupFile").click();
$("backupFile").onchange = async (e) => {
  const [file] = e.target.files;
  if (!file) return;
  const text = file.size > 5e6 ? "" : await file.text().catch(() => "");
  e.target.value = ""; // 同一個檔案可以再選一次
  if (!text) return backupNote("讀不到這個檔案，請確認是匯出的 JSON 檔。", true);
  importBackup(text);
};
$("backupImport").onclick = () => importBackup($("backupText").value);

/* ---------- 啟動 ---------- */

applyTheme();
renderTitle();
renderVolume();
renderRadio();
renderPlace();
renderAlarmButton();
renderTimer();
updateWakeLock();
tick(true);
try {
  const imported = sessionStorage.getItem(IMPORTED_KEY);
  if (imported) {
    sessionStorage.removeItem(IMPORTED_KEY);
    $("openStations").click();
    $("importedNote").textContent = imported;
    $("importedNote").hidden = false;
    $("stationsDialog").addEventListener("close", () => ($("importedNote").hidden = true), { once: true });
  }
} catch {
  // 不能暫存時只是少一句完成訊息
}
// 首頁顯示完才載入字幕按鈕的程式
addEventListener("load", () => setTimeout(() => typeof captions === "undefined" && loadScript("captions.js").catch(() => {}), 300));
setInterval(() => tick(), 1000);
setInterval(() => loadForecast(), 30 * 60000);
document.addEventListener("visibilitychange", () => {
  updateWakeLock();
  if (!document.hidden) {
    tick();
    loadForecast();
  }
});
