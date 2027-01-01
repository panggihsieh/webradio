/* 沒有內建翻譯的瀏覽器（iPhone 等）：在背景執行 Firefox 的離線翻譯模型，文字只在這台裝置上處理。一個 worker 只載入一個方向 */
// Mozilla 官方模型的備份，內容和官方的雜湊值相同；固定在這個版本
const MODEL = "https://huggingface.co/mukowaty/firefox-translations/resolve/e43e74a227e023469fb1d1c0e560dd69c0408410/";
// [檔名, 壓縮後大小, 解開後大小]，依序是模型、詞表捷徑、原文字彙、譯文字彙
const MODELS = {
  zh: {
    cache: "captions-translate-zh-20260522",
    files: [
      ["zh_hant-en/model.zh_hanten.intgemm.alphas.bin.gz", 33653648, 43849787],
      ["zh_hant-en/lex.50.50.zh_hanten.s2t.bin.gz", 3268812, 6385944],
      ["zh_hant-en/srcvocab.zh_hanten.spm.gz", 423691, 769669],
      ["zh_hant-en/trgvocab.zh_hanten.spm.gz", 408143, 812572],
    ],
  },
  en: {
    cache: "captions-translate-en-20260522",
    files: [
      ["en-zh_hant/model.enzh_hant.intgemm.alphas.bin.gz", 33291007, 43849787],
      ["en-zh_hant/lex.50.50.enzh_hant.s2t.bin.gz", 2290215, 4057188],
      ["en-zh_hant/srcvocab.enzh_hant.spm.gz", 404976, 803694],
      ["en-zh_hant/trgvocab.enzh_hant.spm.gz", 416659, 751671],
    ],
  },
};
// 一次只翻一句，暫存空間不必像整頁翻譯那麼大
const CONFIG = `beam-size: 1
normalize: 1.0
word-penalty: 0
max-length-break: 128
mini-batch-words: 256
workspace: 16
max-length-factor: 2.0
skip-cost: true
cpu-threads: 0
quiet: true
quiet-translation: true
gemm-precision: int8shiftAlphaAll
alignment: soft
`;

let Module = null;
let service = null;
let model = null;

async function download(files, cache) {
  const total = files.reduce((sum, [, size]) => sum + size, 0);
  let done = 0;
  let shown = -1;
  return Promise.all(files.map(async ([name, , size]) => {
    const saved = await cache?.match(MODEL + name);
    const response = saved || (await fetch(MODEL + name));
    if (!response.ok) throw new Error(`${name} ${response.status}`);
    const count = new TransformStream({
      transform(chunk, controller) {
        done += chunk.length;
        const percent = Math.floor((done / total) * 100);
        if (percent !== shown) postMessage({ type: "progress", percent: (shown = percent) });
        controller.enqueue(chunk);
      },
    });
    const reader = (saved ? response.body : response.body.pipeThrough(count).pipeThrough(new DecompressionStream("gzip"))).getReader();
    const data = new Uint8Array(size);
    let at = 0;
    for (;;) {
      const { done: ended, value } = await reader.read();
      if (ended) break;
      if (at + value.length > size) throw new Error(`${name} size`);
      data.set(value, at);
      at += value.length;
    }
    if (at !== size) throw new Error(`${name} size`);
    if (!saved) await cache?.put(MODEL + name, new Response(data)).catch(() => {});
    return data;
  }));
}

async function startEngine() {
  const response = await fetch("bergamot-translator.wasm");
  if (!response.ok) throw new Error(`engine ${response.status}`);
  const wasmBinary = await response.arrayBuffer();
  importScripts("bergamot-translator.js");
  await new Promise((resolve, reject) => {
    const engine = loadBergamot({
      wasmBinary,
      print() {},
      printErr() {},
      onAbort: reject,
      // 等 engine 有值之後再繼續
      onRuntimeInitialized: () => setTimeout(() => resolve((Module = engine))),
    });
  });
}

async function load(from) {
  const { cache: name, files } = MODELS[from];
  const cache = await caches.open(name).catch(() => null);
  const data = await download(files, cache);
  postMessage({ type: "starting" });
  await startEngine();
  const memory = (bytes, alignment) => {
    const block = new Module.AlignedMemory(bytes.length, alignment);
    block.getByteArrayView().set(bytes);
    return block;
  };
  const vocabs = new Module.AlignedMemoryList();
  vocabs.push_back(memory(data[2], 64));
  vocabs.push_back(memory(data[3], 64));
  const shortlist = memory(data[1], 64);
  const weights = memory(data[0], 256);
  data.length = 0; // 已經複製進翻譯程式，原始檔案可以釋放
  service = new Module.BlockingService({ cacheSize: 0 });
  model = new Module.TranslationModel(from, from === "zh" ? "en" : "zh", CONFIG, weights, shortlist, vocabs, null);
  translate("測試"); // 先翻一句，記憶體才會一次到位
  postMessage({ type: "ready" });
}

function translate(text) {
  const input = new Module.VectorString();
  const options = new Module.VectorResponseOptions();
  input.push_back(text);
  options.push_back({ alignment: false, html: false, qualityScores: false });
  const responses = service.translate(model, input, options);
  const translated = responses.get(0).getTranslatedText();
  for (const used of [input, options, responses]) used.delete();
  // 模型的中文用半形標點
  return translated.replace(/([\u4e00-\u9fff]),\s*/g, "$1，").replace(/([\u4e00-\u9fff])([?!;:])\s*/g, (_, word, mark) => word + { "?": "？", "!": "！", ";": "；", ":": "：" }[mark]);
}

onmessage = ({ data }) => {
  if (data.load) load(data.load).catch((error) => postMessage({ type: "error", message: String(error?.message || error) }));
  else {
    let text = "";
    try {
      text = translate(data.text);
    } catch (error) {
      console.warn("翻譯失敗", error);
    }
    postMessage({ type: "text", id: data.id, text });
  }
};
