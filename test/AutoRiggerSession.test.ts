import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { AutoRigger, RiggingEngine } from '../src/core/AutoRigger';
import { JointType, SkeletonRig } from '../src/types';

/**
 * A controllable MockWorker. RIG requests are queued and only answered when
 * the test explicitly flushes them, so concurrency, out-of-order responses,
 * errors, and teardown can all be simulated deterministically.
 */
class MockWorker {
  static instances: MockWorker[] = [];
  static failInit = false;

  onmessage: ((e: { data: any }) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  terminated = false;
  rigRequests: { type: string; payload: any; msgId: number }[] = [];

  constructor(public url: any, public opts: any) {
    MockWorker.instances.push(this);
  }

  postMessage(data: { type: string; payload: any; msgId: number }) {
    if (this.terminated) throw new Error('Worker has been terminated');
    if (data.type === 'INIT') {
      queueMicrotask(() => {
        if (MockWorker.failInit) {
          this.onmessage?.({ data: { type: 'ERROR', payload: 'model load failed', msgId: data.msgId } });
        } else {
          this.onmessage?.({ data: { type: 'INIT_DONE', msgId: data.msgId } });
        }
      });
    } else if (data.type === 'RIG') {
      this.rigRequests.push(data);
    }
  }

  /** Answers the RIG request at `index`, writing weights derived from that
   *  request's OWN position buffer (tagged with its vertex count). */
  resolveRig(index = 0, rig: SkeletonRig = makeRig(1)) {
    const req = this.rigRequests.splice(index, 1)[0];
    if (!req) throw new Error(`no pending RIG request at index ${index}`);
    const { posBuffer, indicesBuffer, weightsBuffer, mode } = req.payload;
    const vertexCount = new Float32Array(posBuffer).length / 3;
    const skinIndices = new Uint16Array(indicesBuffer);
    const skinWeights = new Float32Array(weightsBuffer);
    for (let i = 0; i < vertexCount * 4; i++) {
      skinIndices[i] = 0;
      // Tag every weight with this request's vertex count: if sessions leak
      // into each other, the wrong tag shows up in the result.
      skinWeights[i] = vertexCount;
    }
    const payload: any = { rig };
    if (mode === 'TRANSFERABLE') {
      payload.indicesBuffer = indicesBuffer;
      payload.weightsBuffer = weightsBuffer;
    }
    this.onmessage?.({ data: { type: 'RIG_DONE', msgId: req.msgId, payload } });
  }

  failRig(index = 0, message = 'inference exploded') {
    const req = this.rigRequests.splice(index, 1)[0];
    if (!req) throw new Error(`no pending RIG request at index ${index}`);
    this.onmessage?.({ data: { type: 'ERROR', payload: message, msgId: req.msgId } });
  }

  terminate() {
    this.terminated = true;
  }

  static reset() {
    MockWorker.instances = [];
    MockWorker.failInit = false;
  }
  static get latest(): MockWorker {
    return MockWorker.instances[MockWorker.instances.length - 1];
  }
}

/** A rig whose Hips y-position is tagged with `tag` so tests can tell which
 *  session a skeleton belongs to. Includes a 3-bone chain for IK tests. */
function makeRig(tag: number): SkeletonRig {
  const joint = (type: JointType, x: number, y: number) => ({
    type, position: { x, y, z: 0 }, confidence: 1
  });
  return {
    joints: {
      [JointType.Hips]: joint(JointType.Hips, 0, tag),
      [JointType.Spine]: joint(JointType.Spine, 0, tag + 1),
      [JointType.Chest]: joint(JointType.Chest, 0, tag + 2),
    } as any,
    hierarchy: {
      [JointType.Hips]: [JointType.Spine],
      [JointType.Spine]: [JointType.Chest],
      [JointType.Chest]: [],
    } as any
  };
}

function makeMesh(vertexCount: number): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    positions[i * 3 + 0] = i;
    positions[i * 3 + 1] = i * 2;
    positions[i * 3 + 2] = 0;
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
}

describe('AutoRigger sessions & lifecycle', () => {
  let savedCrossOriginIsolated: any;

  beforeEach(() => {
    MockWorker.reset();
    (globalThis as any).Worker = MockWorker;
    savedCrossOriginIsolated = (globalThis as any).crossOriginIsolated;
    // Force the Transferable path by default; SAB path gets its own test.
    (globalThis as any).crossOriginIsolated = false;
  });

  afterEach(() => {
    (globalThis as any).crossOriginIsolated = savedCrossOriginIsolated;
  });

  it('keeps concurrent rig() sessions isolated, even when answers arrive out of order', async () => {
    const engine = new AutoRigger();
    await engine.init();
    const worker = MockWorker.latest;

    const meshA = makeMesh(3);
    const meshB = makeMesh(7);

    const pA = engine.rig(meshA);
    const pB = engine.rig(meshB);
    expect(worker.rigRequests.length).toBe(2);

    // Resolve B first, with a rig tagged for B — out-of-order completion must
    // still route each result to its own session.
    worker.resolveRig(1, makeRig(700));
    worker.resolveRig(0, makeRig(300));

    const [skinnedA, skinnedB] = await Promise.all([pA, pB]);

    // Each result matches its own mesh's vertex count.
    expect(skinnedA.geometry.getAttribute('skinIndex').count).toBe(3);
    expect(skinnedA.geometry.getAttribute('skinWeight').count).toBe(3);
    expect(skinnedB.geometry.getAttribute('skinIndex').count).toBe(7);
    expect(skinnedB.geometry.getAttribute('skinWeight').count).toBe(7);

    // Weights written for one session never leak into the other.
    expect((skinnedA.geometry.getAttribute('skinWeight').array as Float32Array)[0]).toBe(3);
    expect((skinnedB.geometry.getAttribute('skinWeight').array as Float32Array)[0]).toBe(7);

    // Bones come from each session's own rig.
    expect(skinnedA.skeleton.bones[0].position.y).toBe(300);
    expect(skinnedB.skeleton.bones[0].position.y).toBe(700);

    engine.dispose();
  });

  it('rejects the rig() promise on worker ERROR and leaves no pending requests', async () => {
    const engine = new AutoRigger();
    await engine.init();
    const worker = MockWorker.latest;

    const p = engine.rig(makeMesh(4));
    worker.failRig(0, 'inference exploded');

    await expect(p).rejects.toThrow('inference exploded');
    expect((engine as any).pendingRequests.size).toBe(0);

    // The engine is still usable for the next session after a failed one.
    const ok = engine.rig(makeMesh(2));
    worker.resolveRig(0, makeRig(20));
    const skinned = await ok;
    expect(skinned.geometry.getAttribute('skinIndex').count).toBe(2);

    engine.dispose();
  });

  it('dispose() terminates the worker, rejects in-flight requests, and fails later calls', async () => {
    const engine = new AutoRigger();
    await engine.init();
    const worker = MockWorker.latest;

    const inFlight = engine.rig(makeMesh(5));
    expect(worker.rigRequests.length).toBe(1);

    engine.dispose();

    await expect(inFlight).rejects.toThrow(/disposed/i);
    expect(worker.terminated).toBe(true);
    expect((engine as any).pendingRequests.size).toBe(0);

    await expect(engine.rig(makeMesh(5))).rejects.toThrow(/disposed/i);
    await expect(engine.autoRig(makeMesh(5))).rejects.toThrow(/disposed/i);
    await expect(engine.init()).rejects.toThrow(/disposed/i);

    // Idempotent: second dispose is a no-op and does not throw.
    expect(() => engine.dispose()).not.toThrow();
  });

  it('repeated and concurrent init() calls create only one Worker', async () => {
    const engine = new AutoRigger();
    await Promise.all([engine.init(), engine.init(), engine.init()]);
    await engine.init();
    expect(MockWorker.instances.length).toBe(1);
    engine.dispose();
  });

  it('cleans up the worker when init() fails and allows a fresh retry', async () => {
    const engine = new AutoRigger();

    MockWorker.failInit = true;
    await expect(engine.init()).rejects.toThrow('model load failed');
    expect(MockWorker.latest.terminated).toBe(true);
    expect((engine as any).pendingRequests.size).toBe(0);
    await expect(engine.rig(makeMesh(2))).rejects.toThrow(/not initialized/i);

    // Retry after failure boots a new worker and succeeds.
    MockWorker.failInit = false;
    await engine.init();
    expect(MockWorker.instances.length).toBe(2);

    const p = engine.rig(makeMesh(2));
    MockWorker.latest.resolveRig(0, makeRig(2));
    await expect(p).resolves.toBeInstanceOf(THREE.SkinnedMesh);

    engine.dispose();
  });

  it('supports the SAB zero-copy path when crossOriginIsolated', async () => {
    (globalThis as any).crossOriginIsolated = true;
    const engine = new AutoRigger();
    await engine.init();
    const worker = MockWorker.latest;

    const p = engine.rig(makeMesh(6));
    expect(worker.rigRequests[0].payload.mode).toBe('SAB');
    expect(worker.rigRequests[0].payload.posBuffer).toBeInstanceOf(SharedArrayBuffer);
    worker.resolveRig(0, makeRig(60));

    const skinned = await p;
    expect(skinned.geometry.getAttribute('skinIndex').count).toBe(6);
    expect((skinned.geometry.getAttribute('skinWeight').array as Float32Array)[0]).toBe(6);
    expect(skinned.skeleton.bones[0].position.y).toBe(60);

    engine.dispose();
  });

  it('autoRig alias behaves like rig()', async () => {
    const engine = new RiggingEngine();
    await engine.init();

    const p = engine.autoRig(makeMesh(2));
    MockWorker.latest.resolveRig(0, makeRig(2));
    const skinned = await p;

    expect(skinned).toBeInstanceOf(THREE.SkinnedMesh);
    expect(skinned.geometry.getAttribute('skinIndex').count).toBe(2);

    engine.dispose();
  });

  it('applies IK targets only to the currently active skeleton', async () => {
    const engine = new AutoRigger();
    await engine.init();
    const worker = MockWorker.latest;

    const pA = engine.rig(makeMesh(3));
    worker.resolveRig(0, makeRig(0));
    const skinnedA = await pA;

    engine.setIKTarget({
      joint: JointType.Chest,
      position: new THREE.Vector3(5, 5, 5),
      influence: 1
    });

    // A newer session becomes the active skeleton.
    const pB = engine.rig(makeMesh(3));
    worker.resolveRig(0, makeRig(0));
    const skinnedB = await pB;

    const spineA = skinnedA.skeleton.bones.find(b => b.name === JointType.Spine)!;
    const spineB = skinnedB.skeleton.bones.find(b => b.name === JointType.Spine)!;
    const beforeA = spineA.quaternion.clone();

    engine.animate();

    // The inactive (previous) skeleton is untouched...
    expect(spineA.quaternion.x).toBe(beforeA.x);
    expect(spineA.quaternion.y).toBe(beforeA.y);
    expect(spineA.quaternion.z).toBe(beforeA.z);
    expect(spineA.quaternion.w).toBe(beforeA.w);

    // ...while the active skeleton was actually solved toward the target.
    const rotated = Math.abs(spineB.quaternion.x) + Math.abs(spineB.quaternion.y) + Math.abs(spineB.quaternion.z);
    expect(rotated).toBeGreaterThan(1e-6);

    engine.dispose();
  });
});
