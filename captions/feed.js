/* iPhone 等不能擷取播放中聲音的瀏覽器：另外下載一份聲音，解碼成 16 kHz 單聲道，照播放速度送去辨識。電台是一直讀下去；Podcast 是檔案，從正在聽的位置讀 */
const RATE = 16000;
const STEP = 3200; // 每次送出 0.2 秒
const CHUNK = 1; // 每累積幾秒解碼一次
const LEAD = 12; // 解碼時多帶前面幾個音框，接縫才不會斷
const MAX_QUEUE = 60 * RATE;
const MP3_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const MP3_KBPS = {
  3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

// 讀 at 位置的音框標頭，傳回 { size, seconds }，MP3 另有 rate（每秒幾個位元組）；不是音框就傳回 null
function frameAt(b, at) {
  if (b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return null;
  const layer = (b[at + 1] >> 1) & 3;
  if (layer === 0) {
    const rate = (b[at + 1] & 0xf0) === 0xf0 && AAC_RATES[(b[at + 2] >> 2) & 15];
    const size = ((b[at + 3] & 3) << 11) | (b[at + 4] << 3) | (b[at + 5] >> 5);
    return rate && size > 7 ? { size, seconds: 1024 / rate } : null;
  }
  const version = (b[at + 1] >> 3) & 3;
  const rate = MP3_RATES[version]?.[(b[at + 2] >> 2) & 3];
  const kbps = MP3_KBPS[version === 3 ? 3 : 2][b[at + 2] >> 4];
  if (layer !== 1 || !rate || !kbps) return null;
  const samples = version === 3 ? 1152 : 576;
  return { size: Math.floor((samples / 8) * ((kbps * 1000) / rate)) + ((b[at + 2] >> 1) & 1), seconds: samples / rate, rate: kbps * 125 };
}

function join(parts) {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

// 切出完整的音框：{ frames, seconds, first 第一個音框的位置, rest 剩下不完整的部分 }
function framesOf(all) {
  const frames = [];
  let seconds = 0;
  let first = -1;
  let at = 0;
  while (at + 8 < all.length) {
    const frame = frameAt(all, at);
    // 下一個音框也要對得上，才不會把聲音內容誤認成標頭
    if (frame && at + frame.size + 8 >= all.length) break;
    if (!frame || !frameAt(all, at + frame.size)) {
      at++;
      continue;
    }
    if (first < 0) first = at;
    frames.push(all.slice(at, at + frame.size));
    seconds += frame.seconds;
    at += frame.size;
  }
  return { frames, seconds, first, rest: all.slice(at) };
}
// 傳回解碼用的函式：給音框和總秒數，得到每段 0.2 秒的聲音；不滿一段的留到下次
function decoder() {
  const context = new OfflineAudioContext(1, 1, RATE);
  let lead = [];
  let left = new Float32Array(0);
  return async (frames, seconds) => {
    const wanted = Math.round(seconds * RATE);
    const data = join([...lead, ...frames]);
    lead = [...lead, ...frames].slice(-LEAD);
    const buffer = await context.decodeAudioData(data.buffer).catch(() => null);
    if (!buffer) return [];
    const length = Math.min(wanted, buffer.length);
    const mono = new Float32Array(left.length + length);
    mono.set(left);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const channel = buffer.getChannelData(c).subarray(buffer.length - length);
      for (let i = 0; i < length; i++) mono[left.length + i] += channel[i] / buffer.numberOfChannels;
    }
    const pieces = [];
    let at = 0;
    for (; at + STEP <= mono.length; at += STEP) pieces.push(mono.slice(at, at + STEP));
    left = mono.slice(at);
    return pieces;
  };
}

// 從 HLS 的 .ts 片段取出聲音；本來就是 .aac 的片段原樣傳回
function audioOf(b) {
  if (b[0] !== 0x47 || b[188] !== 0x47) return b;
  const parts = [];
  let audioPid = -1;
  for (let at = 0; at + 188 <= b.length; at += 188) {
    const pid = ((b[at + 1] & 31) << 8) | b[at + 2];
    const control = (b[at + 3] >> 4) & 3;
    let from = at + 4 + (control & 2 ? b[at + 4] + 1 : 0);
    if (!(control & 1) || from >= at + 188) continue;
    if (b[at + 1] & 0x40) {
      const isPes = b[from] === 0 && b[from + 1] === 0 && b[from + 2] === 1;
      if (isPes && (b[from + 3] & 0xe0) === 0xc0) {
        audioPid = pid;
        from += 9 + b[from + 8];
      } else if (pid === audioPid) continue;
    }
    if (pid === audioPid) parts.push(b.subarray(from, at + 188));
  }
  return join(parts);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function open(url, signal, headers) {
  const response = await fetch(url, { signal, cache: "no-store", headers });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function* streamBytes(url, signal) {
  // StreamTheWorld 的電台沒有這個標頭，只給 32 KB 就斷線；較舊的瀏覽器可能不准加，就照一般方式連
  const range = url.includes("streamtheworld.com") && (await open(url, signal, { Range: "bytes=0-" }).catch(() => null));
  const reader = (range || (await open(url, signal))).body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value;
  }
}
async function* hlsBytes(url, signal) {
  const linesOf = (text) => text.split(/\r?\n/).map((line) => line.trim());
  let response = await open(url, signal);
  let text = await response.text();
  if (text.includes("#EXT-X-STREAM-INF")) {
    const lines = linesOf(text);
    url = new URL(lines.slice(lines.findIndex((line) => line.startsWith("#EXT-X-STREAM-INF"))).find((line) => line && !line.startsWith("#")), response.url).href;
    text = "";
  }
  let next = -1;
  while (!signal.aborted) {
    if (!text) text = await (response = await open(url, signal)).text();
    const lines = linesOf(text);
    const first = Number(text.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/)?.[1] || 0);
    const wait = Number(text.match(/#EXT-X-TARGETDURATION:(\d+)/)?.[1] || 6);
    const segments = lines.filter((line) => line && !line.startsWith("#"));
    // 和播放器一樣從倒數第三段開始；清單重新編號時也從那裡接
    if (next < first || next > first + segments.length) next = first + Math.max(0, segments.length - 3);
    for (; next < first + segments.length; next++) {
      const segment = await open(new URL(segments[next - first], response.url), signal);
      yield audioOf(new Uint8Array(await segment.arrayBuffer()));
    }
    text = "";
    await pause(wait * 500);
  }
}

// 一直讀到連線結束；send 收到 Float32Array（0.2 秒）
async function readOnce(station, signal, send) {
  const decode = decoder();
  const isHls = station.hls || /\.m3u8($|\?)/i.test(station.url);
  let rest = new Uint8Array(0);
  let frames = [];
  let seconds = 0;
  let queue = [];
  let queued = 0;
  let clock = 0;

  const play = setInterval(() => {
    const now = performance.now();
    if (!queued) return void (clock = 0);
    clock ||= now - 200;
    if (now - clock > 2000) clock = now - 200; // 網頁剛才在背景暫停過
    while (queued && now - clock >= 200) {
      clock += 200;
      const piece = queue.shift();
      queued -= piece.length;
      send(piece);
    }
  }, 100);

  try {
    for await (const bytes of (isHls ? hlsBytes : streamBytes)(station.url, signal)) {
      const found = framesOf(join([rest, bytes]));
      rest = found.rest;
      frames.push(...found.frames);
      seconds += found.seconds;
      if (seconds >= CHUNK) {
        const pieces = await decode(frames, seconds);
        frames = [];
        seconds = 0;
        queue.push(...pieces);
        if (queue.length * STEP > MAX_QUEUE) queue = queue.slice(-25);
        queued = queue.length * STEP;
      }
      if (signal.aborted) return;
    }
  } finally {
    clearInterval(play);
  }
}

/* Podcast：先讀檔頭算出每秒幾個位元組，再從正在聽的位置一段一段讀，跟著播放進度送出去 */
const PART = 20; // 每次讀幾秒
const AHEAD = 0.6; // 辨識要時間，所以早一點送，字幕才跟得上聲音
async function readEpisode(url, signal, send, now) {
  let source = url; // 轉址之後的網址，後面幾段直接用它
  const part = async (from, length) => {
    const headers = { Range: `bytes=${from}-${from + length - 1}` };
    const response = await open(source, signal, headers).catch((error) => {
      if (signal.aborted || source === url) throw error;
      source = url; // 轉址後的網址可能過期了
      return open(url, signal, headers);
    });
    source = response.url;
    if (response.status !== 206) {
      response.body?.cancel();
      throw new Error("no range");
    }
    return new Uint8Array(await response.arrayBuffer());
  };

  // 檔頭：跳過 ID3（封面圖可能很大），找到第一個音框
  let head = await part(0, 65536);
  let start = 0;
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
    start = 10 + ((head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9]);
    head = start + 8192 < head.length ? head.subarray(start) : await part(start, 8192);
  }
  const { frames, first } = framesOf(head);
  const sound = frames[1] && frameAt(join([frames[1], new Uint8Array(4)]), 0); // 第一個可能是資訊，不是聲音
  if (!sound?.rate) throw new Error("not mp3");
  start += first;
  let { rate } = sound;
  const info = new DataView(frames[0].buffer);
  for (let at = 4; at < 60 && at + 16 <= info.byteLength; at++) {
    if (info.getUint32(at) !== 0x58696e67 || (info.getUint32(at + 4) & 3) !== 3) continue; // "Xing"：位元率會變動，改用平均值
    rate = info.getUint32(at + 12) / (info.getUint32(at + 8) * sound.seconds);
  }

  let decode;
  let rest;
  let at; // 下一段從檔案的哪裡讀
  let time; // 已經解碼到第幾秒
  let queue; // [{ time, piece }]
  let ended;
  let turn = 0; // 跳到別的位置就加一，還在路上的舊資料因此作廢
  let loading = false;
  let problem = null;
  const jump = (to) => {
    turn++;
    decode = decoder();
    rest = new Uint8Array(0);
    at = start + Math.floor(Math.max(0, to) * rate);
    time = -1;
    queue = [];
    ended = loading = false;
  };
  const load = async () => {
    const mine = turn;
    loading = true;
    const length = Math.ceil((time < 0 ? 5 : PART) * rate); // 剛開始先讀短一點，字幕才會早點出現
    const bytes = await part(at, length);
    if (mine !== turn) return;
    const found = framesOf(join([rest, bytes]));
    if (time < 0) time = (at + found.first - start) / rate;
    const pieces = await decode(found.frames, found.seconds);
    if (mine !== turn) return;
    rest = found.rest;
    at += bytes.length;
    ended = bytes.length < length;
    const from = time + found.seconds - pieces.length * 0.2;
    queue.push(...pieces.map((piece, i) => ({ time: from + i * 0.2, piece })));
    time += found.seconds;
    loading = false;
  };

  let heard = now();
  let clock = performance.now();
  jump(heard);
  while (!signal.aborted) {
    if (problem) throw problem;
    const position = now();
    const passed = (performance.now() - clock) / 1000;
    const moved = position - heard;
    heard = position;
    clock = performance.now();
    if (moved < -0.5 || moved > passed + 1.5 || (time >= 0 && !ended && position > time + 5)) jump(position);
    while (queue.length && queue[0].time < position - 3) queue.shift(); // 網頁剛才在背景暫停過，或網路太慢：略過已經聽完的
    while (queue.length && queue[0].time <= position + AHEAD) send(queue.shift().piece);
    if (!loading && !ended && (time < 0 || time < position + PART / 2)) {
      const mine = turn;
      load().catch((error) => mine === turn && (problem = error));
    }
    await pause(100);
  }
}

export async function feed(station, signal, send, now) {
  let failures = 0;
  while (!signal.aborted) {
    let problem = new Error("ended");
    const give = (piece) => {
      failures = 0;
      if (!signal.aborted) send(piece);
    };
    await (station.episode ? readEpisode(station.url, signal, give, now) : readOnce(station, signal, give)).catch((error) => (problem = error));
    if (signal.aborted) return;
    if (++failures > 2) throw problem;
    await pause(1500 * failures);
  }
}
