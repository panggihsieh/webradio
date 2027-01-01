/* 新聞和兒童電台的即時字幕：按「字幕」才載入辨識程式和模型 */
const captions = {
  on: false,
  ready: false,
  worker: null,
  context: null,
  source: null,
  tap: null,
  lines: [], // 已經講完的句子 { text, translated }
  partial: { text: "", translated: "" }, // 還在講的這一句
  waiting: 0, // 送出去還沒辨識完的段數，每段 0.2 秒
  blocked: new Set(), // 不讓網頁讀取聲音的電台
  feeds: !audio.captureStream, // iPhone 等：不能擷取播放中的聲音，改成另外下載一份來辨識
};
const CAPTION_VERSION = new URL(document.currentScript.src).search;
// 手機和平板記憶體較小，用小模型（iPad 會自稱是 Macintosh）
const CAPTION_MODEL =
  /iPhone|iPad|Android/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
    ? { name: "small", cache: "captions-model-small-2023-02-16", size: "約 60 MB" }
    : { name: "large", cache: "captions-model-2023-02-20", size: "約 200 MB" };
// 模型只懂中文和英文；Newstalk 不開放網頁讀取聲音
const CAPTION_SKIP = ["NHK World Radio Japan", "franceinfo", "rbb24 Inforadio", "Newstalk"];
// 字幕只給新聞和說話為主的電台；其他分類裡以談話或說故事為主的列在這裡
const CAPTION_TALK = ["Fun Radio For Kids 睡前故事（童話）", "蛤蜊講故事（童話）", "飛碟電台"];
const ENGLISH_LANDS = ["GB", "US", "AU", "NZ", "IE", "CA"];
function canCaption(s) {
  if (CAPTION_TALK.includes(s.name)) return true;
  if (s.group !== "新聞與交通") return false;
  return STATIONS.some((mine) => mine.url === s.url) ? !CAPTION_SKIP.includes(s.name) : ENGLISH_LANDS.includes(s.cc);
}

function captionNote(text, action) {
  $("captionNote").textContent = text;
  $("captionNote").hidden = !text;
  $("captionStart").hidden = !action;
}
function renderCaptions() {
  $("captionText").replaceChildren(
    ...[...captions.lines, captions.partial]
      .filter(({ text }) => text)
      .map(({ text, translated }) => el("div", {}, el("p", { textContent: text }), translated && state.translate ? el("p", { className: "translated", textContent: translated }) : "")),
  );
  $("captionText").scrollTop = $("captionText").scrollHeight;
}
function clearCaptions() {
  captions.lines = [];
  captions.partial = { text: "", translated: "" };
  renderCaptions();
}

/* 翻譯：中文翻英文、英文翻中文，都在這台裝置上執行。優先用瀏覽器內建的；沒有的話（iPhone 等）改用下載的模型 */
const translators = {}; // { zh: Promise, en: Promise }，內容是翻譯器；不能用時是 null
const LANGUAGES = { zh: "zh-Hant", en: "en" };
const languageOf = (text) => (/[\u4e00-\u9fff]/.test(text) ? "zh" : "en");
function makeTranslator(from) {
  const pair = { sourceLanguage: LANGUAGES[from], targetLanguage: LANGUAGES[from === "zh" ? "en" : "zh"] };
  const make = async () => {
    // 有些瀏覽器有這個功能卻一直不回應
    const able = await Promise.race([Translator.availability(pair), new Promise((resolve) => setTimeout(resolve, 4000, "unavailable"))]);
    if (able === "unavailable") return null;
    if (able !== "available") $("captionTranslate").textContent = "譯…"; // 第一次要下載語言資料
    return Translator.create(pair);
  };
  translators[from] ??= make().catch((error) => {
    // 第一次下載必須由使用者點按才能開始，留著「譯」按鈕讓人再按一次
    if (error.name === "NotAllowedError") delete translators[from];
    else console.warn("翻譯無法使用", error);
    return null;
  });
  return translators[from];
}
// 下載的翻譯模型：一次只載入這一台電台需要的方向，比較省記憶體
const LOCAL_SIZE = "37 MB";
const LOCAL_LOADING = "webradio-translate-loading"; // 載入途中網頁被系統關掉時會留下來，下次就不自動載入
const local = { needed: !("Translator" in self), from: "", ask: "", worker: null, waiting: new Map(), last: 0 };
function translateLabel(text, pressed = state.translate) {
  $("captionTranslate").textContent = text;
  $("captionTranslate").setAttribute("aria-pressed", pressed);
  $("captionTranslate").hidden = false;
}
function stopLocal() {
  local.worker?.terminate();
  for (const resolve of local.waiting.values()) resolve(""); // 還在等的句子不再翻
  local.waiting.clear();
  Object.assign(local, { from: "", ask: "", worker: null });
  if (local.needed) for (const from of Object.keys(LANGUAGES)) delete translators[from];
}
async function prepareLocal(from, clicked) {
  if (!captions.ready || (local.worker && local.from === from)) return; // 先等字幕載好，兩個同時載入太吃記憶體
  stopLocal();
  local.from = from;
  const saved = await caches.open(`captions-translate-${from}-20260522`).then((cache) => cache.keys()).then((keys) => keys.length === 4, () => false);
  if (local.from !== from || local.worker || !captions.on) return;
  if (!clicked && (!saved || localStorage.getItem(LOCAL_LOADING))) {
    local.ask = from; // 第一次要下載，由使用者點「譯」才開始
    translateLabel(saved ? "譯" : `譯 ${LOCAL_SIZE}`, false);
    return;
  }
  translateLabel("譯…");
  localStorage.setItem(LOCAL_LOADING, "1");
  const worker = (local.worker = new Worker(`captions/translate.js${CAPTION_VERSION}`));
  const { waiting } = local;
  const fail = (message) => {
    console.warn("翻譯無法使用", message);
    localStorage.removeItem(LOCAL_LOADING);
    if (local.worker !== worker) return;
    stopLocal();
    local.ask = from;
    translateLabel("譯 再試", false);
  };
  worker.onerror = (event) => fail(event.message);
  worker.onmessage = ({ data }) => {
    if (data.type === "progress") translateLabel(`譯 ${data.percent}%`);
    else if (data.type === "starting") translateLabel("譯…");
    else if (data.type === "error") fail(data.message);
    else if (data.type === "text") {
      waiting.get(data.id)?.(data.text);
      waiting.delete(data.id);
    } else if (data.type === "ready") {
      localStorage.removeItem(LOCAL_LOADING);
      translateLabel("譯");
      translators[from] = Promise.resolve({
        translate: (text) =>
          new Promise((resolve) => {
            const id = ++local.last;
            waiting.set(id, resolve);
            worker.postMessage({ id, text });
          }),
      });
      for (const line of captions.lines) if (!line.translated) translateLine(line); // 補翻已經出現的句子
    }
  };
  worker.postMessage({ load: from });
}
const isEnglishStation = (s) => !["TW", "CN"].includes(countryOf(s)) && !/華語/.test(s.name);
// 英文電台裡的中文字都是聽錯的，拿掉
function cleanCaption(text) {
  if (!isEnglishStation(currentStation()) || languageOf(text) === "en") return text;
  const plain = text.replace(/[\u4e00-\u9fff]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase().replace(/\bi\b/g, "I");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}
async function prepareTranslation() {
  $("captionTranslate").setAttribute("aria-pressed", state.translate);
  // 先準備這一台的語言；同一組語言資料下載好之後，另一個方向不必再點按
  const order = isEnglishStation(currentStation()) ? ["en", "zh"] : ["zh", "en"];
  if (!local.needed) {
    $("captionTranslate").hidden = false;
    if (!state.translate) return;
    const ready = [await makeTranslator(order[0]), await makeTranslator(order[1])];
    $("captionTranslate").textContent = "譯";
    if (ready[0] || ready[1] || !translators[order[0]]) return;
    local.needed = true; // 有這個功能但不能用
  }
  if (!captions.ready) $("captionTranslate").hidden = true;
  else if (state.translate) await prepareLocal(order[0]);
  else {
    stopLocal();
    translateLabel("譯");
  }
}
let translating = false;
// 一次翻一句；講到一半的句子只翻最新的內容
async function translatePartial() {
  if (translating) return;
  translating = true;
  let done = "";
  while (captions.on && state.translate && captions.partial.text && captions.partial.text !== done) {
    const { partial } = captions;
    done = partial.text;
    const translator = await translators[languageOf(done)];
    const translated = await translator?.translate(done).catch(() => "");
    if (captions.partial === partial || captions.partial.text.startsWith(done)) captions.partial.translated = translated || "";
    renderCaptions();
    await new Promise((resolve) => setTimeout(resolve, local.needed ? 900 : 400));
  }
  translating = false;
}
async function translateLine(line) {
  const translator = state.translate && (await translators[languageOf(line.text)]);
  if (!translator) return;
  line.translated = await translator.translate(line.text).catch(() => line.translated);
  renderCaptions();
}

function closeTap() {
  captions.source?.disconnect();
  captions.source = null;
}
function hear(data) {
  if (!captions.on || !captions.ready || !captions.source) return;
  if (captions.waiting > 50) return; // 裝置跟不上，略過一段，字幕才不會越拖越久
  captions.waiting++;
  captions.worker.postMessage(data, [data.buffer]);
}
async function openFeed() {
  closeTap();
  const station = currentStation();
  const stop = new AbortController();
  captions.source = { disconnect: () => stop.abort() };
  captionNote("聆聽中…");
  try {
    const { feed } = await import(`./captions/feed.js${CAPTION_VERSION}`);
    await feed(station, stop.signal, hear);
  } catch (error) {
    if (stop.signal.aborted) return;
    console.error(error);
    captions.blocked.add(station.url);
    syncCaptions();
  }
}
// 電台開始播放後接上聲音；喇叭的聲音、音量和靜音都不受影響
async function openTap() {
  closeTap();
  const { url } = currentStation();
  try {
    captions.context ??= new AudioContext({ sampleRate: 16000 });
    const { context } = captions;
    await context.resume();
    if (!captions.tap) {
      await context.audioWorklet.addModule("captions/tap.js");
      captions.tap = new AudioWorkletNode(context, "tap", { numberOfOutputs: 1 });
      captions.tap.connect(context.destination); // 沒有輸出聲音，接上才會運作
      captions.tap.port.onmessage = ({ data }) => hear(data);
    }
    if (!captions.on || status !== "playing" || currentStation().url !== url) return;
    closeTap();
    captions.source = context.createMediaStreamSource(audio.captureStream());
    captions.source.connect(captions.tap);
    captionNote(captions.lines.length || captions.partial.text ? "" : "聆聽中…");
  } catch (error) {
    console.error(error);
    captionNote("這一台的聲音無法產生字幕。");
  }
}

// 由 app.js 在播放狀態或電台改變時呼叫
let captionUrl = "";
function syncCaptions() {
  const s = currentStation();
  $("openCaptions").hidden = !canCaption(s);
  $("openCaptions").setAttribute("aria-pressed", captions.on);
  if (!captions.on) return;
  if (!canCaption(s)) return closeCaptions();
  if (s.url !== captionUrl) {
    captionUrl = s.url;
    clearCaptions();
    captions.worker?.postMessage("reset");
    prepareTranslation(); // 換到另一種語言的電台
  }
  if (!captions.ready) return;
  if (captions.blocked.has(s.url)) {
    closeTap();
    captionNote("這一台不開放網頁讀取聲音，無法產生字幕。");
  } else if (captions.feeds && status === "playing") {
    if (!captions.source) openFeed();
  } else if (status === "playing" && !hls && !audio.crossOrigin) {
    // 要重新連線，瀏覽器才准網頁讀取這一台的聲音
    captionNote("電台連線中…");
    clearTimeout(captions.again);
    captions.again = setTimeout(() => captions.on && status === "playing" && !hls && !audio.crossOrigin && connect());
  } else if (status === "playing") {
    if (!captions.source) openTap();
  } else {
    closeTap();
    captionNote(status === "loading" ? "電台連線中…" : "播放電台後就會出現字幕。");
  }
}

function loadCaptions() {
  captionNote("準備中…");
  captions.waiting = 0;
  captions.worker = new Worker(`captions/worker.js${CAPTION_VERSION}`);
  const fail = (message) => {
    console.error("captions", message);
    captions.worker?.terminate();
    captions.worker = null;
    captions.ready = false;
    captionNote("字幕載入失敗，可能是網路中斷或裝置記憶體不足。", true);
    $("captionStart").textContent = "再試一次";
  };
  captions.worker.onerror = (event) => fail(event.message);
  captions.worker.onmessage = ({ data }) => {
    if (data.type === "heard") captions.waiting--;
    else if (data.type === "progress") captionNote(`下載字幕模型 ${data.percent}%（${CAPTION_MODEL.size}，只需要一次）`);
    else if (data.type === "starting") captionNote("啟動辨識中…");
    else if (data.type === "error") fail(data.message);
    else if (data.type === "ready") {
      captions.ready = true;
      syncCaptions();
      if (captions.on) prepareTranslation();
    } else if (data.type === "text" && captions.on && captions.source) {
      captionNote("");
      const line = { text: cleanCaption(data.text), translated: captions.partial.translated };
      captions.partial = data.final ? { text: "", translated: "" } : line;
      if (data.final && line.text) {
        captions.lines = [...captions.lines, line].slice(-20);
        translateLine(line);
      } else {
        translatePartial();
      }
      renderCaptions();
    }
  };
  captions.worker.postMessage(CAPTION_MODEL.name);
}

async function openCaptions() {
  captions.on = true;
  captionUrl = currentStation().url;
  $("captionPanel").hidden = false;
  clearCaptions();
  prepareTranslation();
  captions.worker?.postMessage("reset"); // 不接續上次關掉時還沒講完的句子
  syncCaptions();
  if (!window.WebAssembly || !(captions.feeds ? window.OfflineAudioContext : window.AudioWorkletNode)) {
    captionNote("這個瀏覽器太舊，不支援字幕。");
  } else if (!captions.worker) {
    const saved = await caches.has(CAPTION_MODEL.cache).catch(() => false);
    if (!captions.on || captions.worker) return;
    if (saved) loadCaptions();
    else {
      $("captionStart").textContent = "開始下載";
      captionNote(`第一次使用要下載${CAPTION_MODEL.size} 的語音辨識模型，建議用 Wi-Fi。聲音只在這台裝置上辨識。`, true);
    }
  }
}
function closeCaptions() {
  captions.on = false;
  closeTap();
  stopLocal();
  $("captionPanel").hidden = true;
  $("openCaptions").setAttribute("aria-pressed", "false");
}
$("openCaptions").onclick = () => (captions.on ? closeCaptions() : openCaptions());
$("captionTranslate").onclick = () => {
  if (local.ask) {
    state.translate = true;
    save();
    prepareLocal(local.ask, true);
    return;
  }
  // 正在等使用者點按才能下載時，這一下是開始下載，不是關掉
  if (!state.translate || local.needed || translators.zh || translators.en) state.translate = !state.translate;
  save();
  prepareTranslation();
  renderCaptions();
};
$("captionClose").onclick = closeCaptions;
$("captionStart").onclick = loadCaptions;
syncCaptions();
