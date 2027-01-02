/* 選台視窗，以及裡面的新增電台、匯出和匯入。點「選台」才載入 */

const MINE_GROUP = "常用"; // 按過星號的電台
const GLOBE_GROUP = "地球儀選台";
const PODCAST_GROUP = "Podcast"; // 下一層是「Podcast/分類」，再下一層是「Podcast/分類/節目編號」，畫面由 podcast.js 產生
const PODCAST_ICON = stroke('<circle cx="12" cy="10" r="2.200"/><path d="M10.300 14.500h3.400l-.7 6h-2zM8 14a5.500 5.500 0 1 1 8 0M5.700 16.700a9 9 0 1 1 12.600 0"/>');
const GLOBE_ICON = stroke('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3.800 6 3.800 9s-.8 6-3.800 9c-3-3-3.800-6-3.800-9S9 6 12 3z"/>');
const ADD_ICON = stroke('<path d="M5.500 7.500L14 3.500M13 7.500H3v13h18v-7"/><circle cx="8.500" cy="14" r="2.800"/><path d="M14.500 17h3M18.500 3v8M14.500 7h8"/>');
const MOVE_ICON = stroke('<path d="M8 15V3.500M4.500 7L8 3.500 11.500 7M16 3.500V15M12.500 11.500L16 15l3.500-3.500M3 16v4.500h18V16"/>');
document.querySelectorAll(".station-tools summary").forEach((title, i) => title.prepend(svg([ADD_ICON, MOVE_ICON][i])));
let globe = null;
let globeCountry = "";
function stationCountries() {
  const counts = {};
  for (const s of allStations()) {
    const code = countryOf(s);
    if (COUNTRY_AT[code]) counts[code] = (counts[code] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([code, count]) => ({ code, count, name: countryName.of(code), at: COUNTRY_AT[code] }))
    .sort((a, b) => b.count - a.count);
}
function pickCountry(code) {
  globeCountry = code;
  globe?.select(code);
  renderStations();
}
function renderCountries() {
  $("countries").replaceChildren(
    ...stationCountries().map((c) =>
      el("button", { type: "button", className: "box", "aria-pressed": c.code === globeCountry, textContent: `${c.name} ${c.count}`, onclick: () => pickCountry(c.code) }),
    ),
  );
}
async function openGlobe() {
  globeCountry = countryOf(currentStation()) || "TW";
  showGroup(GLOBE_GROUP);
  $("globe").hidden = false;
  try {
    await needMapCode();
    globe ??= await createGlobe($("globe"), pickCountry);
    globe.show(stationCountries());
    globe.select(globeCountry);
  } catch {
    $("globe").hidden = true; // 不支援 3D 或離線時，用下方的國家按鈕選
  }
}
const listens = (s) => state.plays[s.url] || 0;
// 加星的排最前面，其餘依自己的收聽次數；沒聽過的熱門電台維持點播數排序
const byHabit = (list) => [...list].sort((a, b) => Boolean(state.stars[b.url]) - Boolean(state.stars[a.url]) || listens(b) - listens(a));
// 分類字卡固定照這個順序；每一類裡面才依收藏和收聽次數排
const GROUP_ORDER = ["我的電台", "兒童", "古典音樂", "新聞與交通", "New Age", "台灣音樂與綜合", "流行熱門", "世界綜合", "爵士與輕鬆", "樂器獨奏", "搖滾與懷舊"];
function stationGroups() {
  const groups = { [MINE_GROUP]: byHabit(allStations().filter((s) => state.stars[s.url])) }; // 沒有收藏也要有這張字卡
  const sorted = {};
  for (const s of byHabit(allStations())) (sorted[s.group] ??= []).push(s);
  for (const list of Object.values(sorted)) list.sort((a, b) => (a.first || 99) - (b.first || 99)); // first：固定排在那一類的第幾個
  for (const group of GROUP_ORDER) if (sorted[group]) groups[group] = sorted[group];
  return { ...groups, ...sorted };
}
// 第一層是分類的大字卡，點進去才是電台的小字卡；搜尋時直接列出所有符合的電台
let openGroup = "";
function starFromList(s) {
  toggleStar(s);
  renderStations();
  [...$("stationList").querySelectorAll(".star")].find((b) => b.dataset.url === s.url)?.focus();
}
function groupCard(group, stations, current, shows = 0) {
  const card = el(
    "button",
    { type: "button", className: "group-card", onclick: () => showGroup(group) },
    group,
    el("small", { textContent: `${stations.length} 台${shows ? `、${shows} 個 Podcast` : ""}` }),
  );
  if (stations.some((s) => s.url === current)) card.setAttribute("aria-current", "true");
  return card;
}
function stationCard(s, current) {
  const pick = el(
    "button",
    {
      type: "button",
      className: "pick",
      onclick: () => playWithPlace(s),
    },
    s.name,
    el("small", { textContent: s.custom ? new URL(s.url).hostname : placeOf(s) }),
  );
  if (s.url === current) pick.setAttribute("aria-current", "true");
  const starred = Boolean(state.stars[s.url]);
  const star = el(
    "button",
    { type: "button", className: "star", "aria-pressed": starred, "aria-label": `收藏 ${s.name}`, onclick: () => starFromList(s) },
    starIcon(starred),
  );
  star.dataset.url = s.url;
  const card = el("div", { className: "station-card" }, pick, star);
  if (s.custom) {
    card.append(el("button", { type: "button", className: "del", textContent: "刪除", "aria-label": `刪除 ${s.name}`, onclick: () => removeStation(s) }));
  }
  return card;
}
function renderStations() {
  const query = $("stationSearch").value.trim().toLowerCase();
  const current = currentStation().url;
  const groups = stationGroups();
  const onPodcast = openGroup.split("/")[0] === PODCAST_GROUP && !query;
  if (!groups[openGroup] && openGroup !== GLOBE_GROUP && !onPodcast) openGroup = "";
  const onGlobe = openGroup === GLOBE_GROUP && !query;
  $("globeBox").hidden = !onGlobe;
  if (onGlobe) renderCountries();
  $("backToGroups").hidden = !openGroup || Boolean(query);
  $("addStation").hidden = $("backup").hidden = Boolean(openGroup || query);
  $("stationsTitle").textContent = query ? "搜尋結果" : openGroup || "選台";
  $("backToGroups").textContent = `‹ ${openGroup.split("/").at(-2) || "全部分類"}`;
  if (onPodcast) return renderPodcasts();

  if (!openGroup && !query) {
    const { [MINE_GROUP]: starred, ...otherGroups } = groups;
    const starredCard = groupCard(MINE_GROUP, starred, current, state.shows.length);
    starredCard.classList.add("wide");
    starredCard.prepend(starIcon(true));
    $("stationList").className = "group-cards";
    $("stationList").replaceChildren(
      starredCard,
      el("button", { type: "button", className: "group-card wide", onclick: openGlobe }, svg(GLOBE_ICON), GLOBE_GROUP),
      el("button", { type: "button", className: "group-card wide", onclick: openPodcasts }, svg(PODCAST_ICON), PODCAST_GROUP, el("small", { textContent: "兒童故事、新聞、科技" })),
      ...Object.entries(otherGroups).map(([group, list]) => groupCard(group, list, current)),
      ...(top50.updated
        ? [el("p", { className: "note", textContent: `各分類含世界熱門 50 台（Radio Browser 近一天點播數，${top50.updated} 更新並檢查過可播放）。` })]
        : []),
    );
    return;
  }
  // 收藏的節目和搜尋結果也列出 Podcast
  const wantShows = query || (openGroup === MINE_GROUP && state.shows.length);
  if (wantShows && !window.podcastCards) need("podcast.js").then(renderStations).catch(() => {});
  const shows = (wantShows && window.podcastCards?.(query)) || [];
  const found = query
    ? byHabit(allStations()).filter((s) => `${s.name} ${s.group} ${placeOf(s)}`.toLowerCase().includes(query))
    : onGlobe
      ? byHabit(allStations().filter((s) => countryOf(s) === globeCountry))
      : groups[openGroup];
  $("stationList").className = "station-cards";
  $("stationList").replaceChildren(
    ...(found.length || shows.length ? [...shows, ...found.map((s) => stationCard(s, current))] : [el("p", { className: "empty", textContent: openGroup === MINE_GROUP && !query ? "還沒有常用電台。在任何電台旁邊按一下星號，就會出現在這裡。" : "找不到符合的電台。" })]),
  );
}
function showGroup(group) {
  openGroup = group;
  renderStations();
  $("stationsDialog").scrollTop = 0;
  (group ? $("backToGroups") : $("stationList").firstChild).focus();
}
$("backToGroups").onclick = () => showGroup(openGroup.split("/").slice(0, -1).join("/"));
async function openPodcasts() {
  try {
    await need("podcast.js");
  } catch {
    return alert("載入失敗，請檢查網路後再試一次。");
  }
  showGroup(PODCAST_GROUP);
}
function removeStation(station) {
  if (!confirm(`要刪除「${station.name}」嗎？`)) return;
  if (currentStation().url === station.url) {
    stop();
    state.station = null;
    state.current = null;
  }
  delete state.stars[station.url];
  delete state.plays[station.url];
  state.custom = state.custom.filter((s) => s.url !== station.url);
  save();
  renderRadio();
  renderStations();
}
// 回傳 { url } 或 { error }
function checkStationUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return { error: "請輸入完整網址，例如 https://example.com/live.mp3" };
  }
  if (!/^https?:$/.test(url.protocol)) return { error: "網址要以 https:// 開頭。" };
  if (url.protocol === "http:" && location.protocol === "https:") {
    return { error: "瀏覽器會擋下 http:// 的串流，請改用 https:// 網址。" };
  }
  if (/\.(pls|m3u|asx|xspf)$/i.test(url.pathname)) {
    return { error: "這是播放清單檔。請用記事本打開它，改貼裡面的串流網址。" };
  }
  if (allStations().some((s) => s.url === url.href)) return { error: "這個網址已經在電台清單裡。" };
  return { url: url.href };
}
$("stationForm").onsubmit = (e) => {
  e.preventDefault();
  const { url, error } = checkStationUrl($("stationUrl").value.trim());
  $("stationError").textContent = error || "";
  if (error) return $("stationUrl").focus();
  state.custom.push({ name: $("stationName").value.trim() || new URL(url).hostname, url });
  e.target.reset();
  $("addStation").open = false;
  $("stationsDialog").close();
  start(url);
};
$("stationSearch").oninput = renderStations;
function openPicker() {
  $("addStation").open = $("backup").open = false;
  openGroup = "";
  $("stationSearch").value = "";
  $("stationError").textContent = "";
  renderStations();
  $("stationsDialog").showModal();
  needTop50().then(() => $("stationsDialog").open && renderStations());
}

/* ---------- 匯出和匯入這台的設定 ---------- */

// 天氣暫存和進行中的倒數只屬於這台，不搬
const { forecast: _forecast, timer: _timer, ...PORTABLE } = state;
function backupText() {
  const settings = Object.fromEntries(Object.keys(PORTABLE).map((key) => [key, state[key]]));
  return JSON.stringify({ app: "webradio", version: APP_VERSION.slice(3), exported: new Date().toISOString(), settings }, null, 2);
}
// 匯入的內容可能被改過或不完整，每一項都檢查過才用，不合的略過，這台維持原來的值
const isText = (v, max = 300) => typeof v === "string" && v.length <= max;
const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isPercent = (v) => Number.isInteger(v) && v >= 0 && v <= 100;
const isFlag = (v) => typeof v === "boolean";
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isStream = (v) => {
  try {
    return isText(v, 2000) && /^https?:$/.test(new URL(v).protocol);
  } catch {
    return false;
  }
};
const isStation = (s) =>
  isObject(s) && isStream(s.url) && [s.name, s.area, s.group].every((v) => isText(v)) && (s.cc === undefined || /^[A-Z]{2}$/.test(s.cc)) && (s.city === undefined || isText(s.city)) && (s.episode === undefined || (isObject(s.episode) && Number.isInteger(s.episode.show) && isText(s.episode.title) && isText(s.kind)));
const isTown = (county, town) => isText(county) && Object.hasOwn(TOWNS, county) && TOWNS[county].some(([name]) => name === town);
const isPoint = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
const keep = (test) => (list) => (Array.isArray(list) ? list.filter(test) : undefined);
const keepEntries = (test) => (map) => (isObject(map) ? Object.fromEntries(Object.entries(map).filter(test)) : undefined);
const only = (test) => (v) => (test(v) ? v : undefined);
const IMPORTS = {
  title: only((v) => isText(v, 14) && v.trim()),
  hours: only((v) => ["12", "24"].includes(v)),
  theme: only((v) => THEMES.some(([id]) => id === v)),
  spot: only((v) => v === null || (Array.isArray(v) && isText(v[0]) && isPoint(v[1], v[2]))),
  placeDefault: only(Number.isInteger),
  home: only((v) => v === null || (isObject(v) && isTown(v.county, v.town) && isText(v.spot) && Array.isArray(v.at) && isPoint(...v.at))),
  volume: only(isPercent),
  muted: only(isFlag),
  station: only((v) => v === null || isStream(v)),
  current: only((v) => v === null || isStation(v)),
  custom: keep((s) => isObject(s) && isText(s.name) && isStream(s.url)),
  stars: keepEntries(([url, s]) => isStation(s) && s.url === url),
  shows: keep(Number.isInteger),
  heard: keepEntries(([url, at]) => isStream(url) && Number.isInteger(at) && at > 0),
  plays: keepEntries(([url, count]) => isStream(url) && Number.isInteger(count) && count > 0),
  events: keep((e) => isObject(e) && isText(e.id) && isDate(e.date) && (e.time === "" || isTime(e.time)) && isText(e.text, 1000)),
  alarms: keep((a) => isObject(a) && isTime(a.time) && isFlag(a.on) && isText(a.text ?? "", 1000) && (isSound(a.sound) || ["voice", "silent", undefined].includes(a.sound))),
  alarmVolume: only(isPercent),
  chime: only((v) => ["0", "1", "2"].includes(v)),
  keepAwake: only(isFlag),
  translate: only(isFlag),
  timerSound: only(isSound),
  jog: only((v) => [20, 30, 40, 60].includes(v)),
  jogVolume: only(isPercent),
  jogKid: only((v) => Object.hasOwn(JOG_KIDS, v)),
  jogRatio: only((v) => JOG_RATIOS.includes(v)),
  jogDay: only((v) => v === null || (isObject(v) && isDate(v.date) && Number.isInteger(v.ms) && v.ms >= 0 && (v.squats === undefined || (Number.isInteger(v.squats) && v.squats >= 0)))),
  sleep: only((v) => v === 0 || SLEEP_TIMES.includes(v)),
  mood: only((v) => v === null || (isObject(v) && isDate(v.date) && MOODS.some(([id]) => id === v.id))),
};
function readBackup(text) {
  let data;
  try {
    data = JSON.parse(text.trim());
  } catch {
    throw new Error("內容不完整或不是設定檔，請重新複製一次。");
  }
  if (data?.app !== "webradio" || !isObject(data.settings)) throw new Error("這不是網路收音機匯出的設定。");
  const settings = {};
  for (const [key, check] of Object.entries(IMPORTS)) {
    const value = key in data.settings ? check(data.settings[key]) : undefined;
    if (value !== undefined) settings[key] = value;
  }
  // 縣市和鄉鎮要一起換，地點也跟著
  if (isTown(data.settings.county, data.settings.town)) Object.assign(settings, { county: data.settings.county, town: data.settings.town });
  else delete settings.spot;
  return settings;
}
const backupNote = (text, error) => {
  $("backupNote").textContent = text;
  $("backupNote").classList.toggle("error", Boolean(error));
};
function importBackup(text) {
  let settings;
  try {
    if (!text.trim()) throw new Error("還沒有內容。請先貼上，或選擇 JSON 檔。");
    settings = readBackup(text);
  } catch (error) {
    return backupNote(error.message, true);
  }
  const count = (key) => Object.keys(settings[key] || {}).length;
  const place = settings.county ? `、氣象地點 ${settings.county}${settings.town}${settings.spot?.[0] || ""}` : "";
  const summary = `常用電台 ${count("stars")} 台、自己加的電台 ${count("custom")} 台、行事曆 ${count("events")} 件、鬧鐘 ${count("alarms")} 個${place}`;
  if (!confirm(`要匯入嗎？\n${summary}，以及配色等其他設定。\n\n這台原來的設定會被取代，無法復原。`)) return backupNote("沒有匯入，這台的設定不變。");
  Object.assign(state, settings);
  save();
  try {
    sessionStorage.setItem(IMPORTED_KEY, `匯入完成：${summary}。`);
  } catch {
    // 不能暫存時只是少一句完成訊息
  }
  location.reload(); // 重新整理，全部畫面才會套用新設定
}
$("backupCopy").onclick = async () => {
  const text = backupText();
  try {
    await navigator.clipboard.writeText(text);
    backupNote("已複製。到另一台打開這個網站的「選台」，在這裡按「從剪貼簿貼上」。");
  } catch {
    $("backupText").value = text;
    $("backupText").select();
    backupNote("瀏覽器不讓網頁直接複製。內容已放在上面的框並選取，請自己複製。", true);
  }
};
$("backupSave").onclick = () => {
  const url = URL.createObjectURL(new Blob([backupText()], { type: "application/json" }));
  const link = el("a", { href: url, download: `webradio-settings-${dateKey(new Date())}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  backupNote("已開始下載。把檔案傳到另一台，再按「選擇 JSON 檔」。");
};
$("backupPaste").onclick = async () => {
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    $("backupText").focus();
    return backupNote("瀏覽器不讓網頁讀取剪貼簿。請在上面的框長按（電腦按 Ctrl+V）貼上，再按「匯入」。", true);
  }
  $("backupText").value = text;
  importBackup(text);
};
$("backupOpen").onclick = () => $("backupFile").click();
$("backupFile").onchange = async (e) => {
  const [file] = e.target.files;
  if (!file) return;
  const text = file.size > 5e6 ? "" : await file.text().catch(() => "");
  e.target.value = ""; // 同一個檔案可以再選一次
  if (!text) return backupNote("讀不到這個檔案，請確認是匯出的 JSON 檔。", true);
  importBackup(text);
};
$("backupImport").onclick = () => importBackup($("backupText").value);
