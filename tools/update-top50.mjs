// 產生 data/top50.json：Radio Browser 近一天點播數最高、而且檢查當下真的收得到聲音的 50 台。
// 用法：node tools/update-top50.mjs
import { writeFile } from "node:fs/promises";

const WANT = 50;
const ORIGIN = "https://panggihsieh.github.io";
// 帶上網站來源：有些電台不開放其他網站嵌入，這樣才會一併排除
const HEADERS = { Origin: ORIGIN, Referer: `${ORIGIN}/`, "User-Agent": "Mozilla/5.0 (webradio-top50)" };
const MIRRORS = ["de1", "fi1", "at1"].map((name) => `https://${name}.api.radio-browser.info`);
const SEARCH = "/json/stations/search?order=clickcount&reverse=true&hidebroken=true&is_https=true&limit=400";
const country = new Intl.DisplayNames(["zh-Hant-TW"], { type: "region" });

async function ranking() {
  for (const mirror of MIRRORS) {
    try {
      const response = await fetch(mirror + SEARCH, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
      if (response.ok) return await response.json();
    } catch (error) {
      console.log(`${mirror}: ${error.message}`);
    }
  }
  throw new Error("Radio Browser 沒有回應");
}

// 每一次轉址都必須是 HTTPS，否則 HTTPS 網頁會被瀏覽器擋下
async function open(url) {
  for (let hop = 0; hop < 6; hop++) {
    if (!url.startsWith("https://")) throw new Error("轉到 http");
    const response = await fetch(url, { headers: HEADERS, redirect: "manual", signal: AbortSignal.timeout(12000) });
    const next = response.status >= 300 && response.status < 400 && response.headers.get("location");
    if (!next) {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { response, url };
    }
    await response.body?.cancel();
    url = new URL(next, url).href;
  }
  throw new Error("轉址太多次");
}

const MP3_RATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
// 回傳這個位置的 MP3 或 AAC 音框長度，不是音框就回傳 0
function frameLength(data, i) {
  if (data[i] !== 0xff) return 0;
  if ((data[i + 1] & 0xf6) === 0xf0) return ((data[i + 3] & 3) << 11) | (data[i + 4] << 3) | (data[i + 5] >> 5);
  if ((data[i + 1] & 0xe6) !== 0xe2) return 0;
  const version = (data[i + 1] >> 3) & 3; // 3 是 MPEG-1，2 是 MPEG-2，0 是 MPEG-2.5
  const rate = MP3_RATES[version === 3 ? 1 : 2][data[i + 2] >> 4];
  const sample = [44100, 48000, 32000][(data[i + 2] >> 2) & 3];
  if (version === 1 || !rate || !sample) return 0;
  const hertz = version === 3 ? sample : version === 2 ? sample / 2 : sample / 4;
  return Math.floor(((version === 3 ? 144 : 72) * rate * 1000) / hertz) + ((data[i + 2] >> 1) & 1);
}
function hasAudio(data) {
  for (let i = 0; i < data.length - 8; i++) {
    let at = i;
    let frames = 0;
    for (let length; frames < 5 && at < data.length - 8 && (length = frameLength(data, at)) > 7; frames++) at += length;
    if (frames === 5) return true;
  }
  return false;
}

async function checkStream(url) {
  const { response } = await open(url);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (size < 48000) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  if (size < 48000) throw new Error("資料中斷");
  if (!hasAudio(Buffer.concat(chunks))) throw new Error("不是 MP3 或 AAC");
}
async function checkHls(url) {
  const allowed = (response) => ["*", ORIGIN].includes(response.headers.get("access-control-allow-origin"));
  for (let depth = 0; depth < 3; depth++) {
    const { response, url: base } = await open(url);
    if (!allowed(response)) throw new Error("沒有 CORS");
    const text = await response.text();
    if (!text.startsWith("#EXTM3U")) throw new Error("不是 HLS");
    if (/RESOLUTION=/.test(text)) throw new Error("是影片");
    const lines = text.split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
    if (!lines.length) throw new Error("沒有片段");
    url = new URL(lines.at(-1), base).href;
    if (text.includes("#EXT-X-STREAM-INF")) continue;
    const segment = await open(url);
    if (!allowed(segment.response)) throw new Error("片段沒有 CORS");
    if ((await segment.response.arrayBuffer()).byteLength < 1000) throw new Error("片段是空的");
    return;
  }
  throw new Error("播放清單層數太多");
}

// 不收印度音樂和電子舞曲，這兩類回傳 null。依標籤和名稱分類：符合的標籤最多的那一類，名稱符合加兩分；同分時取排在前面的
const GROUPS = [
  ["古典音樂", /classical|classic fm|choral|opera|symphon|orchestra/i],
  ["New Age", /new ?age|meditation|healing|\bspa\b|\brelax|\bsleep/i],
  ["爵士與輕鬆", /jazz|chill|lounge|ambient|easy listening|smooth/i],
  ["流行熱門", /\bpop\b|поп|\bhits?\b|hitradio|top 40|charts|adult contemporary|\brnb\b|hip hop/i],
  ["搖滾與懷舊", /rock|metal|oldies|nostalg|blues|\b(19)?[6-9]0s/i],
  [null, /dance|electronic|house|trance|techno|\bedm\b|disco|\bclub\b|\bdnb\b|downtempo/i],
  ["新聞與交通", /news|новости|新闻|新聞|information|\binfo\b|\btalk\b|sport|world service/i],
];
function groupOf(s) {
  const tags = (s.tags || "").split(",").filter(Boolean);
  if (s.countrycode === "IN" || /bollywood|hindi|tamil/i.test(`${s.tags} ${s.name}`)) return null;
  const scores = GROUPS.map(([group, words]) => [group, tags.filter((tag) => words.test(tag)).length + (words.test(s.name) ? 2 : 0)]);
  const [group, score] = scores.reduce((best, next) => (next[1] > best[1] ? next : best));
  return score ? group : "世界綜合";
}

const isPlaylist = (url) => /\.(pls|m3u|asx|xspf)($|\?)/i.test(url);
function candidate(s) {
  // 優先用原始網址：解析後的網址有時帶會過期的代碼；radioho.st 不讓台灣收聽
  const url = [s.url, s.url_resolved].find((u) => u?.startsWith("https://") && !isPlaylist(u) && !/\bradioho\.st\//.test(u));
  const name = s.name.replace(/\s+/g, " ").trim();
  const group = groupOf(s);
  if (!url || !name || !group || !/^(MP3|AAC\+?)$/.test(s.codec)) return null;
  const hls = Boolean(s.hls) || /\.m3u8($|\?)/i.test(url);
  const code = s.countrycode?.toUpperCase();
  const known = /^[A-Z]{2}$/.test(code);
  return { name: name.slice(0, 48), group, area: known ? country.of(code) : "國際", ...(known && { cc: code }), url, ...(hls && { hls }) };
}

const seen = new Set();
const queue = (await ranking()).map(candidate).filter((s) => {
  if (!s) return false;
  const keys = [s.url, s.name.toLowerCase()];
  if (keys.some((key) => seen.has(key))) return false;
  keys.forEach((key) => seen.add(key));
  return true;
});

const good = [];
for (let i = 0; i < queue.length && good.length < WANT; i += 10) {
  const batch = queue.slice(i, i + 10);
  const results = await Promise.allSettled(batch.map((s) => (s.hls ? checkHls : checkStream)(s.url)));
  results.forEach((result, k) => {
    if (result.status === "fulfilled") good.push(batch[k]);
    else console.log(`略過 ${batch[k].name}：${result.reason.message}`);
  });
}
if (good.length < WANT) throw new Error(`只有 ${good.length} 台能播，保留原本的名單`);

const updated = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei" }).format(new Date());
const rows = good.slice(0, WANT).map((s) => "    " + JSON.stringify(s));
await writeFile(new URL("../data/top50.json", import.meta.url), `{\n  "updated": "${updated}",\n  "stations": [\n${rows.join(",\n")}\n  ]\n}\n`);
console.log(`完成：${WANT} 台，${updated}`);
process.exit(0);
