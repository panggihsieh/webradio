// 產生 data/podcasts.json：各節目最新的幾集，新出現的集數都檢查過真的收得到聲音。
// 用法：node tools/update-podcasts.mjs
import { readFile, writeFile } from "node:fs/promises";

const FILE = "data/podcasts.json";
const EPISODES = 12;
const ORIGIN = "https://panggihsieh.github.io";
const HEADERS = { Origin: ORIGIN, Referer: `${ORIGIN}/`, "User-Agent": "Mozilla/5.0 (webradio-podcasts)" };
const SOUNDON = (id) => `https://feeds.soundon.fm/podcasts/${id}.xml`;
const FIRSTORY = (id) => `https://feed.firstory.me/rss/user/${id}`;
// [Apple Podcasts 編號, 名稱, 國家, 城市, RSS]。城市是製作單位的所在地，不確定的留空，地圖就只標國家
// 兒童和學生聽的排在各類最前面，並列在 KIDS，網頁才會把它們排在收藏的節目之前
const KIDS = [6809370554, 1636822889];
const SHOWS = {
  兒童故事: [
    [1535319502, "從前從前（童話）", "TW", "", FIRSTORY("ckg2mhkljssl708756xu1zvcy")],
    [1535418852, "童話透中島（童話）", "TW", "", FIRSTORY("ckg60mxah9fof0875ibyua7d0")],
    [1605906552, "晚安．月亮─床邊故事", "TW", "新竹市", "https://www.ic975.com/feed/goodnightmoonbedtimestory/"],
    [1582737271, "打開小耳朵", "TW", "台北市", FIRSTORY("ckso8a1mj2f8m098934qukxid")],
    [1669389484, "強哥為你說故事", "TW", "", FIRSTORY("cld0588if003s01v77vwe7tl3")],
    [1559480667, "豬探長推理故事集", "TW", "", FIRSTORY("cklw2tvilfnda0804tdm3oxho")],
    [1530827619, "一起說故事", "TW", "", FIRSTORY("ckesn2sbvx5060839umop16go")],
    [1489894028, "維多叔叔的故事歡樂車", "TW", "", SOUNDON("38cf0c12-46f7-4012-bcfb-34d85c98ab77")],
    [1606833439, "故事小苗探險隊", "TW", "台北市", FIRSTORY("ckycpduyp0muc0877jn3f7npb")],
    [1528196420, "聽故事學英文", "TW", "", FIRSTORY("ckmhws7ybbkfv0822cjr5wbb4")],
  ],
  新聞: [
    [6809370554, "小朋友日報", "TW", "", "https://go.bigv.com.tw/kids/podcast.xml"],
    [1636822889, "兒童世界報報", "TW", "", FIRSTORY("cl64nlc3v02jb01uhbqr0d15i")],
    [1519821634, "公視每日新聞", "TW", "台北市", "https://anchor.fm/s/27b2c13c/podcast/rss"],
    [1812343530, "10分鐘早報", "TW", "台北市", SOUNDON("5122cf56-9e52-4fef-8258-e168e1e2694b")],
    [1486227803, "聽天下", "TW", "台北市", SOUNDON("e0baca98-490d-4f44-83c9-32f8ec8eec45")],
    [1469553043, "轉角國際新聞", "TW", "新北市", SOUNDON("4f4a009b-d95b-4590-85cf-d5e050ead84e")],
    [1525816185, "報導者 The Real Story", "TW", "台北市", SOUNDON("c1f1f3c9-8d28-42ad-9f1c-908018b8d9fc")],
    [135067274, "BBC Global News Podcast", "GB", "倫敦", "https://podcasts.files.bbci.co.uk/p02nq0gn.rss"],
    [121493675, "NPR News Now", "US", "華盛頓", "https://feeds.npr.org/500005/podcast.xml"],
    [1436719991, "CNN 5 Things", "US", "亞特蘭大", "https://feeds.megaphone.fm/WMHY2007701094"],
  ],
  科技: [
    [1759121093, "科學有媒有", "TW", "台北市", FIRSTORY("clwg3zf99000v01xq97zh7ce5")],
    [1473264362, "科技報橘", "TW", "台北市", SOUNDON("ead686e9-4513-4217-beb5-5fa4d215860d")],
    [1694416730, "數位時代 6 in 5", "TW", "台北市", "https://feeds.transistor.fm/6-in-5"],
    [1551454520, "塞掐 Side Chat", "TW", "台北市", FIRSTORY("ckl0kzp5fjbtm0866t1z8gsme")],
    [1617205087, "科技聽IC", "TW", "新竹市", "https://www.ic975.com/feed/technologynews/"],
    [1619070311, "科技咖", "TW", "新竹市", "https://www.ic975.com/feed/hitech/"],
    [1702409419, "科技浪 Tech.wav", "TW", "", FIRSTORY("cm3o5681s06e801v3fxpjehwb")],
    [1817340034, "AI懶人報", "TW", "", SOUNDON("ca974d36-6fcc-46fc-a339-ba7ed8902c80")],
    [470624027, "TED Tech", "US", "紐約", "https://feeds.acast.com/public/shows/67585c62102e6d4448d44969"],
    [1528594034, "Hard Fork", "US", "紐約", "https://feeds.simplecast.com/6HKOhNgS"],
  ],
};

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (text) =>
  text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10)) : (ENTITIES[name] ?? all)))
    .replace(/\s+/g, " ")
    .trim();
const tag = (item, name) => decode(item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))?.[1] || "");
const seconds = (text) => (/^[\d:.]+$/.test(text) ? Math.round(text.split(":").reduce((sum, n) => sum * 60 + Number(n), 0)) : 0);
function readItem(item) {
  const sound = item.match(/<enclosure\s[^>]*>/)?.[0] || "";
  const date = new Date(tag(item, "pubDate"));
  if (Number.isNaN(+date) || date > Date.now()) return null;
  return {
    title: tag(item, "title").slice(0, 120),
    time: +date,
    date: new Date(+date + 8 * 3600000).toISOString().slice(0, 10), // 台灣日期
    seconds: seconds(tag(item, "itunes:duration")),
    url: decode(sound.match(/\surl=["']([^"']+)/)?.[1] || "").replace(/^http:/, "https:").replace("/proto/http/", "/proto/https/"), // BBC 要指定才給 HTTPS
    video: /type=["']video/.test(sound),
  };
}

// 網頁是 HTTPS，所以每一次轉址也都必須是 HTTPS。只要開頭一小段，不把整集下載下來
async function checkSound(url) {
  for (let hop = 0; hop < 10; hop++) {
    if (!url.startsWith("https://")) throw new Error("轉到 http");
    const response = await fetch(url, { headers: { ...HEADERS, Range: "bytes=0-4095" }, redirect: "manual", signal: AbortSignal.timeout(15000) });
    const next = response.status >= 300 && response.status < 400 && response.headers.get("location");
    if (next) {
      await response.body?.cancel();
      url = new URL(next, url).href;
      continue;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { value } = await response.body.getReader().read();
    response.body.cancel?.().catch(() => {});
    const head = Buffer.from(value || []);
    // MP3（ID3 標頭或音框）、AAC 音框、MP4
    if (head.toString("latin1", 0, 3) === "ID3" || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) || head.toString("latin1", 4, 8) === "ftyp") return;
    throw new Error(`不是聲音：${response.headers.get("content-type")}`);
  }
  throw new Error("轉址太多次");
}

const before = await readFile(FILE, "utf8").then(JSON.parse, () => ({ shows: [] }));
async function readShow(kind, [id, name, cc, city, feed]) {
  const show = { id, name, kind, cc, ...(city && { city }), ...(KIDS.includes(id) && { kids: true }) };
  const old = before.shows.find((s) => s.id === id)?.episodes || [];
  const known = new Map(old.map((episode) => [episode.url, episode]));
  try {
    const response = await fetch(feed, { headers: HEADERS, signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const items = (await response.text()).match(/<item[\s>][\s\S]*?<\/item>/g) || [];
    const latest = items.map(readItem).filter((e) => e?.title && e.url && !e.video).sort((a, b) => b.time - a.time).slice(0, EPISODES);
    const episodes = [];
    for (const { title, date, seconds: length, url } of latest) {
      try {
        if (!known.has(url)) await checkSound(url);
        episodes.push({ title, date, seconds: length, url });
      } catch (error) {
        console.log(`  ${name}「${title}」略過：${error.message}`);
      }
    }
    if (!episodes.length) throw new Error("沒有能播放的集數");
    console.log(`${kind} ${name}：${episodes.length} 集，最新 ${episodes[0].date}`);
    return { ...show, episodes };
  } catch (error) {
    console.log(`${kind} ${name}：${error.message}，${old.length ? "保留上次的集數" : "不列出"}`);
    return old.length ? { ...show, episodes: old } : null;
  }
}
const jobs = Object.entries(SHOWS).flatMap(([kind, list]) => list.map((show) => readShow(kind, show)));
const shows = (await Promise.all(jobs)).filter(Boolean);
if (shows.length < jobs.length / 2) throw new Error(`只讀到 ${shows.length} 個節目，不更新`);
const taipei = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
if (JSON.stringify(shows) !== JSON.stringify(before.shows)) await writeFile(FILE, `${JSON.stringify({ updated: taipei, shows })}\n`);
console.log(`完成：${shows.length} 個節目，${shows.reduce((sum, s) => sum + s.episodes.length, 0)} 集`);
