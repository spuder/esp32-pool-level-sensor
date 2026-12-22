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
  { at: 15.6, cam: [22, 12, [-45, -80, 98], 430], labels: [['Box cover', 'cover']] },
  { at: 18.6, cam: [22, 11, [8, -100, 98], 330], labels: [['Slot blank', 'blank']] },
  { at: 21,   cam: [20, 9,  [0, -70, 98], 300], labels: [] },
];
const END = 24.5;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = v => { v = clamp(v); return v * v * v * (v * (v * 6 - 15) + 10); };
const out = (t, a, d) => 1 - ease((t - a) / d);      // 1 before the move, 0 once in place
const rad = Math.PI / 180;

let renderer, scene, camera, controls, g = {}, tags = [];
let t = 0, playing = false, manual = false, last = 0, doorAsk = null, doorNow = 115, ready = false;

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
  const cx = out(t, 16, 1.2), cy = out(t, 17, 1.2);
  place(g.cover, [-178 * cx, -85 * cy, 0]);
  const b = out(t, 19.1, 1.3), bIn = out(t, 20, .8);
  place(g.blank, [70 * b, -55 * bIn - 20 * b, -74 * b]);
  const auto = 115 * out(t, 21.6, 1.7);
  if (doorAsk === null) doorNow = auto;
  place(g.door, [0, 0, 0], Z, -doorNow * rad, HINGE);
}

function stepAt(t) { let i = 0; STEPS.forEach((s, k) => { if (t >= s.at - .001) i = k; }); return i; }
function camAt(t) {
  const i = stepAt(t), a = STEPS[Math.max(0, i - 1)].cam, b = STEPS[i].cam, k = ease((t - STEPS[i].at) / 1.5);
  const m = (p, q) => p + (q - p) * k;
  return [m(a[0], b[0]), m(a[1], b[1]), b[2].map((v, n) => m(a[2][n], v)), m(a[3], b[3])];
}
function aim(t) {
  const [az, el, at, span] = camAt(t), asp = camera.aspect;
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
    tag.el.hidden = !on; if (!on) return;
    box.setFromObject(g[tag.key]); box.getCenter(v); v.z = box.max.z + 3; v.project(camera);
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
    if (Math.abs(gap) > .1) { doorNow = still.matches ? doorAsk : doorNow + gap * Math.min(1, dt * 5); more = true; } else doorNow = doorAsk;
  }
  if (manual && controls.update()) more = true;
  render();
  if (more) kick();
}
function start() { if (t >= END) t = 0; doorAsk = null; playing = true; manual = false; last = performance.now(); kick(); }
function goTo(time, run) { t = clamp(time, 0, END); doorAsk = null; playing = run; manual = false; last = performance.now(); kick(); }

play.onclick = () => { if (playing) { playing = false; kick(); } else start(); };
scrub.max = END; scrub.oninput = () => goTo(+scrub.value, false);
follow.onclick = () => { manual = false; kick(); };
door.onclick = () => { doorAsk = (doorAsk ?? 0) > 50 ? 0 : 115; last = performance.now(); kick(); };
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
  camera = new THREE.PerspectiveCamera(26, 1, 20, 4000); camera.up.set(0, 0, 1);
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.enableZoom = false; controls.minDistance = 150; controls.maxDistance = 1800; controls.maxPolarAngle = Math.PI * .52;
  controls.addEventListener('start', () => { manual = true; kick(); });
  controls.addEventListener('change', kick);
  // Pinch or Ctrl + scroll zooms, so a plain scroll still moves the page
  canvas.addEventListener('wheel', e => { controls.enableZoom = e.ctrlKey || e.metaKey; }, { capture: true, passive: true });
  canvas.addEventListener('pointerdown', e => { controls.enableZoom = e.pointerType === 'touch'; }, true);

  const sun = new THREE.DirectionalLight(0xfff3e2, 2.3); sun.position.set(170, -420, 470); sun.target.position.set(-20, -90, 80);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .6; sun.shadow.radius = 5;
  Object.assign(sun.shadow.camera, { left: -330, right: 330, top: 330, bottom: -330, near: 50, far: 1300 });
  scene.add(sun, sun.target);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.ShadowMaterial({ opacity: .2, color: 0x0b3440 }));
  floor.position.z = -19.5; floor.receiveShadow = true; scene.add(floor);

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
    scene.add(G('base'), G('rail'), G('glands'), g.supply, g.case, g.cover);
    STEPS.forEach((s, i) => s.labels.forEach(([text, key]) => {
      const el = document.createElement('span'); el.className = 'tag'; el.textContent = text; el.hidden = true; $('#tags').append(el); tags.push({ el, key, step: i });
    }));
    ready = true; stage.classList.add('ready');
    const size = () => { const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); kick(); };
    new ResizeObserver(size).observe(stage); size();
    if (still.matches) goTo(END, false); else if (!document.hidden) start();
    window.viewer = { show(time) { playing = false; manual = false; doorAsk = null; t = time; render(); }, END };
  }, undefined, fail);
}
function fail(e) { console.error(e); stage.classList.add('failed'); }
try { init(); } catch (e) { fail(e); }
