/* Podcast：選台裡的節目清單，以及播放時的快轉和換集。點「Podcast」或正在聽 Podcast 時才載入 */

let podcasts = null; // { updated, shows: [{ id, name, kind, cc, city, episodes: [{ title, date, seconds, url }] }] }，每天由 GitHub Actions 更新
let podcastsFailed = false;
let podcastsLoading = null;
function needPodcasts() {
  podcastsLoading ??= fetch("data/podcasts.json", { cache: "no-cache" })
    .then((response) => (response.ok ? response.json() : Promise.reject()))
    .then((list) => {
      podcasts = list;
      podcastsFailed = false;
    })
    .catch(() => {
      podcastsLoading = null; // 下次再試
      podcastsFailed = true;
    })
    .then(() => {
      if ($("stationsDialog").open) renderStations();
    });
  return podcastsLoading;
}
const podcastKinds = () => [...new Set(podcasts.shows.map((show) => show.kind))];
// 變成可以交給播放器的電台資料
const episodeStation = (show, { title, seconds, url }) => ({
  group: "Podcast",
  kind: show.kind,
  area: new Intl.DisplayNames(["zh-Hant-TW"], { type: "region" }).of(show.cc),
  cc: show.cc,
  ...(show.city && { city: show.city }),
  name: show.name,
  url,
  episode: { show: show.id, title, seconds },
});
function playEpisode(station, withPlace) {
  state.current = station;
  state.station = station.url;
  if (withPlace) playWithPlace(station);
  else start(station.url);
}
// 換到前一集或後一集，清單是新的在前；沒有了就回傳 false
function stepEpisode(offset) {
  const now = currentStation();
  const show = podcasts?.shows.find((s) => s.id === now.episode?.show);
  const at = show ? show.episodes.findIndex((e) => e.url === now.url) : -1;
  const next = show?.episodes[at + offset];
  if (!next) return false;
  const station = episodeStation(show, next);
  if (status === "stopped") {
    state.current = station;
    selectStation(station.url);
    renderRadio();
  } else {
    playEpisode(station);
  }
  return true;
}

/* ---------- 清單：分類 → 節目 → 每一集 ---------- */
const clock = (seconds) => timeText(seconds * 1000);
function showCard(show) {
  const current = currentStation();
  const pick = el(
    "button",
    { type: "button", className: "pick", onclick: () => openShow(show) },
    show.name,
    el("small", { textContent: `${show.kind} · ${new Intl.DisplayNames(["zh-Hant-TW"], { type: "region" }).of(show.cc)}${show.city ? ` ${show.city}` : ""}` }),
  );
  if (current.episode?.show === show.id) pick.setAttribute("aria-current", "true");
  const starred = state.shows.includes(show.id);
  const star = el(
    "button",
    {
      type: "button",
      className: "star",
      "aria-pressed": starred,
      "aria-label": `收藏 ${show.name}`,
      onclick: () => {
        toggleStar({ episode: { show: show.id } });
        renderStations();
        [...$("stationList").querySelectorAll(".star")].find((b) => b.dataset.url === String(show.id))?.focus();
      },
    },
    starIcon(starred),
  );
  star.dataset.url = show.id;
  return el("div", { className: "station-card" }, pick, star);
}
function openShow(show) {
  $("stationSearch").value = "";
  showGroup(`${PODCAST_GROUP}/${show.kind}/${show.id}`);
}
function episodeCard(show, episode) {
  const { title, date, seconds, url } = episode;
  const [, month, day] = date.split("-").map(Number);
  const heard = state.heard[url];
  const pick = el(
    "button",
    { type: "button", className: "pick", onclick: () => playEpisode(episodeStation(show, episode), true) },
    title,
    el("small", { textContent: [`${month}月${day}日`, seconds && `${Math.max(1, Math.round(seconds / 60))} 分鐘`, heard && `聽到 ${clock(heard)}`].filter(Boolean).join(" · ") }),
  );
  if (url === state.station) pick.setAttribute("aria-current", "true");
  return el("div", { className: "station-card episode" }, pick);
}
function renderPodcasts() {
  const list = $("stationList");
  const [, kind, id] = openGroup.split("/");
  if (!podcasts) {
    $("stationsTitle").textContent = kind || PODCAST_GROUP;
    list.className = "station-cards";
    list.replaceChildren(el("p", { className: "empty", textContent: podcastsFailed ? "節目清單載入失敗，請檢查網路，返回後再點一次。" : "載入節目中…" }));
    if (!podcastsFailed) needPodcasts();
    podcastsFailed = false;
    return;
  }
  const show = id && podcasts.shows.find((s) => s.id === Number(id));
  $("stationsTitle").textContent = show ? show.name : kind || PODCAST_GROUP;
  if (!kind) {
    list.className = "group-cards";
    list.replaceChildren(
      ...podcastKinds().map((name) => {
        const shows = podcasts.shows.filter((s) => s.kind === name);
        const card = el("button", { type: "button", className: "group-card", onclick: () => showGroup(`${PODCAST_GROUP}/${name}`) }, name, el("small", { textContent: `${shows.length} 個節目` }));
        if (shows.some((s) => s.id === currentStation().episode?.show)) card.setAttribute("aria-current", "true");
        return card;
      }),
      el("p", { className: "note", textContent: `每天自動更新最新的集數（${podcasts.updated} 更新並檢查過可播放）。節目由各製作單位提供，這裡只連到原來的聲音檔。` }),
    );
    return;
  }
  list.className = show ? "station-cards episodes" : "station-cards";
  if (show) return list.replaceChildren(...show.episodes.map((episode) => episodeCard(show, episode)));
  const shows = podcasts.shows.filter((s) => s.kind === kind);
  const rank = (s) => (s.kids ? 2 : 0) + state.shows.includes(s.id);
  list.replaceChildren(...shows.sort((a, b) => rank(b) - rank(a)).map(showCard)); // 兒童和學生聽的最前面，再來是收藏的
}
// 「常用」裡收藏的節目，或符合搜尋文字的節目
function podcastCards(query) {
  if (!podcasts) {
    if (!podcastsFailed) needPodcasts();
    return [];
  }
  return podcasts.shows.filter((s) => (query ? `${s.name} ${s.kind} podcast`.toLowerCase().includes(query) : state.shows.includes(s.id))).map(showCard);
}

/* ---------- 播放進度：聽 Podcast 時代替跳動的長條 ---------- */
const BACK = 15;
const AHEAD = 30;
const seekButton = (seconds, label, text) => el("button", { type: "button", "aria-label": label, title: label, textContent: text, onclick: () => seekBy(seconds) });
const seekBar = el("input", { type: "range", min: 0, max: 1, step: 1, value: 0, "aria-label": "播放進度" });
const seekText = el("small");
const seekPanel = el("div", { id: "seek", className: "seek", hidden: true }, seekButton(-BACK, `倒退 ${BACK} 秒`, `−${BACK}`), el("div", {}, seekText, seekBar), seekButton(AHEAD, `快轉 ${AHEAD} 秒`, `+${AHEAD}`));
$("bars").after(seekPanel);
let dragging = false;
const episodeLength = () => (episodeUrl && Number.isFinite(audio.duration) ? audio.duration : currentStation().episode?.seconds) || 0;
const episodeTime = () => (episodeUrl && audio.currentTime) || state.heard[currentStation().url] || 0;
function seekTo(seconds) {
  const at = Math.max(0, Math.min(seconds, episodeLength() - 1));
  if (episodeUrl && audio.readyState) {
    audio.currentTime = at;
  } else {
    state.heard[currentStation().url] = Math.floor(at); // 還沒開始播：先記下來，播放時從這裡開始
    save();
  }
  renderSeek();
}
const seekBy = (seconds) => seekTo(episodeTime() + seconds);
function renderSeek() {
  if (seekPanel.hidden) return;
  const length = episodeLength();
  if (!dragging) {
    seekBar.max = Math.max(1, Math.floor(length));
    seekBar.value = Math.floor(episodeTime());
  }
  const at = Number(seekBar.value);
  seekBar.style.setProperty("--v", `${(at / seekBar.max) * 100}%`);
  seekBar.setAttribute("aria-valuetext", `${clock(at)}，全長 ${clock(length)}`);
  seekText.textContent = `${clock(at)} / ${clock(length)}`;
}
seekBar.oninput = () => {
  dragging = true;
  renderSeek();
};
seekBar.onchange = () => {
  dragging = false;
  seekTo(Number(seekBar.value));
};
let heardAt = 0;
audio.addEventListener("timeupdate", () => {
  if (!episodeUrl) return;
  renderSeek();
  if (Math.abs(audio.currentTime - heardAt) < 15) return;
  heardAt = audio.currentTime;
  keepHeard(); // 每 15 秒記一次，網頁突然關掉也接得上
});
let podcastMode = null;
function syncPodcast() {
  const on = Boolean(currentStation().episode);
  if (on !== podcastMode) {
    podcastMode = on;
    seekPanel.hidden = !on;
    $("bars").hidden = on;
    $("prevStation").setAttribute("aria-label", on ? "上一集" : "上一台");
    $("nextStation").setAttribute("aria-label", on ? "下一集" : "下一台");
    $("placePrev").textContent = on ? "上一集" : "上一台";
    $("placeNext").textContent = on ? "下一集" : "下一台";
    if (on) needPodcasts(); // 換集要用
    if ("mediaSession" in navigator) {
      const set = (name, seconds) => {
        try {
          navigator.mediaSession.setActionHandler(name, on ? () => seekBy(seconds) : null);
        } catch {
          // 這個瀏覽器沒有這個按鈕
        }
      };
      set("seekbackward", -BACK);
      set("seekforward", AHEAD);
    }
  }
  renderSeek();
}
syncPodcast();
