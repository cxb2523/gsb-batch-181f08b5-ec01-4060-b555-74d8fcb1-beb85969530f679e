// Run: node tests/retarget.test.mjs
import { PARTS, parseBVH, captureFromBVH, captureFromMediaPipe, captureToR6, q, m3, samplePose, r6LowestY, fixGround, normalizeClipRange } from "../web/js/retarget.js";
import { toRbxmx, toLua, motorTransform, cframeComponents } from "../web/js/roblox.js";
import assert from "node:assert/strict";

// SMPL-like skeleton, Y-up, cm, facing +Z (subject's right = -X), same joint names RGBMocap writes.
const J = [
  ["Hips", -1, [0, 95, 0]], ["LeftUpLeg", 0, [9, -5, 0]], ["RightUpLeg", 0, [-9, -5, 0]], ["Spine", 0, [0, 10, 0]],
  ["LeftLeg", 1, [0, -42, 0]], ["RightLeg", 2, [0, -42, 0]], ["Spine1", 3, [0, 13, 0]], ["LeftFoot", 4, [0, -42, 0]],
  ["RightFoot", 5, [0, -42, 0]], ["Spine2", 6, [0, 5, 0]], ["LeftToeBase", 7, [0, -5, 12]], ["RightToeBase", 8, [0, -5, 12]],
  ["Neck", 9, [0, 21, 0]], ["LeftShoulder", 9, [8, 14, 0]], ["RightShoulder", 9, [-8, 14, 0]], ["Head", 12, [0, 9, 0]],
  ["LeftArm", 13, [12, 0, 0]], ["RightArm", 14, [-12, 0, 0]], ["LeftForeArm", 16, [26, 0, 0]], ["RightForeArm", 17, [-26, 0, 0]],
  ["LeftHand", 18, [25, 0, 0]], ["RightHand", 19, [-25, 0, 0]],
];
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
    lines.push(vals.join(" "));
  }
  return lines.join("\n");
}

// frame 0: T-pose. frame 1: arms down (rotate LeftArm -90 about Z, RightArm +90), head turned 45deg to its left, jumped 20cm
const tpose = {};
const down = { LeftArm: [-90, 0, 0], RightArm: [90, 0, 0], Head: [0, 0, 45], root: [0, 115, 0] };
const stand = { ...down, root: [0, 95, 0] };
const bvh = parseBVH(makeBVH([tpose, ...Array(10).fill(down), ...Array(20).fill(stand)]));
const cap = captureFromBVH(bvh);
const anim = captureToR6(cap, { smoothing: 0, tolerance: 0 });

const dir = (quat, vec) => m3.mulV(q.toMat(quat), vec);
const near = (a, b, msg, eps = 0.02) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) < eps), `${msg}: got [${a.map((x) => x.toFixed(3))}] want [${b}]`);

const p0 = samplePose(anim, 0);
near(dir(p0.Torso.q, [0, 0, -1]), [0, 0, -1], "torso faces -Z at frame 0");
near(dir(p0["Right Arm"].q, [0, -1, 0]), [1, 0, 0], "T-pose right arm points to character right (+X)");
near(dir(p0["Left Arm"].q, [0, -1, 0]), [-1, 0, 0], "T-pose left arm points -X");
near(dir(p0["Right Leg"].q, [0, -1, 0]), [0, -1, 0], "leg points down");
near(dir(p0.Head.q, [0, 0, -1]), [0, 0, -1], "head faces forward");

const p1 = samplePose(anim, 5 / 30);
const pStand = samplePose(anim, 25 / 30);
assert.ok(Math.abs(pStand.Torso.p[1]) < 0.05, "standing root height ~0, got " + pStand.Torso.p[1]);
near(dir(p1["Right Arm"].q, [0, -1, 0]), [0, -1, 0], "arms-down right arm points down");
near(dir(p1["Left Arm"].q, [0, -1, 0]), [0, -1, 0], "arms-down left arm points down");
near(dir(p1.Head.q, [0, 0, -1]), [-Math.SQRT1_2, 0, -Math.SQRT1_2], "head turned 45deg to its left (-X)");
// 20 cm jump on an 84 cm leg -> 20/84*2 = 0.476 studs (R6 legs are 2 studs)
assert.ok(Math.abs(p1.Torso.p[1] - 0.476) < 0.01, "jump lifts root 0.476 studs, got " + p1.Torso.p[1]);

// Motor transform sanity: identity rotation -> identity Transform
const id = motorTransform("Right Arm", [0, 0, 0, 1]);
near(id.rot.flat(), [1, 0, 0, 0, 1, 0, 0, 0, 1], "identity maps to identity");
// Raising right arm forward (rotate about torso +X by +90) -> Right Shoulder rotates about its local Z.
const fwd = motorTransform("Right Arm", q.axisAngle([1, 0, 0], Math.PI / 2));
near(fwd.rot[2], [0, 0, 1], "shoulder-forward rotation is about the motor's Z axis");

const x = toRbxmx(anim); assert.ok(x.includes('class="KeyframeSequence"') && x.includes('<string name="Name">Right Arm</string>'));
const lua = toLua(anim); assert.ok(lua.includes("KeyframeSequence"));
// ---- MediaPipe: subject faces the camera in a T-pose. MP world: x = image right, y down, z away from camera.
// The subject's RIGHT side appears on the image LEFT (negative x). Nose/toes are closer to the camera (negative z).
const mpPt = {
  0: [0, -0.6, -0.1], 7: [0.07, -0.6, 0], 8: [-0.07, -0.6, 0], 11: [0.18, -0.45, 0], 12: [-0.18, -0.45, 0],
  13: [0.45, -0.45, 0], 14: [-0.45, -0.45, 0], 15: [0.7, -0.45, 0], 16: [-0.7, -0.45, 0],
  23: [0.1, 0, 0], 24: [-0.1, 0, 0], 25: [0.1, 0.42, 0], 26: [-0.1, 0.42, 0], 27: [0.1, 0.84, 0], 28: [-0.1, 0.84, 0],
  31: [0.1, 0.9, -0.12], 32: [-0.1, 0.9, -0.12],
};
const mpFrame = () => {
  const world = [], image = [];
  for (let i = 0; i < 33; i++) { const p = mpPt[i] || [0, 0, 0]; world.push({ x: p[0], y: p[1], z: p[2] }); image.push({ x: 0.5 + p[0] * 0.4, y: 0.5 + p[1] * 0.4, z: 0, visibility: 1 }); }
  return { world, image, aspect: 1 };
};
const mpAnim = captureToR6(captureFromMediaPipe([mpFrame(), mpFrame(), mpFrame()], 30), { smoothing: 0, tolerance: 0 });
const m0 = samplePose(mpAnim, 0);
near(dir(m0.Torso.q, [0, 0, -1]), [0, 0, -1], "MP torso faces -Z");
near(dir(m0["Right Arm"].q, [0, -1, 0]), [1, 0, 0], "MP right arm points character-right");
near(dir(m0["Left Arm"].q, [0, -1, 0]), [-1, 0, 0], "MP left arm points character-left");
near(dir(m0["Right Leg"].q, [0, 0, -1]), [0, 0, -1], "MP foot faces forward");
near(dir(m0.Head.q, [0, 1, 0]), [0, 1, 0], "MP head upright", 0.05);
near(dir(m0.Head.q, [0, 0, -1]), [0, 0, -1], "MP head faces forward", 0.25);
// mirror swaps arms
const mir = samplePose(captureToR6(captureFromMediaPipe([mpFrame(), mpFrame()], 30), { smoothing: 0, tolerance: 0, mirror: true }), 0);
near(dir(mir["Right Arm"].q, [0, -1, 0]), [1, 0, 0], "mirrored right arm still points right");

// ---- stability / ground tests on synthetic noisy video data ----
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
const frameFrom = (pts, noise = 0) => {
  const world = [], image = [];
  for (let i = 0; i < 33; i++) { const p = pts[i] || [0, 0, 0]; const n = [rnd() * noise, rnd() * noise, rnd() * noise]; world.push({ x: p[0] + n[0], y: p[1] + n[1], z: p[2] + n[2] }); image.push({ x: 0.5 + (p[0] + n[0]) * 0.4, y: 0.5 + (p[1] + n[1]) * 0.4, z: 0, visibility: 1 }); }
  return { world, image, aspect: 1 };
};
const armsDown = { ...mpPt, 13: [0.2, -0.17, 0], 14: [-0.2, -0.17, 0], 15: [0.21, 0.1, -0.01], 16: [-0.21, 0.1, -0.01] };
const maxStep = (anim, part) => { let m = 0; for (let t = 1 / 30; t <= anim.duration; t += 1 / 30) m = Math.max(m, q.angle(samplePose(anim, t - 1 / 30)[part].q, samplePose(anim, t)[part].q)); return m * 180 / Math.PI; };

// 1) nearly straight arms + tracker noise used to make the arm spin around its own axis
const noisy = captureToR6(captureFromMediaPipe(Array.from({ length: 90 }, () => frameFrom(armsDown, 0.02)), 30));
assert.ok(maxStep(noisy, "Right Arm") < 6, "noisy straight arm should not spin, max step " + maxStep(noisy, "Right Arm").toFixed(1) + "deg");
assert.ok(maxStep(noisy, "Left Arm") < 6, "noisy straight left arm should not spin");

// 2) arm raised straight overhead through the side: no flips
const raise = Array.from({ length: 60 }, (_, i) => {
  const a = (i / 59) * Math.PI; // 0 = down, PI = straight up, through the side (-x in MP for the right arm)
  const dir = [-Math.sin(a), Math.cos(a), 0]; const sh = mpPt[12];
  return frameFrom({ ...armsDown, 14: v3add(sh, v3mul(dir, 0.27)), 16: v3add(sh, v3mul(dir, 0.52)) }, 0.005);
});
function v3add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function v3mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
const raised = captureToR6(captureFromMediaPipe(raise, 30));
assert.ok(maxStep(raised, "Right Arm") < 10, "raising the arm overhead should be smooth, max step " + maxStep(raised, "Right Arm").toFixed(1));
near(dir(samplePose(raised, raised.duration)["Right Arm"].q, [0, -1, 0]), [0, 1, 0], "arm ends straight up", 0.12);

// 3) one-frame left/right swap glitch is repaired
const swapFrames = Array.from({ length: 30 }, (_, i) => {
  const p = { ...mpPt, 15: [0.7, -0.45, -0.3], 13: [0.45, -0.45, -0.15] }; // left arm forward-ish, right arm sideways
  if (i === 15) { [p[13], p[14]] = [p[14], p[13]]; [p[15], p[16]] = [p[16], p[15]]; }
  return frameFrom(p);
});
const swapped = captureToR6(captureFromMediaPipe(swapFrames, 30), { smoothing: 0 });
assert.ok(maxStep(swapped, "Right Arm") < 5 && maxStep(swapped, "Left Arm") < 5, "L/R swap glitch should be removed");

// 4) deep crouch: rigid R6 legs must never go through the floor
const crouch = Array.from({ length: 40 }, (_, i) => {
  const k = Math.sin((i / 39) * Math.PI) * 0.35; // hips drop by up to 0.35 m
  const p = {}; for (const [id, pt] of Object.entries(mpPt)) p[id] = [...pt];
  for (const id of [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]) p[id][1] += k;
  p[25] = [0.1, 0.42 + k / 2, -k * 0.8]; p[26] = [-0.1, 0.42 + k / 2, -k * 0.8];
  return frameFrom(p);
});
const crouched = captureToR6(captureFromMediaPipe(crouch, 30));
let lowest = Infinity; for (let t = 0; t <= crouched.duration; t += 1 / 60) lowest = Math.min(lowest, r6LowestY(samplePose(crouched, t)));
assert.ok(lowest > -0.02, "body went under the ground by " + (-lowest).toFixed(3) + " studs");
assert.ok(lowest < 0.05, "feet should stay planted, lowest point " + lowest.toFixed(3));

// 5) editor fixGround on a hand-made animation that sinks
const sink = captureToR6(captureFromMediaPipe([frameFrom(armsDown), frameFrom(armsDown)], 30), { ground: false });
sink.tracks.Torso = sink.tracks.Torso.map((k) => ({ ...k, p: [0, -1, 0] }));
fixGround(sink);
assert.ok(Math.abs(r6LowestY(samplePose(sink, 0))) < 0.02, "fixGround plants the feet");

// 6) the screenshot case: leaning back with a leg kicked forward while the hips ride high in the video -> must NOT float
const lean = Array.from({ length: 45 }, (_, i) => {
  const k = Math.sin((i / 44) * Math.PI);
  const p = {}; for (const [id, pt] of Object.entries(mpPt)) p[id] = [...pt];
  for (const id of [0, 7, 8, 11, 12, 13, 14, 15, 16]) { p[id][2] += 0.25 * k; p[id][1] -= 0.15 * k; } // upper body leans back
  for (const id of [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]) p[id][1] -= 0.2 * k;                     // hips ride up (tracker noise)
  p[25] = [0.1, 0.2, -0.35 * k]; p[27] = [0.1, 0.45, -0.75 * k]; p[31] = [0.1, 0.4, -0.85 * k];       // left leg kicks forward
  return frameFrom(p);
});
const leaned = captureToR6(captureFromMediaPipe(lean, 30));
let hi = -Infinity, lo2 = Infinity;
for (let t = 0; t <= leaned.duration; t += 1 / 60) { const l = r6LowestY(samplePose(leaned, t)); hi = Math.max(hi, l); lo2 = Math.min(lo2, l); }
assert.ok(hi < 0.08 && lo2 > -0.08, `body must stay on the floor (between keys too): lowest point ranged ${lo2.toFixed(3)}..${hi.toFixed(3)}`);

// 7) a real jump still leaves the floor
const jump = Array.from({ length: 40 }, (_, i) => {
  const up = i > 12 && i < 28 ? 0.3 * Math.sin(((i - 12) / 16) * Math.PI) : 0;
  const p = {}; for (const [id, pt] of Object.entries(mpPt)) p[id] = [pt[0], pt[1] - up, pt[2]];
  return frameFrom(p);
});
const jumped = captureToR6(captureFromMediaPipe(jump, 30));
assert.ok(r6LowestY(samplePose(jumped, 20 / 30)) > 0.4, "a real jump should lift the body");
assert.ok(Math.abs(r6LowestY(samplePose(jumped, 2 / 30))) < 0.05, "before the jump the feet are planted");

// 7b) R6 limbs follow the LOWER segment only: arm = elbow->wrist, leg = knee->ankle
{
  // right elbow hangs straight down, forearm points straight forward (toward the camera = -z in MediaPipe world)
  const el = [-0.2, -0.17, 0], fore = { ...armsDown, 14: el, 16: [-0.2, -0.17, -0.26] };
  // left knee lifted forward, shin hangs straight down
  fore[25] = [0.1, 0.2, -0.3]; fore[27] = [0.1, 0.62, -0.3]; fore[31] = [0.1, 0.62, -0.42];
  const a = captureToR6(captureFromMediaPipe([frameFrom(fore), frameFrom(fore)], 30), { smoothing: 0 });
  const P = samplePose(a, 0);
  const ad = dir(P["Right Arm"].q, [0, -1, 0]), ld = dir(P["Left Leg"].q, [0, -1, 0]);
  assert.ok(Math.abs(ad[1]) < 0.15, "arm should point along the forearm (level), got y=" + ad[1].toFixed(3));
  assert.ok(ad[2] < -0.85, "arm should point forward (-Z), got z=" + ad[2].toFixed(3));
  assert.ok(ld[1] < -0.95, "leg should follow the shin (straight down), got y=" + ld[1].toFixed(3));
}

// 7c) detached arms (Roblox style): boxing guard puts the R6 fists in front of the chest, not by the head
{
  const guard = { ...armsDown, 14: [-0.2, -0.17, -0.05], 16: [-0.06, -0.47, -0.22], 13: [0.2, -0.17, -0.05], 15: [0.06, -0.47, -0.22] };
  const g = captureToR6(captureFromMediaPipe([frameFrom(guard), frameFrom(guard)], 30), { smoothing: 0 });
  const P = samplePose(g, 0);
  const handEnd = (part, piv, off) => { const pv = [piv[0] + P[part].p[0], piv[1] + P[part].p[1], piv[2] + P[part].p[2]]; const d = dir(P[part].q, [off, -1.5, 0]); return [pv[0] + d[0], pv[1] + d[1], pv[2] + d[2]]; };
  const rh = handEnd("Right Arm", [1, 0.5, 0], 0.5), lh = handEnd("Left Arm", [-1, 0.5, 0], -0.5);
  for (const [nm, h] of [["right", rh], ["left", lh]]) {
    assert.ok(h[2] < -0.4, `${nm} fist should be in front of the body, z=${h[2].toFixed(2)}`);
    assert.ok(Math.abs(h[0]) < 0.7, `${nm} fist should be in front of the chest (|x|<0.7), x=${h[0].toFixed(2)}`);
    assert.ok(h[1] > -0.2 && h[1] < 1.6, `${nm} fist should be at chest/chin height, y=${h[1].toFixed(2)}`);
  }
  assert.ok(v3len(P["Right Arm"].p) > 0.5, "guard arm should be detached from the shoulder");
  // detach off -> limbs stay on their joints
  const att = captureToR6(captureFromMediaPipe([frameFrom(guard), frameFrom(guard)], 30), { smoothing: 0, detach: "none" });
  assert.ok(v3len(samplePose(att, 0)["Right Arm"].p) < 1e-6, "detach off keeps the arm attached");
  // a straight arm needs no detaching
  const tp = captureToR6(captureFromMediaPipe([frameFrom(mpPt), frameFrom(mpPt)], 30), { smoothing: 0 });
  assert.ok(v3len(samplePose(tp, 0)["Right Arm"].p) < 0.05, "straight arm stays on the shoulder, off=" + v3len(samplePose(tp, 0)["Right Arm"].p).toFixed(3));
  // exported Roblox pose carries the slide
  const mt = motorTransform("Right Arm", P["Right Arm"].q, P["Right Arm"].p);
  assert.ok(Math.abs(v3len(mt.pos) - v3len(P["Right Arm"].p)) < 1e-6 && v3len(mt.pos) > 0.5, "Motor6D transform carries the arm slide");
  // Right Shoulder C0 rows (0,0,1),(0,1,0),(-1,0,0): Part0-space slide = C0rot * pos
  near([mt.pos[2], mt.pos[1], -mt.pos[0]], P["Right Arm"].p, "slide maps back to torso space", 1e-5);
  const cfx = cframeComponents(mt);
  assert.ok(toRbxmx(g).includes(`<X>${cfx[0]}</X><Y>${cfx[1]}</Y><Z>${cfx[2]}</Z>`), "rbxmx contains the slid arm CFrame");
}
function v3len(a) { return Math.hypot(a[0], a[1], a[2]); }

// 7d) detached legs: knee lifted forward with the shin hanging -> the foot moves forward and up (not just a tilted leg)
{
  const knee = { ...armsDown };
  knee[25] = [0.1, 0.2, -0.3]; knee[27] = [0.1, 0.62, -0.3]; knee[31] = [0.1, 0.62, -0.42];
  const k = captureToR6(captureFromMediaPipe([frameFrom(knee), frameFrom(knee)], 30), { smoothing: 0 });
  const P = samplePose(k, 0);
  const footEnd = (part, piv, off) => { const pv = [piv[0] + P[part].p[0], piv[1] + P[part].p[1], piv[2] + P[part].p[2]]; const d = dir(P[part].q, [off, -2, 0]); return [pv[0] + d[0], pv[1] + d[1], pv[2] + d[2]]; };
  const lf = footEnd("Left Leg", [-1, -1, 0], 0.5), rf = footEnd("Right Leg", [1, -1, 0], -0.5);
  assert.ok(lf[2] < -0.5, "lifted foot should come forward, z=" + lf[2].toFixed(2));
  assert.ok(lf[1] > rf[1] + 0.3, `lifted foot should be higher than the standing one (${lf[1].toFixed(2)} vs ${rf[1].toFixed(2)})`);
  assert.ok(v3len(P["Right Leg"].p) < 0.05, "standing straight leg stays on the hip");
  assert.ok(r6LowestY(P) > -0.02, "detached legs never go under the floor");
  const off = captureToR6(captureFromMediaPipe([frameFrom(knee), frameFrom(knee)], 30), { smoothing: 0, detach: "arms" });
  assert.ok(v3len(samplePose(off, 0)["Left Leg"].p) < 1e-6, "Arms only keeps legs attached");
}

// 7e) sword prop: tracked from the right hand's knuckles (blade runs pinky -> index, out of the thumb side)
{
  const swordDir = (anim, t = 0) => { const P = samplePose(anim, t); const qq = q.mul(q.mul(P.Torso.q, P["Right Arm"].q), P.Sword.q); return dir(qq, [0, 0, -1]); };
  // arm hanging, fist with knuckles down, index knuckle in front of the pinky -> blade points forward
  const fwd = { ...armsDown, 18: [-0.21, 0.17, 0.03], 20: [-0.21, 0.17, -0.05], 22: [-0.19, 0.14, -0.07] };
  const a = captureToR6(captureFromMediaPipe([frameFrom(fwd), frameFrom(fwd)], 30), { smoothing: 0, prop: "right" });
  assert.deepEqual(a.prop, { name: "Sword", hand: "Right Arm" });
  const d1 = swordDir(a); assert.ok(d1[2] < -0.8, "blade should point forward, got " + d1.map((x) => x.toFixed(2)));
  // fist forward, index knuckle above the pinky -> blade points up
  const up = { ...armsDown, 18: [-0.21, 0.14, -0.07], 20: [-0.21, 0.06, -0.07], 22: [-0.19, 0.04, -0.05] };
  const b = captureToR6(captureFromMediaPipe([frameFrom(up), frameFrom(up)], 30), { smoothing: 0, prop: "right" });
  const d2 = swordDir(b); assert.ok(d2[1] > 0.8, "blade should point up, got " + d2.map((x) => x.toFixed(2)));
  // no prop -> no sword in the clip or export; old animations without a Sword track still export
  const none = captureToR6(captureFromMediaPipe([frameFrom(up), frameFrom(up)], 30), { smoothing: 0 });
  assert.ok(!none.prop && !toRbxmx(none).includes(">Sword<"), "no prop -> no Sword pose");
  const old = JSON.parse(JSON.stringify(none)); delete old.tracks.Sword; assert.ok(toRbxmx(old).includes("Keyframe"), "old clips without a Sword track still export");
  // export: Sword pose nested inside the Right Arm pose; Lua builds the placeholder part + Motor6D
  const x = toRbxmx(b);
  assert.ok(/<string name="Name">Right Arm<\/string>.*?<Item class="Pose"[^>]*><Properties>.*?<string name="Name">Sword<\/string>/s.test(x), "rbxmx nests Sword under Right Arm");
  const lua = toLua(b); assert.ok(lua.includes('Instance.new("Motor6D")') && lua.includes('"Sword"'), "Lua creates the sword joint");
}

// 8) fewer, shared keyframes with smooth easing, exported to Roblox with Cubic InOut
const walkCap = captureFromBVH(parseBVH(makeBVH(Array.from({ length: 60 }, (_, f) => { const s = Math.sin(f / 30 * Math.PI * 2); return { LeftArm: [-75, -35 * s, 0], RightArm: [75, 35 * s, 0], LeftUpLeg: [0, 30 * s, 0], RightUpLeg: [0, -30 * s, 0] }; }))));
const walkAnim = captureToR6(walkCap);
const kt = walkAnim.tracks.Torso.map((k) => k.t).join();
assert.ok(PARTS.every((p) => walkAnim.tracks[p].map((k) => k.t).join() === kt), "all parts share key times");
assert.ok(walkAnim.tracks.Torso.length <= 16, "a 2s walk should need few keys, got " + walkAnim.tracks.Torso.length);
assert.ok(walkAnim.tracks.Torso.every((k) => k.ease === "Cubic"), "keys use smooth easing");
const wx = toRbxmx(walkAnim);
assert.ok(wx.includes('<token name="EasingStyle">3</token>') && wx.includes('<token name="EasingDirection">2</token>'), "rbxmx carries Cubic InOut easing");
assert.equal((wx.match(/class="Keyframe"/g) || []).length, walkAnim.tracks.Torso.length, "one Roblox keyframe per shared key (no resampling)");

// 9) trimmed video intervals: the capture's clip {start,end,duration} drives the timeline, resampling,
//    normalization and duration (full A1-A5 coverage lives in tests/trim.test.mjs)
{
  const N9 = 240; // 8 s @30fps, straight walk with a 30-frame cycle (constant heading)
  const walk9 = Array.from({ length: N9 }, (_, f) => {
    const ph = (f / 30) * Math.PI * 2, s = Math.sin(ph);
    return { root: [0, 95 + 2 * Math.abs(Math.cos(ph)), f * 4],
      LeftArm: [-75, -35 * s, 0], RightArm: [75, 35 * s, 0], LeftForeArm: [0, 0, -20], RightForeArm: [0, 0, 20],
      LeftUpLeg: [0, 30 * s, 0], RightUpLeg: [0, -30 * s, 0],
      LeftLeg: [0, Math.max(0, 40 * Math.sin(ph + 1)), 0], RightLeg: [0, Math.max(0, -40 * Math.sin(ph + 1)), 0],
      Head: [0, 8 * Math.sin(ph * 2), 10 * s], Spine1: [0, 0, -6 * s] };
  });
  const full9 = captureFromBVH(parseBVH(makeBVH(walk9)));
  const exact9 = { smoothing: 0, tolerance: 0 };
  const fullAnim9 = captureToR6(full9, exact9);
  const SRC_FPS9 = 1 / 0.0333333;
  // Mimic captureVideo's clipped output: only the window's samples + an explicit clip descriptor.
  const clip9 = (a, b, capFps = 30) => {
    const D = b - a, total = Math.max(2, Math.floor(D * capFps));
    const frames = Array.from({ length: total }, (_, i) => full9.frames[Math.min(N9 - 1, Math.round((a + i / capFps) * SRC_FPS9))]);
    return { source: "bvh", fps: capFps, frames, clip: { start: a, end: b, duration: D } };
  };
  const cuts = [["whole", 0, 8, 8], ["middle-start-nonzero", 2, 5, 3], ["clip-to-end", 5, 8, 3], ["trim-both-ends", 1, 7, 6]];
  for (const [name, a, b, D] of cuts) {
    const ca = captureToR6(clip9(a, b), exact9);
    assert.equal(ca.tracks.Torso[0].t, 0, `trim ${name}: timeline restarts at 0`);
    assert.ok(Math.abs(ca.duration - D) < 1e-4, `trim ${name}: duration ${ca.duration} == clip length ${D}`);
    assert.ok(Math.abs(ca.tracks.Torso.at(-1).t - D) < 1e-4, `trim ${name}: last key time == ${D}`);
    for (const p of PARTS) for (const k of ca.tracks[p]) for (const x of [...k.q, ...(k.p || [])]) assert.ok(Number.isFinite(x), `trim ${name}: finite ${p} keys`);
    // A5: clipped first pose matches the full conversion at the clip's source start frame (<5 deg/part)
    const fi = Math.round(a * SRC_FPS9);
    const d = Math.max(...PARTS.map((p) => q.angle(samplePose(fullAnim9, fi / 30)[p].q, samplePose(ca, 0)[p].q) * 180 / Math.PI));
    assert.ok(d < 5, `trim ${name}: first-frame parity ${d.toFixed(2)}deg`);
  }
  // A2: clip-to-end r6LowestY fluctuation range tracks the full conversion (no global lift/sink)
  const rangeOf = (a) => { let lo = Infinity, hi = -Infinity; for (let t = 0; t <= a.duration + 1e-9; t += 1 / 60) { const l = r6LowestY(samplePose(a, Math.min(t, a.duration))); lo = Math.min(lo, l); hi = Math.max(hi, l); } return { lo, hi }; };
  const fr = rangeOf(captureToR6(full9, {}));
  const er = rangeOf(captureToR6(clip9(5, 8), {}));
  assert.ok(Math.abs(er.lo - fr.lo) < 0.1 && Math.abs(er.hi - fr.hi) < 0.1, `trim to-end ground range stable: full ${fr.lo.toFixed(3)}..${fr.hi.toFixed(3)} clip ${er.lo.toFixed(3)}..${er.hi.toFixed(3)}`);
  // A4: the same 3s clip at source capture fps 24/30/60 yields the same duration and stable key counts
  const keyCounts = [24, 30, 60].map((f) => captureToR6(clip9(2, 5, f), { fps: 30 }).tracks.Torso.length);
  assert.ok(Math.max(...keyCounts) / Math.min(...keyCounts) < 2.5, `trim A4 key counts across source fps stable: ${keyCounts.join("/")}`);
  // A3 negative: illegal trim intervals clamp to a finite animation instead of producing NaN
  for (const bad of [{ trimStart: 999, trimEnd: 1 }, { trimStart: 6, trimEnd: 1 }, { trimStart: NaN }]) {
    const ba = captureToR6(full9, { ...exact9, ...bad });
    assert.ok(Number.isFinite(ba.duration) && ba.duration > 0, "bad trim: finite positive duration");
    for (const p of PARTS) for (const k of ba.tracks[p]) for (const x of [...k.q, ...(k.p || [])]) assert.ok(Number.isFinite(x), "bad trim: all keys finite");
  }
  assert.equal(typeof normalizeClipRange, "function", "normalizeClipRange is exported");
}

console.log("All retarget tests passed.", Object.fromEntries(Object.entries(anim.tracks).map(([k, t]) => [k, t.length])));
