import { BVHNode } from './types';
import { calculateMortonCode } from './morton';

export const LEAF_FLAG = 0x80000000;
export const DEFAULT_SPLAT_RADIUS = 0.5;

export interface CPUTree {
  /** Flat node array: internal nodes [0, n-1), leaves [n-1, 2n-1). */
  nodes: BVHNode[];
  /** Index of the root node within `nodes`. */
  root: number;
}

/**
 * CPU mirror of the GPU radix-tree (Karras 2012) LBVH build.
 *
 * The resulting flat node array has the same layout as the GPU buffer:
 *   - internal nodes: indices [0, numSplats - 1)
 *   - leaf nodes:     indices [numSplats - 1, 2 * numSplats - 1)
 * Leaf `splatIndex` stores the ORIGINAL (pre-sort) splat index recovered
 * through the sorted index mapping, and its bounding box is the splat AABB.
 */
export function buildCPUTree(
  positions: Float32Array,
  radius: number = DEFAULT_SPLAT_RADIUS
): CPUTree {
  const n = Math.floor(positions.length / 3);
  if (n <= 0) return { nodes: [], root: -1 };

  // Scene bounds for morton normalisation
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const boundsMin: [number, number, number] = [minX, minY, minZ];
  const boundsMax: [number, number, number] = [maxX, maxY, maxZ];

  // Morton codes + identity index mapping, then sort (stable on index ties)
  const codes = new Uint32Array(n);
  const sortedIndices = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    codes[i] = calculateMortonCode(
      [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]],
      boundsMin,
      boundsMax
    );
    sortedIndices[i] = i;
  }
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => codes[a] - codes[b] || a - b);
  const sortedCodes = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    sortedCodes[i] = codes[order[i]];
    sortedIndices[i] = order[i];
  }

  const numInternal = n - 1;
  const totalNodes = 2 * n - 1;
  const nodes: BVHNode[] = new Array(totalNodes);

  // Leaf nodes: original splat index + bounding box
  for (let i = 0; i < n; i++) {
    const splatIdx = sortedIndices[i];
    const cx = positions[splatIdx * 3];
    const cy = positions[splatIdx * 3 + 1];
    const cz = positions[splatIdx * 3 + 2];
    nodes[numInternal + i] = {
      boundingBox: {
        min: new Float32Array([cx - radius, cy - radius, cz - radius]),
        max: new Float32Array([cx + radius, cy + radius, cz + radius])
      },
      leftChild: splatIdx,
      rightChild: 0xffffffff,
      isLeaf: true,
      splatIndex: splatIdx
    };
  }

  if (n === 1) {
    return { nodes, root: 0 };
  }

  // Longest common prefix of sorted codes (delta function of Karras' algorithm)
  const delta = (i: number, j: number): number => {
    if (j < 0 || j >= n) return -1;
    const ci = sortedCodes[i];
    const cj = sortedCodes[j];
    if (ci === cj) {
      return 32 + Math.clz32((i ^ j) >>> 0);
    }
    return Math.clz32((ci ^ cj) >>> 0);
  };

  // Internal node ranges, needed to locate the root and compute AABBs
  const rangeMin = new Int32Array(numInternal);
  const rangeMax = new Int32Array(numInternal);

  for (let i = 0; i < numInternal; i++) {
    const d = Math.sign(delta(i, i + 1) - delta(i, i - 1));

    const deltaMin = delta(i, i - d);
    let lMax = 2;
    while (delta(i, i + lMax * d) > deltaMin) {
      lMax *= 2;
    }

    let l = 0;
    let t = lMax / 2;
    while (t > 0) {
      if (delta(i, i + (l + t) * d) > deltaMin) {
        l += t;
      }
      t = Math.floor(t / 2);
    }
    const j = i + l * d;

    const deltaNode = delta(i, j);
    let s = 0;
    let splitT = Math.floor((l + 1) / 2);
    while (splitT > 0) {
      if (delta(i, i + (s + splitT) * d) > deltaNode) {
        s += splitT;
      }
      if (splitT === 1) break;
      splitT = Math.floor((splitT + 1) / 2);
    }
    const gamma = i + s * d + Math.min(d, 0);

    const lo = Math.min(i, j);
    const hi = Math.max(i, j);
    rangeMin[i] = lo;
    rangeMax[i] = hi;

    // Child pointers: leaves are offset by numInternal in the flat array
    const leftChild = lo === gamma ? numInternal + gamma : gamma;
    const rightChild = hi === gamma + 1 ? numInternal + gamma + 1 : gamma + 1;

    nodes[i] = {
      boundingBox: { min: new Float32Array(3), max: new Float32Array(3) },
      leftChild,
      rightChild,
      isLeaf: false,
      splatIndex: -1
    };
  }

  // Root covers the full leaf range [0, n - 1]
  let root = 0;
  for (let i = 0; i < numInternal; i++) {
    if (rangeMin[i] === 0 && rangeMax[i] === n - 1) {
      root = i;
      break;
    }
  }

  // Post-order pass to union child AABBs into internal nodes
  const visited = new Uint8Array(numInternal);
  const stack: number[] = [root];
  while (stack.length > 0) {
    const idx = stack[stack.length - 1];
    const node = nodes[idx];
    const pendingLeft = !nodes[node.leftChild].isLeaf && !visited[node.leftChild];
    const pendingRight = !nodes[node.rightChild].isLeaf && !visited[node.rightChild];

    if (pendingLeft || pendingRight) {
      if (pendingLeft) stack.push(node.leftChild);
      if (pendingRight) stack.push(node.rightChild);
      continue;
    }

    const a = nodes[node.leftChild].boundingBox;
    const b = nodes[node.rightChild].boundingBox;
    for (let k = 0; k < 3; k++) {
      node.boundingBox.min[k] = Math.min(a.min[k], b.min[k]);
      node.boundingBox.max[k] = Math.max(a.max[k], b.max[k]);
    }
    visited[idx] = 1;
    stack.pop();
  }

  return { nodes, root };
}
