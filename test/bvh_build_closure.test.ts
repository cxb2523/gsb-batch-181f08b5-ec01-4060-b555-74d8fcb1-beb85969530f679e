import { describe, it, expect, vi } from 'vitest';
import { BVHBuilder } from '../src/core/BVHBuilder';
import { SplatRaycaster } from '../src/raycast/SplatRaycaster';
import { BVHNode } from '../src/core/types';

// Mock WebGPU globals in Node
(globalThis as any).GPUBufferUsage = {
  STORAGE: 128,
  COPY_SRC: 4,
  COPY_DST: 8,
  UNIFORM: 64
};

interface TrackedBuffer {
  size: number;
  destroy: ReturnType<typeof vi.fn>;
}

/**
 * Mock device where every created buffer is individually tracked so tests
 * can assert on sizes and destruction.
 */
function makeTrackingDevice() {
  const buffers: TrackedBuffer[] = [];
  const mockPass = {
    setPipeline: vi.fn(),
    setBindGroup: vi.fn(),
    dispatchWorkgroups: vi.fn(),
    end: vi.fn()
  };
  const mockEncoder = {
    beginComputePass: vi.fn().mockReturnValue(mockPass),
    finish: vi.fn().mockReturnValue({})
  };
  const device = {
    createShaderModule: vi.fn().mockReturnValue({}),
    createComputePipeline: vi.fn().mockReturnValue({ getBindGroupLayout: vi.fn().mockReturnValue({}) }),
    createBuffer: vi.fn().mockImplementation((desc: { size: number }) => {
      const buf: TrackedBuffer = { size: desc.size, destroy: vi.fn() };
      buffers.push(buf);
      return buf;
    }),
    createBindGroup: vi.fn().mockReturnValue({}),
    createCommandEncoder: vi.fn().mockReturnValue(mockEncoder),
    queue: {
      writeBuffer: vi.fn(),
      submit: vi.fn(),
      onSubmittedWorkDone: vi.fn().mockResolvedValue(undefined)
    }
  } as unknown as GPUDevice;
  return { device, buffers };
}

const dummyBuffer = { destroy: vi.fn() } as unknown as GPUBuffer;

function collectLeaves(nodes: BVHNode[], root: number): BVHNode[] {
  const leaves: BVHNode[] = [];
  const stack = [root];
  const seen = new Set<number>();
  while (stack.length > 0) {
    const idx = stack.pop()!;
    expect(seen.has(idx)).toBe(false); // no node visited twice -> it is a tree
    seen.add(idx);
    const node = nodes[idx];
    if (node.isLeaf) {
      leaves.push(node);
    } else {
      stack.push(node.leftChild);
      stack.push(node.rightChild);
    }
  }
  return leaves;
}

describe('BVH build closure (internal + leaf nodes)', () => {
  const positions = new Float32Array([
    0, 0, 0,   // splat 0
    2, 0, 0,   // splat 1
    0, 2, 0,   // splat 2
    0, 0, 2    // splat 3
  ]);
  const numSplats = 4;

  it('allocates a single tree buffer sized for internal + leaf nodes', async () => {
    const { device, buffers } = makeTrackingDevice();
    const builder = new BVHBuilder(device);

    await builder.build({ centerBuffer: dummyBuffer, count: numSplats, boundsBuffer: dummyBuffer, positions });

    // 5 temporary buffers (morton/indices ping-pong + step uniforms) + 1 tree buffer
    expect(buffers.length).toBe(6);
    const treeBuffer = buffers.find((b) => b.size === (2 * numSplats - 1) * 32);
    expect(treeBuffer).toBeDefined();
  });

  it('produces a complete tree whose leaves carry original splat indices and bounding boxes', async () => {
    const { device } = makeTrackingDevice();
    const builder = new BVHBuilder(device);

    await builder.build({ centerBuffer: dummyBuffer, count: numSplats, boundsBuffer: dummyBuffer, positions });

    const tree = builder.getTree();
    expect(tree).not.toBeNull();
    const { nodes, root } = tree!;

    // n - 1 internal nodes + n leaves
    expect(nodes.length).toBe(2 * numSplats - 1);
    const internal = nodes.filter((node) => !node.isLeaf);
    const leaves = nodes.filter((node) => node.isLeaf);
    expect(internal.length).toBe(numSplats - 1);
    expect(leaves.length).toBe(numSplats);

    // Leaves record the ORIGINAL splat index (pre-sort) and the splat AABB
    const coveredIndices = leaves.map((leaf) => leaf.splatIndex).sort((a, b) => a - b);
    expect(coveredIndices).toEqual([0, 1, 2, 3]);
    for (const leaf of leaves) {
      const cx = positions[leaf.splatIndex * 3];
      const cy = positions[leaf.splatIndex * 3 + 1];
      const cz = positions[leaf.splatIndex * 3 + 2];
      expect(Array.from(leaf.boundingBox.min)).toEqual([cx - 0.5, cy - 0.5, cz - 0.5]);
      expect(Array.from(leaf.boundingBox.max)).toEqual([cx + 0.5, cy + 0.5, cz + 0.5]);
    }

    // Internal nodes and leaves form one connected tree covering every leaf
    const reachedLeaves = collectLeaves(nodes, root);
    expect(reachedLeaves.length).toBe(numSplats);

    // Internal node AABBs are the union of their children
    for (const node of internal) {
      const a = nodes[node.leftChild].boundingBox;
      const b = nodes[node.rightChild].boundingBox;
      for (let k = 0; k < 3; k++) {
        expect(node.boundingBox.min[k]).toBeCloseTo(Math.min(a.min[k], b.min[k]));
        expect(node.boundingBox.max[k]).toBeCloseTo(Math.max(a.max[k], b.max[k]));
      }
    }

    // Root bounds the whole scene (splat extents +- 0.5 radius)
    expect(Array.from(nodes[root].boundingBox.min)).toEqual([-0.5, -0.5, -0.5]);
    expect(Array.from(nodes[root].boundingBox.max)).toEqual([2.5, 2.5, 2.5]);
  });

  it('query traverses the built tree and returns the nearest hit with the original splat index', async () => {
    const { device } = makeTrackingDevice();
    const builder = new BVHBuilder(device);

    // Nearest splat deliberately placed at original index 1 to verify the
    // sorted-index mapping is resolved back to original indices.
    const queryPositions = new Float32Array([
      0, 0, 5,   // splat 0 (farther along the ray)
      0, 0, 0    // splat 1 (nearest)
    ]);
    await builder.build({ centerBuffer: dummyBuffer, count: 2, boundsBuffer: dummyBuffer, positions: queryPositions });

    const ray = {
      origin: new Float32Array([0, 0, -5]),
      direction: new Float32Array([0, 0, 1])
    };
    const hit = await builder.query(ray); // no positions passed: uses the tree
    expect(hit).not.toBeNull();
    expect(hit!.splatIndex).toBe(1);
    expect(hit!.distance).toBeCloseTo(4.5);
    expect(Array.from(hit!.position)).toEqual([0, 0, -0.5]);

    // Ray missing every splat bounding box returns null
    const miss = await builder.query({
      origin: new Float32Array([10, 10, -5]),
      direction: new Float32Array([0, 0, 1])
    });
    expect(miss).toBeNull();
  });

  it('still falls back to brute-force query when no tree has been built', async () => {
    const { device } = makeTrackingDevice();
    const builder = new BVHBuilder(device);
    const ray = {
      origin: new Float32Array([0, 0, -5]),
      direction: new Float32Array([0, 0, 1])
    };
    const hit = await builder.query(ray, new Float32Array([0, 0, 0, 10, 10, 10]));
    expect(hit?.splatIndex).toBe(0);
    expect(hit?.distance).toBeCloseTo(4.5);
  });

  it('destroy() releases tree and temporary buffers and is safe to call repeatedly', async () => {
    const { device, buffers } = makeTrackingDevice();
    const builder = new BVHBuilder(device);

    await builder.build({ centerBuffer: dummyBuffer, count: numSplats, boundsBuffer: dummyBuffer, positions });

    const treeBuffer = buffers.find((b) => b.size === (2 * numSplats - 1) * 32)!;
    const tempBuffers = buffers.filter((b) => b !== treeBuffer);
    expect(tempBuffers.length).toBe(5);

    // Temporary buffers are released through the unified cleanup path right
    // after the build; the tree buffer stays alive for the caller to hold.
    for (const buf of tempBuffers) {
      expect(buf.destroy).toHaveBeenCalledTimes(1);
    }
    expect(treeBuffer.destroy).not.toHaveBeenCalled();

    builder.destroy();
    expect(treeBuffer.destroy).toHaveBeenCalledTimes(1);
    expect(builder.getTree()).toBeNull();

    // Repeated destroy() calls neither throw nor double-free
    expect(() => builder.destroy()).not.toThrow();
    builder.destroy();
    expect(treeBuffer.destroy).toHaveBeenCalledTimes(1);
    for (const buf of tempBuffers) {
      expect(buf.destroy).toHaveBeenCalledTimes(1);
    }
  });

  it('destroy() before any build is a no-op', () => {
    const { device } = makeTrackingDevice();
    const builder = new BVHBuilder(device);
    expect(() => builder.destroy()).not.toThrow();
  });

  it('tree query matches brute-force raycast on randomized splat clouds', async () => {
    // Deterministic PRNG (mulberry32) so the test is reproducible
    let seed = 42;
    const rand = () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const { device } = makeTrackingDevice();
    const builder = new BVHBuilder(device);

    for (const numSplats of [1, 2, 3, 7, 16, 33, 64]) {
      const positions = new Float32Array(numSplats * 3);
      for (let i = 0; i < positions.length; i++) {
        positions[i] = (rand() - 0.5) * 20;
      }
      await builder.build({ centerBuffer: dummyBuffer, count: numSplats, boundsBuffer: dummyBuffer, positions });

      const tree = builder.getTree()!;
      expect(tree.nodes.length).toBe(2 * numSplats - 1);

      // Every leaf is reachable exactly once from the root
      expect(collectLeaves(tree.nodes, tree.root).length).toBe(numSplats);

      // Tree query must agree with brute-force over the raw positions
      const bruteForce = new SplatRaycaster();
      for (let r = 0; r < 8; r++) {
        const ray = {
          origin: new Float32Array([(rand() - 0.5) * 30, (rand() - 0.5) * 30, (rand() - 0.5) * 30]),
          direction: new Float32Array([rand() - 0.5, rand() - 0.5, rand() - 0.5])
        };
        const treeHit = await builder.query(ray);
        const bruteHit = await bruteForce.intersectRay(ray, positions);

        if (bruteHit === null) {
          expect(treeHit).toBeNull();
        } else {
          expect(treeHit).not.toBeNull();
          expect(treeHit!.splatIndex).toBe(bruteHit.splatIndex);
          expect(treeHit!.distance).toBeCloseTo(bruteHit.distance, 5);
        }
      }
    }
  });
});
