// Writes a synthetic RGBMocap-style BVH (22 SMPL joints, Y-up, cm, facing +Z) with a walk cycle.
// Usage: node tests/make_test_bvh.mjs [outfile] [frames]
//   outfile defaults to walk_test.bvh; frames defaults to 60 (2 s at 30 fps). Pass e.g. 300 for a 10 s clip.
import { writeFileSync } from "node:fs";
const J = [
  ["Hips", -1, [0, 95, 0]], ["LeftUpLeg", 0, [9, -5, 0]], ["RightUpLeg", 0, [-9, -5, 0]], ["Spine", 0, [0, 10, 0]],
  ["LeftLeg", 1, [0, -42, 0]], ["RightLeg", 2, [0, -42, 0]], ["Spine1", 3, [0, 13, 0]], ["LeftFoot", 4, [0, -42, 0]],
  ["RightFoot", 5, [0, -42, 0]], ["Spine2", 6, [0, 5, 0]], ["LeftToeBase", 7, [0, -5, 12]], ["RightToeBase", 8, [0, -5, 12]],
  ["Neck", 9, [0, 21, 0]], ["LeftShoulder", 9, [8, 14, 0]], ["RightShoulder", 9, [-8, 14, 0]], ["Head", 12, [0, 9, 0]],
  ["LeftArm", 13, [12, 0, 0]], ["RightArm", 14, [-12, 0, 0]], ["LeftForeArm", 16, [26, 0, 0]], ["RightForeArm", 17, [-26, 0, 0]],
  ["LeftHand", 18, [25, 0, 0]], ["RightHand", 19, [-25, 0, 0]],
];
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
const N = Math.max(2, Number(process.argv[3]) || 60);
lines.push("MOTION", `Frames: ${N}`, "Frame Time: 0.0333333");
for (let f = 0; f < N; f++) {
  const ph = (f / 30) * Math.PI * 2; const s = Math.sin(ph);
  const rot = { // [Z, X, Y] degrees
    LeftArm: [-75, -35 * s, 0], RightArm: [75, 35 * s, 0], LeftForeArm: [0, 0, -20], RightForeArm: [0, 0, 20],
    LeftUpLeg: [0, 30 * s, 0], RightUpLeg: [0, -30 * s, 0], LeftLeg: [0, Math.max(0, 40 * Math.sin(ph + 1)), 0], RightLeg: [0, Math.max(0, -40 * Math.sin(ph + 1)), 0],
    Head: [0, 8 * Math.sin(ph * 2), 10 * s], Spine1: [0, 0, -6 * s],
  };
  const vals = [];
  for (const i of order) { if (i === 0) vals.push(0, 95 + 2 * Math.abs(Math.cos(ph)), f * 4); vals.push(...(rot[J[i][0]] || [0, 0, 0])); }
  lines.push(vals.map((x) => x.toFixed(4)).join(" "));
}
writeFileSync(process.argv[2] || "walk_test.bvh", lines.join("\n"));
console.log("wrote", process.argv[2] || "walk_test.bvh");
