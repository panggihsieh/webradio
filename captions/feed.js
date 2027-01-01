/* iPhone 等不能擷取播放中聲音的瀏覽器：另外下載一份電台聲音，解碼成 16 kHz 單聲道，照播放速度送去辨識 */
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

// 讀 at 位置的音框標頭，傳回 { size, seconds }；不是音框就傳回 null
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
  return { size: Math.floor((samples / 8) * ((kbps * 1000) / rate)) + ((b[at + 2] >> 1) & 1), seconds: samples / rate };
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
  const context = new OfflineAudioContext(1, 1, RATE);
  const isHls = station.hls || /\.m3u8($|\?)/i.test(station.url);
  let rest = new Uint8Array(0);
  let lead = [];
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

  let left = new Float32Array(0);
  const decode = async () => {
    const wanted = Math.round(seconds * RATE);
    const data = join([...lead, ...frames]);
    lead = [...lead, ...frames].slice(-LEAD);
    frames = [];
    seconds = 0;
    const buffer = await context.decodeAudioData(data.buffer).catch(() => null);
    if (!buffer) return;
    const length = Math.min(wanted, buffer.length);
    const mono = new Float32Array(left.length + length);
    mono.set(left);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const channel = buffer.getChannelData(c).subarray(buffer.length - length);
      for (let i = 0; i < length; i++) mono[left.length + i] += channel[i] / buffer.numberOfChannels;
    }
    let at = 0;
    for (; at + STEP <= mono.length; at += STEP) {
      queue.push(mono.slice(at, at + STEP));
      queued += STEP;
    }
    left = mono.slice(at);
    if (queued > MAX_QUEUE) {
      queue = queue.slice(-25);
      queued = queue.length * STEP;
    }
  };

  try {
    for await (const bytes of (isHls ? hlsBytes : streamBytes)(station.url, signal)) {
      const all = join([rest, bytes]);
      let at = 0;
      while (at + 8 < all.length) {
        const frame = frameAt(all, at);
        // 下一個音框也要對得上，才不會把聲音內容誤認成標頭
        if (frame && at + frame.size + 8 >= all.length) break;
        if (!frame || !frameAt(all, at + frame.size)) {
          at++;
          continue;
        }
        frames.push(all.slice(at, at + frame.size));
        seconds += frame.seconds;
        at += frame.size;
        if (seconds >= CHUNK) await decode();
      }
      rest = all.slice(at);
      if (signal.aborted) return;
    }
  } finally {
    clearInterval(play);
  }
}

export async function feed(station, signal, send) {
  let failures = 0;
  while (!signal.aborted) {
    let problem = new Error("ended");
    await readOnce(station, signal, (piece) => {
      failures = 0;
      if (!signal.aborted) send(piece);
    }).catch((error) => (problem = error));
    if (signal.aborted) return;
    if (++failures > 2) throw problem;
    await pause(1500 * failures);
  }
}
