/* 在背景執行 sherpa-onnx 語音辨識（中英雙語），聲音只在這台裝置上處理 */
// 固定在這個版本，模型內容才不會突然改變。檔案是 [檔名, 大小, 在資料包裡的位置]；decoder 用未壓縮版，壓縮版會讓中文一直重複字
const MODELS = {
  large: {
    base: "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/resolve/98590b7ed6443e77b714204da2757d75e1a642f4/",
    cache: "captions-model-2023-02-20",
    size: 199059238,
    files: [
      ["decoder-epoch-99-avg-1.onnx", 13876452, 3033],
      ["encoder-epoch-99-avg-1.int8.onnx", 181895032, 13879485],
      ["joiner-epoch-99-avg-1.int8.onnx", 3228404, 195774517],
      ["tokens.txt", 56317, 199002921],
    ],
  },
  // 手機用的小模型
  small: {
    base: "https://huggingface.co/csukuangfj/k2fsa-zipformer-bilingual-zh-en-t/resolve/e2382758de9a0219b4efe682b95af30b399db3b8/",
    cache: "captions-model-small-2023-02-16",
    size: 60142883,
    files: [
      ["exp/96/decoder-epoch-99-avg-1.onnx", 13877276, 0],
      ["exp/96/encoder-epoch-99-avg-1.int8.onnx", 42980805, 13877276],
      ["exp/96/joiner-epoch-99-avg-1.int8.onnx", 3228485, 56858081],
      ["data/lang_char_bpe/tokens.txt", 56317, 60086566],
    ],
  },
};
let model = MODELS.large;
const OPENCC = "https://cdn.jsdelivr.net/npm/opencc-js@1.4.2/dist/esm/cn2t.js";

let recognizer = null;
let stream = null;
let toTraditional = (text) => text;

async function download() {
  const data = new Uint8Array(model.size);
  let done = 0;
  let shown = -1;
  await Promise.all(model.files.map(async ([name, size, start]) => {
    const response = await fetch(model.base + name);
    if (!response.ok) throw new Error(`${name} ${response.status}`);
    const reader = response.body.getReader();
    let at = 0;
    for (;;) {
      const { done: ended, value } = await reader.read();
      if (ended) break;
      if (at + value.length > size) throw new Error(`${name} size`);
      data.set(value, start + at);
      at += value.length;
      done += value.length;
      const percent = Math.floor((done / model.size) * 100);
      if (percent !== shown) postMessage({ type: "progress", percent: (shown = percent) });
    }
    if (at !== size) throw new Error(`${name} size`);
  }));
  return data.buffer;
}

async function load() {
  // 存進瀏覽器，下次不必再下載；存不進去也照常使用
  const cache = await caches.open(model.cache).catch(() => null);
  const saved = await cache?.match("model");
  let data = saved && (await saved.arrayBuffer());
  if (data?.byteLength !== model.size) {
    data = await download();
    await cache?.put("model", new Response(data)).catch(() => {});
  }
  postMessage({ type: "starting" });
  const traditional = import(OPENCC)
    .then(({ Converter }) => (toTraditional = Converter({ from: "cn", to: "tw" })))
    .catch((error) => console.warn("簡轉繁載入失敗，字幕會是簡體字", error));
  await new Promise((resolve, reject) => {
    self.Module = {
      getPreloadedPackage: () => data,
      packageFiles: [
        ...["/decoder.onnx", "/encoder.onnx", "/joiner.onnx", "/tokens.txt"].map((filename, i) => ({ filename, start: model.files[i][2], end: model.files[i][2] + model.files[i][1] })),
        ...["/.gitignore", "/README.md"].map((filename) => ({ filename, start: 0, end: 0 })),
      ],
      onRuntimeInitialized: resolve,
      onAbort: reject,
      print() {},
      printErr() {},
    };
    importScripts("sherpa-onnx-asr.js", "sherpa-onnx-wasm-main-asr.js");
  });
  recognizer = createOnlineRecognizer(Module, {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: "./encoder.onnx", decoder: "./decoder.onnx", joiner: "./joiner.onnx" },
      tokens: "./tokens.txt",
      numThreads: 1,
      provider: "cpu",
      modelType: "zipformer",
      debug: 0,
    },
    decodingMethod: "greedy_search",
    enableEndpoint: 1,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: 0.8,
    rule3MinUtteranceLength: 12,
  });
  if (!recognizer.handle) throw new Error("recognizer");
  // 模型已經讀進辨識器，原始檔案可以釋放
  Module.getPreloadedPackage = data = null;
  for (const name of ["encoder", "decoder", "joiner"]) Module.FS_unlink(`/${name}.onnx`);
  await traditional;
  stream = recognizer.createStream();
  postMessage({ type: "ready" });
}

// 模型的英文全是大寫；整句英文改成一般寫法，中文裡夾的 AI、NBA 維持大寫
function tidy(text) {
  text = text.trim();
  if (/[\u4e00-\u9fff]/.test(text)) return toTraditional(text).replace(/([\u4e00-\u9fff])(?=[A-Za-z0-9])/g, "$1 ").replace(/([A-Za-z0-9])(?=[\u4e00-\u9fff])/g, "$1 ");
  text = text.toLowerCase().replace(/\bi\b/g, "I");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

let last = "";
onmessage = ({ data }) => {
  if (MODELS[data]) {
    model = MODELS[data];
    load().catch((error) => postMessage({ type: "error", message: String(error?.message || error) }));
    return;
  }
  if (!stream) return;
  if (data === "reset") {
    stream.free();
    stream = recognizer.createStream();
    last = "";
    return;
  }
  stream.acceptWaveform(16000, data);
  while (recognizer.isReady(stream)) recognizer.decode(stream);
  const final = recognizer.isEndpoint(stream);
  const raw = recognizer.getResult(stream).text;
  if (raw !== last || (final && raw)) postMessage({ type: "text", text: tidy(raw), final });
  last = final ? "" : raw;
  if (final) recognizer.reset(stream);
  postMessage({ type: "heard" });
};
