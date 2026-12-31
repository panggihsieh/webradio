"use strict";

// 台灣 3D 地圖。three.js 只在第一次打開地圖時下載。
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

async function createTaiwanMap(container, onPick) {
  const THREE = await import(THREE_SRC);
  const DEPTH = 0.13;
  const place = (name, [lon, lat]) => {
    const m = MOVED[name];
    if (m) {
      lon = m.to[0] + (lon - m.from[0]) * m.scale;
      lat = m.to[1] + (lat - m.from[1]) * m.scale;
    }
    return [(lon - 120.75) * 0.916, lat - 23.7];
  };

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

  const counties = Object.entries(COUNTY_SHAPES).map(([name, polygons]) => {
    const group = new THREE.Group();
    const top = new THREE.MeshBasicMaterial();
    const side = new THREE.MeshLambertMaterial();
    const toVectors = (ring) => ring.map((p) => new THREE.Vector2(...place(name, p)));
    const shapes = polygons.map(([outer, ...holes]) => {
      const shape = new THREE.Shape(toVectors(outer));
      shape.holes = holes.map((hole) => new THREE.Path(toVectors(hole)));
      return shape;
    });
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shapes, { depth: DEPTH, bevelEnabled: false }), [top, side]);
    group.add(mesh);
    for (const ring of polygons.flat()) {
      const points = toVectors(ring).map((v) => new THREE.Vector3(v.x, v.y, DEPTH + 0.003));
      group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), lineMaterial));
    }
    land.add(group);

    mesh.geometry.computeBoundingBox();
    const center = mesh.geometry.boundingBox.getCenter(new THREE.Vector3()).setZ(DEPTH);
    const anchor = LABEL_AT[name] ? new THREE.Vector3(...place(name, LABEL_AT[name]), DEPTH) : center;
    if (["基隆市", "台北市", "新竹市", "嘉義市"].includes(name)) {
      const points = [anchor, center.clone().setZ(DEPTH + 0.01)];
      land.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), lineMaterial));
    }
    const label = document.createElement("button");
    label.type = "button";
    label.textContent = name;
    labels.append(label);
    const county = { name, group, mesh, top, side, anchor, label };
    mesh.userData.county = county;
    label.onclick = () => onPick(name);
    label.onpointerenter = () => hover(county);
    label.onpointerleave = () => hover(null);
    return county;
  });

  let selected = null;
  let hovered = null;
  let frame = 0;
  const draw = () => {
    frame ||= requestAnimationFrame(render);
  };
  function render() {
    frame = 0;
    land.rotation.set(turn.x, 0, turn.z);
    let moving = false;
    for (const c of counties) {
      const target = c.name === selected ? 0.14 : c === hovered ? 0.08 : 0;
      const gap = target - c.group.position.z;
      c.group.position.z = Math.abs(gap) < 0.002 ? target : c.group.position.z + gap * 0.25;
      moving ||= c.group.position.z !== target;
    }
    renderer.render(scene, camera);
    const { clientWidth: w, clientHeight: h } = container;
    for (const c of counties) {
      const p = c.anchor.clone().add(c.group.position).applyMatrix4(land.matrixWorld).project(camera);
      c.label.style.transform = `translate(-50%, -50%) translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px)`;
    }
    if (moving) draw();
  }
  function paint() {
    const css = getComputedStyle(document.documentElement);
    const color = (name) => css.getPropertyValue(name).trim();
    lineMaterial.color.set(color("--border"));
    for (const c of counties) {
      const on = c.name === selected;
      c.top.color.set(color(on ? "--red" : REGION[c.name]));
      c.side.color.copy(c.top.color).multiplyScalar(0.6);
      if (c === hovered && !on) c.top.color.lerp(new THREE.Color("#ffffff"), 0.35);
      c.label.classList.toggle("on", on);
    }
    draw();
  }
  function hover(county) {
    if (hovered === county) return;
    hovered = county;
    renderer.domElement.style.cursor = county ? "pointer" : "grab";
    paint();
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // 讓地圖的寬（約 2.9）和高（約 3.6）都放得進畫面
    const half = Math.tan((camera.fov / 2) * (Math.PI / 180));
    camera.position.set(-0.1, -0.07, Math.max(3.6 / (2 * half), 2.9 / (2 * half * camera.aspect)));
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(container);

  const ray = new THREE.Raycaster();
  const countyAt = (e) => {
    const box = renderer.domElement.getBoundingClientRect();
    const point = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    ray.setFromCamera(point, camera);
    return ray.intersectObjects(counties.map((c) => c.mesh))[0]?.object.userData.county || null;
  };
  let drag = null;
  const canvas = renderer.domElement;
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, y: e.clientY, tx: turn.x, tz: turn.z, moved: false };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return e.pointerType === "mouse" && hover(countyAt(e));
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.moved ||= Math.hypot(dx, dy) > 6;
    if (!drag.moved) return;
    turn.z = Math.max(-0.9, Math.min(0.9, drag.tz + dx * 0.006));
    turn.x = Math.max(-1.05, Math.min(0, drag.tx + dy * 0.006));
    draw();
  };
  canvas.onpointerup = (e) => {
    const county = drag && !drag.moved && countyAt(e);
    drag = null;
    if (county) onPick(county.name);
  };
  canvas.onpointercancel = () => (drag = null);
  canvas.onpointerleave = () => !drag && hover(null);

  resize();
  return {
    select(name) {
      selected = name;
      hovered = null;
      paint();
    },
  };
}
