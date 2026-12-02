import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { PARTS, BODY, SWORD, ensureParts, parseBVH, captureFromBVH, captureFromMediaPipe, captureToR6, samplePose, sampleTrack, fixGround, smoothParts, simplifyKeys, unifyKeys } from "./retarget.js";
import { toRbxmx, toLua } from "./roblox.js";
import { captureVideo } from "./capture.js";

const $ = (id) => document.getElementById(id);
const EV_COLORS = { HitboxActive: "#e0413a", VFX_Trigger: "#1f8fc9", Footstep: "#2e9e5b", Sound: "#c9921f" };
const evColor = (n) => EV_COLORS[n] || "#8a63d2";

// ======================= state =======================
const S = {
  clips: [], clip: null, anim: emptyAnim(), t: 0, playing: false, speed: 1, loopPlay: true,
  sel: { part: null, key: null, event: null }, undo: [], redo: [], engine: "builtin", clipboard: null,
};
function emptyAnim() {
  const tracks = {}; for (const p of PARTS) tracks[p] = [{ t: 0, q: [0, 0, 0, 1], p: [0, 0, 0] }];
  return { name: "Animation", fps: 30, duration: 1, loop: false, priority: "Action", tracks, events: [] };
}
const fps = () => S.anim.fps || 30;
const snapT = (t) => Math.round(t * fps()) / fps();

function toast(msg, ms = 2600) { const el = $("toast"); el.textContent = msg; el.classList.remove("hidden"); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.add("hidden"), ms); }
function pushUndo() { S.undo.push(JSON.stringify(S.anim)); if (S.undo.length > 150) S.undo.shift(); S.redo = []; }
function undo() { if (!S.undo.length) return; S.redo.push(JSON.stringify(S.anim)); S.anim = JSON.parse(S.undo.pop()); afterAnimChange(); }
function redo() { if (!S.redo.length) return; S.undo.push(JSON.stringify(S.anim)); S.anim = JSON.parse(S.redo.pop()); afterAnimChange(); }

// ======================= 3D scene =======================
const vp = $("viewport");
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
vp.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0xefefee);
scene.fog = new THREE.Fog(0xefefee, 30, 80);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
camera.position.set(7, 6, -11);
const orbit = new OrbitControls(camera, renderer.domElement); orbit.target.set(0, 3, 0); orbit.enableDamping = true; orbit.update();
scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b8b0, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(5, 12, -6); scene.add(sun);
const grid = new THREE.GridHelper(80, 80, 0xc9c9c6, 0xdcdcda); scene.add(grid);
const floor = new THREE.Mesh(new THREE.CircleGeometry(1.6, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.08 }));
floor.rotation.x = -Math.PI / 2; floor.position.y = 0.01; scene.add(floor);

function labelTex(draw, w = 256, h = 256, bg = "#e3263b") {
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d");
  x.fillStyle = bg; x.fillRect(0, 0, w, h); draw(x, w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const RED = 0xe3263b, RED_SIDE = 0xc81f32, HEAD = 0xd8d8d8;
function boxMats(color, side, frontTex, top = color) {
  const m = (c, map) => new THREE.MeshStandardMaterial({ color: map ? 0xffffff : c, map: map || null, roughness: 0.75 });
  // order: +x, -x, +y, -y, +z(back), -z(front)
  return [m(side), m(side), m(top), m(side), m(side), m(color, frontTex)];
}
const faceTex = labelTex((x, w, h) => { x.strokeStyle = "#222"; x.lineWidth = 9; x.lineCap = "round"; x.beginPath(); x.arc(w / 2, h * 0.52, w * 0.18, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke(); x.fillStyle = "#222"; x.fillRect(w * 0.36, h * 0.34, 12, 24); x.fillRect(w * 0.6, h * 0.34, 12, 24); }, 256, 256, "#d8d8d8");
const frontTex = labelTex((x, w, h) => { x.fillStyle = "#fff"; x.font = "bold 46px Segoe UI"; x.textAlign = "center"; x.fillText("FRONT", w / 2, h * 0.58); }, 256, 256, "#e3263b");

const PIVOT = { Head: [0, 1, 0], "Right Arm": [1, 0.5, 0], "Left Arm": [-1, 0.5, 0], "Right Leg": [1, -1, 0], "Left Leg": [-1, -1, 0] };
const OFFSET = { Head: [0, 0.5, 0], "Right Arm": [0.5, -0.5, 0], "Left Arm": [-0.5, -0.5, 0], "Right Leg": [-0.5, -1, 0], "Left Leg": [0.5, -1, 0] };
const SIZE = { Torso: [2, 2, 1], Head: [1.2, 1.2, 1.2], "Right Arm": [1, 2, 1], "Left Arm": [1, 2, 1], "Right Leg": [1, 2, 1], "Left Leg": [1, 2, 1] };
const rig = new THREE.Group(); rig.position.set(0, 3, 0); scene.add(rig);
const R = {}; // part -> {pivot, mesh}
function addPart(name, parent, pivotPos, meshOff, mats) {
  const pivot = new THREE.Group(); pivot.position.set(...pivotPos); parent.add(pivot);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...SIZE[name]), mats); mesh.position.set(...meshOff); mesh.userData.part = name;
  pivot.add(mesh); R[name] = { pivot, mesh, base: new THREE.Vector3(...pivotPos) }; return pivot;
}
const torsoPivot = addPart("Torso", rig, [0, 0, 0], [0, 0, 0], boxMats(RED, RED_SIDE, frontTex, 0x6fd6dc));
addPart("Head", torsoPivot, PIVOT.Head, OFFSET.Head, boxMats(HEAD, 0xc8c8c8, faceTex));
for (const p of ["Right Arm", "Left Arm"]) addPart(p, torsoPivot, PIVOT[p], OFFSET[p], boxMats(RED, RED_SIDE, null, 0x6fd6dc));
addPart("Right Leg", torsoPivot, PIVOT["Right Leg"], OFFSET["Right Leg"], boxMats(RED, RED_SIDE, null));
addPart("Left Leg", torsoPivot, PIVOT["Left Leg"], OFFSET["Left Leg"], boxMats(0xd92236, 0x2e9e5b, null));
// Sword prop (placeholder): a long rectangle gripped at the bottom of a hand; it rotates relative to that hand.
{
  const metal = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, metalness: 0.35 });
  const pivot = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...SWORD.size), [metal(0xb4bac4), metal(0xb4bac4), metal(0xdfe3ea), metal(0x8a909a), metal(0xb4bac4), metal(0xc6cbd3)]);
  mesh.position.set(...SWORD.center); mesh.userData.part = "Sword"; pivot.add(mesh);
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.8), new THREE.MeshStandardMaterial({ color: 0x5b3a22, roughness: 0.8 }));
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.8, 0.12), new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.6 }));
  guard.position.set(0, 0, -0.42); pivot.add(handle, guard);
  R.Sword = { pivot, mesh, base: new THREE.Vector3() }; pivot.visible = false;
}
function placeSword() {
  const hand = S.anim.prop?.hand === "Left Arm" ? "Left Arm" : "Right Arm"; const r = R.Sword;
  if (r.pivot.parent !== R[hand].pivot) { R[hand].pivot.add(r.pivot); }
  r.base.set(OFFSET[hand][0] + SWORD.grip[0], OFFSET[hand][1] + SWORD.grip[1], OFFSET[hand][2] + SWORD.grip[2]);
  r.pivot.visible = !!S.anim.prop; $("btnSword").classList.toggle("on", !!S.anim.prop);
}
const tlParts = () => (S.anim.prop ? PARTS : BODY); // timeline rows: the Sword row only when the clip has one
for (const p of PARTS) R[p].mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(R[p].mesh.geometry), new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18 })));

// The real R6 body (meshes + labelled texture from R6IKFIX.blend, exported part-local in Roblox axes:
// Y up, front -Z, right +X) replaces the placeholder boxes once loaded; the boxes stay if it fails.
async function useR6Model() {
  try {
    const [data, tex] = await Promise.all([
      fetch("assets/r6.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
      new THREE.TextureLoader().loadAsync("assets/R6Tex.png"),
    ]);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    for (const [name, part] of Object.entries(data)) {
      const r = R[name]; if (!r) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(part.position, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(part.normal, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(part.uv, 2));
      g.addGroup(0, part.position.length / 3, 0); g.computeBoundingSphere();
      for (const child of [...r.mesh.children]) if (child.isLineSegments) { child.geometry.dispose(); r.mesh.remove(child); }
      r.mesh.geometry.dispose(); r.mesh.geometry = g;
      // one material per part (an array), so the selection highlight still lights only that part
      r.mesh.material = [new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 })];
    }
    if (S.sel.part) selectPart(S.sel.part);
  } catch (err) {
    console.warn("R6 model not loaded, keeping the box rig:", err);
  }
}
useR6Model();

const gizmo = new TransformControls(camera, renderer.domElement);
gizmo.setMode("rotate"); gizmo.setSpace("local"); gizmo.setSize(0.8); scene.add(gizmo);
let dragging = false;
gizmo.addEventListener("dragging-changed", (e) => { orbit.enabled = !e.value; dragging = e.value; if (e.value) pushUndo(); else afterAnimChange(); });
gizmo.addEventListener("objectChange", () => {
  const p = S.sel.part; if (!p) return;
  const pv = R[p].pivot; const qv = pv.quaternion;
  const pos = [pv.position.x - R[p].base.x, pv.position.y - R[p].base.y, pv.position.z - R[p].base.z]; // offset from the joint
  setKey(p, S.t, [qv.x, qv.y, qv.z, qv.w], pos);
  drawTimeline(); refreshInspector();
});

function resize() {
  const w = vp.clientWidth, h = vp.clientHeight; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
  sizeTimeline();
}
new ResizeObserver(resize).observe(vp);

// selection by click
const ray = new THREE.Raycaster(); let downAt = null;
renderer.domElement.addEventListener("pointerdown", (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4 || dragging) return;
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = ray.intersectObjects(tlParts().map((p) => R[p].mesh), false)[0];
  if (hit) selectPart(hit.object.userData.part); else if (!gizmo.axis) selectPart(null);
});

function selectPart(p, keyIdx = null) {
  S.sel = { part: p, key: keyIdx, event: null };
  for (const k of PARTS) for (const m of R[k].mesh.material) m.emissive?.setHex(k === p ? 0x553300 : 0x000000);
  if (p) { gizmo.attach(R[p].pivot); gizmo.setMode(S.moveMode ? "translate" : "rotate"); } else gizmo.detach();
  refreshInspector(); drawTimeline();
}

function applyPose() {
  placeSword();
  const pose = samplePose(S.anim, S.t);
  for (const p of PARTS) {
    const pv = R[p].pivot;
    if (dragging && p === S.sel.part) continue;
    pv.quaternion.set(...pose[p].q);
    pv.position.copy(R[p].base).add(new THREE.Vector3(...pose[p].p)); // limbs may be detached (slid off their joint)
  }
  const tp = R.Torso.pivot.position; floor.position.x = tp.x; floor.position.z = tp.z;
}

// ======================= animation editing =======================
// Pose-to-pose: when a key is added at a new time, every part gets a key there (holding its current value),
// so all parts share key times and Roblox plays exactly what the editor shows.
function ensurePoseKey(t) {
  const tol = 0.5 / fps();
  if (S.anim.tracks.Torso.some((k) => Math.abs(k.t - t) < tol)) return;
  const pose = samplePose(S.anim, t); const ease = S.anim.ease || "Cubic";
  for (const p of PARTS) {
    const keys = S.anim.tracks[p]; if (keys.some((k) => Math.abs(k.t - t) < tol)) continue;
    const prev = [...keys].reverse().find((k) => k.t < t);
    keys.push({ t, q: pose[p].q.map((x) => +x.toFixed(6)), p: pose[p].p.map((x) => +x.toFixed(5)), ease: prev?.ease || ease });
    keys.sort((a, b) => a.t - b.t);
  }
}
function setKey(part, t, quat, pos, ease) {
  t = snapT(t); ensurePoseKey(t); const keys = S.anim.tracks[part] || (S.anim.tracks[part] = []);
  const tol = 0.5 / fps(); let i = keys.findIndex((k) => Math.abs(k.t - t) < tol);
  const key = { t, q: quat.map((x) => +x.toFixed(6)) };
  key.p = (pos || sampleTrack(keys, t)?.p || [0, 0, 0]).map((x) => +x.toFixed(5));
  if (i >= 0) { key.ease = ease ?? keys[i].ease; keys[i] = key; }
  else { key.ease = ease || S.anim.ease || "Cubic"; keys.push(key); keys.sort((a, b) => a.t - b.t); i = keys.indexOf(key); }
  if (t > S.anim.duration) S.anim.duration = t;
  if (S.sel.part === part) S.sel.key = i;
  return i;
}
function keyCurrent(parts) {
  pushUndo(); const pose = samplePose(S.anim, S.t);
  for (const p of parts) setKey(p, S.t, pose[p].q, pose[p].p);
  afterAnimChange(); toast(`Keyed ${parts.length === 1 ? parts[0] : "all parts"} at ${S.t.toFixed(2)}s`);
}
function deleteSelection() {
  const { part, key, event } = S.sel;
  if (event != null) { pushUndo(); S.anim.events.splice(event, 1); S.sel.event = null; afterAnimChange(); return; }
  if (part && key != null) { // delete the whole pose at that time (keeps parts in sync)
    const t = S.anim.tracks[part][key].t; if (S.anim.tracks.Torso.length <= 1) return toast("The animation needs at least one keyframe.");
    pushUndo(); for (const p of PARTS) S.anim.tracks[p] = S.anim.tracks[p].filter((k) => Math.abs(k.t - t) > 1e-6 || S.anim.tracks[p].length <= 1);
    S.sel.key = null; afterAnimChange(); toast(`Deleted keyframe at ${t.toFixed(2)}s`);
  }
}
function afterAnimChange() {
  applyPose(); drawTimeline(); refreshInspector(); refreshMeta();
  if (S.clip) S.clip.anim = S.anim;
}

// ======================= inspector =======================
const euler = new THREE.Euler();
function refreshInspector() {
  const p = S.sel.part;
  $("insTitle").textContent = p || "Nothing selected";
  $("insBody").classList.toggle("hidden", !p);
  if (!p) { $("insSub").textContent = "Click a body part in the viewport"; return; }
  const keys = S.anim.tracks[p]; const k = S.sel.key != null ? keys[S.sel.key] : null;
  $("insSub").textContent = k ? `key at ${k.t.toFixed(2)}s` : `${keys.length} keys · not on a key`;
  euler.setFromQuaternion(R[p].pivot.quaternion, "XYZ");
  const d = (r) => Math.round(THREE.MathUtils.radToDeg(r) * 10) / 10;
  if (document.activeElement?.closest?.("#insBody") == null) {
    $("insRX").value = d(euler.x); $("insRY").value = d(euler.y); $("insRZ").value = d(euler.z);
    const pp = R[p].pivot.position.clone().sub(R[p].base); $("insPX").value = pp.x.toFixed(2); $("insPY").value = pp.y.toFixed(2); $("insPZ").value = pp.z.toFixed(2);
  }
  
  $("insEase").value = k?.ease || "Linear";
}
function inspectorEdit() {
  const p = S.sel.part; if (!p) return;
  pushUndo();
  const rad = THREE.MathUtils.degToRad; const qq = new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(+$("insRX").value || 0), rad(+$("insRY").value || 0), rad(+$("insRZ").value || 0), "XYZ"));
  const pos = [+$("insPX").value || 0, +$("insPY").value || 0, +$("insPZ").value || 0];
  setKey(p, S.t, [qq.x, qq.y, qq.z, qq.w], pos);
  afterAnimChange();
}
for (const id of ["insRX", "insRY", "insRZ", "insPX", "insPY", "insPZ"]) $(id).addEventListener("change", inspectorEdit);
$("insEase").addEventListener("change", () => { const p = S.sel.part; if (!p || S.sel.key == null) return toast("Select a key first"); pushUndo(); S.anim.tracks[p][S.sel.key].ease = $("insEase").value; afterAnimChange(); });
$("btnKey").onclick = () => S.sel.part && keyCurrent([S.sel.part]);
$("btnKeyAll").onclick = () => keyCurrent(PARTS);
$("btnDelKey").onclick = deleteSelection;
$("btnResetPart").onclick = () => { const p = S.sel.part; if (!p) return; pushUndo(); setKey(p, S.t, [0, 0, 0, 1], [0, 0, 0]); afterAnimChange(); };

// ======================= playback =======================
function setTime(t) {
  const d = S.anim.duration || 0; S.t = Math.max(0, Math.min(d, t));
  $("scrub").max = d || 1; $("scrub").value = S.t;
  $("timeText").textContent = `${S.t.toFixed(2)}s · f${Math.round(S.t * fps())}`;
  if (S.sel.part) { const keys = S.anim.tracks[S.sel.part]; const i = keys.findIndex((k) => Math.abs(k.t - S.t) < 0.5 / fps()); S.sel.key = i >= 0 ? i : null; }
  applyPose(); syncRef(); refreshInspector(); drawTimeline();
}
function play(on) {
  S.playing = on ?? !S.playing; $("btnPlay").textContent = S.playing ? "❚❚" : "▶";
  if (S.playing && S.t >= S.anim.duration - 1e-4) S.t = 0;
  const v = $("refVideo"); if (!v.classList.contains("hidden") && v.src) { if (S.playing) { v.playbackRate = S.speed; v.play().catch(() => {}); } else v.pause(); }
}
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (S.playing) {
    let t = S.t + dt * S.speed;
    if (t > S.anim.duration) { if (S.loopPlay) { t = 0; const v = $("refVideo"); if (v.src) v.currentTime = refOffset(); } else { t = S.anim.duration; play(false); } }
    setTime(t);
  }
  orbit.update(); renderer.render(scene, camera); requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
const refOffset = () => (S.clip?.videoOffset || 0) + (S.clip?.settings?.trimStart || 0);
function syncRef() {
  const v = $("refVideo"); if (v.classList.contains("hidden") || !v.src || !isFinite(v.duration)) return;
  const want = S.t + refOffset();
  if (!S.playing || Math.abs(v.currentTime - want) > 0.15) v.currentTime = Math.min(v.duration, want);
}
$("btnPlay").onclick = () => play();
$("btnStart").onclick = () => setTime(0);
$("btnEnd").onclick = () => setTime(S.anim.duration);
$("scrub").oninput = (e) => { play(false); setTime(+e.target.value); };
$("speed").onchange = (e) => { S.speed = +e.target.value; $("refVideo").playbackRate = S.speed; };
$("btnLoopPlay").onclick = (e) => { S.loopPlay = !S.loopPlay; e.currentTarget.classList.toggle("on", S.loopPlay); };
$("btnRef").onclick = () => { const v = $("refVideo"); if (!v.src) return toast("This clip has no reference video."); v.classList.toggle("hidden"); $("btnRef").classList.toggle("on", !v.classList.contains("hidden")); syncRef(); };
$("btnFrame").onclick = frameRig;

// ---------- movable / resizable reference video ----------
const refBox = $("refBox");
const REF_KEY = "roanime.refBox";
function placeRef(r) { // r = {x, y, w} in px inside the viewport; clamped so it never leaves the viewport
  const W = vp.clientWidth, H = vp.clientHeight; const v = $("refVideo");
  const aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
  const maxW = Math.max(100, (H - 8 - 26) * aspect); // portrait videos: limit by height so it fits the viewport
  const w = Math.max(100, Math.min(r.w, W - 16, maxW));
  refBox.style.width = w + "px"; refBox.style.right = "auto";
  const h = refBox.offsetHeight || w * 0.6;
  const x = Math.max(4, Math.min(r.x, W - w - 4)), y = Math.max(4, Math.min(r.y, H - Math.min(h, H - 8) - 4));
  refBox.style.left = x + "px"; refBox.style.top = y + "px";
  return { x, y, w };
}
let refRect = null;
try { refRect = JSON.parse(localStorage.getItem(REF_KEY)); } catch { refRect = null; }
function refDefault() { // ~40% of the viewport height, in the top-right corner below the toolbar
  const v = $("refVideo"); const aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
  const w = Math.max(120, Math.min(vp.clientWidth * 0.3, vp.clientHeight * 0.4 * aspect));
  return { x: vp.clientWidth - w - 12, y: 52, w };
}
function saveRef() { try { localStorage.setItem(REF_KEY, JSON.stringify(refRect)); } catch { /* storage unavailable */ } }
function ensureRefPlaced() { refRect = placeRef(refRect || refDefault()); }
$("refVideo").addEventListener("loadedmetadata", ensureRefPlaced);
new ResizeObserver(() => { if (refRect) refRect = placeRef(refRect); }).observe(vp);
let refDrag = null;
function refDown(e, mode) {
  if (e.button !== 0 || e.target.closest("button")) return;
  e.preventDefault(); e.stopPropagation(); ensureRefPlaced();
  refDrag = { mode, sx: e.clientX, sy: e.clientY, start: { ...refRect } };
  refBox.classList.add("dragging"); refBox.setPointerCapture(e.pointerId);
}
$("refBar").addEventListener("pointerdown", (e) => refDown(e, "move"));
$("refGrip").addEventListener("pointerdown", (e) => refDown(e, "resize"));
refBox.addEventListener("pointerdown", (e) => { if (!refDrag && e.target === refBox || e.target.id === "refVideo") refDown(e, "move"); });
refBox.addEventListener("pointermove", (e) => {
  if (!refDrag) return; const dx = e.clientX - refDrag.sx, dy = e.clientY - refDrag.sy; const s = refDrag.start;
  refRect = placeRef(refDrag.mode === "move" ? { x: s.x + dx, y: s.y + dy, w: s.w } : { x: s.x, y: s.y, w: s.w + dx });
});
const refUp = () => { if (!refDrag) return; refDrag = null; refBox.classList.remove("dragging"); saveRef(); };
refBox.addEventListener("pointerup", refUp); refBox.addEventListener("pointercancel", refUp);
$("refBar").addEventListener("dblclick", () => { refRect = placeRef(refDefault()); saveRef(); });
$("refClose").onclick = () => { $("refVideo").classList.add("hidden"); $("refVideo").pause(); $("btnRef").classList.remove("on"); };
$("btnFixGround").onclick = () => { pushUndo(); fixGround(S.anim); afterAnimChange(); toast("Body kept above the floor (Ctrl+Z to undo)"); };
$("btnSimplify").onclick = () => {
  const before = S.anim.tracks.Torso.length; pushUndo();
  simplifyKeys(S.anim, Math.max(1, +$("optTol").value || 4), $("optEase").value);
  S.sel.key = null; afterAnimChange();
  toast(`Keyframes: ${before} → ${S.anim.tracks.Torso.length} (raise "Fewer keys" for even fewer · Ctrl+Z to undo)`);
};
$("btnSmooth").onclick = () => {
  const parts = S.sel.part ? [S.sel.part] : PARTS; pushUndo();
  smoothParts(S.anim, parts, 0.6, 1); S.sel.key = null; afterAnimChange();
  toast(`Smoothed ${S.sel.part || "all parts"} (click again for more, Ctrl+Z to undo)`);
};
// Sword button: add / remove the placeholder sword (click = right hand, Shift+click = left hand)
$("btnSword").onclick = (e) => {
  const hand = e.shiftKey ? "Left Arm" : "Right Arm"; pushUndo(); ensureParts(S.anim);
  if (S.anim.prop?.hand === hand) { delete S.anim.prop; if (S.sel.part === "Sword") selectPart(null); toast("Sword removed (Ctrl+Z to undo)"); }
  else { S.anim.prop = { name: "Sword", hand }; toast(`Sword in the ${hand === "Left Arm" ? "left" : "right"} hand. Click it to rotate it, it's keyed like any part.`); }
  afterAnimChange();
};
function frameRig() { const p = R.Torso.pivot.getWorldPosition(new THREE.Vector3()); orbit.target.copy(p); camera.position.copy(p).add(new THREE.Vector3(7, 3, -11)); }
$("modeRotate").onclick = () => setMoveMode(false);
$("modeMove").onclick = () => setMoveMode(true);
function setMoveMode(on) {
  S.moveMode = on; $("modeRotate").classList.toggle("on", !on); $("modeMove").classList.toggle("on", on);
  if (on && !S.sel.part) selectPart("Torso"); else gizmo.setMode(on ? "translate" : "rotate");
}
$("btnSpace").onclick = (e) => { const s = gizmo.space === "local" ? "world" : "local"; gizmo.setSpace(s); e.currentTarget.textContent = s === "local" ? "Local" : "World"; };

// ======================= timeline =======================
const tl = $("tl"); const tctx = tl.getContext("2d");
const LABEL_W = 128, RULER = 26, EVROW = 28, SUMROW = 24, ROW = 21;
const TL = { scroll: 0, zoom: 1, w: 0, h: 0 };
const rowY = (i) => RULER + EVROW + SUMROW + i * ROW;
function sizeTimeline() { const r = tl.parentElement.getBoundingClientRect(); TL.w = r.width; TL.h = r.height; tl.width = r.width * devicePixelRatio; tl.height = r.height * devicePixelRatio; drawTimeline(); }
new ResizeObserver(sizeTimeline).observe(tl.parentElement);
const pxPerSec = () => ((TL.w - LABEL_W - 18) / Math.max(0.1, S.anim.duration)) * TL.zoom;
const tx = (t) => LABEL_W + 8 + (t - TL.scroll) * pxPerSec();
const xt = (x) => (x - LABEL_W - 8) / pxPerSec() + TL.scroll;
function diamond(x, y, r, fill, stroke) { tctx.beginPath(); tctx.moveTo(x, y - r); tctx.lineTo(x + r, y); tctx.lineTo(x, y + r); tctx.lineTo(x - r, y); tctx.closePath(); tctx.fillStyle = fill; tctx.fill(); if (stroke) { tctx.strokeStyle = stroke; tctx.lineWidth = 2; tctx.stroke(); } }
function drawTimeline() {
  if (!TL.w) return;
  const c = tctx; c.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  c.clearRect(0, 0, TL.w, TL.h); c.font = "11px Segoe UI"; c.textBaseline = "middle";
  const d = S.anim.duration;
  // rows
  c.fillStyle = "#fff"; c.fillRect(0, 0, TL.w, TL.h);
  tlParts().forEach((p, i) => { c.fillStyle = i % 2 ? "#f6f6f5" : "#fbfbfa"; if (S.sel.part === p) c.fillStyle = "#fff4e2"; c.fillRect(LABEL_W, rowY(i), TL.w, ROW); });
  c.strokeStyle = "#e4e4e2"; c.lineWidth = 1;
  for (const y of [RULER, RULER + EVROW, RULER + EVROW + SUMROW]) { c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(TL.w, y + 0.5); c.stroke(); }
  c.beginPath(); c.moveTo(LABEL_W + 0.5, 0); c.lineTo(LABEL_W + 0.5, TL.h); c.stroke();
  // ruler ticks
  const pps = pxPerSec(); const steps = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]; const step = steps.find((s) => s * pps > 55) || 10;
  c.save(); c.beginPath(); c.rect(LABEL_W + 1, 0, TL.w, TL.h); c.clip();
  for (let t = Math.floor(TL.scroll / step) * step; t <= d + 1e-6; t += step) {
    const x = Math.round(tx(t)) + 0.5; if (x < LABEL_W) continue;
    c.strokeStyle = "#d6d6d3"; c.beginPath(); c.moveTo(x, RULER - 8); c.lineTo(x, RULER); c.stroke();
    c.strokeStyle = "#f0f0ee"; c.beginPath(); c.moveTo(x, RULER); c.lineTo(x, TL.h); c.stroke();
    c.fillStyle = "#8b8d92"; c.font = "10px Consolas"; c.fillText(t.toFixed(step < 0.1 ? 2 : 1), x + 3, 10);
    for (let k = 1; k < 5; k++) { const xx = Math.round(tx(t + (step * k) / 5)) + 0.5; c.strokeStyle = "#e6e6e3"; c.beginPath(); c.moveTo(xx, RULER - 4); c.lineTo(xx, RULER); c.stroke(); }
  }
  // end marker
  c.fillStyle = "rgba(0,0,0,.04)"; c.fillRect(tx(d), RULER, TL.w, TL.h);
  // keys
  const allTimes = new Map();
  tlParts().forEach((p, i) => {
    const keys = S.anim.tracks[p] || []; const y = rowY(i) + ROW / 2;
    if (keys.length > 1) { c.strokeStyle = "#d7d7d4"; c.beginPath(); c.moveTo(tx(keys[0].t), y + 0.5); c.lineTo(tx(keys[keys.length - 1].t), y + 0.5); c.stroke(); }
    const dense = keys.length * 12 > (tx(d) - tx(0));
    keys.forEach((k, j) => {
      const sel = S.sel.part === p && S.sel.key === j;
      diamond(tx(k.t), y, dense && !sel ? 3.5 : 5, sel ? "#ff9f1a" : k.ease === "Constant" ? "#9a9ca1" : k.ease === "Linear" ? "#55575c" : "#1b1c1f", sel ? "#a25e00" : null);
      allTimes.set(k.t.toFixed(4), (allTimes.get(k.t.toFixed(4)) || 0) + 1);
    });
  });
  for (const [t] of allTimes) diamond(tx(+t), RULER + EVROW + SUMROW / 2, 5, "#1b1c1f");
  S.anim.events.forEach((e, i) => {
    const x = tx(e.t), y = RULER + EVROW / 2; diamond(x, y, 6, evColor(e.name), S.sel.event === i ? "#111" : null);
    c.fillStyle = "#555"; c.font = "10px Segoe UI"; c.fillText(e.name, x + 9, y);
  });
  // playhead
  const px = Math.round(tx(S.t)) + 0.5; c.strokeStyle = "#111"; c.lineWidth = 1.2; c.beginPath(); c.moveTo(px, 4); c.lineTo(px, TL.h); c.stroke(); diamond(px, RULER - 6, 5, "#111");
  c.restore();
  // labels
  c.fillStyle = "#fff"; c.fillRect(0, 0, LABEL_W, TL.h);
  c.fillStyle = "#555"; c.font = "11px Segoe UI"; c.fillText("sec", 12, RULER / 2);
  c.fillStyle = "#222"; c.font = "600 11px Segoe UI"; c.fillText("Events", 12, RULER + EVROW / 2); c.fillText("Keyframes", 12, RULER + EVROW + SUMROW / 2);
  c.font = "11px Segoe UI"; tlParts().forEach((p, i) => { c.fillStyle = S.sel.part === p ? "#a25e00" : "#6b6d72"; c.fillText(p, 12, rowY(i) + ROW / 2); });
  c.strokeStyle = "#e4e4e2"; c.beginPath(); c.moveTo(LABEL_W + 0.5, 0); c.lineTo(LABEL_W + 0.5, TL.h); c.stroke();
  const nk = tlParts().reduce((a, p) => a + (S.anim.tracks[p]?.length || 0), 0);
  $("tlStats").textContent = `${allTimes.size} keyframes · ${nk} keys · ${S.anim.events.length} events`;
}
function hitTimeline(x, y) {
  if (y < RULER) return { type: "ruler" };
  if (y < RULER + EVROW) { const i = S.anim.events.findIndex((e) => Math.abs(tx(e.t) - x) < 7); return { type: "events", event: i >= 0 ? i : null }; }
  if (y < RULER + EVROW + SUMROW) { let best = null; for (const p of PARTS) for (const k of S.anim.tracks[p]) if (Math.abs(tx(k.t) - x) < 6) best = k.t; return { type: "summary", t: best }; }
  const i = Math.floor((y - rowY(0)) / ROW); const part = tlParts()[i]; if (!part) return { type: "none" };
  const keys = S.anim.tracks[part]; let best = -1, bd = 7;
  keys.forEach((k, j) => { const dd = Math.abs(tx(k.t) - x); if (dd < bd) { bd = dd; best = j; } });
  return { type: "track", part, key: best >= 0 ? best : null };
}
let tdrag = null;
tl.addEventListener("pointerdown", (e) => {
  const r = tl.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top; tl.setPointerCapture(e.pointerId);
  if (x < LABEL_W) { const h = hitTimeline(LABEL_W + 20, y); if (h.part) selectPart(h.part); return; }
  const h = hitTimeline(x, y); play(false);
  if (h.type === "ruler" || h.type === "none") { tdrag = { type: "scrub" }; setTime(xt(x)); return; }
  if (h.type === "events") {
    if (h.event != null) { S.sel = { ...S.sel, event: h.event, key: null }; tdrag = { type: "event", idx: h.event, moved: false }; setTime(S.anim.events[h.event].t); }
    else { S.sel.event = null; tdrag = { type: "scrub" }; setTime(xt(x)); }
    return;
  }
  if (h.type === "summary") {
    if (h.t != null) { tdrag = { type: "summary", t: h.t, moved: false }; setTime(h.t); } else { tdrag = { type: "scrub" }; setTime(xt(x)); }
    return;
  }
  if (h.type === "track") {
    if (S.sel.part !== h.part) selectPart(h.part);
    if (h.key != null) { const kt = S.anim.tracks[h.part][h.key].t; S.sel.event = null; tdrag = { type: "summary", t: kt, moved: false }; setTime(kt); }
    else { tdrag = { type: "scrub" }; setTime(xt(x)); }
    drawTimeline();
  }
});
tl.addEventListener("pointermove", (e) => {
  if (!tdrag) return; const r = tl.getBoundingClientRect(); const x = e.clientX - r.left;
  const t = Math.max(0, snapT(xt(x)));
  if (tdrag.type === "scrub") return setTime(t);
  if (!tdrag.moved) { pushUndo(); tdrag.moved = true; }
  if (tdrag.type === "event") { S.anim.events[tdrag.idx].t = t; }
  else if (tdrag.type === "key") {
    const keys = S.anim.tracks[tdrag.part]; if (keys.some((k) => k !== tdrag.key && Math.abs(k.t - t) < 1e-6)) return;
    tdrag.key.t = t; keys.sort((a, b) => a.t - b.t); S.sel.key = keys.indexOf(tdrag.key);
  } else if (tdrag.type === "summary") {
    for (const p of PARTS) { const keys = S.anim.tracks[p]; const k = keys.find((k) => Math.abs(k.t - tdrag.t) < 1e-6); if (k && !keys.some((o) => o !== k && Math.abs(o.t - t) < 1e-6)) { k.t = t; keys.sort((a, b) => a.t - b.t); } }
    tdrag.t = t;
  }
  S.anim.duration = Math.max(S.anim.duration, t); setTime(t);
});
tl.addEventListener("pointerup", () => { if (tdrag?.moved) afterAnimChange(); tdrag = null; });
tl.addEventListener("dblclick", (e) => {
  const r = tl.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top; const h = hitTimeline(x, y);
  if (h.type === "events" && h.event != null) { const ev = S.anim.events[h.event]; const n = prompt("Event name", ev.name); if (n) { pushUndo(); ev.name = n.trim(); const val = prompt("Optional value (KeyframeMarker.Value)", ev.value || ""); if (val != null) ev.value = val; afterAnimChange(); } return; }
  if (h.type === "track" && h.key == null) { setTime(snapT(xt(x))); keyCurrent([h.part]); }
});
tl.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (e.ctrlKey) { const r = tl.getBoundingClientRect(); const x = e.clientX - r.left; const before = xt(x); TL.zoom = Math.min(40, Math.max(1, TL.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); TL.scroll += before - xt(x); $("tlZoom").value = Math.min(12, TL.zoom); }
  else TL.scroll += (e.deltaY + e.deltaX) / pxPerSec() * 0.6;
  clampScroll(); drawTimeline();
}, { passive: false });
function clampScroll() { const vis = (TL.w - LABEL_W - 18) / pxPerSec(); TL.scroll = Math.max(0, Math.min(Math.max(0, S.anim.duration - vis), TL.scroll)); if (TL.zoom <= 1.001) TL.scroll = 0; }
$("tlZoom").oninput = (e) => { TL.zoom = +e.target.value; const vis = (TL.w - LABEL_W - 18) / pxPerSec(); TL.scroll = S.t - vis / 2; clampScroll(); drawTimeline(); };
document.querySelectorAll(".ev").forEach((b) => b.onclick = () => {
  let name = b.dataset.ev; if (name === "custom") { name = prompt("Event (KeyframeMarker) name", "Event"); if (!name) return; }
  pushUndo(); S.anim.events.push({ t: snapT(S.t), name: name.trim(), value: "" }); S.anim.events.sort((a, b) => a.t - b.t);
  S.sel.event = S.anim.events.findIndex((e) => e.t === snapT(S.t) && e.name === name.trim()); afterAnimChange();
});

// ======================= clips / import =======================
function settings() {
  return { smoothing: +$("optSmooth").value, tolerance: +$("optTol").value, rootMotion: $("optRoot").value, detach: $("optDetach").value, prop: $("optProp").value || null, fps: +$("optFps").value,
    mirror: $("optMirror").checked, jumps: $("optJumps").checked, ease: $("optEase").value, cleanup: $("optCleanup").checked, trimStart: +$("optTrimA").value || 0, trimEnd: $("optTrimB").value === "" ? null : +$("optTrimB").value };
}
function convertClip(clip) {
  clip.settings = settings();
  const anim = captureToR6(clip.capture, { ...clip.settings, name: clip.name });
  if (clip.anim) { anim.events = clip.anim.events || []; anim.loop = clip.anim.loop; anim.priority = clip.anim.priority; }
  clip.anim = anim;
}
function addClip(clip) {
  clip.id = Math.random().toString(36).slice(2);
  if (clip.capture && !clip.anim) convertClip(clip);
  S.clips.push(clip); openClip(clip);
}
function openClip(clip) {
  play(false); S.clip = clip; S.anim = ensureParts(clip.anim); S.undo = []; S.redo = [];
  const v = $("refVideo");
  if (clip.video) { v.src = clip.video; v.classList.remove("hidden"); $("btnRef").classList.add("on"); }
  else { v.removeAttribute("src"); v.load(); v.classList.add("hidden"); $("btnRef").classList.remove("on"); }
  if (clip.settings) { $("optTrimA").value = clip.settings.trimStart || 0; $("optTrimB").value = clip.settings.trimEnd ?? ""; }
  $("btnReconvert").disabled = !clip.capture; $("vpEmpty").classList.add("hidden");
  TL.zoom = 1; TL.scroll = 0; $("tlZoom").value = 1;
  selectPart(null); setTime(0); refreshClips(); refreshMeta(); frameRig();
}
function refreshClips() {
  const ul = $("clipList"); ul.innerHTML = "";
  if (!S.clips.length) { ul.innerHTML = '<li class="muted small">No clips yet — drop a video or a BVH.</li>'; return; }
  for (const c of S.clips) {
    const li = document.createElement("li"); li.className = c === S.clip ? "active" : "";
    li.innerHTML = `<span class="name" title="${c.name}">${c.kind === "video" ? "🎥" : c.kind === "bvh" ? "🦴" : "📄"} ${c.name}</span><span class="small muted">${c.anim.duration.toFixed(2)}s</span><button class="x" title="Remove">✕</button>`;
    li.querySelector(".name").onclick = () => openClip(c);
    li.querySelector(".x").onclick = () => { if (!confirm(`Remove clip "${c.name}"?`)) return; S.clips = S.clips.filter((o) => o !== c); if (S.clip === c) { if (S.clips.length) openClip(S.clips[S.clips.length - 1]); else { S.clip = null; S.anim = emptyAnim(); afterAnimChange(); } } refreshClips(); };
    ul.appendChild(li);
  }
}
function refreshMeta() {
  const a = S.anim; $("clipTitle").textContent = `${a.name} · ${a.duration.toFixed(2)}s`;
  if (document.activeElement !== $("animName")) $("animName").value = a.name;
  $("animPriority").value = a.priority || "Action"; $("animLoop").checked = !!a.loop;
  if (document.activeElement !== $("animLength")) $("animLength").value = a.duration.toFixed(2);
  $("scrub").max = a.duration || 1;
}
$("btnReconvert").onclick = () => {
  if (!S.clip?.capture) return;
  if (!confirm("Re-apply conversion with the current settings? Manual key edits on this clip will be replaced (events are kept).")) return;
  pushUndo(); convertClip(S.clip); S.anim = S.clip.anim; afterAnimChange(); setTime(0); refreshClips(); toast("Re-converted");
};
for (const [id, out, f] of [["optSmooth", "optSmoothV", (v) => (+v).toFixed(2)], ["optTol", "optTolV", (v) => v + "°"]]) $(id).oninput = (e) => { $(out).textContent = f(e.target.value); };

const baseName = (n) => n.replace(/\.[^.]+$/, "").replace(/[^\w\- ]+/g, "_").slice(0, 60) || "Animation";

async function importFile(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  try {
    if (ext === "bvh") return importBVHText(await file.text(), file.name);
    if (ext === "json") return importProject(JSON.parse(await file.text()));
    if (ext === "gif" || file.type === "image/gif") file = await gifToVideo(file);
    if (file.type.startsWith("video/") || ["mp4", "mov", "webm", "mkv", "avi", "m4v"].includes(ext)) {
      if (S.engine === "rgbmocap") return queueForRGBMocap(file);
      return importVideo(file);
    }
    toast("Unsupported file: " + file.name);
  } catch (err) { console.error(err); toast("Import failed: " + err.message, 6000); }
}
// GIFs can't be seeked frame by frame in a <video>, so the local server turns them into an MP4 (ffmpeg).
async function gifToVideo(file) {
  toast(`Converting ${file.name} to video…`, 60000);
  let r;
  try { r = await fetch(`/api/gif-to-mp4?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file }); }
  catch { throw new Error("GIFs need the RoAnime server running (Start RoAnime.cmd)."); }
  if (!r.ok) { let msg = "GIF conversion failed"; try { msg = (await r.json()).error || msg; } catch {} throw new Error(msg); }
  const blob = await r.blob(); const saved = decodeURIComponent(r.headers.get("X-Saved-Path") || "");
  toast(S.engine === "rgbmocap" && saved ? `GIF converted. Open this video in RGBMocap: ${saved}` : `GIF converted (${(blob.size / 1024).toFixed(0)} KB)`, S.engine === "rgbmocap" ? 12000 : 2500);
  return new File([blob], file.name.replace(/\.gif$/i, "") + ".mp4", { type: "video/mp4" });
}
// Paste a link (YouTube, Shorts, ...): the server downloads it with yt-dlp, then it opens like a dropped video.
let linkBusy = false;
$("linkForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = $("linkInput").value.trim();
  if (!url) return $("linkInput").focus();
  if (!/^https?:\/\//i.test(url)) return toast("Paste a full link starting with https://");
  if (linkBusy || job) return toast("Already working on a video…");
  linkBusy = true; $("linkGo").disabled = true; $("linkGo").textContent = "Downloading…";
  toast("Downloading video… (Shorts take a few seconds)", 120000);
  try {
    let r;
    try { r = await fetch("/api/fetch-url", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) }); }
    catch { throw new Error("Links need the RoAnime server running (Start RoAnime.cmd)."); }
    if (!r.ok) { let msg = "Download failed"; try { msg = (await r.json()).error || msg; } catch {} throw new Error(msg); }
    const blob = await r.blob();
    const name = decodeURIComponent(r.headers.get("X-File-Name") || "video.mp4");
    const saved = decodeURIComponent(r.headers.get("X-Saved-Path") || "");
    const file = new File([blob], name, { type: "video/mp4" });
    $("linkInput").value = "";
    toast(S.engine === "rgbmocap" && saved ? `Downloaded. Open this video in RGBMocap: ${saved}` : `Downloaded ${name} (${(blob.size / 1048576).toFixed(1)} MB)`, S.engine === "rgbmocap" ? 12000 : 2500);
    await importFile(file);
  } catch (err) { console.error(err); toast(err.message, 8000); }
  finally { linkBusy = false; $("linkGo").disabled = false; $("linkGo").textContent = "Get"; }
});
// pasting a link anywhere on the page (outside text boxes) fills the box and starts the download
addEventListener("paste", (e) => {
  if (e.target.closest?.("input, textarea, [contenteditable]")) return;
  const text = e.clipboardData?.getData("text")?.trim();
  if (text && /^https?:\/\/\S+$/i.test(text)) { $("linkInput").value = text; $("linkForm").requestSubmit(); }
});
function importBVHText(text, name, video) {
  const cap = captureFromBVH(parseBVH(text));
  addClip({ name: baseName(name), kind: "bvh", capture: cap, video: video || null });
  toast(`Imported ${name}: ${cap.frames.length} frames → R6`);
}
let job = null;
function importVideo(file) {
  if (job) return toast("Already analysing a video…");
  openTrim(file);
}
async function runCapture(file, url, start, end) {
  job = { cancelled: false }; $("progress").classList.remove("hidden");
  try {
    const fpsCap = +$("captureFps").value;
    const res = await captureVideo(file, { url, start, end, model: $("mpModel").value, fps: fpsCap, canvas: $("progressCanvas"), signal: job,
      onProgress: (f, i, n, msg) => { $("progressBar").style.width = (f * 100).toFixed(1) + "%"; $("progressText").textContent = msg || `Tracking body… ${i}/${n} frames`; } });
    const cap = captureFromMediaPipe(res.frames, res.fps, res.clip || { start: res.start, end: res.end, duration: res.duration });
    $("optTrimA").value = 0; $("optTrimB").value = "";
    addClip({ name: baseName(file.name), kind: "video", capture: cap, video: res.url, videoOffset: res.clip?.start ?? res.start, clip: res.clip || null });
    toast("Video converted to R6 — press Space to play");
  } catch (err) { if (err.message !== "cancelled") { console.error(err); toast("Video capture failed: " + err.message, 7000); } }
  finally { job = null; $("progress").classList.add("hidden"); }
}

// ---------- video trim editor ----------
const TR = { file: null, url: null, dur: 0, a: 0, b: 0, drag: null, thumbs: null, playing: false };
const trimV = $("trimVideo"), trimC = $("trimCanvas"), trimX = trimC.getContext("2d");
function openTrim(file) {
  TR.file = file; TR.url = URL.createObjectURL(file); TR.thumbs = null; TR.playing = false;
  $("trimName").textContent = file.name; $("trimPlay").textContent = "▶ Play selection";
  $("trimEngine").textContent = `Built-in AI · ${$("mpModel").selectedOptions[0].text} model · ${$("captureFps").value} fps`;
  trimV.src = TR.url;
  trimV.onloadedmetadata = () => {
    TR.dur = trimV.duration; TR.a = 0; TR.b = TR.dur; trimV.currentTime = 0;
    sizeTrim(); buildThumbs(); drawTrim();
  };
  trimV.onerror = () => { $("trimDlg").close(); toast("This video format can't be decoded by the browser. Try MP4 (H.264) or WebM.", 7000); };
  $("trimDlg").showModal();
}
function sizeTrim() { const w = trimC.clientWidth || 800; trimC.width = w * devicePixelRatio; trimC.height = 64 * devicePixelRatio; }
async function buildThumbs() {
  const v = document.createElement("video"); v.muted = true; v.src = TR.url; v.preload = "auto";
  await new Promise((r) => { v.onloadeddata = r; v.onerror = r; });
  const n = 14, w = trimC.width / n, h = trimC.height; const off = document.createElement("canvas"); off.width = trimC.width; off.height = h;
  const o = off.getContext("2d"); o.fillStyle = "#222"; o.fillRect(0, 0, off.width, h); TR.thumbs = off;
  for (let i = 0; i < n; i++) {
    if (!$("trimDlg").open || TR.url !== v.src) return;
    await new Promise((r) => { v.onseeked = r; v.currentTime = Math.min(TR.dur - 0.01, ((i + 0.5) / n) * TR.dur); });
    const ar = v.videoWidth / v.videoHeight; const tw = h * ar; o.drawImage(v, i * w + (w - tw) / 2, 0, tw, h);
    drawTrim();
  }
}
const trX = (t) => (t / (TR.dur || 1)) * trimC.width;
const trT = (px) => Math.max(0, Math.min(TR.dur, (px / trimC.width) * TR.dur));
function drawTrim() {
  const W = trimC.width, H = trimC.height, c = trimX, d = devicePixelRatio;
  c.clearRect(0, 0, W, H); c.fillStyle = "#222"; c.fillRect(0, 0, W, H);
  if (TR.thumbs) c.drawImage(TR.thumbs, 0, 0);
  c.fillStyle = "rgba(0,0,0,.62)"; c.fillRect(0, 0, trX(TR.a), H); c.fillRect(trX(TR.b), 0, W - trX(TR.b), H);
  c.strokeStyle = "#ffb000"; c.lineWidth = 3 * d; c.strokeRect(trX(TR.a), 1.5 * d, trX(TR.b) - trX(TR.a), H - 3 * d);
  for (const t of [TR.a, TR.b]) { c.fillStyle = "#ffb000"; c.fillRect(trX(t) - 5 * d, 0, 10 * d, H); c.fillStyle = "#6b4a00"; c.fillRect(trX(t) - 1 * d, H * 0.3, 2 * d, H * 0.4); }
  const px = trX(trimV.currentTime || 0); c.fillStyle = "#fff"; c.fillRect(px - 1 * d, 0, 2 * d, H);
  $("trimInfo").textContent = `${TR.a.toFixed(2)}s → ${TR.b.toFixed(2)}s  ·  keep ${(TR.b - TR.a).toFixed(2)}s of ${TR.dur.toFixed(2)}s`;
}
trimC.addEventListener("pointerdown", (e) => {
  trimC.setPointerCapture(e.pointerId); const r = trimC.getBoundingClientRect(); const px = (e.clientX - r.left) * devicePixelRatio;
  const near = 12 * devicePixelRatio;
  TR.drag = Math.abs(px - trX(TR.a)) < near ? "a" : Math.abs(px - trX(TR.b)) < near ? "b" : "seek";
  trimMove(e);
});
trimC.addEventListener("pointermove", (e) => { if (TR.drag) trimMove(e); });
trimC.addEventListener("pointerup", () => { TR.drag = null; });
function trimMove(e) {
  const r = trimC.getBoundingClientRect(); const t = trT((e.clientX - r.left) * devicePixelRatio);
  if (TR.drag === "a") { TR.a = Math.min(t, TR.b - 0.1); trimV.currentTime = TR.a; }
  else if (TR.drag === "b") { TR.b = Math.max(t, TR.a + 0.1); trimV.currentTime = TR.b; }
  else { trimV.currentTime = t; }
  drawTrim();
}
function trimPlay(on) {
  TR.playing = on ?? !TR.playing; $("trimPlay").textContent = TR.playing ? "❚❚ Pause" : "▶ Play selection";
  if (TR.playing) { if (trimV.currentTime < TR.a || trimV.currentTime >= TR.b - 0.03) trimV.currentTime = TR.a; trimV.play().catch(() => {}); } else trimV.pause();
}
(function trimLoop() {
  if ($("trimDlg").open) { if (TR.playing && trimV.currentTime >= TR.b) trimV.currentTime = TR.a; drawTrim(); }
  requestAnimationFrame(trimLoop);
})();
$("trimPlay").onclick = () => trimPlay();
$("trimSetIn").onclick = () => { TR.a = Math.min(trimV.currentTime, TR.b - 0.1); drawTrim(); };
$("trimSetOut").onclick = () => { TR.b = Math.max(trimV.currentTime, TR.a + 0.1); drawTrim(); };
$("trimReset").onclick = () => { TR.a = 0; TR.b = TR.dur; drawTrim(); };
$("trimCancel").onclick = () => { trimPlay(false); $("trimDlg").close(); };
$("trimGo").onclick = () => { trimPlay(false); $("trimDlg").close(); runCapture(TR.file, TR.url, TR.a, TR.b); };
$("trimDlg").addEventListener("keydown", (e) => {
  e.stopPropagation(); // don't drive the main editor's shortcuts while trimming
  if (e.target.matches("input, select")) return;
  const k = e.key.toLowerCase();
  if (k === " ") { e.preventDefault(); trimPlay(); }
  else if (k === "i") $("trimSetIn").click();
  else if (k === "o") $("trimSetOut").click();
  else if (k === "arrowleft" || k === "arrowright") { e.preventDefault(); trimPlay(false); trimV.currentTime = Math.max(0, Math.min(TR.dur, trimV.currentTime + (k === "arrowright" ? 1 : -1) / 30)); }
  else if (k === "enter") { e.preventDefault(); $("trimGo").click(); }
});
$("trimDlg").addEventListener("close", () => trimPlay(false));
new ResizeObserver(() => { if ($("trimDlg").open) { sizeTrim(); TR.thumbs = null; buildThumbs(); drawTrim(); } }).observe(trimC);
$("btnCancel").onclick = () => { if (job) job.cancelled = true; };

// RGBMocap mode: keep the video as reference; launch RGBMocap; the exported BVH is picked up from the inbox automatically.
let pendingVideo = null;
async function queueForRGBMocap(file) {
  pendingVideo = { name: baseName(file.name), url: URL.createObjectURL(file), at: Date.now() / 1000 };
  try { const r = await fetch("/api/launch-mocap", { method: "POST" }); const j = await r.json(); toast(j.ok ? `RGBMocap is opening. Open "${file.name}" there, Reconstruct 3D, then Export BVH to the inbox.` : (j.error || "Could not launch RGBMocap"), 9000); }
  catch { toast("Start the RoAnime server (Start RoAnime.cmd) to use RGBMocap mode.", 7000); }
}

// drag and drop anywhere
let dragDepth = 0;
addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; document.body.classList.add("dragging"); });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging"); [...(e.dataTransfer?.files || [])].forEach(importFile); });
$("btnBrowse").onclick = () => $("fileInput").click();
$("fileInput").onchange = (e) => { [...e.target.files].forEach(importFile); e.target.value = ""; };
// RGBMocap support is still being worked on: its buttons only say so for now (set to true to turn it back on)
const RGBMOCAP_READY = false;
const RGBMOCAP_SOON = "RGBMocap support is still being worked on. Coming soon! Use Built-in AI for now.";
document.querySelectorAll("#engineSeg button").forEach((b) => b.onclick = () => {
  if (b.dataset.engine === "rgbmocap" && !RGBMOCAP_READY) { toast(RGBMOCAP_SOON, 4500); return; }
  S.engine = b.dataset.engine; document.querySelectorAll("#engineSeg button").forEach((o) => o.classList.toggle("on", o === b));
  $("builtinOpts").classList.toggle("hidden", S.engine !== "builtin");
});

// ======================= RGBMocap inbox (server) =======================
const seen = new Map(); let serverOK = false; const startedAt = Date.now() / 1000;
async function pollInbox() {
  try {
    const list = await (await fetch("/api/inbox")).json(); serverOK = true;
    $("inboxStatus").textContent = list.length ? `${list.length} file${list.length > 1 ? "s" : ""}` : "watching"; $("inboxStatus").className = "pill ok";
    const ul = $("inboxList"); ul.innerHTML = "";
    for (const f of list.slice(0, 8)) {
      const li = document.createElement("li"); li.innerHTML = `<span class="name" title="${f.name}">🦴 ${f.name}</span><button class="btn small">Import</button>`;
      li.querySelector("button").onclick = () => importInbox(f); ul.appendChild(li);
      const prev = seen.get(f.name);
      if (prev !== undefined && prev !== f.mtime || (prev === undefined && f.mtime > startedAt)) { if ($("autoImport").checked) importInbox(f, true); }
      seen.set(f.name, f.mtime);
    }
  } catch { serverOK = false; $("inboxStatus").textContent = "server offline"; $("inboxStatus").className = "pill bad"; }
}
async function importInbox(f, auto) {
  try {
    const text = await (await fetch("/api/inbox/" + encodeURIComponent(f.name))).text();
    const video = pendingVideo && pendingVideo.at < f.mtime ? pendingVideo.url : null; if (video) pendingVideo = null;
    importBVHText(text, f.name, video); if (auto) toast(`New RGBMocap export "${f.name}" converted to R6`);
  } catch (err) { toast("Inbox import failed: " + err.message, 6000); }
}
fetch("/api/info").then((r) => r.json()).then((j) => { $("inboxPath").textContent = j.inbox; S.paths = j; }).catch(() => {});
$("btnCopyInbox").onclick = () => navigator.clipboard.writeText($("inboxPath").textContent).then(() => toast("Inbox path copied"));
$("btnLaunchMocap").onclick = async () => { if (!RGBMOCAP_READY) { toast(RGBMOCAP_SOON, 4500); return; } try { const j = await (await fetch("/api/launch-mocap", { method: "POST" })).json(); toast(j.ok ? "Opening RGBMocap…" : j.error, 6000); } catch { toast("Server offline"); } };
pollInbox(); setInterval(pollInbox, 3000);

// ======================= export =======================
function download(name, text, type = "application/octet-stream") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
const fileBase = () => baseName(S.anim.name || "Animation").replace(/\s+/g, "_");
$("btnRbxmx").onclick = $("btnQuickExport").onclick = () => { download(fileBase() + ".rbxmx", toRbxmx(S.anim), "application/xml"); $("exportMsg").textContent = "Downloaded " + fileBase() + ".rbxmx"; };
$("btnLua").onclick = () => navigator.clipboard.writeText(toLua(S.anim)).then(() => toast("Lua copied — paste it into Studio's Command Bar"));
$("btnSaveServer").onclick = async () => {
  try {
    const save = async (name, body) => { const r = await fetch("/api/save?name=" + encodeURIComponent(name), { method: "POST", body }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j.saved; };
    const a = await save(fileBase() + ".rbxmx", toRbxmx(S.anim)); await save(fileBase() + ".lua", toLua(S.anim));
    $("exportMsg").textContent = "Saved to " + a.replace(/[^\\/]+$/, ""); toast("Saved to exports folder");
  } catch (err) { toast("Save failed (is the server running?) " + err.message, 6000); }
};
function projectJSON() { return JSON.stringify({ roanime: 1, clips: S.clips.map((c) => ({ name: c.name, kind: c.kind, anim: c.anim, settings: c.settings, capture: c.capture })) }); }
$("btnProject").onclick = $("btnSaveProject").onclick = () => { if (!S.clips.length) return toast("Nothing to save yet"); download((S.clips.length > 1 ? "RoAnime_project" : fileBase()) + ".json", projectJSON(), "application/json"); };
function importProject(j) {
  if (j.roanime && Array.isArray(j.clips)) { for (const c of j.clips) addClip({ ...c, video: null }); toast(`Loaded ${j.clips.length} clip(s)`); }
  else if (j.tracks) { addClip({ name: j.name || "Animation", kind: "json", anim: j }); }
  else throw new Error("Not a RoAnime project");
}
$("animName").oninput = (e) => { S.anim.name = e.target.value; if (S.clip) S.clip.name = e.target.value; refreshMeta(); refreshClips(); };
$("animPriority").onchange = (e) => { S.anim.priority = e.target.value; };
$("animLoop").onchange = (e) => { S.anim.loop = e.target.checked; };
$("animLength").onchange = (e) => { const v = Math.max(1 / fps(), +e.target.value || 0); pushUndo(); S.anim.duration = snapT(v); afterAnimChange(); setTime(S.t); };

// tabs
document.querySelectorAll(".tab").forEach((b) => b.onclick = () => {
  document.querySelectorAll(".tab").forEach((o) => o.classList.toggle("active", o === b));
  $("pane-create").classList.toggle("hidden", b.dataset.tab !== "create"); $("pane-export").classList.toggle("hidden", b.dataset.tab !== "export");
});
$("btnHelp").onclick = () => $("helpDlg").showModal();

// ======================= keyboard =======================
addEventListener("keydown", (e) => {
  if (e.target.matches("input, select, textarea")) return;
  const k = e.key;
  if (e.ctrlKey && k.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
  if (e.ctrlKey && k.toLowerCase() === "y") { e.preventDefault(); return redo(); }
  if (e.ctrlKey && k.toLowerCase() === "c") { S.clipboard = samplePose(S.anim, S.t); return toast("Pose copied"); }
  if (e.ctrlKey && k.toLowerCase() === "v") { if (!S.clipboard) return; pushUndo(); for (const p of PARTS) setKey(p, S.t, S.clipboard[p].q, S.clipboard[p].p); afterAnimChange(); return toast("Pose pasted"); }
  if (e.ctrlKey && k.toLowerCase() === "s") { e.preventDefault(); return $("btnSaveProject").click(); }
  if (k === " ") { e.preventDefault(); return play(); }
  if (k === "Delete" || k === "Backspace") return deleteSelection();
  if (k === "ArrowRight" || k === "ArrowLeft") {
    e.preventDefault(); play(false); const dir = k === "ArrowRight" ? 1 : -1;
    if (e.shiftKey) { const ts = [...new Set(PARTS.flatMap((p) => (S.sel.part && S.sel.part !== p ? [] : S.anim.tracks[p].map((x) => x.t))))].sort((a, b) => a - b); const n = dir > 0 ? ts.find((t) => t > S.t + 1e-4) : ts.reverse().find((t) => t < S.t - 1e-4); if (n != null) setTime(n); }
    else setTime(snapT(S.t) + dir / fps());
    return;
  }
  if (k === "Home") return setTime(0);
  if (k === "End") return setTime(S.anim.duration);
  if (k.toLowerCase() === "k") return e.shiftKey ? keyCurrent(PARTS) : S.sel.part && keyCurrent([S.sel.part]);
  if (k.toLowerCase() === "e") return setMoveMode(false);
  if (k.toLowerCase() === "w") return setMoveMode(true);
  if (k.toLowerCase() === "f") return frameRig();
  if (k === "Escape") return selectPart(null);
});

// boot
afterAnimChange(); setTime(0);
window.RoAnime = { S, importBVHText, setTime }; // handy for debugging in the console
