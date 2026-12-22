import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const $ = s => document.querySelector(s);
const stage = $('#stage'), canvas = $('#view'), scrub = $('#scrub'), play = $('#play');
const stepsEl = $('#steps'), door = $('#door'), caption = $('#caption'), follow = $('#follow');
const still = matchMedia('(prefers-reduced-motion: reduce)');

// The model is in mm with Z up. The rail runs along X and the box opens toward -Y.
// Camera: az turns from the front (-Y) toward +X, el looks down, span is the width in view.
const STEPS = [
  { at: 0,    cam: [58, 16, [22, -205, 112], 175], labels: [['ESP32-C3 SuperMini', 'esp']] },
  { at: 2.6,  cam: [58, 16, [22, -205, 112], 175], labels: [['ADS1115', 'ads']] },
  { at: 4.8,  cam: [52, 14, [12, -210, 104], 205], labels: [['4 × 6 cm perf board', 'board']] },
  { at: 7.4,  cam: [50, 14, [14, -210, 100], 230], labels: [['Lid', 'lid']] },
  { at: 10,   cam: [38, 13, [-10, -95, 100], 330], labels: [['Mean Well HDR-15-24', 'supply']] },
  { at: 12.6, cam: [48, 13, [-4, -90, 100], 320], labels: [['Case', 'tray']] },
  { at: 15.6, cam: [26, 9,  [26, -75, -12], 500], labels: [['Level probe', 'probe']] },
  { at: 20,   cam: [22, 12, [-45, -80, 70], 460], labels: [['Box cover', 'cover']] },
  { at: 23,   cam: [22, 11, [8, -100, 70], 400], labels: [['Slot blank', 'blank']] },
  { at: 25.4, cam: [20, 9,  [0, -70, 90], 320], labels: [] },
  { at: 28.6, cam: [17, 9,  [180, -90, -495], 1640], labels: [['Level probe', 'probe'], ['', 'water']] },
];
const DOOR_STEP = 9, END = 38;
// The deck, and a cut-away pool at true scale. The water level is only an example.
const DECK = -160, POOL_FLOOR = DECK - 960, FULL = 900, DROP = 50;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = v => { v = clamp(v); return v * v * v * (v * (v * 6 - 15) + 10); };
const out = (t, a, d) => 1 - ease((t - a) / d);      // 1 before the move, 0 once in place
const rad = Math.PI / 180;

let renderer, scene, camera, controls, g = {}, tags = [];
let t = 0, playing = false, manual = false, last = 0, doorAsk = null, doorNow = 115, near = 0, ready = false;

const group = (...children) => { const x = new THREE.Group(); children.forEach(c => c && x.add(c)); return x; };
// Turns a group about a line along one axis through a point, then shifts it
function place(o, shift, axis, angle, pivot) {
  o.quaternion.setFromAxisAngle(axis || Z, angle || 0);
  const p = pivot ? pivot.clone().sub(pivot.clone().applyQuaternion(o.quaternion)) : new THREE.Vector3();
  o.position.set(p.x + shift[0], p.y + shift[1], p.z + shift[2]);
}
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const RAIL_TOP = new THREE.Vector3(0, -26, 117), HINGE = new THREE.Vector3(-57, -100.3, 0);

function pose(t) {
  place(g.esp, [34 * out(t, .9, 1.2), 0, 0]);
  place(g.ads, [34 * out(t, 3, 1.2), 0, 0]);
  place(g.board, [44 * out(t, 5.3, 1.5), 0, 0]);
  // The lid waits to the right, clear of the board, then lines up and closes
  const park = out(t, 7.5, 1);
  place(g.lid, [78 * out(t, 8.4, 1.2) - 26 * park, 84 * park, 0]);
  // Rail parts: come in tilted, hook the top lip, then swing down
  const s = out(t, 10.4, 1.3), sTilt = out(t, 11.6, .7);
  place(g.supply, [-45 * out(t, 10.2, .9), -150 * s, 6 * s], X, -14 * rad * sTilt * (1 - out(t, 10.3, .8)), RAIL_TOP);
  const c = out(t, 13.2, 1.4), cTilt = out(t, 14.5, .7);
  place(g.case, [0, -165 * c, 6 * c], X, -14 * rad * cTilt * (1 - out(t, 13.1, .8)), RAIL_TOP);
  const cx = out(t, 20.4, 1.2), cy = out(t, 21.4, 1.2);
  place(g.cover, [-178 * cx, -85 * cy, DECK * cx]);
  const b = out(t, 23.5, 1.3), bIn = out(t, 24.4, .8);
  place(g.blank, [70 * b, -55 * bIn - 20 * b, (DECK - 74) * b - DECK * cx * b]);
  const auto = 115 * out(t, 26, 1.7);
  probeAt(t);
  if (doorAsk === null) doorNow = auto;
  place(g.door, [0, 0, 0], Z, -doorNow * rad, HINGE);
}

// The cable is redrawn as it moves. It runs from the probe, over the deck, up through the gland and into the case.
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const V = a => new THREE.Vector3(...a);
function tube(mesh, points, radius, from, to, seg) {
  const curve = new THREE.CatmullRomCurve3(points.map(V), false, 'centripetal');
  const part = new THREE.Curve(); part.getPoint = (u, target) => curve.getPointAt(clamp(from + (to - from) * u), target);
  mesh.geometry.dispose(); mesh.geometry = new THREE.TubeGeometry(part, seg, radius, 10);
}
let cableKey = '';
function probeAt(t) {
  const feed = 1 - out(t, 16.3, 1.7), wires = 1 - out(t, 17.9, 1);
  const over = 1 - out(t, 30, 1.8), down = 1 - out(t, 31.7, 2.2), show = 1 - out(t, 29, 1.2);
  const fall = 1 - out(t, 34.6, 2.4), level = FULL - DROP * fall;
  const key = [feed, wires, over, down].join();
  if (key !== cableKey) {
    cableKey = key;
    const tail = mix(mix([112, -150, DECK + 14], [292, -100, -70], over), [292, -100, POOL_FLOOR + 175], down);
    tail[2] += 60 * Math.sin(Math.PI * over) * (1 - down);
    const dir = V(mix([-1, 0, 0], [0, 0, 1], over)).normalize();
    g.probe.position.set(...tail); g.probe.quaternion.setFromUnitVectors(Z, dir);
    const lip = mix([86, -150, DECK + 5], [mix([292], [284], down)[0], -100, Math.max(DECK + 30, tail[2] + 45)], over);
    const path = [tail, [tail[0] + dir.x * 16, tail[1], tail[2] + dir.z * 16]];
    if (down > .2) path.push([292, -100, (tail[2] + DECK) / 2]);
    path.push(lip, mix([62, -146, DECK + 4], [214, -100, DECK + 5], over), mix([36, -112, DECK + 4], [110, -80, DECK + 4], over),
      [25, -44, DECK + 22], [24, -34, -90], [24, -34, -20], [24, -34, 8], [20, -40, 20], [12, -48, 28]);
    tube(g.cable, path, 3.3, 0, .55 + .45 * feed, 150);
    g.red.visible = g.black.visible = wires > .01;
    if (wires > .01) {
      tube(g.red, [[12, -47.5, 28], [5, -54, 36], [-2, -59, 48], [-4, -61, 70]], .9, 0, wires, 24);
      tube(g.black, [[11.5, -49.5, 27], [3, -56, 33], [-5, -60, 47], [-7, -61, 70]], .9, 0, wires, 24);
    }
  }
  g.pool.visible = show > .01;
  g.pool.traverse(o => { if (o.isMesh) o.material.opacity = o.userData.opacity * show; });
  g.water.scale.z = level / FULL; g.water.position.z = POOL_FLOOR + level / 2;
  g.surface.position.z = POOL_FLOOR + level + .5;
  const tag = tags.find(x => x.key === 'water');
  if (tag) { tag.el.textContent = `Water level ${(level / 10).toFixed(1)} cm`; tag.off = show < .9; }
}

function stepAt(t) { let i = 0; STEPS.forEach((s, k) => { if (t >= s.at - .001) i = k; }); return i; }
function camAt(t) {
  const i = stepAt(t), a = STEPS[Math.max(0, i - 1)].cam, b = STEPS[i].cam, k = ease((t - STEPS[i].at) / 1.5);
  const m = (p, q) => p + (q - p) * k;
  return [m(a[0], b[0]), m(a[1], b[1]), b[2].map((v, n) => m(a[2][n], v)), m(a[3], b[3])];
}
function aim(t) {
  let [az, el, at, span] = camAt(t); const asp = camera.aspect;
  if (near > 0) { const c = STEPS[DOOR_STEP].cam, k = ease(near); az += (c[0] - az) * k; el += (c[1] - el) * k; at = mix(at, c[2], k); span += (c[3] - span) * k; }
  const d = span / 2 / Math.tan(camera.fov / 2 * rad) / Math.min(1, asp * .92);
  controls.target.set(...at);
  camera.position.set(at[0] + d * Math.sin(az * rad) * Math.cos(el * rad), at[1] - d * Math.cos(az * rad) * Math.cos(el * rad), at[2] + d * Math.sin(el * rad));
  camera.lookAt(controls.target);
}

const box = new THREE.Box3(), v = new THREE.Vector3();
function drawTags(i) {
  scene.updateMatrixWorld(); camera.updateMatrixWorld();
  const w = stage.clientWidth, h = stage.clientHeight;
  tags.forEach(tag => {
    const on = tag.step === i;
    tag.el.hidden = !on || tag.off || (near > .3 && doorAsk !== null); if (tag.el.hidden) return;
    box.setFromObject(g[tag.key === 'water' ? 'surface' : tag.key]); box.getCenter(v); v.z = box.max.z + 3; v.project(camera);
    const half = tag.el.offsetWidth / 2 + 6;
    tag.el.style.transform = `translate(${clamp((v.x + 1) / 2 * w, half, w - half)}px, ${clamp((1 - v.y) / 2 * h, 48, h - 90)}px) translate(-50%, -100%)`;
  });
}
let shown = -1;
function ui() {
  const i = stepAt(t), done = t >= END - .01;
  scrub.value = t; scrub.style.setProperty('--p', t / END * 100 + '%');
  if (shown !== i) {
    shown = i;
    [...stepsEl.children].forEach((li, k) => { const b = li.firstElementChild; k === i ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'); });
    caption.textContent = stepsEl.children[i].dataset.name;
    const li = stepsEl.children[i];
    if (stepsEl.scrollHeight > stepsEl.clientHeight + 4) stepsEl.scrollTo({ top: li.offsetTop - stepsEl.clientHeight / 2 + li.offsetHeight / 2, behavior: still.matches ? 'auto' : 'smooth' });
  }
  play.textContent = playing ? 'Pause' : done ? 'Replay' : 'Play';
  door.hidden = !done; door.textContent = (doorAsk ?? 0) > 50 ? 'Close the door' : 'Open the door';
  follow.hidden = !manual;
}
function render() { pose(t); if (!manual) aim(t); drawTags(stepAt(t)); renderer.render(scene, camera); ui(); }

let queued = false;
function kick() { if (ready && !queued) { queued = true; requestAnimationFrame(tick); } }
function tick(now) {
  queued = false;
  const dt = Math.min(.05, (now - last) / 1000 || 0); last = now;
  let more = false;
  if (playing) { t = Math.min(END, t + dt); if (t >= END) playing = false; more = true; }
  if (doorAsk !== null) {
    const gap = doorAsk - doorNow;
    if (near < 1) { near = still.matches ? 1 : Math.min(1, near + dt / 1.1); more = true; }
    if (Math.abs(gap) > .1) { doorNow = still.matches ? doorAsk : doorNow + gap * Math.min(1, dt * 5); more = true; } else doorNow = doorAsk;
  }
  if (manual && controls.update()) more = true;
  render();
  if (more) kick();
}
function start() { if (t >= END) t = 0; doorAsk = null; near = 0; playing = true; manual = false; last = performance.now(); kick(); }
function goTo(time, run) { t = clamp(time, 0, END); doorAsk = null; near = 0; playing = run; manual = false; last = performance.now(); kick(); }

play.onclick = () => { if (playing) { playing = false; kick(); } else start(); };
scrub.max = END; scrub.oninput = () => goTo(+scrub.value, false);
follow.onclick = () => { manual = false; kick(); };
door.onclick = () => { manual = false; doorAsk = (doorAsk ?? 0) > 50 ? 0 : 115; last = performance.now(); kick(); };
[...stepsEl.children].forEach((li, i) => {
  li.firstElementChild.onclick = () => {
    const end = (STEPS[i + 1]?.at ?? END + .1) - .1;
    if (still.matches) goTo(end, false); else goTo(STEPS[i].at + (i ? .35 : 0), true);
  };
});

function init() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; scene.environmentIntensity = .62;
  camera = new THREE.PerspectiveCamera(26, 1, 20, 12000); camera.up.set(0, 0, 1);
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.enableZoom = false; controls.minDistance = 150; controls.maxDistance = 9000; controls.maxPolarAngle = Math.PI * .52;
  controls.addEventListener('start', () => { manual = true; kick(); });
  controls.addEventListener('change', kick);
  // Pinch or Ctrl + scroll zooms, so a plain scroll still moves the page
  canvas.addEventListener('wheel', e => { controls.enableZoom = e.ctrlKey || e.metaKey; }, { capture: true, passive: true });
  canvas.addEventListener('pointerdown', e => { controls.enableZoom = e.pointerType === 'touch'; }, true);

  const sun = new THREE.DirectionalLight(0xfff3e2, 2.3); sun.position.set(170, -420, 470); sun.target.position.set(-20, -90, 80);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .6; sun.shadow.radius = 5;
  Object.assign(sun.shadow.camera, { left: -400, right: 420, top: 380, bottom: -400, near: 50, far: 1600 });
  scene.add(sun, sun.target);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.ShadowMaterial({ opacity: .2, color: 0x0b3440, depthWrite: false }));
  floor.position.z = DECK; floor.receiveShadow = true; scene.add(floor);

  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load('model.glb', ({ scene: model }) => {
    const parts = {};
    const keys = { 'Waterproof box base': 'base', 'TS35 rail': 'rail', 'DIN case tray': 'tray', 'Mean Well HDR-15-24 supply': 'supply', 'Perf board': 'perf', 'ESP32-C3 SuperMini': 'esp', 'ADS1115 ADC module': 'ads', 'Buck converter': 'buck', 'Screw terminal': 'term', 'DIN case lid': 'lid', 'Waterproof box cover': 'cover', 'Smoked window door': 'door', 'Slot blank': 'blank', 'Cable gland': 'glands' };
    const meshes = []; model.updateMatrixWorld(true);
    model.traverse(o => { if (o.isMesh) meshes.push(o); });
    meshes.forEach(m => {
      let n = m, name = '';
      while (n && !name) { name = Object.keys(keys).find(k => (n.name || '').replace(/_/g, ' ').startsWith(k)) || ''; n = n.parent; }
      const key = keys[name] || 'base';
      m.matrixWorld.decompose(m.position, m.quaternion, m.scale); m.castShadow = m.receiveShadow = true;
      m.material = m.material.clone(); m.material.side = THREE.DoubleSide; m.material.shadowSide = THREE.BackSide;
      const mat = m.material;
      if (key === 'rail') { mat.metalness = .9; mat.roughness = .35; }
      else if (key === 'door') { m.material = new THREE.MeshPhysicalMaterial({ color: 0x2a3338, transparent: true, opacity: .42, roughness: .08, metalness: 0, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false }); m.castShadow = false; m.renderOrder = 5; }
      else if (['base', 'cover', 'supply'].includes(key)) mat.roughness = .5;
      else if (['tray', 'lid', 'blank'].includes(key)) mat.roughness = .62;
      (parts[key] ||= []).push(m);
    });
    const G = k => group(...(parts[k] || []));
    g.esp = G('esp'); g.ads = G('ads'); g.lid = G('lid'); g.tray = G('tray'); g.supply = G('supply'); g.blank = G('blank'); g.door = G('door');
    g.board = group(G('perf'), G('buck'), G('term'), g.esp, g.ads);
    g.case = group(g.tray, g.lid, g.board);
    g.cover = group(G('cover'), g.door, g.blank);
    extras();
    scene.add(G('base'), G('rail'), G('glands'), g.supply, g.case, g.cover);
    STEPS.forEach((s, i) => s.labels.forEach(([text, key]) => {
      const el = document.createElement('span'); el.className = 'tag'; el.textContent = text; el.hidden = true; $('#tags').append(el); tags.push({ el, key, step: i });
    }));
    ready = true; stage.classList.add('ready');
    const size = () => { const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); kick(); };
    new ResizeObserver(size).observe(stage); size();
    if (still.matches) goTo(END, false); else if (!document.hidden) start();
    window.viewer = { show(time) { playing = false; manual = false; doorAsk = null; near = 0; t = time; render(); }, END };
  }, undefined, fail);
}
// Parts that are drawn here instead of in the CAD model: the probe, its cable, the post and the pool
function extras() {
  const mat = (color, more) => new THREE.MeshStandardMaterial({ color, roughness: .6, ...more });
  const mesh = (geo, m, shadow = true) => { const o = new THREE.Mesh(geo, m); o.castShadow = o.receiveShadow = shadow; return o; };
  const steel = mat(0xc3c9ce, { metalness: .9, roughness: .3 }), dark = mat(0x2a2f34);
  // Tail at 0, nose at -115, like the usual 26 mm stainless probe
  const outline = [[0, 0], [6, 0], [7, -3], [7, -14], [10, -16], [13, -20], [13, -88], [12.2, -89], [12.2, -91], [13, -92], [13, -106], [9, -114], [4, -115], [0, -115]];
  const body = mesh(new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)).reverse(), 48), steel); body.rotation.x = Math.PI / 2;
  g.probe = group(body);
  for (let i = 0; i < 6; i++) { const h = mesh(new THREE.CylinderGeometry(1.9, 1.9, .5, 20), dark, false); const a = i * Math.PI / 3; h.position.set(13 * Math.cos(a), 13 * Math.sin(a), -99); h.rotation.z = a - Math.PI / 2; g.probe.add(h); }
  g.cable = mesh(new THREE.BufferGeometry(), dark); g.red = mesh(new THREE.BufferGeometry(), mat(0xc0392b)); g.black = mesh(new THREE.BufferGeometry(), mat(0x15181b));
  const post = mesh(new THREE.BoxGeometry(89, 89, 460), mat(0xb99a75, { roughness: .85 })); post.position.set(0, 46, DECK + 230);

  const see = (geo, color, opacity, at, order, more) => { const o = mesh(geo, mat(color, { transparent: true, opacity, ...more }), false); o.position.set(...at); o.userData.opacity = opacity; o.renderOrder = order; return o; };
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  const x0 = 250, w = 430, d = 330, y0 = -100, mid = x0 + w / 2;
  g.water = see(B(w, d, FULL), 0x2fa3b8, .27, [mid, y0, 0], 3, { depthWrite: false, roughness: .15 });
  g.surface = see(new THREE.PlaneGeometry(w, d), 0x8fdbe4, .75, [mid, y0, 0], 4, { depthWrite: false, roughness: .1, side: THREE.DoubleSide });
  g.pool = group(
    see(B(620, d, 26), 0xd9d6cd, 1, [x0 - 310, y0, DECK - 13.5], 0),
    see(B(24, d, 960), 0xe9f1f1, 1, [x0 - 12, y0, DECK - 480 - 14], 0),
    see(B(w + 24, d, 26), 0xe9f1f1, 1, [mid - 12, y0, POOL_FLOOR - 13], 0),
    see(B(w + 24, 14, 960), 0xdcebed, 1, [mid - 12, y0 + d / 2 + 7, DECK - 480], 0),
    g.water, g.surface);
  scene.add(g.probe, g.cable, g.red, g.black, post, g.pool);
}
function fail(e) { console.error(e); stage.classList.add('failed'); }
try { init(); } catch (e) { fail(e); }
