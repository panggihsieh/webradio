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
    items: Object.entries(COUNTY_SHAPES).map(([name, polygons]) => ({
      name,
      color: REGION[name],
      polygons: polygons.map((rings) => rings.map((ring) => ring.map((p) => project(name, p)))),
      anchor: LABEL_AT[name] && project(name, LABEL_AT[name]),
      leader: ["基隆市", "台北市", "新竹市", "嘉義市"].includes(name),
    })),
  };
}

// 某縣市的鄉鎮，或單一鄉鎮加上裡面的地點；依範圍自動放大到差不多的大小
function areaView(shapes, spots = []) {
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
    items,
    spots: spots.map(([name, lat, lon]) => ({ name, at: fit(place("", [lon, lat])) })),
  };
}

// 回傳 { show(view) 換地圖, select(name) 標出選到的區塊或地點 }；點到區塊或地點時呼叫 onPick(名稱)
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
  let selected = null;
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
      if (!view.crowded) continue;
      const w = a.label.offsetWidth / 2;
      const h = a.label.offsetHeight / 2;
      const clash = used.some((u) => Math.abs(u.x - x) < u.w + w && Math.abs(u.y - y) < (u.h + h) * 0.8);
      a.label.style.visibility = clash ? "hidden" : "";
      if (!clash) used.push({ x, y, w, h });
    }
    if (pin?.visible) {
      const [x, y] = toScreen(pin.position.clone().setZ(DEPTH + 0.5));
      pin.userData.label.style.transform = `translate(-50%, -100%) translate(${x}px, ${y}px)`;
    }
    if (moving) draw();
  }
  function paint() {
    const css = getComputedStyle(document.documentElement);
    const color = (name) => css.getPropertyValue(name).trim();
    lineMaterial.color.set(color("--border"));
    dotMaterial.color.set(color("--ink"));
    pinMaterial.color.set(color("--red"));
    for (const a of areas) {
      const on = !spots.length && a.name === selected;
      a.top.color.set(color(on ? "--red" : a.color));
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

  function select(name) {
    selected = name;
    hovered = null;
    const spot = spots.find((s) => s.name === name);
    if (pin) {
      pin.visible = Boolean(spot);
      pin.userData.label.hidden = !spot;
      if (spot) {
        pin.position.set(...spot.at, DEPTH);
        pin.userData.label.textContent = name;
      }
    }
    paint();
  }
  return {
    show(next) {
      view = next;
      selected = hovered = pin = null;
      land.traverse((node) => node.geometry?.dispose());
      for (const a of areas) [a.top, a.side].forEach((material) => material.dispose());
      land.clear();
      labels.replaceChildren();
      areas = view.items.map(makeArea);
      spots = view.spots || [];
      if (spots.length) {
        areas.forEach((a) => (a.label.hidden = true));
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
  };
}
