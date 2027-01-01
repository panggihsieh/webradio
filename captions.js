/* 新聞電台的即時字幕：按「字幕」才載入辨識程式和模型 */
const captions = {
  on: false,
  ready: false,
  worker: null,
  context: null,
  source: null,
  tap: null,
  lines: [], // 已經講完的句子
  partial: "", // 還在講的這一句
  waiting: 0, // 送出去還沒辨識完的段數，每段 0.2 秒
  blocked: new Set(), // 不讓網頁讀取聲音的電台
};
// 模型只懂中文和英文；Newstalk 不開放網頁讀取聲音
const CAPTION_SKIP = ["NHK World Radio Japan", "franceinfo", "rbb24 Inforadio", "Newstalk"];
const ENGLISH_LANDS = ["GB", "US", "AU", "NZ", "IE", "CA"];
function canCaption(s) {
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
    ...captions.lines.map((text) => el("p", { textContent: text })),
    ...(captions.partial ? [el("p", { className: "partial", textContent: captions.partial })] : []),
  );
  $("captionText").scrollTop = $("captionText").scrollHeight;
}
function clearCaptions() {
  captions.lines = [];
  captions.partial = "";
  renderCaptions();
}

function closeTap() {
  captions.source?.disconnect();
  captions.source = null;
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
      captions.tap.port.onmessage = ({ data }) => {
        if (!captions.on || !captions.ready || !captions.source) return;
        if (captions.waiting > 50) return; // 裝置跟不上，略過一段，字幕才不會越拖越久
        captions.waiting++;
        captions.worker.postMessage(data, [data.buffer]);
      };
    }
    if (!captions.on || status !== "playing" || currentStation().url !== url) return;
    closeTap();
    captions.source = context.createMediaStreamSource(audio.captureStream());
    captions.source.connect(captions.tap);
    captionNote(captions.lines.length || captions.partial ? "" : "聆聽中…");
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
  }
  if (!captions.ready) return;
  if (captions.blocked.has(s.url)) {
    closeTap();
    captionNote("這一台不開放網頁讀取聲音，無法產生字幕。");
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
  captions.worker = new Worker("captions/worker.js");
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
    else if (data.type === "progress") captionNote(`下載字幕模型 ${data.percent}%（約 200 MB，只需要一次）`);
    else if (data.type === "starting") captionNote("啟動辨識中…");
    else if (data.type === "error") fail(data.message);
    else if (data.type === "ready") {
      captions.ready = true;
      syncCaptions();
    } else if (data.type === "text" && captions.on && captions.source) {
      captionNote("");
      captions.partial = data.final ? "" : data.text;
      if (data.final && data.text) captions.lines = [...captions.lines, data.text].slice(-20);
      renderCaptions();
    }
  };
  captions.worker.postMessage("load");
}

async function openCaptions() {
  captions.on = true;
  captionUrl = currentStation().url;
  $("captionPanel").hidden = false;
  clearCaptions();
  captions.worker?.postMessage("reset"); // 不接續上次關掉時還沒講完的句子
  syncCaptions();
  if (!audio.captureStream || !window.AudioWorkletNode) {
    captionNote("這個瀏覽器不支援字幕，請用電腦版的 Chrome 或 Edge。");
  } else if (!captions.worker) {
    const saved = await caches.has("captions-model-2023-02-20").catch(() => false);
    if (!captions.on || captions.worker) return;
    if (saved) loadCaptions();
    else {
      $("captionStart").textContent = "開始下載";
      captionNote("第一次使用要下載約 200 MB 的語音辨識模型，建議用 Wi-Fi 和電腦。聲音只在這台裝置上辨識。", true);
    }
  }
}
function closeCaptions() {
  captions.on = false;
  closeTap();
  $("captionPanel").hidden = true;
  $("openCaptions").setAttribute("aria-pressed", "false");
}
$("openCaptions").onclick = () => (captions.on ? closeCaptions() : openCaptions());
$("captionClose").onclick = closeCaptions;
$("captionStart").onclick = loadCaptions;
syncCaptions();
