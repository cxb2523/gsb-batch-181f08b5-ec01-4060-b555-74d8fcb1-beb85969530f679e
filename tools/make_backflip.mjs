// Hand-keyed tucked backflip that lands in place.
// node tools/make_backflip.mjs  ->  exports/Backflip.json (drop into RoAnime), .rbxmx and .lua (Roblox)
//
// Conventions (same as the editor): Roblox R6, +Y up, character faces -Z, +X = character's right.
// Rotations about +X: torso Rx(+a) tips the head BACK (a backflip spins +X), limbs Rx(+a) swing FORWARD/up.
// Torso.p = root offset from standing (studs); limb p = detached slide in torso space (Roblox style).
import { writeFileSync, mkdirSync } from "node:fs";
import { q, PARTS, r6LowestY, samplePose } from "../web/js/retarget.js";
import { toRbxmx, toLua } from "../web/js/roblox.js";

const D = Math.PI / 180;
const Rx = (deg) => q.axisAngle([1, 0, 0], deg * D);
const Rz = (deg) => q.axisAngle([0, 0, 1], deg * D);
const lerp = (a, b, u) => a + (b - a) * u;
const smooth = (u) => u * u * (3 - 2 * u);

// limb rotation: swing forward/back (pitch) + spread out sideways (spread > 0 = away from the body)
const limb = (side, pitch, spread) => q.mul(Rz(side === "R" ? spread : -spread), Rx(pitch));

// one pose = numbers in degrees / studs; turned into quaternions below
function pose({ spin = 0, lean = 0, head = 0, arm = 0, armOut = 8, leg = 0, legOut = 3, legSlide = [0, 0, 0], armSlide = [0, 0, 0], y = null, lift = 0 }) {
  const P = {
    Torso: { q: Rx(spin + lean), p: [0, 0, 0] },
    Head: { q: Rx(head), p: [0, 0, 0] },
    "Right Arm": { q: limb("R", arm, armOut), p: armSlide },
    "Left Arm": { q: limb("L", arm, armOut), p: armSlide },
    "Right Leg": { q: limb("R", leg, legOut), p: legSlide },
    "Left Leg": { q: limb("L", leg, legOut), p: legSlide },
  };
  // plant on the floor (lowest point at y=0), then add the jump height
  P.Torso.p = [0, y ?? -r6LowestY(P) + lift, 0];
  return P;
}

const keys = []; // { t, pose, ease }
const add = (t, P, ease = "Cubic") => keys.push({ t: +t.toFixed(4), P, ease });

// ---- 1) stand, 2) crouch + arms swing back, 3) explode up, arms overhead ----
add(0.00, pose({ arm: 0, leg: 0 }));
add(0.22, pose({ lean: -28, head: 10, arm: -55, armOut: 12, leg: 38, legSlide: [0, 0.55, 0.1] }));       // load
add(0.34, pose({ spin: 12, head: -5, arm: 165, armOut: 10, leg: -8 }), "Linear");                        // take-off (feet still on floor)

// ---- 4) airborne: one full turn backward, tucked, on a jump arc ----
const T0 = 0.34, T1 = 0.86, H = 3.2, N = 7;  // air time ~0.52 s, peak ~3.2 studs
for (let i = 1; i < N; i++) {
  const u = i / N, t = lerp(T0, T1, u);
  const spin = lerp(12, 348, 0.45 * u + 0.55 * smooth(u));          // fastest in the middle (tucked = spins faster)
  const tuck = Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.15)), 0.7); // tuck in fast, open just before landing
  const arm = u < 0.3 ? lerp(165, 70, smooth(u / 0.3)) : lerp(70, 55, (u - 0.3) / 0.7); // overhead -> hug the shins -> out for landing
  const P = pose({
    spin, head: lerp(-5, -25, tuck), arm, armOut: lerp(10, 18, tuck),
    leg: lerp(-8, 118, tuck), legOut: lerp(3, 10, tuck),
    legSlide: [0, 0.75 * tuck, -0.25 * tuck], armSlide: [0, -0.15 * tuck, -0.35 * tuck], // Roblox-style compact tuck
    lift: 4 * H * u * (1 - u),
  });
  add(t, P, "Linear"); // constant spin through the air (eased keys would stop the rotation at every key)
}

// ---- 5) land, 6) absorb, 7) stand back up ----
add(T1, pose({ spin: 348, head: 5, arm: 60, armOut: 25, leg: 22, legSlide: [0, 0.2, 0] }));               // touch down
add(T1 + 0.14, pose({ spin: 336, head: 12, arm: 45, armOut: 22, leg: 42, legSlide: [0, 0.6, 0.1] }));   // absorb
add(T1 + 0.48, pose({ spin: 360, arm: 0, leg: 0 }));                                                     // stand

// ---- build the RoAnime animation ----
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const tracks = Object.fromEntries(PARTS.map((p) => [p, []]));
let prev = null;
for (const k of keys) {
  for (const p of PARTS) {
    let quat = k.P[p].q;
    const last = tracks[p][tracks[p].length - 1];
    if (last && q.dot(last.q, quat) < 0) quat = quat.map((x) => -x); // keep the spin continuous
    tracks[p].push({ t: k.t, q: quat.map(r6), p: k.P[p].p.map(r6), ease: k.ease });
  }
  prev = k;
}
const duration = keys[keys.length - 1].t;
const anim = {
  name: "Backflip", fps: 30, duration, loop: false, priority: "Action", ease: "Cubic", tracks,
  events: [
    { t: T0, name: "Sound", value: "Jump" },
    { t: T1, name: "Footstep", value: "Land" },
  ],
};

// ---- between keys the blocks swing on straight-line root paths: lift any dip under the floor out ----
for (let pass = 0; pass < 4; pass++) {
  const T = tracks.Torso; let moved = false;
  for (let j = 0; j + 1 < T.length; j++) {
    let sink = 0;
    for (let t = T[j].t; t <= T[j + 1].t; t += 1 / 240) sink = Math.max(sink, -r6LowestY(samplePose(anim, t)));
    if (sink > 0.001) { T[j].p[1] = r6(T[j].p[1] + sink); T[j + 1].p[1] = r6(T[j + 1].p[1] + sink); moved = true; }
  }
  if (!moved) break;
}

// ---- checks: never under the floor, spins one full turn backward ----
let lowest = Infinity, lowT = 0;
for (let t = 0; t <= duration + 1e-9; t += 1 / 120) { const l = r6LowestY(samplePose(anim, t)); if (l < lowest) { lowest = l; lowT = t; } }
const head = (t) => { const m = q.toMat(samplePose(anim, t).Torso.q); return [m[1][0], m[1][1], m[1][2]]; }; // torso up axis
console.log(`keys: ${keys.length}  length: ${duration.toFixed(2)}s  lowest point: ${lowest.toFixed(3)} studs @ ${lowT.toFixed(2)}s`);
console.log("torso up-axis through the air:", [T0, 0.47, 0.6, 0.73, T1].map((t) => head(t).map((x) => x.toFixed(2)).join(",")).join("  |  "));

mkdirSync(new URL("../exports/", import.meta.url), { recursive: true });
writeFileSync(new URL("../exports/Backflip.json", import.meta.url), JSON.stringify(anim, null, 1));
writeFileSync(new URL("../exports/Backflip.rbxmx", import.meta.url), toRbxmx(anim));
writeFileSync(new URL("../exports/Backflip.lua", import.meta.url), toLua(anim));
console.log("wrote exports/Backflip.json, .rbxmx, .lua");
