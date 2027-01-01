/* 播放時先跳出地球儀，標出電台在哪裡。第一次播放或打開選台才載入 */

// 內建電台的國家：地區開頭不是外國名稱的都是台灣電台
const AREA_CODES = { 英國: "GB", 德國: "DE", 瑞士: "CH", 法國: "FR", 荷蘭: "NL", 日本: "JP", 美國: "US" };
const countryOf = (s) => {
  if (s.cc || s.area === "國際" || s.group === "我的電台") return s.cc;
  return Object.entries(AREA_CODES).find(([name]) => s.area.startsWith(name))?.[1] || "TW";
};
const countryName = new Intl.DisplayNames(["zh-Hant-TW"], { type: "region" });

// 點了電台：先跳出地球儀標出國家，同時開始連線；看完後地球儀慢慢縮小消失。
// 全程約 12 秒：拉近 6.2（慢慢放大，讓學生看清楚位置）、停留 3.4、縮回整顆地球 1.4、視窗縮小 1（連線慢時會等到開始播放才倒數）
const PLACE_TIME = 3400;
const GROW_TIME = 1000;
// 知道城市就拉近到城市；不知道的只標國家
function stationSpot(s, code) {
  const country = countryName.of(code);
  if (COUNTY_SHAPES[s.city]) {
    const points = COUNTY_SHAPES[s.city].map(([outer]) => outer).sort((a, b) => b.length - a.length)[0];
    const range = (k) => [Math.min(...points.map((p) => p[k])), Math.max(...points.map((p) => p[k]))];
    const [[west, east], [south, north]] = [range(0), range(1)];
    return { name: s.city, at: [(south + north) / 2, (west + east) / 2], span: Math.max(1, (north - south) * 1.7), detailed: true, county: s.city };
  }
  if (code === "TW") return { name: country, at: [23.7, 120.95], span: 5, detailed: true };
  if (CITY_AT[s.city]) return { name: s.city === country ? country : `${country} ${s.city}`, at: CITY_AT[s.city], span: 5, detailed: true };
  const [lat, lon, span] = COUNTRY_AT[code];
  return { name: country, at: [lat, lon], span, detailed: false };
}
const FLY_TIME = 6200;
const BACK_TIME = 1400;
let placeView = null;
let placeGlobe = null;
let placeReady = false;
let placeTimer = 0;
let placeRequest = 0;
// 慢慢放大或縮小；回傳動畫要花的時間
function scalePlace(growing) {
  const dialog = $("stationDialog");
  for (const animation of dialog.getAnimations()) animation.cancel();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  const frames = [{ transform: "scale(.05)", opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: "none", opacity: 1 }];
  dialog.animate(frames, { duration: GROW_TIME, easing: "ease-in-out", direction: growing ? "normal" : "reverse", fill: "forwards" });
  return GROW_TIME;
}
// 開始倒數後就一定會關，中途緩衝或斷線也不取消，才不會留下縮小的視窗擋住畫面
function closePlaceSoon() {
  if (placeTimer || !placeReady || status !== "playing") return;
  const shrink = () => {
    placeTimer = setTimeout(() => $("stationDialog").close(), scalePlace(false));
  };
  placeTimer = setTimeout(() => {
    if (!placeView || matchMedia("(prefers-reduced-motion: reduce)").matches) return shrink();
    placeView.flyBack(BACK_TIME); // 先縮回整顆地球，視窗再縮小消失
    placeTimer = setTimeout(shrink, BACK_TIME);
  }, PLACE_TIME);
}
function showPlace(s) {
  const code = countryOf(s);
  if (COUNTRY_AT[code]) showStationPlace(s, code);
  else $("stationDialog").close(); // 自己加的電台不知道在哪一國
}
async function showStationPlace(s, code) {
  clearTimeout(placeTimer);
  placeTimer = 0;
  placeReady = false;
  $("stationPlace").textContent = s.name;
  $("stationGlobe").hidden = false;
  const opened = $("stationDialog").open;
  if (!opened) $("stationDialog").showModal();
  const grown = new Promise((resolve) => setTimeout(resolve, scalePlace(true)));
  if (opened) for (const animation of $("stationDialog").getAnimations()) animation.finish(); // 換台時已經是最大，不必重來
  const request = ++placeRequest;
  try {
    placeGlobe ??= needMapCode().then(() => createGlobe($("stationGlobe"), () => {}, true));
    const globe = await placeGlobe;
    placeView = globe;
    if (request !== placeRequest) return;
    const spot = stationSpot(s, code);
    if (!opened) globe.reset();
    globe.show([{ code, name: spot.name, at: spot.at }]);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 分頁在背景時動畫會停住，所以另外設時間上限
    await Promise.race([
      globe.flyTo(code, spot.span, { ...spot, time: still ? 0 : FLY_TIME }),
      new Promise((resolve) => setTimeout(resolve, FLY_TIME + 500)),
    ]);
  } catch {
    placeGlobe = null;
    $("stationGlobe").hidden = true;
  }
  if (!opened) await grown; // 放大並拉近之後才開始算停留時間
  if (request !== placeRequest) return;
  placeReady = true;
  closePlaceSoon();
}
$("stationDialog").addEventListener("close", () => {
  if ($("stationDialog").open) return; // 關掉後馬上又點了別台
  clearTimeout(placeTimer);
  placeTimer = 0;
  placeReady = false;
});
