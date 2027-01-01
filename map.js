"use strict";

// 3D 地圖：台灣縣市、縣市內的鄉鎮、鄉鎮內的地點共用。three.js 只在第一次打開地圖時下載。
const THREE_SRC = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js";

// 縣市名稱的位置 [經度, 緯度]，沒列的放在正中央。小縣市放到旁邊海上，再拉一條線指回去
const LABEL_AT = {
  基隆市: [121.88, 25.4],
  台北市: [121.35, 25.5],
  新北市: [121.72, 24.93],
  新竹市: [120.45, 24.95],
  嘉義市: [119.85, 23.3],
  嘉義縣: [120.62, 23.45],
  澎湖縣: [119.5, 23.85],
  雲林縣: [120.38, 23.76],
  桃園市: [121.2, 24.95],
  新竹縣: [121.17, 24.68],
  苗栗縣: [120.93, 24.46],
};
// 離島離本島太遠，移近並放大，只表示位置：{ 原中心, 新中心, 倍率 }
const MOVED = {
  金門縣: { from: [118.38, 24.45], to: [119.5, 24.5], scale: 1.7 },
  連江縣: { from: [120.0, 26.17], to: [119.8, 25.4], scale: 1.7 },
};

// 顏色寫在 style.css 的各個主題裡
const REGION = Object.fromEntries(
  [
    ["--north", "基隆市 台北市 新北市 桃園市 新竹市 新竹縣 苗栗縣"],
    ["--central", "台中市 彰化縣 南投縣 雲林縣 嘉義市 嘉義縣"],
    ["--south", "台南市 高雄市 屏東縣"],
    ["--east", "宜蘭縣 花蓮縣 台東縣"],
    ["--islands", "澎湖縣 金門縣 連江縣"],
  ].flatMap(([region, names]) => names.split(" ").map((name) => [name, region])),
);

const HOME_MARK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.500L2 11.500h3V21h5.500v-6h3v6H19v-9.500h3z"/></svg><b>我的家</b>';
const COS_LAT = 0.916; // 台灣緯度上，經度一度的寬度相對於緯度一度
const TOWN_COLORS = ["--north", "--central", "--east", "--islands"];
// 烏坵離金門太遠，移近並放大，只表示位置
const MOVED_TOWNS = { 烏坵鄉: { from: [119.45, 24.99], to: [118.55, 24.56], scale: 3 } };

function movedPoint(move, [lon, lat]) {
  if (!move) return [lon, lat];
  return [move.to[0] + (lon - move.from[0]) * move.scale, move.to[1] + (lat - move.from[1]) * move.scale];
}

// 全台縣市
function taiwanView() {
  const project = (name, point) => {
    const [lon, lat] = movedPoint(MOVED[name], point);
    return [(lon - 120.75) * COS_LAT, lat - 23.7];
  };
  return {
    width: 2.9,
    height: 3.6,
    look: [-0.1, -0.07],
    locate: (point, county) => project(county, point),
    items: Object.entries(COUNTY_SHAPES).map(([name, polygons]) => ({
      name,
      color: REGION[name],
      polygons: polygons.map((rings) => rings.map((ring) => ring.map((p) => project(name, p)))),
      anchor: LABEL_AT[name] && project(name, LABEL_AT[name]),
      leader: ["基隆市", "台北市", "新竹市", "嘉義市"].includes(name),
    })),
  };
}

function insideRing([x, y], ring) {
  let inside = false;
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
    const [[xi, yi], [xk, yk]] = [ring[i], ring[k]];
    if (yi > y !== yk > y && x < ((xk - xi) * (y - yi)) / (yk - yi) + xi) inside = !inside;
  }
  return inside;
}
// 這個座標落在哪一塊
function areaContaining(shapes, [lon, lat]) {
  return Object.keys(shapes).find((name) => shapes[name].some(([outer]) => insideRing([lon, lat], outer)));
}

// 某縣市的鄉鎮，或某鄉鎮的村里加上裡面的地點；依範圍自動放大到差不多的大小。
// frame 是要對準的範圍（多邊形），超出的無人島不畫
function areaView(shapes, spots = [], frame = null) {
  if (frame) {
    const points = frame.flatMap(([outer]) => outer);
    const near = (k, v) => v > Math.min(...points.map((p) => p[k])) - 0.02 && v < Math.max(...points.map((p) => p[k])) + 0.02;
    const kept = Object.entries(shapes).map(([name, polygons]) => [name, polygons.filter(([outer]) => near(0, outer[0][0]) && near(1, outer[0][1]))]);
    shapes = Object.fromEntries(kept.filter(([, polygons]) => polygons.length));
  }
  const place = (name, point) => {
    const [lon, lat] = movedPoint(Object.keys(shapes).length > 1 && MOVED_TOWNS[name], point);
    return [lon * COS_LAT, lat];
  };
  const items = Object.entries(shapes).map(([name, polygons], i) => ({
    name,
    color: TOWN_COLORS[i % TOWN_COLORS.length],
    polygons: polygons.map((rings) => rings.map((ring) => ring.map((p) => place(name, p)))),
  }));
  const all = items.flatMap((item) => item.polygons.flat(2));
  const [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
  const [y0, y1] = [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const scale = 3 / Math.max(x1 - x0, y1 - y0);
  const fit = ([x, y]) => [(x - (x0 + x1) / 2) * scale, (y - (y0 + y1) / 2) * scale];
  for (const item of items) item.polygons = item.polygons.map((rings) => rings.map((ring) => ring.map(fit)));
  return {
    width: (x1 - x0) * scale + 0.3,
    height: (y1 - y0) * scale,
    look: [0, 0],
    crowded: true,
    locate: (point, town) => fit(place(town, point)),
    items,
    spots: spots.map(([name, lat, lon]) => ({ name, at: fit(place("", [lon, lat])) })),
  };
}

// 回傳 { show(view) 換地圖, select(name, around) 標出選到的區塊或地點，around 是地點所在的村里，
// setHome(at) 標出我的家（畫面座標，由 view.locate 算出；null 表示不在這張圖上） }；點到區塊或地點時呼叫 onPick(名稱)
async function createMap(container, onPick) {
  const THREE = await import(THREE_SRC);
  const DEPTH = 0.13;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const labels = document.createElement("div");
  labels.className = "map-labels";
  container.replaceChildren(renderer.domElement, labels);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const land = new THREE.Group();
  const turn = { x: -0.6, z: -0.12 };
  scene.add(land, new THREE.AmbientLight(0xffffff, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-3, -2, 5);
  scene.add(sun);
  const lineMaterial = new THREE.LineBasicMaterial();
  const dotMaterial = new THREE.PointsMaterial({ size: 5, sizeAttenuation: false });
  const pinMaterial = new THREE.MeshLambertMaterial();

  let view = null;
  let areas = [];
  let spots = [];
  let pin = null;
  let home = null;
  const homeLabel = document.createElement("span");
  homeLabel.className = "home-mark";
  homeLabel.innerHTML = HOME_MARK;
  homeLabel.hidden = true;
  const linkMaterial = new THREE.MeshBasicMaterial();
  const homeLink = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.009), linkMaterial); // 從家連到選到的地點
  let selected = null;
  let around = null;
  let hovered = null;
  let frame = 0;

  function makeLabel(name) {
    const label = document.createElement("button");
    label.type = "button";
    label.textContent = name;
    label.onclick = () => onPick(name);
    labels.append(label);
    return label;
  }
  function makeArea({ name, color, polygons, anchor, leader }) {
    const group = new THREE.Group();
    const top = new THREE.MeshBasicMaterial();
    const side = new THREE.MeshLambertMaterial();
    const toVectors = (ring) => ring.map((p) => new THREE.Vector2(...p));
    const shapes = polygons.map(([outer, ...holes]) => {
      const shape = new THREE.Shape(toVectors(outer));
      shape.holes = holes.map((hole) => new THREE.Path(toVectors(hole)));
      return shape;
    });
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shapes, { depth: DEPTH, bevelEnabled: false }), [top, side]);
    group.add(mesh);
    for (const ring of polygons.flat()) {
      const points = ring.map(([x, y]) => new THREE.Vector3(x, y, DEPTH + 0.003));
      group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), lineMaterial));
    }
    land.add(group);

    // 名稱放在最大一塊的正中央，才不會落在海上
    const box = new THREE.Box2().setFromPoints(toVectors(polygons[0][0]));
    if (!view.crowded) for (const [outer] of polygons) toVectors(outer).forEach((v) => box.expandByPoint(v));
    const middle = box.getCenter(new THREE.Vector2());
    const center = new THREE.Vector3(middle.x, middle.y, DEPTH);
    const at = anchor ? new THREE.Vector3(...anchor, DEPTH) : center;
    if (leader) {
      const points = [at, center.clone().setZ(DEPTH + 0.01)];
      land.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), lineMaterial));
    }
    const area = { name, color, group, mesh, top, side, anchor: at, label: makeLabel(name), size: box.getSize(new THREE.Vector2()).length() };
    mesh.userData.area = area;
    area.label.onpointerenter = () => hover(area);
    area.label.onpointerleave = () => hover(null);
    return area;
  }

  const draw = () => {
    frame ||= requestAnimationFrame(render);
  };
  const toScreen = (vector) => {
    const p = vector.applyMatrix4(land.matrixWorld).project(camera);
    return [((p.x + 1) / 2) * container.clientWidth, ((1 - p.y) / 2) * container.clientHeight];
  };
  function render() {
    frame = 0;
    if (!view) return;
    land.rotation.set(turn.x, 0, turn.z);
    let moving = false;
    for (const a of areas) {
      const target = view.spots?.length ? 0 : a.name === selected ? 0.14 : a === hovered ? 0.08 : 0;
      const gap = target - a.group.position.z;
      a.group.position.z = Math.abs(gap) < 0.002 ? target : a.group.position.z + gap * 0.25;
      moving ||= a.group.position.z !== target;
    }
    renderer.render(scene, camera);

    // 名稱太擠時先留選到的和面積大的，其餘靠下方清單
    const used = [];
    const order = view.crowded ? [...areas].sort((a, b) => (b.name === selected) - (a.name === selected) || (b === hovered) - (a === hovered) || b.size - a.size) : areas;
    for (const a of order) {
      const [x, y] = toScreen(a.anchor.clone().add(a.group.position));
      a.label.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
      if (!view.crowded || spots.length) continue;
      const w = a.label.offsetWidth / 2;
      const h = a.label.offsetHeight / 2;
      const clash = used.some((u) => Math.abs(u.x - x) < u.w + w && Math.abs(u.y - y) < (u.h + h) * 0.8);
      a.label.style.visibility = clash ? "hidden" : "";
      if (!clash) used.push({ x, y, w, h });
    }
    if (pin?.visible) {
      const [x, y] = toScreen(pin.position.clone().setZ(DEPTH + 0.5));
      pin.userData.label.style.transform = `translate(-50%, -100%) translate(${x}px, ${y}px)`;
      // 村里名稱放在圖釘下方，不會和地點名稱疊在一起
      const village = areas.find((a) => a.name === around);
      const [vx, vy] = toScreen(pin.position.clone());
      if (village) village.label.style.transform = `translate(-50%, 0) translate(${vx}px, ${vy + 8}px)`;
    }
    if (home) {
      const own = areas.find((a) => !spots.length && a.name === home.area);
      const [x, y] = toScreen(new THREE.Vector3(...home.at, DEPTH + (own?.group.position.z || 0)));
      homeLabel.style.transform = `translate(-50%, -100%) translate(${x}px, ${y}px)`;
    }
    if (moving) draw();
  }
  function placeHome() {
    homeLabel.hidden = !home;
    homeLink.visible = Boolean(home && pin?.visible);
    if (homeLink.visible) {
      const [dx, dy] = [pin.position.x - home.at[0], pin.position.y - home.at[1]];
      homeLink.position.set(home.at[0] + dx / 2, home.at[1] + dy / 2, DEPTH + 0.012);
      homeLink.rotation.z = Math.atan2(dy, dx);
      homeLink.scale.x = Math.hypot(dx, dy) || 0.001;
    }
  }
  function paint() {
    const css = getComputedStyle(document.documentElement);
    const color = (name) => css.getPropertyValue(name).trim();
    lineMaterial.color.set(color("--border"));
    dotMaterial.color.set(color("--ink"));
    pinMaterial.color.set(color("--red"));
    linkMaterial.color.set(color("--red"));
    for (const a of areas) {
      const on = !spots.length && a.name === selected;
      a.top.color.set(color(on ? "--red" : !spots.length ? a.color : a.name === around ? "--mark" : "--north"));
      a.side.color.copy(a.top.color).multiplyScalar(0.6);
      if (a === hovered && !on) a.top.color.lerp(new THREE.Color("#ffffff"), 0.35);
      a.label.classList.toggle("on", on);
    }
    draw();
  }
  function hover(area) {
    if (hovered === area) return;
    hovered = area;
    renderer.domElement.style.cursor = area ? "pointer" : "grab";
    paint();
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h || !view) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // 讓地圖的寬和高都放得進畫面
    const half = Math.tan((camera.fov / 2) * (Math.PI / 180));
    camera.position.set(...view.look, Math.max(view.height / (2 * half), view.width / (2 * half * camera.aspect)));
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(container);

  const ray = new THREE.Raycaster();
  const areaAt = (e) => {
    const box = renderer.domElement.getBoundingClientRect();
    const point = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    ray.setFromCamera(point, camera);
    return ray.intersectObjects(areas.map((a) => a.mesh))[0]?.object.userData.area || null;
  };
  const spotAt = (e) => {
    const box = renderer.domElement.getBoundingClientRect();
    let best = { gap: 28 };
    for (const spot of spots) {
      const [x, y] = toScreen(new THREE.Vector3(...spot.at, DEPTH));
      const gap = Math.hypot(x - (e.clientX - box.left), y - (e.clientY - box.top));
      if (gap < best.gap) best = { gap, spot };
    }
    return best.spot;
  };
  let drag = null;
  const canvas = renderer.domElement;
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, y: e.clientY, tx: turn.x, tz: turn.z, moved: false };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return e.pointerType === "mouse" && !spots.length && hover(areaAt(e));
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.moved ||= Math.hypot(dx, dy) > 6;
    if (!drag.moved) return;
    turn.z = Math.max(-0.9, Math.min(0.9, drag.tz + dx * 0.006));
    turn.x = Math.max(-1.05, Math.min(0, drag.tx + dy * 0.006));
    draw();
  };
  canvas.onpointerup = (e) => {
    const hit = drag && !drag.moved && (spots.length ? spotAt(e) : areaAt(e));
    drag = null;
    if (hit) onPick(hit.name);
  };
  canvas.onpointercancel = () => (drag = null);
  canvas.onpointerleave = () => !drag && hover(null);

  function select(name, village = null) {
    selected = name;
    around = village;
    hovered = null;
    if (spots.length) for (const a of areas) a.label.hidden = a.name !== around;
    const spot = spots.find((s) => s.name === name);
    if (pin) {
      pin.visible = Boolean(spot);
      pin.userData.label.hidden = !spot;
      if (spot) {
        pin.position.set(...spot.at, DEPTH);
        pin.userData.label.textContent = name;
      }
    }
    placeHome();
    paint();
  }
  return {
    show(next) {
      view = next;
      selected = around = hovered = pin = home = null;
      land.traverse((node) => node.geometry?.dispose());
      for (const a of areas) [a.top, a.side].forEach((material) => material.dispose());
      land.clear();
      labels.replaceChildren(homeLabel);
      homeLabel.classList.toggle("icon-only", !view.crowded); // 全台地圖的縣市名稱很密，只放房子圖示
      land.add(homeLink);
      placeHome();
      areas = view.items.map(makeArea);
      spots = view.spots || [];
      if (spots.length) {
        for (const { label } of areas) {
          label.hidden = true;
          label.onclick = null; // 村里只是標示，不能選
          label.tabIndex = -1;
          label.className = "village";
        }
        const points = spots.map((s) => new THREE.Vector3(...s.at, DEPTH + 0.006));
        land.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(points), dotMaterial));
        pin = new THREE.Group();
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.3, 20), pinMaterial);
        cone.rotation.x = -Math.PI / 2;
        cone.position.z = 0.15;
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 14), pinMaterial);
        ball.position.z = 0.34;
        pin.add(cone, ball);
        pin.visible = false;
        pin.userData.label = makeLabel("");
        pin.userData.label.className = "on";
        pin.userData.label.hidden = true;
        land.add(pin);
      }
      paint();
      resize();
    },
    select,
    setHome(at, area) {
      home = at && { at, area };
      placeHome();
      draw();
    },
  };
}

// 選台用的地球儀。show(countries) 放上各國 [{ code, name, count, at: [緯度, 經度] }]，select(code) 轉到那一國
// near 為真時可以拉近到城市，並改用較精細的海岸線
// 陸地的面：data/land*.json 是切成小塊的多邊形，座標是 0.01 度的整數、逐點記差值；place(經度, 緯度) 回傳球面上的點
function landGeometry(THREE, pieces, place) {
  const points = [];
  const faces = [];
  for (const piece of pieces) {
    const rings = piece.map((flat) => {
      const ring = [];
      let x = 0;
      let y = 0;
      for (let i = 0; i < flat.length; i += 2) ring.push(new THREE.Vector2((x += flat[i]) / 100, (y += flat[i + 1]) / 100));
      return ring;
    });
    const base = points.length;
    points.push(...rings.flat().map((p) => place(p.x, p.y)));
    for (const face of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) faces.push(...face.map((i) => base + i));
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(points.flatMap((p) => p.clone().normalize().toArray()), 3));
  geometry.setIndex(faces);
  return geometry;
}
async function createGlobe(container, onPick, near = false) {
  const load = (name) => fetch(`data/${name}.json`).then((response) => (response.ok ? response.json() : Promise.reject(new Error(name))));
  const [THREE, outlines, details, land, nearLand] = await Promise.all([
    import(THREE_SRC),
    load(near ? "world-mid" : "world"),
    near ? load("near") : [],
    near ? load("land-mid") : load("land").then((pieces) => [pieces, []]), // [一直顯示的, 拉近後換成精細版的]
    near ? load("land-near") : [],
  ]);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  const labels = document.createElement("div");
  labels.className = "map-labels";
  const zoomBar = document.createElement("div");
  zoomBar.className = "map-zoom";
  const key = document.createElement("p");
  key.className = "map-key";
  key.innerHTML = '<i class="land"></i>陸地 <i class="sea"></i>海洋';
  container.replaceChildren(canvas, labels, key, zoomBar);

  const RAD = Math.PI / 180;
  const FAR = 4.1;
  const NEAR = near ? 1.03 : 2;
  const CLOSE = 1.6; // 比這更近就換成精細的海岸線
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  const globe = new THREE.Group();
  scene.add(globe, new THREE.AmbientLight(0xffffff, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-3, 3, 4);
  scene.add(sun);
  const onSphere = ([lat, lon], r) =>
    new THREE.Vector3(Math.cos(lat * RAD) * Math.sin(lon * RAD) * r, Math.sin(lat * RAD) * r, Math.cos(lat * RAD) * Math.cos(lon * RAD) * r);

  const sea = new THREE.MeshLambertMaterial();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), sea);
  ball.renderOrder = -2;
  globe.add(ball);
  // 陸地直接畫在海洋上面，背面那半球因為面朝後方，不會畫出來
  const landMaterial = new THREE.MeshLambertMaterial({ depthTest: false, depthWrite: false });
  const addLand = (pieces) => {
    const mesh = new THREE.Mesh(landGeometry(THREE, pieces, (lon, lat) => onSphere([lat, lon], 1)), landMaterial);
    mesh.renderOrder = -1;
    globe.add(mesh);
    return mesh;
  };
  addLand(land[0]);
  const farLand = addLand(land[1]);
  const closeLand = addLand(nearLand);
  const lineMaterial = new THREE.LineBasicMaterial();
  const drawLines = (lines, r) => {
    const points = [];
    for (const line of lines) {
      for (let i = 1; i < line.length; i++) {
        const [[x0, y0], [x1, y1]] = [line[i - 1], line[i]];
        const parts = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) || 1; // 很長的直線要分段，才會貼著球面
        for (let k = 0; k < parts; k++) {
          for (const t of [k / parts, (k + 1) / parts]) points.push(onSphere([y0 + (y1 - y0) * t, x0 + (x1 - x0) * t], r));
        }
      }
    }
    const mesh = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), lineMaterial);
    globe.add(mesh);
    return mesh;
  };
  const farLines = drawLines(outlines, near ? 1.0012 : 1.003);
  const counties = near ? Object.values(COUNTY_SHAPES).flat(2) : [];
  const nearLines = drawLines([...details, ...counties], 1.0008);
  // 台灣的縣市可以整塊塗色
  const areaMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  let area = null;
  function countyMesh(names, material, r) {
    const shapes = names.flatMap((name) => COUNTY_SHAPES[name]).map(([outer, ...holes]) => {
      const shape = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
      shape.holes = holes.map((ring) => new THREE.Path(ring.map(([x, y]) => new THREE.Vector2(x, y))));
      return shape;
    });
    const geometry = new THREE.ShapeGeometry(shapes);
    const at = geometry.attributes.position;
    for (let i = 0; i < at.count; i++) {
      const p = onSphere([at.getY(i), at.getX(i)], r);
      at.setXYZ(i, p.x, p.y, p.z);
      geometry.attributes.normal.setXYZ(i, p.x, p.y, p.z);
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    if (material === landMaterial) mesh.renderOrder = -1;
    globe.add(mesh);
    return mesh;
  }
  if (near) countyMesh(Object.keys(COUNTY_SHAPES), landMaterial, 1.0003);
  function fillCounty(name) {
    if (area) {
      globe.remove(area);
      area.geometry.dispose();
    }
    area = COUNTY_SHAPES[name] ? countyMesh([name], areaMaterial, 1.0006) : null;
  }
  const dotShape = new THREE.SphereGeometry(0.02, 14, 10);
  const dotMaterial = new THREE.MeshBasicMaterial();

  let countries = [];
  let selected = null;
  let distance = FAR;
  let closeUp = false; // 這個位置附近有沒有精細的海岸線
  let frame = 0;
  const now = { x: 0.4, y: -2.1 }; // 一開始面向台灣
  let goal = null;
  let flight = null; // 轉過去並拉近：{ from, to, start, time, done }
  const draw = () => {
    frame ||= requestAnimationFrame(render);
  };
  function endFlight() {
    const { done } = flight;
    flight = null;
    done();
  }
  function fly() {
    const t = Math.min(1, (performance.now() - flight.start) / flight.time);
    const ease = (v) => v * v * (3 - 2 * v);
    const turn = ease(Math.min(1, t / 0.6)); // 先轉到位，再往下拉近
    const drop = ease(Math.max(0, (t - flight.delay) / (1 - flight.delay)));
    const { from, to } = flight;
    now.x = from.x + (to.x - from.x) * turn;
    now.y = from.y + (to.y - from.y) * turn;
    // 從一個城市飛到另一個城市時，中途先拉高再降下
    const [low, high] = [Math.log(from.height), Math.log(to.height)];
    const peak = Math.log(Math.max(0.05, Math.hypot(to.x - from.x, to.y - from.y) * 2));
    const lift = Math.max(0, peak - (low + high) / 2) * Math.sin(Math.PI * t);
    distance = 1 + Math.min(FAR - 1, Math.exp(low + (high - low) * drop + lift));
    if (t < 1) draw();
    else endFlight();
  }
  function render() {
    frame = 0;
    if (flight) fly();
    if (goal) {
      const gapX = goal.x - now.x;
      const gapY = goal.y - now.y;
      const done = Math.abs(gapX) + Math.abs(gapY) < 0.004;
      now.x = done ? goal.x : now.x + gapX * 0.16;
      now.y = done ? goal.y : now.y + gapY * 0.16;
      if (done) goal = null;
      else draw();
    }
    globe.rotation.set(now.x, now.y, 0);
    camera.position.z = distance;
    camera.near = Math.min(0.1, (distance - 1) * 0.4);
    camera.updateProjectionMatrix();
    const close = near && distance < CLOSE && closeUp;
    nearLines.visible = close;
    farLines.visible = !close;
    closeLand.visible = close;
    farLand.visible = !close;
    for (const c of countries) c.dot.scale.setScalar((c.code === selected ? 1.7 : 1) * ((distance - 1) / (FAR - 1)));
    renderer.render(scene, camera);

    const { clientWidth: w, clientHeight: h } = container;
    const used = [];
    const order = [...countries].sort((a, b) => (b.code === selected) - (a.code === selected) || b.count - a.count);
    for (const c of order) {
      const world = c.dot.position.clone().applyMatrix4(globe.matrixWorld);
      c.front = world.z > 1 / distance + 0.04 * Math.min(1, distance - 1); // 背面的不顯示
      const p = world.project(camera);
      c.x = ((p.x + 1) / 2) * w;
      c.y = ((1 - p.y) / 2) * h;
      const y = c.y - 20;
      const half = c.label.offsetWidth / 2;
      const clash = !c.front || used.some((u) => Math.abs(u.x - c.x) < u.half + half && Math.abs(u.y - y) < 24);
      c.label.style.visibility = clash ? "hidden" : "";
      c.label.style.transform = `translate(-50%, -50%) translate(${c.x}px, ${y}px)`;
      if (!clash) used.push({ x: c.x, y, half });
    }
  }
  function zoom(factor) {
    if (flight) endFlight();
    distance = Math.max(NEAR, Math.min(FAR, 1 + (distance - 1) * factor));
    draw();
  }
  for (const [text, name, factor] of [["＋", "放大", 0.65], ["－", "縮小", 1.5]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.setAttribute("aria-label", name);
    button.onclick = () => zoom(factor);
    zoomBar.append(button);
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // 直立的窄畫面改以寬度為準，整顆球才放得進去
    camera.fov = w < h ? (2 * Math.atan(Math.tan(15 * RAD) / camera.aspect)) / RAD : 30;
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(container);

  let drag = null;
  canvas.onpointerdown = (e) => {
    goal = null;
    if (flight) endFlight();
    drag = { x: e.clientX, y: e.clientY, tx: now.x, ty: now.y, moved: false };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.moved ||= Math.hypot(dx, dy) > 6;
    if (!drag.moved) return;
    const speed = (0.006 * (distance - 1)) / (FAR - 1);
    now.y = drag.ty + dx * speed;
    now.x = Math.max(-1.4, Math.min(1.4, drag.tx + dy * speed));
    draw();
  };
  canvas.onpointerup = (e) => {
    const tapped = drag && !drag.moved;
    drag = null;
    if (!tapped) return;
    const box = canvas.getBoundingClientRect();
    const gap = (c) => Math.hypot(c.x - (e.clientX - box.left), c.y - (e.clientY - box.top));
    const near = countries.filter((c) => c.front && gap(c) < 30).sort((a, b) => gap(a) - gap(b))[0];
    if (near) onPick(near.code);
  };
  canvas.onpointercancel = () => (drag = null);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoom(e.deltaY > 0 ? 1.15 : 0.87);
  }, { passive: false });

  function paint() {
    const css = getComputedStyle(document.documentElement);
    const color = (name) => css.getPropertyValue(name).trim();
    sea.color.set(color("--ocean"));
    lineMaterial.color.set(color("--border"));
    dotMaterial.color.set(color("--red"));
    areaMaterial.color.set(color("--mark"));
    landMaterial.color.set(color("--land"));
    for (const c of countries) c.label.classList.toggle("on", c.code === selected);
    draw();
  }
  resize();
  return {
    show(list) {
      for (const c of countries) globe.remove(c.dot);
      labels.replaceChildren();
      countries = list.map((c) => {
        const dot = new THREE.Mesh(dotShape, dotMaterial);
        dot.position.copy(onSphere(c.at, 1.004));
        globe.add(dot);
        const label = document.createElement("button");
        label.type = "button";
        label.textContent = c.count ? `${c.name} ${c.count}` : c.name;
        label.onclick = () => onPick(c.code);
        labels.append(label);
        return { ...c, dot, label };
      });
      paint();
    },
    select(code) {
      selected = code;
      const c = countries.find((item) => item.code === code);
      if (c) {
        const y = -c.at[1] * RAD;
        goal = { x: c.at[0] * RAD, y: y + Math.round((now.y - y) / (2 * Math.PI)) * 2 * Math.PI }; // 走近的那一邊
      }
      paint();
    },
    // 轉到選定的點並拉近，畫面上下約看得到 span 度；time 是毫秒，飛完才算完成
    flyTo(code, span, { detailed, county, time }) {
      this.select(code);
      const to = { ...goal, height: Math.max(NEAR - 1, Math.min(FAR - 1, (span / 2) * RAD / Math.tan(15 * RAD))) };
      goal = null;
      closeUp = detailed;
      fillCounty(county);
      if (flight) endFlight();
      return new Promise((done) => {
        flight = { from: { ...now, height: distance - 1 }, to, start: performance.now(), time: Math.max(1, time), delay: 0.25, done };
        draw();
      });
    },
    // 原地拉遠，回到看得見整顆地球
    flyBack(time) {
      if (flight) endFlight();
      flight = { from: { ...now, height: distance - 1 }, to: { ...now, height: FAR - 1 }, start: performance.now(), time, delay: 0, done() {} };
      draw();
    },
    reset() {
      distance = FAR;
    },
  };
}
