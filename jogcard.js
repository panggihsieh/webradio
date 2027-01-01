/* 超慢跑的字卡：跑步圖示、今天跑了多久和爬山。打開鬧鐘或選台才載入；節拍、計時和大動畫在 jog.js，點字卡才載入 */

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
// 爬山：今天累計跑滿 2 小時就登頂，位置由 dialogs.css 依 --up 放
const PEAK = 2 * 60 * 60000;
function jogPeak() {
  const hill = svg(stroke('<g opacity=".45"><path d="M64 60L88 34l14 26"/></g><path d="M1 60h102M12 60L64 26h18L97 60"/><path d="M43 40l8 4 6-5 7 6 8-6 8 5 9-3"/><path d="M79 26V5"/><path class="flag" d="M79 5.500l14 4.500-14 4.500z"/>'));
  hill.setAttribute("viewBox", "0 0 104 62");
  return el("span", { className: "peak" }, hill, el("span", { className: "climber" }, jogRunner()));
}
const jogToday = () => (state.jogDay?.date === dateKey(new Date()) ? state.jogDay.ms : 0);
// 鬧鐘和選台的最上面各有一張
function jogCard(card) {
  const open = el("button", { type: "button", className: "jog-open" }, jogRunner(), el("strong"), el("small"), jogPeak());
  open.onclick = async () => {
    try {
      await need("jog.js");
    } catch {
      return renderJogCard("載入失敗，請再點一次");
    }
    openJog();
  };
  card.className = "jog-card";
  card.replaceChildren(open, el("button", { type: "button", className: "jog-again", textContent: "↻ 重新計算登頂", onclick: restartClimb }));
  return card;
}
const hoursText = (ms) => `${Math.floor(ms / 3600000)} 小時 ${Math.floor(ms / 60000) % 60} 分`;
// 今天的累計歸零，從山腳重新爬；正在跑的倒數不受影響
function restartClimb() {
  if (!confirm(`今天已經跑了 ${hoursText(jogToday())}。\n要歸零，從山腳重新計算嗎？清除後無法復原。`)) return;
  window.countDay?.(); // 先把跑到現在的都算完，之後才從零開始
  state.jogDay = { date: dateKey(new Date()), ms: 0 };
  saveOnly("jogDay");
  const from = document.activeElement?.closest(".jog-card");
  renderJogCard();
  from?.firstChild.focus(); // 這個鍵歸零後會收起來
}
function renderJogCard(problem = "") {
  const today = jogToday();
  const top = today >= PEAK;
  for (const card of document.querySelectorAll(".jog-card")) {
    const [open, again] = card.children;
    if (!open) continue;
    open.children[1].textContent = jogging ? timeText(jogLeft()) : "超慢跑"; // 只換文字，動畫才不會每秒從頭開始
    open.children[2].textContent = problem || `今天 ${hoursText(today)}${top ? "，登頂！" : ""}`;
    again.hidden = today < 1000;
    card.classList.toggle("on", jogging);
    card.classList.toggle("summit", top);
    card.style.setProperty("--up", Math.min(1, today / PEAK).toFixed(3));
  }
}
