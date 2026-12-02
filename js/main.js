import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SUN_DIR, BODIES, KEYFRAMES, DISTANCES_KM, ACCENTS } from './config.js';
import * as S from './shaders.js';

const { gsap, ScrollTrigger, Lenis } = window;
gsap.registerPlugin(ScrollTrigger);

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isTouch = matchMedia('(pointer: coarse)').matches;
const lowPower = isTouch || navigator.hardwareConcurrency <= 4;
const N = KEYFRAMES.length;
const v3 = (a) => new THREE.Vector3(...a);
const SUN = v3(SUN_DIR).normalize();

/* ---------------- renderer / scene ---------------- */
const canvas = document.getElementById('webgl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
let dpr = Math.min(devicePixelRatio, lowPower ? 1.25 : 1.5);
renderer.setPixelRatio(dpr);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 4000);
scene.add(camera);
const clockStart = performance.now();
const uTime = { value: 0 };

scene.add(new THREE.AmbientLight(0xffffff, 0.12));
const sunLight = new THREE.DirectionalLight(0xfff1e0, 3.2);
sunLight.position.copy(SUN).multiplyScalar(100);
scene.add(sunLight);

/* ---------------- sky: nebula + stars (follow the camera = at infinity) ---------------- */
const sky = new THREE.Group();
scene.add(sky);
sky.add(new THREE.Mesh(
  new THREE.SphereGeometry(1400, 48, 32),
  new THREE.ShaderMaterial({ vertexShader: S.skyVert, fragmentShader: S.skyFrag, uniforms: { uTime }, side: THREE.BackSide, depthWrite: false })
));
{
  const count = lowPower ? 5000 : 9000;
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), size = new Float32Array(count), phase = new Float32Array(count);
  const bandN = new THREE.Vector3(0.3, 1, 0.25).normalize();
  const tmp = new THREE.Vector3(), c = new THREE.Color();
  const palette = [0xffffff, 0xcfe0ff, 0x9fc0ff, 0xfff0d8, 0xffd2a8];
  for (let i = 0; i < count; i++) {
    tmp.randomDirection();
    if (i % 2 === 0) { // half the stars hug the galactic band
      tmp.addScaledVector(bandN, -tmp.dot(bandN) * (0.75 + Math.random() * 0.25)).normalize();
    }
    tmp.multiplyScalar(900 + Math.random() * 300).toArray(pos, i * 3);
    c.set(palette[(Math.random() * palette.length) | 0]);
    const bright = Math.random() < 0.02 ? 2.6 : 0.6 + Math.random() * 0.9;
    c.multiplyScalar(bright).toArray(col, i * 3);
    size[i] = bright > 2 ? 3.4 + Math.random() * 2.5 : 1 + Math.random() * 1.8;
    phase[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const stars = new THREE.Points(g, new THREE.ShaderMaterial({
    vertexShader: S.starVert, fragmentShader: S.starFrag,
    uniforms: { uTime, uPR: { value: dpr } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  stars.frustumCulled = false;
  sky.add(stars);
}

/* ---------------- planets ---------------- */
const planetMat = (frag, extra = {}) => new THREE.ShaderMaterial({
  vertexShader: S.planetVert, fragmentShader: frag,
  uniforms: { uSun: { value: SUN }, uTime, ...extra },
});
function atmosphere(body, color, scale, intensity) {
  const ra = body.r * scale;
  const m = new THREE.Mesh(new THREE.SphereGeometry(ra, 64, 48), new THREE.ShaderMaterial({
    vertexShader: S.atmoVert, fragmentShader: S.atmoFrag,
    uniforms: { uSun: { value: SUN }, uCenter: { value: v3(body.c) }, uColor: { value: new THREE.Color(color) }, uRp: { value: body.r }, uRa: { value: ra }, uIntensity: { value: intensity } },
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  m.position.copy(v3(body.c));
  scene.add(m);
}
const spinners = [];
function planet(body, material, { tilt = 0, spin = 0.02, seg = 128 } = {}) {
  const pivot = new THREE.Group();
  pivot.position.copy(v3(body.c));
  pivot.rotation.z = tilt;
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(body.r, seg, seg * 0.75), material);
  pivot.add(mesh);
  scene.add(pivot);
  spinners.push([mesh, spin]);
  return { pivot, mesh };
}

const earth = planet(BODIES.earth, planetMat(S.earthFrag), { tilt: 0.41, spin: 0.018 });
{
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(BODIES.earth.r * 1.012, 128, 96), new THREE.ShaderMaterial({
    vertexShader: S.planetVert, fragmentShader: S.cloudFrag, uniforms: { uSun: { value: SUN }, uTime },
    transparent: true, depthWrite: false,
  }));
  earth.pivot.add(clouds);
  spinners.push([clouds, 0.024]);
}
atmosphere(BODIES.earth, 0x4f9dff, 1.14, 1.0);

planet(BODIES.moon, planetMat(S.moonFrag), { tilt: 0.1, spin: 0.01, seg: 96 });
planet(BODIES.mars, planetMat(S.marsFrag), { tilt: 0.44, spin: 0.02, seg: 96 });
atmosphere(BODIES.mars, 0xff8a5c, 1.06, 0.8);

const gas = (c, bands, turb, spot, rim) => planetMat(S.gasFrag, {
  uC1: { value: new THREE.Color(c[0]) }, uC2: { value: new THREE.Color(c[1]) }, uC3: { value: new THREE.Color(c[2]) }, uC4: { value: new THREE.Color(c[3]) },
  uBands: { value: bands }, uTurb: { value: turb }, uSpot: { value: spot }, uRim: { value: new THREE.Color(rim) },
});
planet(BODIES.jupiter, gas([0xd8c3a0, 0x9c6b45, 0xefe3cc, 0x6e4a33], 16, 1.6, 1, 0x6688aa), { tilt: 0.05, spin: 0.03 });
atmosphere(BODIES.jupiter, 0xc9a27a, 1.04, 0.5);

const saturn = planet(BODIES.saturn, gas([0xe6d3a8, 0xc7a86f, 0xf1e6c8, 0xa88a58], 22, 0.6, 0, 0x887755), { tilt: 0, spin: 0.028 });
atmosphere(BODIES.saturn, 0xe8cf9a, 1.04, 0.45);
{
  const b = BODIES.saturn;
  saturn.pivot.rotation.set(b.tilt[0] - Math.PI / 2, b.tilt[1], b.tilt[2]);
  saturn.mesh.rotation.x = Math.PI / 2; // keep bands horizontal relative to the ring plane
  const ring = new THREE.Mesh(new THREE.RingGeometry(b.ringIn, b.ringOut, 256, 1), new THREE.ShaderMaterial({
    vertexShader: S.ringVert, fragmentShader: S.ringFrag,
    uniforms: { uSun: { value: SUN }, uPlanet: { value: v3(b.c) }, uPR: { value: b.r }, uIn: { value: b.ringIn }, uOut: { value: b.ringOut } },
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
  }));
  saturn.pivot.add(ring);
}
// spin Saturn around its own pole (object Y after the X rotation above)
spinners.splice(spinners.findIndex(([m]) => m === saturn.mesh), 1);

/* ---------------- camera path ---------------- */
let posCurve, lookCurve;
const portraitMode = (w, h) => w / h < 0.85;
function buildCurves(w = innerWidth, h = innerHeight) {
  const portrait = portraitMode(w, h);
  const pos = [], look = [];
  for (const k of KEYFRAMES) {
    if (k.pos) { pos.push(v3(k.pos)); look.push(v3(k.lookAt)); continue; }
    const b = BODIES[k.body], c = v3(b.c), r = b.r ?? b.rs * 3;
    pos.push(c.clone().add(v3(k.off).multiplyScalar(portrait ? 1.5 : 1)));
    look.push(portrait ? c.clone().add(new THREE.Vector3(0, -r * 0.85, 0)) : c.clone().add(v3(k.look)));
  }
  posCurve = new THREE.CatmullRomCurve3(pos, false, 'centripetal');
  lookCurve = new THREE.CatmullRomCurve3(look, false, 'centripetal');
}
buildCurves();

/* ---------------- asteroid belt ----------------
 * The rock/dust field is derived from samples of the camera curve: every rock is
 * rejection-sampled until it clears the flight path. On a viewport re-layout the
 * curve is rebuilt first, then this field is rebuilt from it. Per-rock scale,
 * spin axis, spin rate and colour live in `belt.data` / `instanceColor` and are
 * never regenerated — only the position component of each instance is updated.
 */
const BELT = {
  rocks: { x0: -70, xSpan: 160, y0: -16, ySpan: 32, z0: -175, zSpan: 130, clearance: 6 },
  dust: { x0: -80, xSpan: 180, y0: -20, ySpan: 40, z0: -165, zSpan: 150, clearance: 2.2 },
};
const belt = { mesh: null, dust: null, data: [], count: 0, dustCount: 0, curveKey: '', layoutCount: 0 };
const _bp = new THREE.Vector3(), _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _bs = new THREE.Vector3();

// Path samples close enough in Z to possibly violate a clearance sphere.
// For |dz| >= clearance the full 3D distance is already >= clearance, so this
// prefilter is exact and keeps a resize-time rebuild cheap.
function pathSamplesNear(range) {
  const pts = posCurve.getPoints(600);
  const minZ = range.z0 - range.zSpan - range.clearance;
  const maxZ = range.z0 + range.clearance;
  const near = pts.filter((p) => p.z >= minZ && p.z <= maxZ);
  return near.length ? near : pts;
}
function minClearanceSq(candidate, samples) {
  let best = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const d = samples[i].distanceToSquared(candidate);
    if (d < best) best = d;
  }
  return best;
}
function curveKey() {
  // Catmull-Rom values are fully determined by the keyframe set and the
  // portrait/landscape branch, so a coarse sample hash is a reliable identity.
  const p = new THREE.Vector3(), l = new THREE.Vector3();
  const parts = [];
  for (let i = 0; i <= 16; i++) {
    posCurve.getPoint(i / 16, p); lookCurve.getPoint(i / 16, l);
    parts.push(p.x.toFixed(3), p.y.toFixed(3), p.z.toFixed(3), l.x.toFixed(3), l.y.toFixed(3), l.z.toFixed(3));
  }
  return parts.join('|');
}
function randomBeltPoint(range, out) {
  out.set(
    range.x0 + Math.random() * range.xSpan,
    range.y0 + Math.random() * range.ySpan,
    range.z0 - Math.random() * range.zSpan,
  );
  return out;
}
function placeBelt() {
  const samples = pathSamplesNear(BELT.rocks);
  const minD2 = BELT.rocks.clearance * BELT.rocks.clearance;
  const mesh = belt.mesh;
  if (!mesh) return;
  const pick = new THREE.Vector3();
  for (let i = 0; i < belt.data.length; i++) {
    const rock = belt.data[i];
    let best = -1;
    for (let attempt = 0; attempt < 400; attempt++) {
      randomBeltPoint(BELT.rocks, _bp);
      const d = minClearanceSq(_bp, samples);
      if (d > best) { best = d; pick.copy(_bp); }
      if (d >= minD2) break;
    }
    rock.pos.copy(pick); // only the position changes; scale/axis/speed/angle are preserved
    _bq.setFromAxisAngle(rock.axis, rock.angle);
    mesh.setMatrixAt(i, _bm.compose(rock.pos, _bq, _bs.setScalar(rock.scale)));
  }
  mesh.count = belt.data.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}
function placeDust() {
  const samples = pathSamplesNear(BELT.dust);
  const minD2 = BELT.dust.clearance * BELT.dust.clearance;
  const geo = belt.dust && belt.dust.geometry;
  if (!geo) return;
  const arr = geo.attributes.position.array;
  const pick = new THREE.Vector3();
  for (let i = 0; i < belt.dustCount; i++) {
    let best = -1;
    for (let attempt = 0; attempt < 60; attempt++) {
      randomBeltPoint(BELT.dust, _bp);
      const d = minClearanceSq(_bp, samples);
      if (d > best) { best = d; pick.copy(_bp); }
      if (d >= minD2) break;
    }
    arr[i * 3] = pick.x; arr[i * 3 + 1] = pick.y; arr[i * 3 + 2] = pick.z;
  }
  geo.attributes.position.needsUpdate = true;
  geo.computeBoundingSphere();
}
function relayoutBelt(force) {
  const key = curveKey();
  if (!force && key === belt.curveKey) return false;
  belt.curveKey = key;
  placeBelt();
  placeDust();
  belt.layoutCount++;
  return true;
}
{
  const count = lowPower ? 900 : 1800;
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 1 + 0.22 * Math.sin(x * 3.1 + y * 1.7) * Math.cos(z * 2.3 - x) + 0.12 * Math.sin(y * 5.3 + z * 4.1);
    p.setXYZ(i, x * d * 1.25, y * d * 0.85, z * d);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0x7a6d60, roughness: 0.95, metalness: 0.05, flatShading: true, transparent: true, opacity: 0 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'belt-rocks';
  const col = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const sc = 0.12 + Math.pow(Math.random(), 3) * 2.2;
    const axis = new THREE.Vector3().randomDirection();
    belt.data.push({ pos: new THREE.Vector3(), scale: sc, axis, angle: Math.random() * 6.28, speed: (Math.random() - 0.5) * 0.6 });
    mesh.setColorAt(i, col.setHSL(0.07 + Math.random() * 0.04, 0.18 + Math.random() * 0.15, 0.3 + Math.random() * 0.25));
  }
  belt.mesh = mesh; belt.count = count;
  scene.add(mesh);

  const dc = lowPower ? 2000 : 4500, dp = new Float32Array(dc * 3);
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  belt.dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.18, color: 0xd9b48a, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  belt.dust.name = 'belt-dust';
  belt.dustCount = dc;
  scene.add(belt.dust);

  relayoutBelt(true);
}

/* ---------------- warp streaks (camera-space) ---------------- */
const streakU = { uTravel: { value: 0 }, uStretch: { value: 0 }, uDepth: { value: 140 }, uOpacity: { value: 0 }, uColor: { value: new THREE.Color(0xbfd8ff) } };
{
  const n = lowPower ? 350 : 700, pos = new Float32Array(n * 6), tail = new Float32Array(n * 2), seed = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, r = 3 + Math.pow(Math.random(), 0.6) * 26, z = -Math.random() * 140;
    for (let k = 0; k < 2; k++) {
      pos.set([Math.cos(a) * r, Math.sin(a) * r * 0.7, z], (i * 2 + k) * 3);
      tail[i * 2 + k] = k; seed[i * 2 + k] = (i % 7) / 7;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aTail', new THREE.BufferAttribute(tail, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const streaks = new THREE.LineSegments(g, new THREE.ShaderMaterial({
    vertexShader: S.streakVert, fragmentShader: S.streakFrag,
    uniforms: streakU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  streaks.frustumCulled = false;
  streaks.visible = !reduced;
  camera.add(streaks);
}

/* ---------------- post-processing ---------------- */
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bh = new ShaderPass(S.BlackHoleShader);
{
  const u = bh.uniforms, b = BODIES.bh;
  u.uCamPos.value = camera.position; u.uInvProj.value = camera.projectionMatrixInverse; u.uCamWorld.value = camera.matrixWorld;
  u.uViewProj.value = new THREE.Matrix4(); u.uBH.value = v3(b.c); u.uS.value = b.rs; u.uSteps.value = lowPower ? 160 : 260;
  u.uTilt.value = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.22, 0, 0.12))).transpose();
}
composer.addPass(bh);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.85, 0.65, 0.82);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const film = new ShaderPass(S.FilmShader);
composer.addPass(film);

/* ---------------- DOM: split headlines ---------------- */
function split(el) {
  const out = document.createDocumentFragment();
  const addWords = (text, em) => text.split(/(\s+)/).forEach((w) => {
    if (!w) return;
    if (/^\s+$/.test(w)) { out.append(' '); return; }
    const word = document.createElement('span'); word.className = 'w' + (em ? ' is-em' : '');
    [...w].forEach((ch) => { const c = document.createElement('span'); c.className = 'c'; c.textContent = ch; word.append(c); });
    out.append(word);
  });
  el.childNodes.forEach((n) => {
    if (n.nodeType === 3) addWords(n.textContent, false);
    else if (n.tagName === 'BR') out.append(document.createElement('br'));
    else addWords(n.textContent, true);
  });
  el.setAttribute('aria-label', el.textContent.trim().replace(/\s+/g, ' '));
  el.textContent = '';
  el.append(out);
  [...el.children].forEach((c) => c.setAttribute('aria-hidden', 'true'));
}
document.querySelectorAll('[data-split]').forEach(split);

const sections = [...document.querySelectorAll('.chapter')];
const rail = document.querySelector('.rail');
sections.forEach((sec, i) => {
  const b = document.createElement('button');
  b.className = 'rail__item'; b.type = 'button';
  b.innerHTML = `<span class="rail__label">${String(i).padStart(2, '0')} ${sec.dataset.name}</span><span class="rail__bar"></span>`;
  b.setAttribute('aria-label', `Go to ${sec.dataset.name}`);
  b.addEventListener('click', () => flyTo(sec, { index: i, duration: 2.4, easing: EASE_JUMP }));
  rail.append(b);
});
const railItems = [...rail.children];

/* ---------------- smooth scroll ---------------- */
const lenis = new Lenis({ lerp: reduced ? 1 : 0.075, smoothWheel: !reduced, wheelMultiplier: 0.9, touchMultiplier: 1.4 });
lenis.on('scroll', ScrollTrigger.update);
lenis.stop();

// Chapter jumps are tracked so a viewport re-layout can re-aim the in-flight
// flight at the destination's *new* document offset instead of letting it
// finish on the stale (pre-resize) one.
const EASE_JUMP = (t) => 1 - Math.pow(1 - t, 4);
const EASE_HOME = (t) => (t < 0.5 ? 8 * t ** 4 : 1 - Math.pow(-2 * t + 2, 4) / 2);
let flight = null, flightSeq = 0;
function flyTo(target, { index = 0, duration = 2.4, easing = EASE_JUMP } = {}) {
  const token = ++flightSeq;
  flight = { token, target, index, duration, easing, startedAt: performance.now() };
  lenis.scrollTo(target, {
    duration, easing,
    onComplete: () => { if (flight && flight.token === token) flight = null; },
  });
}
document.querySelector('[data-home]').addEventListener('click', () => flyTo(0, { index: 0, duration: 4.5, easing: EASE_HOME }));

/* ---------------- pointer + cursor ---------------- */
const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
const cursor = document.querySelector('.cursor');
let cx = innerWidth / 2, cy = innerHeight / 2, tx = cx, ty = cy;
addEventListener('pointermove', (e) => {
  pointer.x = e.clientX / innerWidth * 2 - 1; pointer.y = e.clientY / innerHeight * 2 - 1;
  tx = e.clientX; ty = e.clientY;
  cursor.classList.toggle('is-hover', !!e.target.closest('a, button'));
});
if (isTouch) cursor.remove();

/* ---------------- HUD ---------------- */
const hud = {
  dist: document.querySelector('[data-dist]'), vel: document.querySelector('[data-vel]'),
  ch: document.querySelector('[data-ch]'), clock: document.querySelector('[data-clock]'), hint: document.querySelector('.scroll-hint'),
};
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const LY = 9.461e12, C = 299792;
function fmtDist(km) {
  if (km >= LY * 0.01) return `${(km / LY).toLocaleString('en', { maximumFractionDigits: km > LY * 10 ? 0 : 2 })} ly`;
  if (km < 1e5) return `${Math.round(km).toLocaleString('en')} km`;
  return `${compact.format(km)} km`;
}
const logD = DISTANCES_KM.map((d) => Math.log10(1 + d));
const distAt = (x) => { const i = Math.min(Math.floor(x), N - 2), f = x - i; return Math.pow(10, logD[i] + (logD[i + 1] - logD[i]) * f) - 1; };

let activeIdx = -1;
function setActive(i) {
  if (i === activeIdx) return;
  activeIdx = i;
  document.documentElement.style.setProperty('--accent', ACCENTS[i]);
  railItems.forEach((b, j) => b.classList.toggle('is-active', j === i));
  hud.ch.textContent = `${String(i).padStart(2, '0')} / ${String(N - 1).padStart(2, '0')}`;
}

/* ---------------- chapter reveals ---------------- */
function countUp(el) {
  const end = parseFloat(el.dataset.count), dec = +(el.dataset.dec || 0), o = { v: 0 };
  gsap.to(o, { v: end, duration: 1.6, ease: 'power3.out', onUpdate: () => { el.textContent = o.v.toLocaleString('en', { minimumFractionDigits: dec, maximumFractionDigits: dec }); } });
}
function setupReveals() {
  sections.forEach((sec) => {
    const tl = gsap.timeline({ paused: true, defaults: { ease: 'power4.out' } });
    const add = (sel, from, to, at) => { const els = sec.querySelectorAll(sel); if (els.length) tl.fromTo(els, from, to, at); };
    add('.kicker', { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.9 }, 0);
    add('.headline .c', { yPercent: 115, rotate: 6 }, { yPercent: 0, rotate: 0, duration: 1.15, stagger: reduced ? 0 : 0.018 }, 0.05);
    add('.body, .cta, .quote-by', { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 1, stagger: 0.08 }, 0.35);
    add('.stat', { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.9, stagger: 0.08 }, 0.5);
    const play = () => { tl.timeScale(1).play(); sec.querySelectorAll('[data-count]').forEach(countUp); };
    const rev = () => tl.timeScale(1.8).reverse();
    ScrollTrigger.create({ trigger: sec, start: 'top 62%', end: 'bottom 38%', onEnter: play, onEnterBack: play, onLeave: rev, onLeaveBack: rev });
  });
}

/* ---------------- frame loop ---------------- */
let camT = 0, velS = 0, travel = 0, last = performance.now(), prevKm = 0, velKmS = 0;
let frameAvg = 16, frames = 0;
let snapCam = false; // a resize/park just snapped the camera; do not ease away from it
const smoother = (x) => x * x * x * (x * (x * 6 - 15) + 10);
const tmpPos = new THREE.Vector3(), tmpLook = new THREE.Vector3();
const bm = new THREE.Matrix4(), bq = new THREE.Quaternion(), bs = new THREE.Vector3();

function targetT() {
  const prog = lenis.limit > 0 ? THREE.MathUtils.clamp(lenis.animatedScroll / lenis.limit, 0, 1) : 0;
  const f = prog * (N - 1);
  const i = Math.min(Math.floor(f), N - 2);
  const e = smoother(THREE.MathUtils.clamp((f - i - 0.18) / 0.64, 0, 1));
  return { t: (i + e) / (N - 1), f };
}

/* ---------------- viewport re-layout ----------------
 * Resizing is a full rebuild: new curves from the new aspect ratio, the belt
 * re-sampled against the new path, and the camera snapped onto the new curve
 * for the *current* scroll progress. The frame loop drains any pending resize
 * before it computes the camera, so the first rendered frame after a resize is
 * already on the new curve. Resizes that pile up inside one frame collapse to
 * the last size.
 */
const resizeState = { pending: false, sawRealSize: false };
const viewport = { w: innerWidth, h: innerHeight };
function applyViewport(w, h) {
  viewport.w = w; viewport.h = h;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  buildCurves(w, h);      // new aspect ratio => new keyframe positions and look targets
  relayoutBelt();         // rock/dust positions derive from the new curve samples
  lenis.resize();         // refresh Lenis' limit for the new document height, synchronously
  alignCameraNow();       // current scroll progress must map onto the new curve immediately
  ScrollTrigger.refresh();
  if (flight) retargetFlight();
}
function flushViewport() {
  if (!resizeState.pending) return;
  resizeState.pending = false;
  // The browser reports `resize` before the new box may be live; trust the
  // authoritative window size, and ignore duplicate sizes.
  const w = innerWidth, h = innerHeight;
  if (w === viewport.w && h === viewport.h) return;
  applyViewport(w, h);
}
function queueViewport() {
  // Sizes are read at flush time, so overlapping requests collapse into a single
  // rebuild of the newest size — no stale intermediate instance sets remain.
  if (resizeState.pending) return;
  resizeState.pending = true;
  requestAnimationFrame(flushViewport); // fallback when no frame is ticking (e.g. loader)
}
addEventListener('resize', () => { resizeState.sawRealSize = true; queueViewport(); });
// Orientation flips on mobile sometimes report before the layout box settles.
if (screen && screen.orientation) {
  screen.orientation.addEventListener('change', () => setTimeout(() => { resizeState.sawRealSize = true; queueViewport(); }, 60));
}
// Belt-and-braces: a resize the page missed an event for is still drained on
// the next rendered frame. Polling only starts once a real resize was seen, so
// a frame whose reported size happens to lag the window cannot force a rebuild.
function checkViewportDrift() {
  if (!resizeState.sawRealSize) return;
  if (innerWidth !== viewport.w || innerHeight !== viewport.h) queueViewport();
}

// Snap the camera (and the scroll-linked progress) onto the current curves.
// `camT` is reset to the scroll-derived target so no easing frame lerps from a
// stale position and the very next render is already correct.
function alignCameraNow() {
  const { t } = targetT();
  camT = t;
  // snapCam: the frame that follows must render this pose without easing toward it.
  snapCam = true;
  posCurve.getPoint(camT, tmpPos);
  lookCurve.getPoint(camT, tmpLook);
  placeCamera(tmpPos, tmpLook);
}
function placeCamera(pos, look) {
  camera.position.copy(pos);
  camera.lookAt(look);
  camera.rotateZ(0);
  camera.fov = 45;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  sky.position.copy(camera.position);
}
// A chapter jump interrupted by a re-layout: aim the remainder of the flight at
// the destination's new document position so it lands on the new path. Lenis
// re-resolves element targets against the refreshed layout and eases from the
// *current* animated scroll, so the flight continues rather than restarting.
function retargetFlight() {
  const { token, target, duration, easing, startedAt } = flight;
  const elapsed = Math.max(0, (performance.now() - startedAt) / 1000);
  const remaining = Math.max(0.35, duration - elapsed);
  flight = { token, target, duration: remaining, easing, startedAt: performance.now() };
  lenis.scrollTo(target, {
    duration: remaining,
    easing,
    onComplete: () => { if (flight && flight.token === token) flight = null; },
  });
}

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  uTime.value = (now - clockStart) / 1000;

  // Drain a pending resize before anything reads the camera or the curves.
  flushViewport();
  checkViewportDrift();

  const { t, f } = targetT();
  // After a re-layout the camera was already placed on the new curve at the
  // current progress; adopt that pose immediately rather than easing from a
  // pre-resize position (which would read as a jump in the other direction).
  if (snapCam) { camT = t; snapCam = false; }
  else camT += (t - camT) * Math.min(1, dt * (reduced ? 20 : 5));
  const vel = reduced ? 0 : Math.min(Math.abs(lenis.velocity) / 45, 1);
  velS += (vel - velS) * Math.min(1, dt * 4);

  posCurve.getPoint(camT, tmpPos);
  lookCurve.getPoint(camT, tmpLook);
  pointer.sx += (pointer.x - pointer.sx) * 0.05; pointer.sy += (pointer.y - pointer.sy) * 0.05;
  camera.position.copy(tmpPos);
  camera.lookAt(tmpLook);
  if (!reduced) {
    camera.translateX(pointer.sx * 0.6); camera.translateY(-pointer.sy * 0.4);
    camera.rotateZ(-Math.sign(lenis.velocity || 0) * velS * 0.05);
  }
  camera.fov = 45 + velS * 17;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  sky.position.copy(camera.position);

  for (const [m, s] of spinners) m.rotation.y += dt * s;
  saturn.mesh.rotation.y += dt * 0.028;

  // the belt fades in on approach so it doesn't clutter the Earth/Moon shots
  const beltFade = THREE.MathUtils.smoothstep(-camera.position.z, 60, 125);
  belt.mesh.material.opacity = beltFade; belt.mesh.visible = beltFade > 0;
  belt.mesh.material.depthWrite = beltFade > 0.98;
  belt.dust.material.opacity = beltFade * 0.55;
  // asteroids tumble only while nearby
  if (camera.position.z < -150 && camera.position.z > -340) {
    const mesh = belt.mesh;
    for (let i = 0; i < belt.count; i++) {
      const d = belt.data[i]; d.angle += d.speed * dt;
      bq.setFromAxisAngle(d.axis, d.angle);
      mesh.setMatrixAt(i, bm.compose(d.pos, bq, bs.setScalar(d.scale)));
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  travel += dt * (6 + velS * 260);
  streakU.uTravel.value = travel;
  streakU.uStretch.value = velS * 22;
  streakU.uOpacity.value = Math.pow(velS, 1.4) * 1.6;

  const x = camT * (N - 1);
  const u = bh.uniforms;
  u.uTime.value = uTime.value;
  u.uOn.value = THREE.MathUtils.smoothstep(x, 5.05, 5.6);
  u.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  bloom.strength = 0.85 - u.uOn.value * 0.4;
  bloom.radius = 0.65 - u.uOn.value * 0.3;
  film.uniforms.uTime.value = uTime.value;
  film.uniforms.uCA.value = reduced ? 0 : 0.0015 + velS * 0.009;

  composer.render();

  // HUD
  setActive(Math.round(f));
  const km = distAt(x);
  velKmS += ((Math.abs(km - prevKm) / Math.max(dt, 1e-3)) - velKmS) * Math.min(1, dt * 3);
  prevKm = km;
  hud.dist.textContent = fmtDist(km);
  hud.vel.textContent = velKmS < 1 ? '0 km/s' : velKmS < C ? `${compact.format(velKmS)} km/s` : `Warp ${Math.log10(velKmS / C).toFixed(1)}`;
  const s = Math.floor(uTime.value);
  hud.clock.textContent = `T+ ${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  hud.hint.classList.toggle('is-hidden', f > 0.08);

  cx += (tx - cx) * 0.18; cy += (ty - cy) * 0.18;
  if (cursor.isConnected) cursor.style.transform = `translate3d(${cx}px, ${cy}px, 0)`;

  // adaptive resolution: drop DPR if the GPU can't keep up (the black hole is the expensive bit)
  frameAvg += (dt * 1000 - frameAvg) * 0.05;
  if (++frames > 90 && frameAvg > 24 && dpr > 0.7) {
    dpr = Math.max(0.7, dpr - 0.2); frames = 0;
    renderer.setPixelRatio(dpr); composer.setPixelRatio(dpr); composer.setSize(innerWidth, innerHeight);
  }
}

/* ---------------- diagnostics (read-only, used by tests/acceptance.*) ---------------- */
window.__odyssey = {
  // Camera state plus the curve's desired position/look for the *current*
  // progress, so a mismatch is a visible drift or pop.
  snapshot() {
    const { t, f } = targetT();
    const want = posCurve.getPoint(t, new THREE.Vector3());
    return {
      aspect: innerWidth / innerHeight,
      portrait: portraitMode(innerWidth, innerHeight),
      progress: t,
      f,
      pos: camera.position.toArray(),
      want: want.toArray(),
      curveGap: camera.position.distanceTo(want),
      beltCount: belt.mesh ? belt.mesh.count : 0,
      beltData: belt.data.length,
      dustCount: belt.dustCount,
      layoutCount: belt.layoutCount,
      beltOpacity: belt.mesh ? belt.mesh.material.opacity : 0,
      rocks: belt.data.map((d, i) => ({
        pos: d.pos.toArray(), scale: d.scale, axis: d.axis.toArray(), speed: d.speed, angle: d.angle,
        color: belt.mesh && belt.mesh.instanceColor
          ? [belt.mesh.instanceColor.array[i * 3], belt.mesh.instanceColor.array[i * 3 + 1], belt.mesh.instanceColor.array[i * 3 + 2]]
          : null,
      })),
      flight: flight ? { index: flight.index, token: flight.token } : null,
    };
  },
  // World-space minimum clearance between the belt rocks and the flight path.
  beltClearance() {
    const pts = posCurve.getPoints(600);
    let min = Infinity;
    for (const d of belt.data) {
      let best = Infinity;
      for (const p of pts) best = Math.min(best, p.distanceToSquared(d.pos));
      if (best < min) min = best;
    }
    return Math.sqrt(min);
  },
  // Distance from the camera to the chapter's target body and that body's
  // radius — lets a test assert the framing relationship survived a rotation.
  frame() {
    const { t, f } = targetT();
    const idx = Math.min(N - 1, Math.max(0, Math.round(f)));
    const k = KEYFRAMES[idx];
    const body = k && k.body ? BODIES[k.body] : null;
    const center = k && k.pos ? v3(k.pos) : body ? v3(body.c) : null;
    const radius = body ? body.r ?? body.rs : 0;
    const cam = posCurve.getPoint(t, new THREE.Vector3());
    return { index: idx, body: k ? k.body ?? null : null, progress: t, center: center && center.toArray(), radius, dist: center ? cam.distanceTo(center) : null };
  },
  // Sample the rendered camera position for `frames` frames; flags a frame-to-
  // frame move over `jump` as a visible pop.
  sampleCamera(frames = 8, jump = 0.5) {
    const samples = [];
    let seen = 0;
    gsap.ticker.add(function watch() {
      const p = camera.position.clone();
      if (samples.length) samples[samples.length - 1].jump = samples[samples.length - 1].pos.distanceTo(p) > jump;
      samples.push({ pos: p, jump: false });
      if (++seen >= frames) gsap.ticker.remove(watch);
    });
    return { read: () => samples.map((s) => ({ pos: s.pos.toArray(), jump: s.jump })) };
  },
  // Raw instance-matrix buffer (16 floats per rock): lets a test measure motion
  // without depending on any sampling timing.
  instanceMatrices: () => (belt.mesh ? Array.from(belt.mesh.instanceMatrix.array.slice(0, belt.count * 16)) : []),
  // World position of the current chapter's target body (for framing checks).
  bodyOf: (name) => (BODIES[name] ? { c: BODIES[name].c, r: BODIES[name].r } : null),
};
window.__odyssey.command = {
  flyTo,
  // Seek by normalized progress. The document height (and Lenis' limit) can
  // change as reveals settle, so read the limit fresh at call time, drive the
  // native scroll position directly, and let Lenis' own native-scroll handler
  // sync its animated value. Wait a couple of frames for the camera follow.
  scrollToProgress: (x) => {
    lenis.resize(); // refresh the limit for the current document height
    const target = Math.round(THREE.MathUtils.clamp(x, 0, 1) * lenis.limit);
    window.scrollTo(0, target); // fires Lenis' native-scroll sync
  },
};

async function boot() {
  const countEl = document.querySelector('.loader__count'), bar = document.querySelector('.loader__bar span');
  const o = { v: 0 };
  const counter = gsap.to(o, { v: 100, duration: 2.2, ease: 'power2.inOut', onUpdate: () => {
    countEl.textContent = String(Math.round(o.v)).padStart(3, '0');
    bar.style.transform = `scaleX(${o.v / 100})`;
  } });
  await new Promise((r) => requestAnimationFrame(r));
  // warm up: compile every material and the black-hole pass before the reveal
  camera.position.set(0, 0, 15); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  if (renderer.compileAsync) await renderer.compileAsync(scene, camera); else renderer.compile(scene, camera);
  bh.uniforms.uOn.value = 1; composer.render(); bh.uniforms.uOn.value = 0;
  await counter;

  gsap.ticker.add((time) => { lenis.raf(time * 1000); frame(performance.now()); });
  gsap.ticker.lagSmoothing(0);

  const tl = gsap.timeline();
  tl.to('.loader__inner', { yPercent: -120, opacity: 0, duration: 0.9, ease: 'power3.in' })
    .to('.loader', { opacity: 0, duration: 0.8, onComplete: () => document.querySelector('.loader').remove() }, '-=0.2')
    .to(film.uniforms.uFade, { value: 0, duration: 2.2, ease: 'power2.out' }, '<')
    .fromTo('.hud', { opacity: 0 }, { opacity: 1, duration: 1.2, stagger: 0.1 }, '-=1.4')
    .add(() => {
      lenis.start(); setupReveals(); document.body.classList.add('is-ready');
      // deep link: ?at=4 starts at chapter 4
      const at = new URLSearchParams(location.search).get('at');
      if (at !== null && sections[+at]) { lenis.scrollTo(sections[+at], { immediate: true, force: true }); camT = +at / (N - 1); }
      alignCameraNow(); // the first visible frame must already sit on the curve
    }, '-=1.6');
}
boot();
