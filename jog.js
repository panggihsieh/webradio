/* 超慢跑：固定每分鐘 180 步。點首頁的慢跑圖示才載入 */

const JOG_TIMES = [20, 30, 40, 60];
const JOG_CYCLE = 2 / 3; // 左右各一步的秒數，180 步／分
const JOG_MINUTE = 60000;
const run = { done: 0, since: 0, counted: 0 }; // 已經跑了幾毫秒；since 是這一段的開始時刻，0 表示暫停；counted 是已經算進今天的
let beat = null; // { ctx, gain, source, from }；iPhone 是 { tone, volume, url }
// iPhone 不讓網頁調低電台，鎖定螢幕後也會停掉 Web Audio；所以節拍改成和電台一樣用 <audio> 播放，而且不自動降低
const IPHONE = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/* ---------- 節拍：把六步的聲音做成剛好兩秒，由瀏覽器無縫重複，不靠計時器，才不會忽快忽慢 ---------- */
function beatWave(rate) {
  const data = new Float32Array(rate * 2);
  for (let step = 0; step < 6; step++) {
    const from = Math.round((step * rate) / 3);
    const pitch = step % 2 ? 760 : 1020; // 左右腳一高一低
    for (let i = 0; i < rate * 0.09; i++) {
      const t = i / rate;
      const wave = Math.sin(2 * Math.PI * pitch * t) + 0.35 * Math.sin(2 * Math.PI * pitch * 2.7 * t) * Math.exp(-t * 120);
      data[from + i] = 0.7 * wave * Math.exp(-t * 55) * Math.min(1, t * 1500);
    }
  }
  return data;
}
function beatSound(ctx) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  buffer.copyToChannel(beatWave(ctx.sampleRate), 0);
  return buffer;
}
// 給 iPhone 的節拍檔：5 分鐘的 WAV，音量直接做在裡面（<audio> 的音量在 iPhone 不能調）。波形壓飽滿一點，才不會被音樂蓋過
const TONE_RATE = 16000;
const TONE_LOOPS = 150; // 每一段 2 秒
function toneFile(volume) {
  const pcm = Int16Array.from(beatWave(TONE_RATE), (v) => 32000 * volume * Math.tanh(3 * v));
  const size = pcm.byteLength * TONE_LOOPS;
  const head = new DataView(new ArrayBuffer(44));
  const text = (at, word) => [...word].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  head.setUint32(4, 36 + size, true);
  text(8, "WAVEfmt ");
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, 1, true);
  head.setUint32(24, TONE_RATE, true);
  head.setUint32(28, TONE_RATE * 2, true);
  head.setUint16(32, 2, true);
  head.setUint16(34, 16, true);
  text(36, "data");
  head.setUint32(40, size, true);
  return URL.createObjectURL(new Blob([head, ...Array(TONE_LOOPS).fill(pcm)], { type: "audio/wav" }));
}
let toneTimer = 0;
function playTone() {
  clearTimeout(toneTimer);
  if (!beat) {
    const tone = new Audio();
    tone.loop = true;
    tone.addEventListener("timeupdate", () => jogging && jogLeft() <= 0 && checkJog()); // 鎖定螢幕時計時器較慢，另外檢查
    beat = { tone };
  }
  if (beat.volume !== state.jogVolume) {
    const old = beat.url;
    beat.volume = state.jogVolume;
    beat.tone.src = beat.url = toneFile(beat.volume / 100);
    if (old) URL.revokeObjectURL(old);
  }
  beat.tone.play().catch(() => {}); // 播不出來時 checkJog 每秒再試
}
const radioHeard = () => status === "playing" && !state.muted && state.volume > 0;
// 只調節拍自己的音量，不動電台；電台有聲音時自動降到平常音量的 jogRatio %。慢慢變化，聽起來才不突兀
function levelBeat() {
  const lowered = radioHeard() && !IPHONE;
  const volume = Math.round(lowered ? (state.jogVolume * state.jogRatio) / 100 : state.jogVolume);
  const level = ringing && !silentRing ? 0 : (volume / 100) ** 2; // 鬧鐘響時先讓它安靜
  if (beat?.tone) {
    beat.tone.muted = !level;
    clearTimeout(toneTimer);
    if (jogging && beat.volume !== state.jogVolume) toneTimer = setTimeout(playTone, 250); // 拖完滑桿才換
  } else beat?.gain.gain.setTargetAtTime(level, beat.ctx.currentTime, 0.12);
  $("jogVolume").value = state.jogVolume;
  $("jogVolumeText").textContent = `${state.jogVolume}%${lowered ? `，電台播放中降為 ${volume}%` : ""}`;
  for (const button of $("jogRatios").children) button.setAttribute("aria-pressed", button.value === String(state.jogRatio));
}
function startBeat() {
  if (IPHONE) {
    playTone();
    return levelBeat();
  }
  if (!beat) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    beat = { ctx, gain: ctx.createGain(), sound: beatSound(ctx) };
    beat.gain.gain.value = 0;
    beat.gain.connect(ctx.destination);
  }
  const { ctx, gain, sound } = beat;
  ctx.resume();
  levelBeat();
  const source = ctx.createBufferSource();
  Object.assign(source, { buffer: sound, loop: true, onended: () => jogging && checkJog() });
  source.connect(gain);
  beat.from = ctx.currentTime + 0.05;
  source.start(beat.from);
  source.stop(beat.from + jogLeft() / 1000);
  beat.source = source;
}
function stopBeat() {
  clearTimeout(toneTimer);
  beat?.tone?.pause();
  if (!beat?.source) return;
  beat.source.onended = null;
  beat.source.stop();
  beat.source = null;
  beat.ctx.suspend();
}
// 現在跑到一個循環的哪裡：0 是右腳落地，0.5 是左腳落地
function jogPhase() {
  const { ctx, from, tone } = beat;
  if (tone) return ((tone.paused ? performance.now() / 1000 : tone.currentTime) / JOG_CYCLE) % 1;
  const now = ctx.state === "running" ? ctx.currentTime - from - (ctx.outputLatency || ctx.baseLatency || 0) : performance.now() / 1000;
  return (((now / JOG_CYCLE) % 1) + 1) % 1;
}

/* ---------- 計時 ---------- */
const jogDone = () => run.done + (run.since ? Date.now() - run.since : 0);
const jogLeft = () => Math.max(0, state.jog * JOG_MINUTE - jogDone());
// 把新跑的時間加進今天的累計；跨過午夜就只算今天的部分
let dayStored = 0;
function countDay() {
  const done = Math.min(jogDone(), state.jog * JOG_MINUTE);
  const added = done - run.counted;
  run.counted = done;
  if (added <= 0) return;
  const now = new Date();
  const date = dateKey(now);
  const same = state.jogDay?.date === date;
  state.jogDay = { ...(same && state.jogDay), date, ms: Math.round(same ? state.jogDay.ms + added : Math.min(added, now - new Date(now).setHours(0, 0, 0, 0))) };
  if (jogging && Date.now() - dayStored < 15000) return;
  dayStored = Date.now();
  saveOnly("jogDay");
}
addEventListener("pagehide", () => {
  countDay();
  if (state.jogDay) saveOnly("jogDay");
});
function renderJog() {
  const done = jogDone();
  $("jogLeft").textContent = timeText(jogLeft());
  $("jogGo").textContent = jogging ? "暫停" : done ? "繼續" : "開始";
  $("jogReset").setAttribute("aria-disabled", !done);
  for (const button of $("jogTimes").children) {
    button.setAttribute("aria-pressed", Number(button.dataset.minutes) === state.jog);
    button.disabled = Number(button.dataset.minutes) * JOG_MINUTE <= done; // 已經跑超過的時間不能選
  }
  renderClimb();
  renderJogButton();
}
function setJogging(on) {
  run.done = jogDone();
  run.since = on ? Date.now() : 0;
  jogging = on;
  if (on) jogHeld = false;
  countDay();
  if (!on && state.jogDay) saveOnly("jogDay");
  stopBeat();
  if (on) {
    takeSound();
    startBeat();
    requestAnimationFrame(animateKid);
  }
  renderJog();
  levelBeat();
  renderRadio(); // 鎖定畫面顯示的內容
  updateWakeLock();
}
function checkJog() {
  const hours = jogHours();
  countDay();
  if (jogLeft() > 0) {
    if (jogHours() > hours && squatsDue() > 0) saySquat();
    // 接完電話或從背景回來
    if (beat.tone) beat.tone.paused && playTone();
    else if (beat.ctx.state !== "running") beat.ctx.resume();
    return renderJog();
  }
  stopBeat();
  if (ringing && !trying) return renderJog(); // 等鬧鐘響完再通知
  resetJog();
  ring("時間到", { text: `超慢跑 ${state.jog} 分鐘完成！${squatsDue() > 0 ? `記得深蹲 ${SQUATS} 次，再` : ""}喝口水，${squatsDue() > 0 ? "" : "再"}慢慢走一走。`, sound: state.timerSound });
}
function resetJog() {
  jogHeld = false;
  setJogging(false);
  run.done = run.counted = 0;
  renderJog();
  drawKid(0.25);
}

/* ---------- 慢跑的小朋友：依真實的超慢跑姿勢，用節拍算出手腳位置 ----------
   小步幅、前腳掌先著地、膝蓋微彎、挺胸、肩膀打開、手肘約 90 度擺動；腳碰到地面的那一刻就是拍子。
   面向右邊，所以靠近我們的是右腳 */
const GROUND = 210;
const STRIDE = 16; // 腳落在身體前後各多遠，踩地時跟著地面往後
const TAU = 2 * Math.PI;
const LEAN = 0.01; // 身體前傾，幾乎挺直
const SHORT = 12; // 小朋友的腿比較短，上半身跟著往下移
const HEAD = 1.28; // 小朋友的頭比較大
const fix = (n) => n.toFixed(1);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
// 一頭粗一頭細的肢體外形：兩個圓用切線連起來
function taper([ax, ay, ra], [bx, by, rb]) {
  const turn = Math.atan2(by - ay, bx - ax);
  const open = Math.acos((ra - rb) / Math.hypot(bx - ax, by - ay));
  const on = (x, y, r, angle) => `${fix(x + r * Math.cos(angle))} ${fix(y + r * Math.sin(angle))}`;
  return `M${on(ax, ay, ra, turn - open)}L${on(bx, by, rb, turn - open)}A${rb} ${rb} 0 0 1 ${on(bx, by, rb, turn + open)}L${on(ax, ay, ra, turn + open)}A${ra} ${ra} 0 1 1 ${on(ax, ay, ra, turn - open)}z`;
}
// 先畫一層外框，再蓋上顏色，關節處才不會有線
const part = (name, color) => `<path class="${name}" stroke="var(--ink)" stroke-width="4.500"/><path class="${name}" fill="${color}"/>`;
const shoe = (name) => `<g class="${name}">
  <path d="M-15-4.500c1-5 2.500-8 5-9.500 3-1 6 0 8 2 3 3.500 8 4.500 11 6.500 2 1.500 2.500 3.500 2 5.500H-15z" fill="var(--shoe)" stroke="var(--ink)" stroke-width="2.200"/>
  <path d="M-15 0H10.500" stroke="var(--ink)" stroke-width="3.200"/><path d="M-5-10l3.500-2.500M-2-7.500l3.500-2.500" stroke="var(--shirt)" stroke-width="1.600"/></g>`;
$("jogKid").innerHTML = `<svg viewBox="20 2 200 218" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">
  <ellipse class="shade" cx="122" cy="${GROUND + 2}" rx="34" ry="4" fill="var(--ink)" opacity=".16"/>
  <path class="road" d="M24 ${GROUND + 4}H216" stroke="var(--ink)" stroke-width="2.500" stroke-dasharray="52 20"/>
  <g class="farSide">${part("farArm", "var(--skin-far)")}${part("farSleeve", "var(--shirt)")}
  ${part("farLeg", "var(--skin-far)")}${part("farSock", "var(--sock)")}${shoe("farShoe")}${part("farShort", "var(--shorts)")}</g>
  ${part("nearLeg", "var(--skin)")}${part("nearSock", "var(--sock)")}${shoe("nearShoe")}${part("nearShort", "var(--shorts)")}
  <g class="body">
    <path d="M113 56l-1 14h15l-1-12z" fill="var(--skin-far)" stroke="var(--ink)" stroke-width="2.200"/>
    <path d="M109 68q9 5 18 0c8 1 13.500 7.500 14 16.500.4 10-5.500 18.500-6.500 29.500-.3 6 0 11 .3 17q-16 5-32 0c-.5-14-5-23-4.500-39 .3-12 4-21 10.700-24z" fill="var(--shirt)" stroke="var(--ink)" stroke-width="2.200"/>
    <path data-for="boy" d="M140 92q-20 5-40.500 0M138 99q-18 5-37.500 0" stroke="var(--stripe)" stroke-width="2.600"/>
    <path data-for="girl" d="M127 83l2.400 5 5.400.7-3.900 3.800.9 5.400-4.800-2.600-4.900 2.600.9-5.400-3.900-3.800 5.400-.7z" fill="var(--stripe)"/>
  </g>
  <g class="head">
    <g data-for="girl"><path class="tail" d="M102 19c-13-5-27 3-30 19-1.500 9-4 15-10 20 13 2 24-5 27.500-15 2-6 6-9 12.500-10z" fill="var(--hair)" stroke="var(--ink)" stroke-width="2.200"/></g>
    <path d="M103 36c0-14 9-22 20-22 11 0 17 7 18 17 .3 3 .2 4 1 6l3 5.500c.6 1.400-.2 2.200-2 2.400l.2 3.600c.6 1-.2 1.600-.4 2.400.4 5-2 8-7 8.300-5 .3-9 1.500-12 3.300-11-1-20.800-12-20.800-26.500z" fill="var(--skin)" stroke="var(--ink)" stroke-width="2.200"/>
    <path d="M143 50.500q-4 .8-7-1.500" stroke="var(--ink)" stroke-width="1.800"/>
    <ellipse cx="135" cy="38.500" rx="2.200" ry="3.500" fill="var(--ink)"/><path d="M132 31.500q3.500-2 6.500-.5" stroke="var(--ink)" stroke-width="1.800"/>
    <ellipse cx="130" cy="46.500" rx="4" ry="2.300" fill="var(--blush)"/>
    <path class="hair" data-for="boy" d="M142 28c-1-11-9-17.500-20-17.500-13 0-22.500 9-22.500 23 0 9 3 16 7.500 20.500 2-2 3-5 3.500-8l3-1.500 1.500-9 4-7c8 1.500 17 1.500 23-.5z" fill="var(--hair)" stroke="var(--ink)" stroke-width="2.200"/>
    <path data-for="boy" d="M100.500 28.500q21-2 41.500-3.500" stroke="var(--band)" stroke-width="5" stroke-linecap="butt"/>
    <g data-for="girl">
      <path class="hair" d="M142.500 29c0-12-9-18.500-20.500-18.500-13 0-22.500 9-22.500 23 0 6.500 2 12 5 16 4-2 7-5.500 8.500-10.500l3-2c5-2.500 9-6.500 11-11.500 4 3 9.500 4 15.500 3.500z" fill="var(--hair)" stroke="var(--ink)" stroke-width="2.200"/>
      <path d="M101.500 18.500l-1 14" stroke="var(--ink)" stroke-width="7.500"/><path d="M101.500 18.500l-1 14" stroke="var(--band)" stroke-width="4"/>
    </g>
    <path d="M121 39.500c-3.500-3-8-.5-7.500 3.500.4 3.500 4 5.500 6.500 3" fill="var(--skin)" stroke="var(--ink)" stroke-width="2"/>
  </g>
  ${part("nearArm", "var(--skin)")}${part("nearSleeve", "var(--shirt)")}
</svg>`;
const kid = Object.fromEntries([...new Set([...$("jogKid").querySelectorAll("[class]")].map((node) => node.getAttribute("class")))].map((name) => [name, [...$("jogKid").querySelectorAll(`.${name}`)]]));
const setAll = (name, key, value) => kid[name].forEach((node) => node.setAttribute(key, value));

function drawLeg(side, phase, hipX, hipY) {
  const [THIGH, SHIN] = [32.5, 32];
  // 前腳掌的位置和腳跟抬起的角度
  let x, y, heel;
  if (phase < 0.5) {
    const t = phase * 2;
    x = STRIDE * (1 - 2 * t);
    y = 0;
    heel = t < 0.3 ? mix(9, 0, smooth(t / 0.3)) : t < 0.55 ? 0 : mix(0, 34, smooth((t - 0.55) / 0.45));
  } else {
    const t = phase * 2 - 1;
    x = STRIDE * (-1 + 2 * smooth(t) - 2 * (t * (1 - t) * (1 - 2 * t))); // 離地和落地的瞬間，速度都和地面一樣
    y = 11 * Math.sin(Math.PI * t) ** 1.5;
    heel = t < 0.3 ? mix(34, 46, smooth(t / 0.3)) : mix(46, 9, smooth((t - 0.3) / 0.7));
  }
  const turn = (heel * Math.PI) / 180;
  const [ballX, ballY] = [hipX + 12 + x, GROUND - y];
  const ankleX = ballX - 12 * Math.cos(turn) + 11 * Math.sin(turn);
  const ankleY = ballY - 12 * Math.sin(turn) - 11 * Math.cos(turn);
  const [dx, dy] = [ankleX - hipX, ankleY - hipY];
  const length = Math.hypot(dx, dy);
  const reach = Math.min(length, THIGH + SHIN - 0.3);
  const along = (THIGH ** 2 - SHIN ** 2 + reach ** 2) / (2 * reach);
  const bend = Math.sqrt(THIGH ** 2 - along ** 2);
  const kneeX = hipX + (dx * along + dy * bend) / length;
  const kneeY = hipY + (dy * along - dx * bend) / length;
  const shinAt = (t, r) => [mix(kneeX, ankleX, t), mix(kneeY, ankleY, t), r];
  const thighAt = (t, r) => [mix(hipX, kneeX, t), mix(hipY, kneeY, t), r];
  setAll(`${side}Leg`, "d", taper(thighAt(0, 11), thighAt(1, 7.8)) + taper(shinAt(0, 7.8), shinAt(0.35, 7.6)) + taper(shinAt(0.35, 7.6), shinAt(1, 4.6)));
  setAll(`${side}Sock`, "d", taper(shinAt(0.74, 5.9), shinAt(1, 5.2)));
  setAll(`${side}Short`, "d", taper(thighAt(0, 13.5), thighAt(0.62, 12)));
  setAll(`${side}Shoe`, "transform", `translate(${fix(ballX)} ${fix(ballY)}) rotate(${fix(heel)})`);
}
function drawArm(side, phase, x, y) {
  const swing = -Math.cos(TAU * (phase - 0.03)); // 手和同邊的腳前後相反
  const upper = -0.42 + 0.42 * swing;
  const fore = upper + 1.55 + 0.16 * swing;
  const [elbowX, elbowY] = [x + 24 * Math.sin(upper), y + 24 * Math.cos(upper)];
  const [handX, handY] = [elbowX + 21 * Math.sin(fore), elbowY + 21 * Math.cos(fore)];
  setAll(`${side}Arm`, "d", taper([x, y, 6.5], [elbowX, elbowY, 5.2]) + taper([elbowX, elbowY, 5.2], [handX, handY, 3.9]) + taper([handX, handY, 5.6], [handX + 3 * Math.sin(fore), handY + 3 * Math.cos(fore), 5.2]));
  setAll(`${side}Sleeve`, "d", taper([x, y, 8.2], [mix(x, elbowX, 0.55), mix(y, elbowY, 0.55), 8]));
}
function drawKid(phase) {
  const other = (phase + 0.5) % 1;
  const sink = 2.2 * Math.cos(2 * TAU * (phase - 0.17)); // 踩穩時最低，換腳時最高
  const turn = 2.5 * Math.cos(TAU * phase); // 骨盆和肩膀互相反向扭轉
  const hipY = 128.5 + SHORT + sink;
  drawLeg("near", phase, 118 + turn, hipY);
  drawLeg("far", other, 121 - turn, hipY);
  const shoulder = (x, y) => [119 + x - (y - 129) * LEAN, y + SHORT + sink];
  drawArm("near", phase, ...shoulder(-4 - turn, 75));
  drawArm("far", other, ...shoulder(5 + turn, 75));
  setAll("body", "transform", `translate(0 ${fix(SHORT + sink - 2)}) rotate(${fix((LEAN * 180) / Math.PI)} 119 129)`);
  setAll("head", "transform", `translate(${fix(120 + 75 * LEAN)} ${fix(62 + SHORT + sink * 0.75 - 1)}) rotate(${fix(1.2 * Math.cos(2 * TAU * (phase - 0.25)) - 2)}) scale(${HEAD}) translate(-120 -62)`);
  setAll("hair", "transform", `translate(0 ${fix(-0.5 * Math.cos(2 * TAU * (phase - 0.3)))})`);
  setAll("tail", "transform", `rotate(${fix(4 + 9 * Math.cos(2 * TAU * (phase - 0.42)))} 101 26)`); // 馬尾比身體慢半拍甩動
  setAll("shade", "rx", fix(33 + sink));
  setAll("road", "stroke-dashoffset", fix(4 * STRIDE * phase));
}
const calm = matchMedia("(prefers-reduced-motion: reduce)");
function animateKid() {
  if (!jogging || !$("jogDialog").open) return;
  const phase = jogPhase();
  if (!calm.matches) drawKid(phase);
  $("jogBeat").dataset.foot = phase < 0.5 ? "right" : "left";
  requestAnimationFrame(animateKid);
}

/* ---------- 最上方的字卡：今天跑了多久和爬山。累計跑滿 2 小時就登頂，位置由 dialogs.css 依 --up 放 ---------- */
// 圖示是 12 格的連續圖，由 dialogs.css 一格一格移動；不用重畫，所以幾乎不花運算。一圈左右各一步，遠側的手腳晚半圈
// 超慢跑的姿勢：身體挺直、小步伐、腳落在身體下方、前腳掌先著地、膝蓋一直微彎、手肘約 90 度小幅擺動
function jogRunner() {
  const line = (points) => `<path d="M${points.map((p) => p.map((n) => n.toFixed(2)).join(" ")).join("L")}"/>`;
  const wave = (turn) => Math.cos(2 * Math.PI * turn);
  const limbs = (phase, hip) => {
    const swing = Math.max(0, phase * 2 - 1); // 前半圈踩地，後半圈抬腳往前
    const lift = Math.sin(Math.PI * swing);
    const toe = [swing ? 10.1 + 5 * (0.5 - 0.5 * wave(swing / 2)) : 15.1 - 10 * phase, 22 - 1.8 * lift];
    const pitch = swing ? 0.95 - 0.6 * swing : 0.35 + Math.max(0, phase - 0.25) * 2.4; // 腳跟抬多高
    const ankle = [toe[0] - 2 * Math.cos(pitch), toe[1] - 2 * Math.sin(pitch)];
    const [dx, dy] = [ankle[0] - 11.4, ankle[1] - hip];
    const bend = Math.sqrt(Math.max(0, 4.25 ** 2 / (dx * dx + dy * dy) - 0.25)); // 大腿和小腿一樣長，膝蓋朝前
    const knee = [11.4 + dx / 2 + dy * bend, hip + dy / 2 - dx * bend];
    const arm = 0.55 + 0.5 * wave(phase); // 手和同側的腳相反
    const shoulder = [11.9, hip - 5.6];
    const elbow = [shoulder[0] - 3.3 * Math.sin(arm), shoulder[1] + 3.3 * Math.cos(arm)];
    return line([[11.4, hip], knee, ankle, toe]) + line([shoulder, elbow, [elbow[0] + 3.4 * Math.cos(arm - 0.75), elbow[1] + 3.4 * Math.sin(arm - 0.75)]]);
  };
  const frames = Array.from({ length: 12 }, (_, i) => {
    const hip = 13.5 + 0.25 * wave((i - 2) / 6); // 踩穩時最低，換腳時最高
    return `<svg x="${i * 24}" width="24" height="24"><path stroke-width="1.2" stroke-dasharray="2 3" stroke-dashoffset="${(i * 5) / 6}" d="M1 23.2h22"/><g stroke-width="1.4"><g opacity=".5">${limbs(((i + 6) % 12) / 12, hip)}</g><path stroke-width="2.2" d="M11.8 ${hip - 5.5}L11.4 ${hip - 0.2}"/><circle cx="12.6" cy="${hip - 9.9}" r="2.3" fill="currentColor" stroke="none"/>${limbs(i / 12, hip)}</g></svg>`;
  });
  const strip = svg(stroke(frames.join("")));
  strip.setAttribute("viewBox", "0 0 288 24");
  return el("span", { className: "runner" }, strip);
}
const PEAK = 2 * 60 * JOG_MINUTE;
const jogToday = () => (state.jogDay?.date === dateKey(new Date()) ? state.jogDay.ms : 0);
const hoursText = (ms) => `${Math.floor(ms / 3600000)} 小時 ${Math.floor(ms / 60000) % 60} 分`;
{
  const hill = svg(stroke('<g opacity=".45"><path d="M64 60L88 34l14 26"/></g><path d="M1 60h102M12 60L64 26h18L97 60"/><path d="M43 40l8 4 6-5 7 6 8-6 8 5 9-3"/><path d="M79 26V-25"/>'));
  hill.setAttribute("viewBox", "0 -26 104 88");
  // 旗面寫跑滿 2 小時一共幾步。旗子自成一層，飄動時不用重畫
  const flag = svg(stroke('<path d="M74 3C62-1 56 7 42 4S20 1 3 5L5 22C18 18 30 21 42 22S62 18 74 21z"/><text x="40" y="17" text-anchor="middle"></text>'));
  flag.setAttribute("viewBox", "0 0 74 24");
  flag.setAttribute("class", "flag");
  flag.querySelector("text").textContent = `${Math.round((PEAK / 1000 / JOG_CYCLE) * 2).toLocaleString("en-US")} 步`;
  const card = $("jogClimb").firstElementChild;
  card.prepend(jogRunner());
  card.append(el("span", { className: "peak" }, hill, flag, el("span", { className: "climber" }, jogRunner())));
}
function renderClimb() {
  const today = jogToday();
  const top = today >= PEAK;
  const climb = $("jogClimb");
  $("jogTotal").textContent = `今天 ${hoursText(today)}${top ? "，登頂！" : ""}`;
  $("jogAgain").hidden = today < 1000;
  renderSquat();
  climb.classList.toggle("on", jogging);
  climb.classList.toggle("summit", top);
  climb.style.setProperty("--up", Math.min(1, today / PEAK).toFixed(3));
}
// 山腳下的深蹲提醒：今天每累計跑滿 1 小時做 1 回。該做的時候閃爍，點一下表示做到了，記 1 回
const SQUATS = 20;
const HOUR_STEPS = Math.round((3600 / JOG_CYCLE) * 2);
const jogHours = () => Math.floor(jogToday() / 3600000);
const squatsToday = () => (state.jogDay?.date === dateKey(new Date()) && state.jogDay.squats) || 0;
const squatsDue = () => jogHours() - squatsToday();
function renderSquat() {
  const due = squatsDue();
  const done = squatsToday();
  const steps = (Math.max(1, jogHours()) * HOUR_STEPS).toLocaleString("en-US");
  const [title, note] = $("jogSquat").querySelectorAll("b, small");
  title.textContent = due > 0 ? `超過 ${steps} 步了，深蹲 ${SQUATS} 次！` : `每 ${HOUR_STEPS.toLocaleString("en-US")} 步（1 小時）深蹲 ${SQUATS} 次`;
  note.textContent = [done && `今天已做 ${done} 回`, due > 1 && `還有 ${due} 回`, due > 0 && "做到了就點一下"].filter(Boolean).join("，");
  $("jogSquat").classList.toggle("due", due > 0);
  $("jogSquat").setAttribute("aria-disabled", due <= 0);
}
$("jogSquat").onclick = () => {
  if (squatsDue() <= 0) return;
  state.jogDay = { ...state.jogDay, squats: squatsToday() + 1 };
  saveOnly("jogDay");
  renderSquat();
  $("squatSay").textContent = $("jogSquat").querySelector("small").textContent;
};
// 跑到一半滿 1 小時，視窗可能沒開著，所以唸一次；沒有中文語音就只閃爍
function saySquat() {
  const text = `已經跑滿 ${jogHours()} 小時，記得深蹲 ${SQUATS} 次`;
  $("squatSay").textContent = text;
  const voice = chineseVoice();
  if (!voice || ringing) return;
  const line = new SpeechSynthesisUtterance(text);
  line.voice = voice;
  line.lang = voice.lang;
  line.volume = state.alarmVolume / 100;
  speechSynthesis.speak(line);
}
// 今天的累計歸零，從山腳重新爬；正在跑的倒數不受影響
$("jogAgain").onclick = () => {
  if (!confirm(`今天已經跑了 ${hoursText(jogToday())}。\n要歸零，從山腳重新計算嗎？清除後無法復原。`)) return;
  countDay(); // 先把跑到現在的都算完，之後才從零開始
  state.jogDay = { date: dateKey(new Date()), ms: 0 };
  saveOnly("jogDay");
  renderClimb();
  $("jogGo").focus(); // 這個鍵歸零後會收起來
};

/* ---------- 視窗 ---------- */
// 小男生、小女生畫在同一張圖裡，由 dialogs.css 依 data-kid 顯示
function showKid() {
  $("jogKid").dataset.kid = state.jogKid;
  $("jogKid").setAttribute("aria-label", `${JOG_KIDS[state.jogKid]}跟著節拍慢跑`);
  for (const button of $("jogKids").children) button.setAttribute("aria-pressed", button.value === state.jogKid);
}
$("jogKids").append(
  ...Object.entries(JOG_KIDS).map(([value, textContent]) =>
    el("button", {
      type: "button",
      className: "box",
      value,
      textContent,
      onclick: () => {
        state.jogKid = value;
        showKid();
        save();
      },
    }),
  ),
);
showKid();
$("jogTimes").append(
  ...JOG_TIMES.map((minutes) => {
    const button = el("button", { type: "button", "aria-label": `跑 ${minutes} 分鐘` }, dialIcon(minutes / 60), `${minutes} 分`);
    button.dataset.minutes = minutes;
    button.onclick = () => {
      state.jog = minutes;
      save();
      if (jogging) setJogging(true); // 換了時間，節拍停止的時刻也要跟著改
      else renderJog();
    };
    return button;
  }),
);
$("jogGo").onclick = () => setJogging(!jogging);
$("jogReset").onclick = resetJog;
function setJogVolume(value) {
  state.jogVolume = Math.min(100, Math.max(0, value));
  levelBeat();
  save();
}
$("jogVolume").oninput = (e) => setJogVolume(Number(e.target.value));
$("jogQuieter").onclick = () => setJogVolume(state.jogVolume - 5);
$("jogLouder").onclick = () => setJogVolume(state.jogVolume + 5);
$("jogRatios").append(
  ...JOG_RATIOS.map((ratio) =>
    el("button", {
      type: "button",
      className: "box",
      value: ratio,
      textContent: `${ratio}%`,
      onclick: () => {
        state.jogRatio = ratio;
        levelBeat();
        save();
      },
    }),
  ),
);
if (IPHONE) {
  $("jogRatios").hidden = true;
  $("jogRatioText").textContent = "iPhone 不能單獨調小電台，所以節拍不會自動降低。聽不清楚就把節拍調大。";
}
function openJog() {
  levelBeat();
  renderJog();
  $("jogDialog").showModal();
  if (jogging) requestAnimationFrame(animateKid);
  else drawKid(0.25);
}
