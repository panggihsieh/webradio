/* 二十四節氣的視窗和 3D 圖。點農曆才載入 */

/*
 * 3D：左邊（手機在上面）是公轉軌道，右邊（手機在下面）是地球近看。
 * 地軸永遠朝同一個方向傾斜，所以太陽直射的緯度會在南北回歸線之間移動。
 */
async function createOrbit(container, onPick) {
  const load = (name) => fetch(`data/${name}.json`).then((response) => (response.ok ? response.json() : Promise.reject(new Error(name))));
  const [THREE, outlines, land] = await Promise.all([import(THREE_SRC), load("world"), load("land")]);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setScissorTest(true);
  const canvas = renderer.domElement;
  const labels = document.createElement("div");
  labels.className = "map-labels";
  container.replaceChildren(canvas, labels);

  const AXIS = 3.1; // 軌道半長軸
  const FLAT = 0.14; // 離心率；真實是 0.0167，幾乎是正圓，這裡誇大才看得出橢圓
  const NEAREST = 103.4; // 近日點的日心黃經，地球約在 1 月初經過
  const SIZE = 0.7;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
  camera.layers.enable(1); // 1：只在軌道圖出現
  const closeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  closeCamera.layers.enable(2); // 2：只在近看圖出現

  // 黃道座標換成畫面座標：黃道面是水平面，北方朝上，地球逆時針公轉
  const place = (longitude, r) => new THREE.Vector3(Math.cos(longitude * DEG) * r, 0, -Math.sin(longitude * DEG) * r);
  const reach = (longitude) => (AXIS * (1 - FLAT * FLAT)) / (1 + FLAT * Math.cos((longitude - NEAREST) * DEG)); // 太陽在橢圓的焦點
  const seen = (sunLong, out = 0) => place(sunLong + 180, reach(sunLong + 180) + out); // 太陽在這個黃經時，地球在對面
  const middle = place(NEAREST + 180, AXIS * FLAT);
  const line = (points, material, Kind = THREE.Line) => new Kind(new THREE.BufferGeometry().setFromPoints(points), material);
  const onLayer = (object, layer) => {
    object.layers.set(layer);
    return object;
  };

  const sunMaterial = new THREE.MeshBasicMaterial();
  const orbitDotMaterial = new THREE.MeshBasicMaterial();
  const orbitMaterial = new THREE.LineBasicMaterial();
  const coastMaterial = new THREE.LineBasicMaterial();
  const axisMaterial = new THREE.LineBasicMaterial();
  const latitudeMaterial = new THREE.LineBasicMaterial();
  const seaMaterial = new THREE.MeshLambertMaterial();
  const landMaterial = new THREE.MeshLambertMaterial();
  const homeMaterial = new THREE.MeshBasicMaterial();
  scene.add(onLayer(new THREE.Mesh(new THREE.SphereGeometry(0.6, 48, 32), sunMaterial), 1));
  scene.add(onLayer(line(Array.from({ length: 180 }, (_, i) => seen(i * 2)), orbitMaterial, THREE.LineLoop), 1));
  scene.add(onLayer(line(TERMS.flatMap((_, i) => [seen(i * 15, -0.08), seen(i * 15, 0.08)]), orbitMaterial, THREE.LineSegments), 1));
  scene.add(new THREE.PointLight(0xffffff, 4, 0, 0), new THREE.AmbientLight(0xffffff, 0.7));

  const earth = new THREE.Group(); // 位置
  const tilted = new THREE.Group(); // 地軸傾斜，方向不變
  const spin = new THREE.Group(); // 自轉
  tilted.rotation.x = -TILT * DEG;
  earth.add(tilted);
  tilted.add(spin, line([new THREE.Vector3(0, -SIZE * 1.45, 0), new THREE.Vector3(0, SIZE * 1.45, 0)], axisMaterial));
  scene.add(earth);
  const onEarth = (lon, lat, r) => new THREE.Vector3(Math.cos(lat * DEG) * Math.cos(lon * DEG) * r, Math.sin(lat * DEG) * r, -Math.cos(lat * DEG) * Math.sin(lon * DEG) * r);
  spin.add(new THREE.Mesh(new THREE.SphereGeometry(SIZE, 64, 48), seaMaterial));
  spin.add(new THREE.Mesh(landGeometry(THREE, land, (lon, lat) => onEarth(lon, lat, SIZE * 1.002)), landMaterial));
  const coast = [];
  for (const points of outlines) for (let i = 1; i < points.length; i++) coast.push(onEarth(...points[i - 1], SIZE * 1.004), onEarth(...points[i], SIZE * 1.004));
  spin.add(line(coast, coastMaterial, THREE.LineSegments));
  const circle = (lat) => Array.from({ length: 120 }, (_, i) => onEarth(i * 3, lat, SIZE * 1.006));
  const latitudes = [["北回歸線", TILT], ["赤道", 0], ["南回歸線", -TILT]].map(([name, lat]) => ({ name, points: circle(lat) }));
  for (const { points } of latitudes) tilted.add(line(points, latitudeMaterial, THREE.LineLoop));
  const home = new THREE.Mesh(new THREE.SphereGeometry(SIZE * 0.05, 16, 12), homeMaterial);
  home.position.copy(onEarth(121, 23.7, SIZE * 1.01));
  spin.add(home);

  // 地軸傾斜角：虛線垂直於軌道面，弧線是它和地軸的夾角
  const uprightMaterial = new THREE.LineDashedMaterial({ dashSize: 0.07, gapSize: 0.05 });
  const upright = onLayer(line([new THREE.Vector3(0, -SIZE * 1.45, 0), new THREE.Vector3(0, SIZE * 1.45, 0)], uprightMaterial), 2);
  upright.computeLineDistances();
  const lean = (degrees, r) => new THREE.Vector3(0, Math.cos(degrees * DEG) * r, -Math.sin(degrees * DEG) * r);
  earth.add(upright, onLayer(line(Array.from({ length: 13 }, (_, i) => lean((TILT * i) / 12, SIZE * 1.32)), axisMaterial), 2));

  // 直射光線：圓柱的 +y 端在直射點
  const ray = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 12), sunMaterial);
  const hit = new THREE.Mesh(new THREE.SphereGeometry(SIZE * 0.085, 20, 14), sunMaterial);
  const beams = new THREE.Group(); // 近看圖的其他平行光線
  scene.add(ray, hit, beams);
  for (const y of [-0.8, -0.4, 0.4, 0.8]) {
    beams.add(onLayer(line([new THREE.Vector3(-3, y * SIZE, 0), new THREE.Vector3(-Math.sqrt(1 - y * y) * SIZE - 0.03, y * SIZE, 0)], sunMaterial), 2));
  }

  const addLabel = (tag, text, className = "") => {
    const label = document.createElement(tag);
    label.textContent = text;
    label.className = className;
    labels.append(label);
    return label;
  };
  const ends = [["近日點", 0], ["遠日點", 180]].map(([name, at]) => ({ label: addLabel("span", name, "tag"), dot: place(NEAREST + at, reach(NEAREST + at)), at: place(NEAREST + at + 24, reach(NEAREST + at) - 0.75) }));
  for (const { dot } of ends) {
    const mark = onLayer(new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), orbitDotMaterial), 1);
    mark.position.copy(dot);
    scene.add(mark);
  }
  const buttons = TERMS.map((name, i) => {
    const button = addLabel("button", name, i % 6 === 0 ? "season" : "");
    button.type = "button";
    button.append(document.createElement("small"));
    button.onclick = () => onPick(i);
    return button;
  });
  for (const latitude of latitudes) latitude.label = addLabel("span", latitude.name, "tag");
  const hitLabel = addLabel("span", "直射點", "tag hit");
  const tiltLabel = addLabel("span", "傾斜 23.4°", "tag hit");

  let longitude = 0;
  let target = 0;
  let move = null;
  let turn = -0.6; // 側一點看，地軸的傾斜才明顯
  let rise = container.clientWidth < 480 ? 1.25 : 1.1; // 窄畫面看得更正上方，名稱才排得開
  let frame = 0;
  const draw = () => {
    frame ||= requestAnimationFrame(render);
  };
  function render() {
    frame = 0;
    if (move) {
      const t = Math.min(1, (performance.now() - move.start) / 1000);
      longitude = move.from + (target - move.from) * t * t * (3 - 2 * t);
      if (t < 1) draw();
      else move = null;
    }
    const at = seen(longitude);
    const toSun = at.clone().normalize().negate();
    earth.position.copy(at);
    hit.position.copy(at).addScaledVector(toSun, SIZE);
    ray.scale.y = at.length() - SIZE;
    ray.position.copy(hit.position).multiplyScalar(0.5);
    ray.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), toSun);
    beams.position.copy(at);
    beams.quaternion.setFromUnitVectors(new THREE.Vector3(-1, 0, 0), toSun);
    // 讓現在是中午的那條經線正對太陽，白天和黑夜才會跟實際時間一致
    const now = new Date();
    const noon = (12 - now.getUTCHours() - now.getUTCMinutes() / 60) * 15;
    const ascension = Math.atan2(Math.cos(TILT * DEG) * Math.sin(longitude * DEG), Math.cos(longitude * DEG));
    spin.rotation.y = ascension - noon * DEG;
    scene.updateMatrixWorld();

    const { clientWidth: w, clientHeight: h } = container;
    const wide = w > h * 1.25;
    const main = wide ? { x: 0, y: 0, w: w * 0.6, h } : { x: 0, y: 0, w, h: h * 0.62 };
    const close = wide ? { x: main.w, y: 0, w: w - main.w, h } : { x: 0, y: main.h, w, h: h - main.h };
    const paint = (view, box) => {
      renderer.setViewport(box.x, h - box.y - box.h, box.w, box.h);
      renderer.setScissor(box.x, h - box.y - box.h, box.w, box.h);
      renderer.render(scene, view);
    };
    const put = (label, point, view, box, shift = "-50%, -50%") => {
      const p = point.clone().project(view);
      label.style.transform = `translate(${box.x + ((p.x + 1) / 2) * box.w}px, ${box.y + ((1 - p.y) / 2) * box.h}px) translate(${shift})`;
    };

    // 軌道圖：調整距離，讓所有節氣名稱剛好都在畫面裡
    camera.aspect = main.w / main.h;
    const rim = TERMS.map((_, i) => seen(i * 15, 1.3));
    const from = new THREE.Vector3(Math.sin(turn) * Math.cos(rise), Math.sin(rise), Math.cos(turn) * Math.cos(rise));
    let away = 14;
    for (let n = 0; n < 8; n++) {
      camera.position.copy(middle).addScaledVector(from, away);
      camera.lookAt(middle);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const spots = rim.map((point) => point.clone().project(camera));
      const range = (key) => [Math.min(...spots.map((p) => p[key])), Math.max(...spots.map((p) => p[key]))];
      const [[left, right], [bottom, top]] = [range("x"), range("y")];
      // 近的一邊看起來比較大，所以把畫面移回正中央
      camera.projectionMatrix.elements[8] += (left + right) / 2;
      camera.projectionMatrix.elements[9] += (bottom + top) / 2;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      if (n < 7) away *= Math.max((right - left) / 2 / (1 - 42 / main.w), (top - bottom) / 2 / (1 - 44 / main.h));
    }
    paint(camera, main);
    buttons.forEach((button, i) => put(button, rim[i], camera, main));
    for (const end of ends) put(end.label, end.at, camera, main);

    // 近看圖：太陽光從左邊來，鏡頭略偏向白天那一面
    const side = new THREE.Vector3().crossVectors(toSun, new THREE.Vector3(0, 1, 0)).negate();
    const half = Math.max(SIZE * 1.8, (SIZE * 2.3) / (close.w / close.h));
    const across = half * (close.w / close.h);
    closeCamera.left = -across + SIZE * 0.35; // 右邊多留位置給緯線的名稱
    closeCamera.right = across + SIZE * 0.35;
    closeCamera.top = half;
    closeCamera.bottom = -half;
    closeCamera.position.copy(at).addScaledVector(side, 4).addScaledVector(toSun, 2);
    closeCamera.lookAt(at);
    closeCamera.updateProjectionMatrix();
    closeCamera.updateMatrixWorld();
    paint(closeCamera, close);
    for (const { label, points } of latitudes) {
      // 標在那條緯線最右邊的位置
      let best = null;
      for (const point of points) {
        const world = tilted.localToWorld(point.clone());
        const x = world.clone().project(closeCamera).x;
        if (!best || x > best.x) best = { x, world };
      }
      put(label, best.world, closeCamera, close, "4px, -50%");
    }
    put(hitLabel, hit.position, closeCamera, close, "calc(-100% - 4px), -125%");
    const tip = lean(TILT / 2, SIZE * 1.62).add(at);
    put(tiltLabel, tip, closeCamera, close);
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h);
    draw();
  }
  new ResizeObserver(resize).observe(container);

  let drag = null;
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    turn -= (e.clientX - drag.x) * 0.008;
    rise = Math.max(0.3, Math.min(1.5, rise + (e.clientY - drag.y) * 0.008));
    drag = { x: e.clientX, y: e.clientY };
    draw();
  };
  canvas.onpointerup = canvas.onpointercancel = () => {
    drag = null;
  };

  return {
    // sunLong 是太陽黃經；picked 表示是點選的節氣，才顯示日期；jump 為真時不做移動動畫
    show(sunLong, term, picked, jump) {
      const css = getComputedStyle(container);
      const color = (name) => css.getPropertyValue(name).trim();
      scene.background = new THREE.Color(color("--space"));
      sunMaterial.color.set(color("--sun"));
      orbitMaterial.color.set(color("--orbit"));
      orbitDotMaterial.color.set(color("--name"));
      uprightMaterial.color.set(color("--name"));
      coastMaterial.color.set(color("--coast"));
      axisMaterial.color.set(color("--axis"));
      latitudeMaterial.color.set(color("--latitude"));
      seaMaterial.color.set(color("--sea"));
      landMaterial.color.set(color("--land"));
      homeMaterial.color.set(color("--here"));
      buttons.forEach((button, i) => {
        const date = nextTerm(i);
        button.classList.toggle("on", i === term);
        button.classList.toggle("picked", picked && i === term);
        button.lastChild.textContent = `${date.getMonth() + 1}/${date.getDate()}`;
      });
      target = sunLong + Math.round((longitude - sunLong) / 360) * 360; // 走近的那一邊
      move = jump ? null : { from: longitude, start: performance.now() };
      if (jump) longitude = target;
      resize();
    },
  };
}

/* ---------- 視窗 ---------- */

let orbit = null;
let solarDate = null; // 正在看的時刻；null 表示今天
// 台灣（北緯 23.7 度）的白天長度，單位是分鐘
function daylight(declination) {
  const [lat, dec] = [23.7 * DEG, declination * DEG];
  return (Math.acos((Math.sin(-0.833 * DEG) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec))) / DEG) * 8;
}
async function showSolar(date, term, jump) {
  solarDate = date;
  const when = date || new Date();
  const longitude = term === undefined ? sunLongitude(when) : term * 15;
  const now = term ?? termOf(when);
  const declination = Math.asin(Math.sin(TILT * DEG) * Math.sin(longitude * DEG)) / DEG;
  const minutes = Math.round(daylight(declination));
  const trend = { 0: "晝夜大約等長", 6: "北半球白天最長", 12: "晝夜大約等長", 18: "北半球白天最短" }[term] || (longitude > 270 || longitude < 90 ? "北半球白天漸長" : "北半球白天漸短");
  const facing = Math.abs(declination) < 0.1 ? "赤道" : `${declination > 0 ? "北" : "南"}緯 ${Math.abs(declination).toFixed(1)} 度`;
  $("solarTitle").textContent = `${date ? "" : "今天 · "}${TERMS[now]}`;
  $("solarText").textContent = `${when.getFullYear()}年${when.getMonth() + 1}月${when.getDate()}日，太陽直射${facing}，${trend}。台灣白天約 ${Math.floor(minutes / 60)} 小時 ${minutes % 60} 分。`;
  try {
    orbit ??= needMapCode().then(() => createOrbit($("solarStage"), (i) => showSolar(nextTerm(i), i)));
    const view = await orbit;
    view.show(longitude, now, Boolean(date), jump || matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (error) {
    console.error(error);
    orbit = null;
    $("solarStage").replaceChildren(el("p", { className: "empty", textContent: "3D 圖載入失敗，請檢查網路後再試一次。" }));
  }
}
function stepTerm(by) {
  const from = solarDate || new Date();
  // 差不到一小時就當成正好在節氣上
  const at = sunLongitude(from) / 15;
  const exact = Math.abs(at - Math.round(at)) < 0.003;
  const i = by > 0 ? (exact ? Math.round(at) + 1 : Math.ceil(at)) : exact ? Math.round(at) - 1 : Math.floor(at);
  const term = ((i % 24) + 24) % 24;
  showSolar(termTime(term, +from + by * 8 * DAY), term);
}
function openSolar() {
  $("solarDialog").showModal();
  showSolar(null, undefined, true);
}
$("solarPrev").onclick = () => stepTerm(-1);
$("solarNext").onclick = () => stepTerm(1);
$("solarToday").onclick = () => showSolar(null);
