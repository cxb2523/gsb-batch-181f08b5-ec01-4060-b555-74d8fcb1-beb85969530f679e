// Acceptance tests for clip-interval propagation (the "cut a segment before capture" fix).
// Run: node tests/trim.test.mjs
//
// Covers the task's acceptance contract (A1-A5):
//   A1  clipped captures restart the timeline at 0 and duration == kept interval length
//       (start != 0 / clip to end / trim both ends).
//   A2  root motion and foot height are normalized inside the kept interval: r6LowestY fluctuation
//       range of a clip-to-end conversion stays aligned with the full conversion (no global lift/sink).
//   A3  invalid intervals (start > end, out of range, NaN) are clamped or throw, never yield NaN.
//   A4  resampling / smoothing / key-reduction windows follow the OUTPUT target fps, not the source
//       capture fps (24/30/60 fps sources give the same duration and comparable key counts).
//   A5  the clipped first frame matches the full capture at the clip's source start (< 5 deg/part).
import assert from "node:assert/strict";
import {
  PARTS, parseBVH, captureFromBVH, captureFromMediaPipe, captureToR6,
  samplePose, r6LowestY, q, normalizeClipRange,
} from "../web/js/retarget.js";
import { captureVideo } from "../web/js/capture.js";

// ---------- synthetic long walk BVH (same SMPL-style skeleton as tests/retarget.test.mjs) ----------
const J = [
  ["Hips", -1, [0, 95, 0]], ["LeftUpLeg", 0, [9, -5, 0]], ["RightUpLeg", 0, [-9, -5, 0]], ["Spine", 0, [0, 10, 0]],
  ["LeftLeg", 1, [0, -42, 0]], ["RightLeg", 2, [0, -42, 0]], ["Spine1", 3, [0, 13, 0]], ["LeftFoot", 4, [0, -42, 0]],
  ["RightFoot", 5, [0, -42, 0]], ["Spine2", 6, [0, 5, 0]], ["LeftToeBase", 7, [0, -5, 12]], ["RightToeBase", 8, [0, -5, 12]],
  ["Neck", 9, [0, 21, 0]], ["LeftShoulder", 9, [8, 14, 0]], ["RightShoulder", 9, [-8, 14, 0]], ["Head", 12, [0, 9, 0]],
  ["LeftArm", 13, [12, 0, 0]], ["RightArm", 14, [-12, 0, 0]], ["LeftForeArm", 16, [26, 0, 0]], ["RightForeArm", 17, [-26, 0, 0]],
  ["LeftHand", 18, [25, 0, 0]], ["RightHand", 19, [-25, 0, 0]],
];
// One walk-cycle frame every 1/30 s; N=300 -> 10 s of straight walking (constant heading, periodic).
function walkFrames(N) {
  const frames = [];
  for (let f = 0; f < N; f++) {
    const ph = (f / 30) * Math.PI * 2; const s = Math.sin(ph);
    frames.push({
      root: [0, 95 + 2 * Math.abs(Math.cos(ph)), f * 4],
      LeftArm: [-75, -35 * s, 0], RightArm: [75, 35 * s, 0], LeftForeArm: [0, 0, -20], RightForeArm: [0, 0, 20],
      LeftUpLeg: [0, 30 * s, 0], RightUpLeg: [0, -30 * s, 0],
      LeftLeg: [0, Math.max(0, 40 * Math.sin(ph + 1)), 0], RightLeg: [0, Math.max(0, -40 * Math.sin(ph + 1)), 0],
      Head: [0, 8 * Math.sin(ph * 2), 10 * s], Spine1: [0, 0, -6 * s],
    });
  }
  return frames;
}
function makeBVH(frames) {
  const lines = ["HIERARCHY"]; const order = [];
  const visit = (i, d) => {
    const pad = "  ".repeat(d); order.push(i);
    lines.push(`${pad}${i === 0 ? "ROOT" : "JOINT"} ${J[i][0]}`, `${pad}{`, `${pad}  OFFSET ${(i === 0 ? [0, 0, 0] : J[i][2]).join(" ")}`,
      `${pad}  CHANNELS ${i === 0 ? "6 Xposition Yposition Zposition " : "3 "}Zrotation Xrotation Yrotation`);
    const kids = J.map((j, k) => [j, k]).filter(([j]) => j[1] === i).map(([, k]) => k);
    kids.forEach((k) => visit(k, d + 1));
    if (!kids.length) lines.push(`${pad}  End Site`, `${pad}  {`, `${pad}    OFFSET 0 0 0`, `${pad}  }`);
    lines.push(`${pad}}`);
  };
  visit(0, 0);
  lines.push("MOTION", `Frames: ${frames.length}`, "Frame Time: 0.0333333");
  for (const f of frames) {
    const vals = [];
    for (const i of order) {
      if (i === 0) vals.push(...(f.root || [0, 95, 0]));
      const r = f[J[i][0]] || [0, 0, 0]; vals.push(r[0], r[1], r[2]); // Z X Y
    }
    lines.push(vals.map((x) => x.toFixed(4)).join(" "));
  }
  return lines.join("\n");
}

const N = 300;
const capFull = captureFromBVH(parseBVH(makeBVH(walkFrames(N))));
const SRC_FPS = 1 / 0.0333333; // ~30.00003, the rate captureFromBVH reports for this Frame Time

// Mimic what captureVideo returns for a cutter window [a,b] sampled at capFps, wrapped like the app
// does via captureFromMediaPipe (here the points come from the BVH capture, but the data shape is the
// same: frames already cover only the window + explicit clip descriptor).
function clippedCapture(a, b, capFps = 30, shape = "nested") {
  const D = b - a;
  const total = Math.max(2, Math.floor(D * capFps));
  const frames = [];
  for (let i = 0; i < total; i++) {
    const srcFrame = Math.min(N - 1, Math.round((a + i / capFps) * SRC_FPS));
    frames.push(capFull.frames[srcFrame]);
  }
  const cap = { source: "bvh", fps: capFps, frames };
  const clip = { start: a, end: b, duration: D };
  if (shape === "nested") cap.clip = clip;
  else if (shape === "flat") Object.assign(cap, { clipStart: a, clipEnd: b, clipDuration: D });
  else if (shape === "legacy") Object.assign(cap, { start: a, end: b, duration: D });
  return cap;
}

const maxPartAngle = (pa, pb) => {
  let m = 0, part = "";
  for (const p of PARTS) { const ang = q.angle(pa[p].q, pb[p].q) * 180 / Math.PI; if (ang > m) { m = ang; part = p; } }
  return { m, part };
};
function lowRange(anim, step = 1 / 60) {
  let lo = Infinity, hi = -Infinity;
  for (let t = 0; t <= anim.duration + 1e-9; t += step) {
    const l = r6LowestY(samplePose(anim, Math.min(t, anim.duration)));
    if (!Number.isFinite(l)) throw new Error("r6LowestY produced NaN/Inf at t=" + t);
    lo = Math.min(lo, l); hi = Math.max(hi, l);
  }
  return { lo, hi, span: hi - lo };
}
const assertFiniteAnim = (anim, label) => {
  assert.ok(Number.isFinite(anim.duration) && anim.duration > 0, `${label}: duration finite positive, got ${anim.duration}`);
  for (const p of PARTS) for (const k of anim.tracks[p] || []) {
    for (const x of k.q) assert.ok(Number.isFinite(x), `${label}: non-finite quaternion in ${p}@${k.t}`);
    for (const x of k.p || []) assert.ok(Number.isFinite(x), `${label}: non-finite position in ${p}@${k.t}`);
  }
  for (let t = 0; t <= anim.duration + 1e-6; t += 1 / 30) {
    const pose = samplePose(anim, Math.min(t, anim.duration));
    for (const p of PARTS) for (const x of pose[p].q) assert.ok(Number.isFinite(x), `${label}: sampled non-finite q ${p}@${t}`);
  }
};

// ===========================================================================
// A1 + the three required cut shapes: whole / middle (start != 0) / to-end / both-ends
// ===========================================================================
const exact = { smoothing: 0, tolerance: 0 };
const scenarios = [
  { name: "whole", a: 0, b: 10, D: 10 },
  { name: "middle-from-2s", a: 2, b: 6, D: 4 },          // start non-zero
  { name: "clip-to-end", a: 7, b: 10, D: 3 },            // end == video end
  { name: "trim-both-ends", a: 1.5, b: 8.5, D: 7 },      // cut both head and tail
];
const anims = {};
for (const s of scenarios) {
  for (const shape of ["nested", "flat", "legacy"]) {
    const cap = clippedCapture(s.a, s.b, 30, shape);
    const anim = captureToR6(cap, exact);
    anims[`${s.name}:${shape}`] = anim;
    assert.equal(anim.tracks.Torso[0].t, 0, `A1 ${s.name}/${shape}: first key t == 0`);
    assert.ok(Math.abs(anim.duration - s.D) < 1e-4, `A1 ${s.name}/${shape}: duration ${anim.duration} != clip length ${s.D}`);
    const lastT = anim.tracks.Torso.at(-1).t;
    assert.ok(lastT <= anim.duration + 1e-9, `A1 ${s.name}/${shape}: last key ${lastT} <= duration ${anim.duration}`);
    assert.ok(Math.abs(lastT - s.D) < 1e-4, `A1 ${s.name}/${shape}: last key time ${lastT} ~= ${s.D}`);
    assert.equal(anim.fps, 30, `A1 ${s.name}/${shape}: output fps stays the target fps`);
    assertFiniteAnim(anim, `A1 ${s.name}/${shape}`);
    // every part shares the same key times (pose-to-pose timeline invariant)
    const kt = anim.tracks.Torso.map((k) => k.t).join(",");
    for (const p of PARTS) assert.equal(anim.tracks[p].map((k) => k.t).join(","), kt, `A1 ${s.name}/${shape}: ${p} shares key times`);
  }
}

// Trim-opts path on the FULL capture (the panel Trim inputs / A3 entry point) keeps the same contract.
const fullExact = captureToR6(capFull, exact);
for (const [label, opts, D] of [
  ["opts-middle", { trimStart: 2, trimEnd: 6 }, 4],
  ["opts-both", { trimStart: 1.5, trimEnd: 8.5 }, 7],
]) {
  const anim = captureToR6(capFull, { ...exact, ...opts });
  assert.equal(anim.tracks.Torso[0].t, 0, `A1 ${label}: timeline starts at 0`);
  assert.ok(Math.abs(anim.duration - D) < 1e-4, `A1 ${label}: duration ${anim.duration} == ${D}`);
  assertFiniteAnim(anim, label);
}
// trim to the end with only trimStart given: the capture's last frame stamp is (N-1)/fps, so the
// length is within one frame of the nominal 10s - 7s window.
const optsEnd = captureToR6(capFull, { ...exact, trimStart: 7 });
assert.ok(Math.abs(optsEnd.duration - (N - 1) / SRC_FPS + 7) < 1e-4 || Math.abs(optsEnd.duration - 3) < 0.05,
  `A1 opts-to-end duration ${optsEnd.duration} close to 3s`);

// A clip descriptor attached to the FULL frame array must SELECT the window (dual-mode resolution).
const selectCap = { ...capFull, clip: { start: 2, end: 6, duration: 4 } };
const selectAnim = captureToR6(selectCap, exact);
assert.ok(Math.abs(selectAnim.duration - 4) < 1e-4, "A1 metadata-on-full selects [2,6], duration 4");

// A sliced BVH re-parsed from a frame subset (the other natural way to "generate a clip"): duration is
// within one source frame of the kept interval and the first pose matches.
const midBVHText = makeBVH(walkFrames(N).slice(60, 180)); // frames at t=2.000..5.967 (120 frames)
const capMidBVH = captureFromBVH(parseBVH(midBVHText));
const midBVHAnim = captureToR6(capMidBVH, exact);
assert.equal(midBVHAnim.tracks.Torso[0].t, 0, "A1 sliced-BVH starts at 0");
assert.ok(Math.abs(midBVHAnim.duration - 119 / capMidBVH.fps) < 1e-4, "A1 sliced-BVH duration follows its frame span");
assert.ok(Math.abs(midBVHAnim.duration - 4) < 0.05, "A1 sliced-BVH duration ~= 4s, got " + midBVHAnim.duration);

// ===========================================================================
// A5 first-frame pose parity against the full conversion at the clip start
// ===========================================================================
for (const s of scenarios) {
  const fi = Math.round(s.a * SRC_FPS); // source frame of the clip's first sampled point
  const fullAtStart = samplePose(fullExact, fi / 30); // exact key in the tolerance:0 full anim
  for (const shape of ["nested", "flat", "legacy"]) {
    const clipAnim = anims[`${s.name}:${shape}`];
    const clip0 = samplePose(clipAnim, 0);
    const r = maxPartAngle(fullAtStart, clip0);
    assert.ok(r.m < 5, `A5 ${s.name}/${shape}: first-frame ${r.part} differs by ${r.m.toFixed(2)}deg (want <5)`);
  }
}
// sliced-BVH clip first frame == full frame 60 pose
{
  const r = maxPartAngle(samplePose(fullExact, 60 / 30), samplePose(midBVHAnim, 0));
  assert.ok(r.m < 5, `A5 sliced-BVH first frame parity: ${r.part} ${r.m.toFixed(2)}deg`);
}
// the cuts really start from different source moments (a phase-shifted start changes the pose)
{
  const pCycle = samplePose(anims["middle-from-2s:nested"], 0);   // source frame 60 (cycle boundary)
  const pPhase = samplePose(anims["trim-both-ends:nested"], 0);   // source frame 45 (half-cycle offset)
  const d = maxPartAngle(pCycle, pPhase).m;
  assert.ok(d > 0.5, `different clip starts should yield different first poses, got ${d.toFixed(2)}deg`);
}

// ===========================================================================
// A2 ground contact / r6LowestY fluctuation range is interval-local and stable
// ===========================================================================
for (const s of [{ name: "full", cap: capFull, D: capFull.frames.length / capFull.fps }, ...scenarios.map((x) => ({ name: x.name, cap: clippedCapture(x.a, x.b), D: x.D }))]) {
  const anim = captureToR6(s.cap, {}); // default smoothing / key reduction, as the app does
  const r = lowRange(anim);
  assert.ok(r.lo > -0.05, `A2 ${s.name}: body never sinks through the floor (min ${r.lo.toFixed(3)})`);
  assert.ok(r.hi < 0.25, `A2 ${s.name}: walking clip stays planted (max lowest-Y ${r.hi.toFixed(3)})`);
  if (s.name !== "full") {
    const fullR = lowRange(captureToR6(capFull, {}));
    assert.ok(Math.abs(r.lo - fullR.lo) < 0.1, `A2 ${s.name}: lowest-Y min ${r.lo.toFixed(3)} vs full ${fullR.lo.toFixed(3)} (no global sink/lift)`);
    assert.ok(Math.abs(r.hi - fullR.hi) < 0.1, `A2 ${s.name}: lowest-Y max ${r.hi.toFixed(3)} vs full ${fullR.hi.toFixed(3)}`);
    assert.ok(Math.abs(r.span - fullR.span) < 0.1, `A2 ${s.name}: fluctuation span ${r.span.toFixed(3)} vs full ${fullR.span.toFixed(3)}`);
  }
}
// Root horizontal motion is re-based to the clip start: every clip's Torso root begins at x=z=0
// (y is the planted height, ~0 for walking) and stays finite.
for (const s of scenarios) {
  const a = anims[`${s.name}:nested`];
  const p0 = a.tracks.Torso[0].p;
  assert.ok(Math.abs(p0[0]) < 1e-6 && Math.abs(p0[2]) < 1e-6, `A2 ${s.name}: root motion re-based at clip start, got [${p0}]`);
}

// ===========================================================================
// A4 windows / resampling follow the OUTPUT fps, not the source capture fps
// ===========================================================================
{
  // Same 4 s logical clip captured at 24 / 30 / 60 fps (different source frame counts), output 30.
  const counts = [];
  for (const capFps of [24, 30, 60]) {
    const cap = clippedCapture(2, 6, capFps);
    const a = captureToR6(cap, { fps: 30, smoothing: 0.6, tolerance: 4 });
    assert.ok(Math.abs(a.duration - 4) < 1e-4, `A4 capFps=${capFps}: duration still 4`);
    assertFiniteAnim(a, `A4 capFps=${capFps}`);
    counts.push(a.tracks.Torso.length);
  }
  const ratio = Math.max(...counts) / Math.min(...counts);
  assert.ok(ratio < 2.5, `A4 key counts across source fps should not explode: ${counts.join("/")} (ratio ${ratio.toFixed(2)})`);
}
{
  // Exact (tolerance 0) conversion at output 30 vs 60 of the same 4 s clip: dense frames scale ~2x.
  const cap = clippedCapture(2, 6, 30);
  const a30 = captureToR6(cap, { fps: 30, ...exact });
  const a60 = captureToR6(cap, { fps: 60, ...exact });
  assert.ok(Math.abs(a30.duration - 4) < 1e-4 && Math.abs(a60.duration - 4) < 1e-4, "A4 output fps keeps duration 4");
  assert.ok(Math.abs(a60.tracks.Torso.length / a30.tracks.Torso.length - 2) < 0.15,
    `A4 target-fps resampling: keys ${a30.tracks.Torso.length}@30 vs ${a60.tracks.Torso.length}@60 (~2x)`);
}
{
  // Smoothing must not create per-frame spin at 60 fps (the existing max-step invariant on a noisy clip).
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  const mpPt = {
    0: [0, -0.6, -0.1], 7: [0.07, -0.6, 0], 8: [-0.07, -0.6, 0], 11: [0.18, -0.45, 0], 12: [-0.18, -0.45, 0],
    13: [0.45, -0.45, 0], 14: [-0.45, -0.45, 0], 15: [0.7, -0.45, 0], 16: [-0.7, -0.45, 0],
    23: [0.1, 0, 0], 24: [-0.1, 0, 0], 25: [0.1, 0.42, 0], 26: [-0.1, 0.42, 0], 27: [0.1, 0.84, 0], 28: [-0.1, 0.84, 0],
    31: [0.1, 0.9, -0.12], 32: [-0.1, 0.9, -0.12],
  };
  const frameFrom = () => {
    const world = [], image = [];
    for (let i = 0; i < 33; i++) {
      const p = mpPt[i] || [0, 0, 0]; const n = [rnd() * 0.02, rnd() * 0.02, rnd() * 0.02];
      world.push({ x: p[0] + n[0], y: p[1] + n[1], z: p[2] + n[2] });
      image.push({ x: 0.5 + (p[0] + n[0]) * 0.4, y: 0.5 + (p[1] + n[1]) * 0.4, z: 0, visibility: 1 });
    }
    return { world, image, aspect: 1 };
  };
  const noisyCap = captureFromMediaPipe(Array.from({ length: 120 }, frameFrom), 30);
  for (const fps of [30, 60]) {
    const a = captureToR6(noisyCap, { fps });
    let maxStep = 0;
    for (let t = 1 / fps; t <= a.duration + 1e-9; t += 1 / fps)
      for (const p of ["Right Arm", "Left Arm"])
        maxStep = Math.max(maxStep, q.angle(samplePose(a, t - 1 / fps)[p].q, samplePose(a, Math.min(t, a.duration))[p].q) * 180 / Math.PI);
    assert.ok(maxStep < 8, `A4 noisy arms at output ${fps}fps stay smooth, max step ${maxStep.toFixed(1)}deg`);
  }
}

// ===========================================================================
// A3 negative: illegal intervals are clamped (finite animation) or a clear error
// ===========================================================================
const badTrimCases = [
  ["start-beyond-end+length", { trimStart: 999, trimEnd: 1 }],
  ["inverted", { trimStart: 8, trimEnd: 2 }],
  ["both-out-of-range", { trimStart: -10, trimEnd: 999 }],
  ["nan-start", { trimStart: NaN }],
  ["nan-end", { trimEnd: NaN }],
  ["garbage", { trimStart: "soon", trimEnd: "later" }],
];
for (const [label, trim] of badTrimCases) {
  let anim;
  assert.doesNotThrow(() => { anim = captureToR6(capFull, { ...exact, ...trim }); }, `A3 ${label}: must clamp rather than crash`);
  assertFiniteAnim(anim, `A3 ${label}`);
  const r = lowRange(anim, 1 / 30);
  assert.ok(Number.isFinite(r.lo) && Number.isFinite(r.hi), `A3 ${label}: finite ground range`);
}
// illegal clip metadata on a clipped capture (start past end / negative duration)
for (const badClip of [
  { start: 999, end: 2, duration: -5 },
  { start: -3, end: 999, duration: 1002 },
  { start: 4, end: 4, duration: 0 },
]) {
  const cap = clippedCapture(2, 6);
  cap.clip = badClip;
  const anim = captureToR6(cap, exact);
  assertFiniteAnim(anim, `A3 bad clip ${JSON.stringify(badClip)}`);
}
// the shared normalizer itself never returns NaN for garbage input
for (const arg of [{ start: 8, end: 2, full: 10 }, { start: 999, end: 1, full: 10 }, { start: NaN, end: NaN, full: 10 }, { start: -5, end: 20, full: 10 }]) {
  const r = normalizeClipRange(arg);
  assert.ok([r.start, r.end, r.duration].every(Number.isFinite) && r.duration >= 0.05 - 1e-9, `A3 normalizeClipRange(${JSON.stringify(arg)}) -> ${JSON.stringify(r)}`);
}
// an empty capture is a clear error rather than a NaN/low-level crash
assert.throws(() => captureToR6({ source: "bvh", fps: 30, frames: [] }, {}), /frames/, "A3 empty capture throws a clear error");

// ===========================================================================
// Contract wiring: captureVideo is exported and the capture->retarget module graph loads in Node;
// captureFromMediaPipe carries the clip descriptor onto the capture the way app.js passes res.clip.
// ===========================================================================
assert.equal(typeof captureVideo, "function", "captureVideo is exported from web/js/capture.js");
{
  const mpPt = {
    0: [0, -0.6, -0.1], 7: [0.07, -0.6, 0], 8: [-0.07, -0.6, 0], 11: [0.18, -0.45, 0], 12: [-0.18, -0.45, 0],
    13: [0.45, -0.45, 0], 14: [-0.45, -0.45, 0], 15: [0.7, -0.45, 0], 16: [-0.7, -0.45, 0],
    23: [0.1, 0, 0], 24: [-0.1, 0, 0], 25: [0.1, 0.42, 0], 26: [-0.1, 0.42, 0], 27: [0.1, 0.84, 0], 28: [-0.1, 0.84, 0],
    31: [0.1, 0.9, -0.12], 32: [-0.1, 0.9, -0.12],
  };
  const frame = () => {
    const world = [], image = [];
    for (let i = 0; i < 33; i++) { const p = mpPt[i] || [0, 0, 0]; world.push({ x: p[0], y: p[1], z: p[2] }); image.push({ x: 0.5 + p[0] * 0.4, y: 0.5 + p[1] * 0.4, z: 0, visibility: 1 }); }
    return { world, image, aspect: 1 };
  };
  const cap = captureFromMediaPipe(Array.from({ length: 120 }, frame), 30, { start: 2.5, end: 6.5, duration: 4 });
  assert.deepEqual(cap.clip, { start: 2.5, end: 6.5, duration: 4 }, "MediaPipe capture carries the normalized clip descriptor");
  const a = captureToR6(cap, exact);
  assert.ok(Math.abs(a.duration - 4) < 1e-4, "MediaPipe clipped capture duration == 4");
  assertFiniteAnim(a, "MediaPipe clip");
}

console.log("All trim/clip acceptance tests passed (A1-A5 + negative cases).");
