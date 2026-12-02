import { BVHOptions } from './types';
import { mortonShader } from '../shaders/morton.wgsl';
import { radixSortShader } from '../shaders/radixSort.wgsl';
import { bvhBuildShader } from '../shaders/bvhBuild.wgsl';
import { SplatRaycaster, Ray, RaycastHit } from '../raycast/SplatRaycaster';
import { buildCPUTree, CPUTree } from './cpuBVH';

export interface SplatBuildInput {
  centerBuffer: GPUBuffer;
  count: number;
  boundsBuffer: GPUBuffer;
  /**
   * Optional CPU-side copy of splat centers (xyz triplets). When provided,
   * a CPU mirror of the BVH (internal + leaf nodes) is built alongside the
   * GPU buffers so query() can traverse the tree without GPU readback.
   */
  positions?: Float32Array;
}

export class BVHBuilder {
  private device: GPUDevice;
  private mortonPipeline!: GPUComputePipeline;
  private radixSortPipeline!: GPUComputePipeline;
  private bvhPipeline!: GPUComputePipeline;
  private raycaster: SplatRaycaster;

  /** Tree buffers handed to (and safely held by) the caller; released by destroy(). */
  private treeBuffers: GPUBuffer[] = [];
  /** Temporary build buffers not yet released (e.g. if a build threw midway). */
  private tempBuffers: Set<GPUBuffer> = new Set();
  /** CPU mirror of the latest built tree (internal + leaf nodes). */
  private cpuTree: CPUTree | null = null;

  constructor(device: GPUDevice, private options: BVHOptions = {}) {
    this.device = device;
    this.raycaster = new SplatRaycaster(device);
    this.initPipelines();
  }

  private initPipelines(): void {
    this.mortonPipeline = this.device.createComputePipeline({
      label: 'Morton Code Generator Pipeline',
      layout: 'auto',
      compute: {
        module: this.device.createShaderModule({ code: mortonShader }),
        entryPoint: 'main'
      }
    });

    this.radixSortPipeline = this.device.createComputePipeline({
      label: 'Bitonic Radix Sort Pipeline',
      layout: 'auto',
      compute: {
        module: this.device.createShaderModule({ code: radixSortShader }),
        entryPoint: 'main'
      }
    });

    this.bvhPipeline = this.device.createComputePipeline({
      label: 'Radix Tree BVH Construction Pipeline',
      layout: 'auto',
      compute: {
        module: this.device.createShaderModule({ code: bvhBuildShader }),
        entryPoint: 'main'
      }
    });
  }

  private trackTemp<T extends GPUBuffer>(buffer: T): T {
    this.tempBuffers.add(buffer);
    return buffer;
  }

  private releaseTempBuffers(): void {
    for (const buffer of this.tempBuffers) {
      buffer?.destroy?.();
    }
    this.tempBuffers.clear();
  }

  public async buildHierarchy(
    splatCenterBuffer: GPUBuffer,
    numSplats: number,
    boundsBuffer: GPUBuffer,
    splatPositions?: Float32Array
  ): Promise<GPUBuffer> {
    if (!Number.isInteger(numSplats) || numSplats <= 0) {
      throw new RangeError(`Invalid splat count: ${numSplats}. Expected positive integer.`);
    }

    const mortonBuffer = this.trackTemp(this.device.createBuffer({
      size: numSplats * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    }));

    const indicesBuffer = this.trackTemp(this.device.createBuffer({
      size: numSplats * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    }));

    const mortonOutBuffer = this.trackTemp(this.device.createBuffer({
      size: numSplats * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    }));

    const indicesOutBuffer = this.trackTemp(this.device.createBuffer({
      size: numSplats * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    }));

    // Full tree: (numSplats - 1) internal nodes followed by numSplats leaf nodes
    const numInternalNodes = numSplats - 1;
    const totalNodes = numInternalNodes + numSplats;
    const bvhNodesBuffer = this.device.createBuffer({
      size: totalNodes * 32,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    });

    const commandEncoder = this.device.createCommandEncoder();

    const mortonBindGroup = this.device.createBindGroup({
      layout: this.mortonPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: splatCenterBuffer } },
        { binding: 1, resource: { buffer: mortonBuffer } },
        { binding: 2, resource: { buffer: indicesBuffer } },
        { binding: 3, resource: { buffer: boundsBuffer } }
      ]
    });

    const workgroups = Math.ceil(numSplats / 256);
    const mortonPass = commandEncoder.beginComputePass({ label: 'Morton Compute Pass' });
    mortonPass.setPipeline(this.mortonPipeline);
    mortonPass.setBindGroup(0, mortonBindGroup);
    mortonPass.dispatchWorkgroups(workgroups);
    mortonPass.end();

    let nextPow2 = 1;
    while (nextPow2 < numSplats) {
      nextPow2 <<= 1;
    }

    let currentInMorton = mortonBuffer;
    let currentInIndices = indicesBuffer;
    let currentOutMorton = mortonOutBuffer;
    let currentOutIndices = indicesOutBuffer;

    const stepUniformsBuffer = this.trackTemp(this.device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    }));

    for (let stage = 2; stage <= nextPow2; stage <<= 1) {
      for (let step = stage >> 1; step > 0; step >>= 1) {
        this.device.queue.writeBuffer(stepUniformsBuffer, 0, new Uint32Array([numSplats, stage, step, 1]));

        const sortBindGroup = this.device.createBindGroup({
          layout: this.radixSortPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: currentInMorton } },
            { binding: 1, resource: { buffer: currentInIndices } },
            { binding: 2, resource: { buffer: currentOutMorton } },
            { binding: 3, resource: { buffer: currentOutIndices } },
            { binding: 4, resource: { buffer: stepUniformsBuffer } }
          ]
        });

        const sortPass = commandEncoder.beginComputePass({ label: `Bitonic Sort Pass stage ${stage} step ${step}` });
        sortPass.setPipeline(this.radixSortPipeline);
        sortPass.setBindGroup(0, sortBindGroup);
        sortPass.dispatchWorkgroups(workgroups);
        sortPass.end();

        const tempM = currentInMorton;
        currentInMorton = currentOutMorton;
        currentOutMorton = tempM;

        const tempI = currentInIndices;
        currentInIndices = currentOutIndices;
        currentOutIndices = tempI;
      }
    }

    const finalSortedMortonBuffer = currentInMorton;
    const finalSortedIndicesBuffer = currentInIndices;

    // Single dispatch builds internal nodes AND leaf nodes. Leaves are
    // generated from the sorted index mapping so each leaf records the
    // original splat index and its bounding box.
    const bvhBindGroup = this.device.createBindGroup({
      layout: this.bvhPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: finalSortedMortonBuffer } },
        { binding: 1, resource: { buffer: bvhNodesBuffer } },
        { binding: 2, resource: { buffer: finalSortedIndicesBuffer } },
        { binding: 3, resource: { buffer: splatCenterBuffer } }
      ]
    });

    const bvhWorkgroups = Math.ceil(totalNodes / 256);
    const bvhPass = commandEncoder.beginComputePass({ label: 'BVH Compute Pass' });
    bvhPass.setPipeline(this.bvhPipeline);
    bvhPass.setBindGroup(0, bvhBindGroup);
    bvhPass.dispatchWorkgroups(bvhWorkgroups);
    bvhPass.end();

    this.device.queue.submit([commandEncoder.finish()]);

    if (typeof (this.device.queue as any).onSubmittedWorkDone === 'function') {
      await (this.device.queue as any).onSubmittedWorkDone();
    }

    // The sort output buffers were only needed to produce the tree; all
    // temporary buffers are released through the unified cleanup path.
    this.releaseTempBuffers();

    // CPU mirror of the tree so query() can traverse it without readback.
    if (splatPositions && splatPositions.length >= numSplats * 3) {
      this.cpuTree = buildCPUTree(splatPositions);
    }

    // The caller safely holds the returned tree buffer until destroy().
    this.treeBuffers.push(bvhNodesBuffer);
    return bvhNodesBuffer;
  }

  public async build(splats: SplatBuildInput): Promise<GPUBuffer> {
    return this.buildHierarchy(splats.centerBuffer, splats.count, splats.boundsBuffer, splats.positions);
  }

  /** CPU mirror of the most recently built tree (internal + leaf nodes). */
  public getTree(): CPUTree | null {
    return this.cpuTree;
  }

  /**
   * Nearest ray hit. Traverses the built BVH (internal + leaf nodes) when a
   * tree is available; otherwise falls back to a brute-force sweep over the
   * provided splat positions.
   */
  public async query(ray: Ray, splatPositions?: Float32Array): Promise<RaycastHit | null> {
    if (this.cpuTree && this.cpuTree.nodes.length > 0) {
      return this.traverseTree(ray);
    }
    return this.raycaster.intersectRay(ray, splatPositions);
  }

  private traverseTree(ray: Ray): RaycastHit | null {
    const { nodes, root } = this.cpuTree!;
    let closestDist = Infinity;
    let hitIndex = -1;

    const stack: number[] = [root];
    while (stack.length > 0) {
      const idx = stack.pop()!;
      const node = nodes[idx];

      const t = this.raycaster.intersectBox(
        ray,
        node.boundingBox.min,
        node.boundingBox.max
      );
      if (t === null || t > closestDist) {
        continue;
      }

      if (node.isLeaf) {
        closestDist = t;
        hitIndex = node.splatIndex;
      } else {
        stack.push(node.leftChild);
        stack.push(node.rightChild);
      }
    }

    if (hitIndex === -1) return null;

    const hitPos = new Float32Array([
      ray.origin[0] + ray.direction[0] * closestDist,
      ray.origin[1] + ray.direction[1] * closestDist,
      ray.origin[2] + ray.direction[2] * closestDist
    ]);

    return {
      splatIndex: hitIndex,
      distance: closestDist,
      position: hitPos
    };
  }

  public async frustumCull(
    camera: { projectionMatrix: Float32Array; viewMatrix: Float32Array },
    splatPositions?: Float32Array
  ): Promise<Uint32Array> {
    if (!splatPositions || splatPositions.length === 0) {
      return new Uint32Array(0);
    }
    const numSplats = splatPositions.length / 3;
    const visible: number[] = [];

    // Simple bounding sphere test in view-space
    for (let i = 0; i < numSplats; i++) {
      const x = splatPositions[i * 3];
      const y = splatPositions[i * 3 + 1];
      const z = splatPositions[i * 3 + 2];

      // Transform by viewMatrix (assuming row-major 4x4)
      const vz = camera.viewMatrix[2] * x + camera.viewMatrix[6] * y + camera.viewMatrix[10] * z + camera.viewMatrix[14];

      // Near and far plane test
      if (vz < 0.1 && vz > -1000.0) {
        visible.push(i);
      }
    }

    return new Uint32Array(visible);
  }

  /**
   * Releases every buffer owned by this builder: tree buffers returned to
   * callers and any temporary build buffers. Safe to call multiple times.
   */
  public destroy(): void {
    this.releaseTempBuffers();
    for (const buffer of this.treeBuffers) {
      buffer?.destroy?.();
    }
    this.treeBuffers = [];
    this.cpuTree = null;
    this.raycaster?.destroy?.();
  }
}
