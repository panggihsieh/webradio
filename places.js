/* 天氣地點：3D 地圖選縣市、鄉鎮和地點，以及「我的家」。點地點才載入 */

let map = null; // 全台縣市
let townMap = null; // 縣市內的鄉鎮
let spotMap = null; // 鄉鎮內的地點
let picked = { county: "", town: "", spots: [] };
function pickCounty(county) {
  picked.county = county;
  picked.town = "";
  picked.townView = picked.spotView = null;
  map?.select(county);
  showHome();
  $("townTitle").textContent = county;
  $("townList").replaceChildren(
    ...TOWNS[county].map(([town]) => {
      const button = el("button", { type: "button", className: "box", textContent: town, onclick: () => pickTown(town) });
      if (county === state.county && town === state.town) button.setAttribute("aria-current", "true");
      return button;
    }),
  );
  $("townDialog").showModal();
  showTownMap(county);
}
// 下層地圖載入失敗時就收起來，照樣能用下方的清單選
async function showTownMap(county) {
  try {
    const shapes = await loadCounty("shapes", county);
    if (!shapes[TOWNS[county][0][0]]) throw new Error("shapes");
    await needMapCode();
    $("townMap").hidden = false;
    townMap ??= await createMap($("townMap"), pickTown);
    if (picked.county !== county) return;
    picked.townView = areaView(shapes);
    townMap.show(picked.townView);
    townMap.select(county === state.county ? state.town : null);
    showHome();
  } catch {
    $("townMap").hidden = true;
  }
}
async function showSpotMap(county, town, spots) {
  try {
    const [shapes, villages] = await Promise.all([loadCounty("shapes", county), loadCounty("villages", county)]);
    if (!shapes[town]) throw new Error("shapes");
    await needMapCode();
    $("spotMap").hidden = false;
    spotMap ??= await createMap($("spotMap"), chooseSpot);
    if (picked.county !== county || picked.town !== town) return;
    picked.villages = villages[town] || {};
    const hasVillages = Object.keys(picked.villages).length > 0;
    picked.spotView = areaView(hasVillages ? picked.villages : { [town]: shapes[town] }, spots, shapes[town]);
    spotMap.show(picked.spotView);
    markSpot();
  } catch {
    $("spotMap").hidden = true;
  }
}
/* 我的家：各層地圖都標出來，並用文字說明相對位置 */
const homeName = () => `${state.home.county}${state.home.town}${state.home.spot}`;
const DIRECTIONS = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
// 從 a 看 b 的方向和直線距離
function bearing([latA, lonA], [latB, lonB]) {
  const north = (latB - latA) * 111;
  const east = (lonB - lonA) * 111.3 * Math.cos((((latA + latB) / 2) * Math.PI) / 180);
  const km = Math.hypot(north, east);
  const way = DIRECTIONS[(Math.round(Math.atan2(east, north) / (Math.PI / 4)) + 8) % 8];
  return { km, text: `${way}方，直線約 ${km < 10 ? km.toFixed(1) : Math.round(km)} 公里` };
}
const townAt = (county, town) => TOWNS[county].find(([name]) => name === town).slice(1);
function countyAt(county) {
  const towns = TOWNS[county];
  return [1, 2].map((k) => towns.reduce((sum, t) => sum + t[k], 0) / towns.length);
}
function pickedPlace() {
  const spot = picked.spots.find(([name]) => name === picked.choice);
  return { county: picked.county, town: picked.town, spot: spot?.[0] || "", at: spot ? [spot[1], spot[2]] : townAt(picked.county, picked.town) };
}
function showHome() {
  const { home } = state;
  const point = home && [home.at[1], home.at[0]];
  if (map) map.setHome(home && taiwanView().locate(point, home.county), home?.county);
  $("mapHome").textContent = home ? `我的家：${homeName()}` : "選好地點後可以按「設為我的家」，地圖上就會標出來。";
  if (!picked.county) return;

  const sameCounty = home?.county === picked.county;
  if (townMap && picked.townView) townMap.setHome(sameCounty ? picked.townView.locate(point, home.town) : null, home?.town);
  $("townHome").textContent = !home
    ? ""
    : sameCounty
      ? `我的家：${home.town}${home.spot}`
      : `我的家（${homeName()}）在${picked.county}的${bearing(countyAt(picked.county), home.at).text}。`;
  if (!picked.town) return;

  const sameTown = sameCounty && home.town === picked.town;
  if (spotMap && picked.spotView) spotMap.setHome(sameTown ? picked.spotView.locate(point, "") : null);
  const place = pickedPlace();
  const isHome = sameTown && home.spot === place.spot;
  $("spotHome").textContent = !home ? "" : isHome ? "這裡就是我的家。" : `${place.spot || place.town}在我的家（${sameTown ? home.spot || home.town : homeName()}）的${bearing(home.at, place.at).text}。`;
  $("setHome").textContent = isHome ? "取消我的家" : "設為我的家";
  $("setHome").setAttribute("aria-pressed", isHome);
}
$("setHome").onclick = () => {
  state.home = $("setHome").getAttribute("aria-pressed") === "true" ? null : pickedPlace();
  save();
  showHome();
};

// 在地圖上標出地點，並把它所在的村里塗色當作大概範圍
function markSpot() {
  const spot = picked.spots.find(([name]) => name === picked.choice);
  const village = spot && areaContaining(picked.villages || {}, [spot[2], spot[1]]);
  spotMap?.select(picked.choice, village);
  $("spotNote").textContent = village
    ? `${spot[0]}位在${picked.town}${village}。塗色處是${village}的範圍，只表示大概位置，不是${spot[0]}的正式界線。`
    : "點地圖上的小點，或從下方清單選地點，會標出它所在的村里。";
  showHome();
}
// 從地圖或清單選了一個地點
function chooseSpot(name) {
  picked.choice = name === picked.town ? "" : name;
  $("placeSearch").value = "";
  renderSpots();
  markSpot();
}

const countyFiles = {}; // 每個縣市的地點（places）和界線（shapes）只下載一次
function loadCounty(kind, county) {
  const path = `data/${kind}/${Object.keys(TOWNS).indexOf(county)}.json`;
  countyFiles[path] ??= fetch(path)
    .then((response) => (response.ok ? response.json() : Promise.reject()))
    .catch(() => {
      delete countyFiles[path];
      return {};
    });
  return countyFiles[path];
}
async function pickTown(town) {
  const { county } = picked;
  picked.town = town;
  picked.spots = [];
  picked.villages = {};
  picked.spotView = null;
  $("spotNote").textContent = "";
  $("placeTitle").textContent = `${town}：選擇地點`;
  $("placeSearch").value = "";
  $("placeSearch").hidden = true;
  const here = county === state.county && town === state.town;
  picked.choice = (here && state.spot?.[0]) || "";
  renderSpots();
  $("placeDialog").showModal();
  const spots = (await loadCounty("places", county))[town] || [];
  if (picked.county !== county || picked.town !== town) return;
  picked.spots = spots;
  $("placeSearch").hidden = !spots.length;
  renderSpots();
  showSpotMap(county, town, spots);
}
function renderSpots() {
  const query = $("placeSearch").value.trim();
  const option = (value, text) =>
    el(
      "label",
      {},
      el("input", { type: "radio", name: "spot", value, defaultChecked: value === picked.choice, onchange: () => ((picked.choice = value), markSpot()) }),
      el("span", { textContent: text }),
    );
  const names = picked.spots.map(([name]) => name).filter((name) => name.includes(query));
  $("placeList").replaceChildren(
    ...(query ? [] : [option("", `整個${picked.town}`)]),
    ...names.map((name) => option(name, name)),
    ...(query && !names.length ? [el("p", { className: "empty", textContent: "找不到這個地點。" })] : []),
  );
}
$("placeSearch").oninput = renderSpots;
async function openPlaces() {
  $("mapDialog").showModal();
  try {
    await needMapCode();
    if (!map) {
      map = await createMap($("map"), pickCounty);
      map.show(taiwanView());
    }
    map.select(state.county);
    showHome();
  } catch {
    // 地圖載入失敗（離線或不支援 3D）時，改用縣市按鈕
    const buttons = Object.keys(TOWNS).map((name) =>
      el("button", { type: "button", className: "box", textContent: name, onclick: () => pickCounty(name) }),
    );
    $("map").replaceChildren(
      el("p", { className: "empty", textContent: "3D 地圖無法載入，請直接點選縣市。" }),
      el("div", { className: "towns" }, ...buttons),
    );
  }
}
$("townDialog").onclose = () => map?.select(state.county);
$("placeForm").onsubmit = (e) => {
  e.preventDefault();
  state.county = picked.county;
  state.town = picked.town;
  state.spot = picked.spots.find(([name]) => name === picked.choice) || null;
  save();
  renderPlace();
  for (const id of ["placeDialog", "townDialog", "mapDialog"]) $(id).close();
  loadForecast();
};
