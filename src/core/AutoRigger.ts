import * as THREE from 'three';
import { MeshAnalyzer } from '../topology/MeshAnalyzer';
import { ProceduralIK } from '../ik/ProceduralIK';
import { RiggingOptions, IKTarget, SkeletonRig } from '../types';

interface PendingRequest {
  type: string;
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
}

/**
 * Per-rig() session context. Every call to rig()/autoRig() allocates its own
 * position/indices/weights buffers and result slots, so concurrent or
 * sequential bindings never share bones, weights, or IK state. A session only
 * becomes the "active" skeleton after it has fully succeeded.
 */
interface RigSession {
  id: number;
  mesh: THREE.Mesh;
  vertexCount: number;
  mode: 'SAB' | 'TRANSFERABLE';
  posBuffer: ArrayBufferLike;
  indicesBuffer: ArrayBufferLike;
  weightsBuffer: ArrayBufferLike;
}

export class AutoRigger {
  private analyzer: MeshAnalyzer;
  private ikSolver: ProceduralIK;
  private worker: Worker | null = null;
  private isInitialized = false;
  private isDisposed = false;
  private initPromise: Promise<void> | null = null;
  private msgIdCounter = 0;
  private sessionCounter = 0;
  private pendingRequests = new Map<number, PendingRequest>();
  private activeSkeleton?: THREE.Skeleton;
  private activeSessionId = 0;

  constructor(private options: RiggingOptions = {}) {
    this.analyzer = new MeshAnalyzer();
    this.ikSolver = new ProceduralIK(options.ikIterations ?? 15);
  }

  /**
   * Boots the Worker and loads the ML model. Safe to call multiple times —
   * repeated or concurrent calls share a single Worker and a single bootstrap
   * sequence. A failed init cleans up the half-started Worker and may be
   * retried; a disposed engine can never be re-initialized.
   */
  async init(): Promise<void> {
    if (this.isDisposed) {
      throw new Error('[AutoRig] Engine has been disposed and cannot be re-initialized. Create a new AutoRigger instance.');
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.bootstrap().catch((err) => {
      // A failed init must not leak a half-configured Worker or pending requests.
      this.teardownWorker(new Error(`[AutoRig] Initialization failed: ${err?.message ?? err}`));
      this.initPromise = null; // allow retry
      throw err;
    });

    return this.initPromise;
  }

  private async bootstrap(): Promise<void> {
    // Fallback URL resolving for both Vite and plain build output
    const workerUrl = new URL(
      // @ts-ignore
      import.meta.env ? '../worker/rigWorker.ts' : './worker/rigWorker.js',
      import.meta.url
    );
    const worker = new Worker(workerUrl, { type: 'module' });
    this.worker = worker;

    worker.onmessage = (e) => this.handleWorkerMessage(e);
    worker.onerror = (e: ErrorEvent) => {
      // A Worker-level fault fails every in-flight request so nothing stays pending.
      this.failAllPending(new Error(`[AutoRig] Worker error: ${e?.message ?? 'unknown error'}`));
    };

    console.log('[AutoRig] Initializing ML Engine in Worker...');

    await this.postWorkerMessage('INIT', {
      modelPath: this.options.modelPath || '/models/joint_estimator_v1.onnx'
    });

    this.isInitialized = true;
    console.log('[AutoRig] Ready.');
  }

  /**
   * Terminates the Worker, rejects every in-flight request, and puts the
   * engine into a terminal state: any later rig()/autoRig()/init() call
   * fails with an explicit error. Idempotent.
   */
  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.teardownWorker(new Error('[AutoRig] Engine has been disposed.'));
    this.initPromise = null;
    this.activeSkeleton = undefined;
    this.activeSessionId = 0;
    this.ikSolver.clearTargets();
    console.log('[AutoRig] Disposed.');
  }

  private teardownWorker(reason: Error): void {
    this.failAllPending(reason);
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    this.isInitialized = false;
  }

  private failAllPending(reason: Error): void {
    for (const req of this.pendingRequests.values()) {
      req.reject(reason);
    }
    this.pendingRequests.clear();
  }

  private handleWorkerMessage(e: MessageEvent) {
    const { type, payload, msgId } = e.data;
    const req = this.pendingRequests.get(msgId);

    if (!req) {
      // Stale or unknown message — it must not cross-talk into another session.
      if (type === 'ERROR') console.error('[AutoRig] Worker error:', payload);
      return;
    }

    this.pendingRequests.delete(msgId);
    if (type === 'ERROR') {
      req.reject(new Error(payload));
    } else {
      req.resolve(payload);
    }
  }

  private postWorkerMessage(type: string, payload: any, transfers: Transferable[] = []): Promise<any> {
    return new Promise((resolve, reject) => {
      const worker = this.worker;
      if (this.isDisposed) {
        reject(new Error('[AutoRig] Engine has been disposed.'));
        return;
      }
      if (!worker) {
        reject(new Error('[AutoRig] Engine not initialized. Call init() first.'));
        return;
      }

      const msgId = ++this.msgIdCounter;
      this.pendingRequests.set(msgId, { type, resolve, reject });

      try {
        worker.postMessage({ type, payload, msgId }, transfers);
      } catch (err: any) {
        // A synchronous postMessage failure must not leave a dangling pending entry.
        this.pendingRequests.delete(msgId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /**
   * Creates an isolated session for a single binding: private buffers that no
   * other in-flight or future rig() call can read or overwrite.
   */
  private createSession(mesh: THREE.Mesh): RigSession {
    const geometry = mesh.geometry;
    const positions = geometry.attributes.position.array as Float32Array;
    const vertexCount = positions.length / 3;

    const isSABSupported = typeof SharedArrayBuffer !== 'undefined' &&
      (typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated : false);

    const id = ++this.sessionCounter;

    if (isSABSupported) {
      // Tier 1: SharedArrayBuffer Zero-Copy
      const posBuffer = new SharedArrayBuffer(positions.length * Float32Array.BYTES_PER_ELEMENT);
      new Float32Array(posBuffer).set(positions);

      return {
        id,
        mesh,
        vertexCount,
        mode: 'SAB',
        posBuffer,
        indicesBuffer: new SharedArrayBuffer(vertexCount * 4 * Uint16Array.BYTES_PER_ELEMENT),
        weightsBuffer: new SharedArrayBuffer(vertexCount * 4 * Float32Array.BYTES_PER_ELEMENT)
      };
    }

    // Tier 2: Universal Transferable ArrayBuffer Zero-Copy (No CORS/Spectre headers required)
    return {
      id,
      mesh,
      vertexCount,
      mode: 'TRANSFERABLE',
      posBuffer: new Float32Array(positions).buffer,
      indicesBuffer: new ArrayBuffer(vertexCount * 4 * Uint16Array.BYTES_PER_ELEMENT),
      weightsBuffer: new ArrayBuffer(vertexCount * 4 * Float32Array.BYTES_PER_ELEMENT)
    };
  }

  /**
   * Validates a finished session against its own mesh and commits it as the
   * active skeleton. Buffers that do not match the session's vertex count are
   * rejected instead of being bound, so a previous binding can never leak
   * bones or weights into a later result.
   */
  private commitSession(
    session: RigSession,
    payload: any,
    skinIndices: Uint16Array,
    skinWeights: Float32Array
  ): THREE.SkinnedMesh {
    const rig = payload?.rig as SkeletonRig | undefined;
    if (!rig || !rig.joints || !rig.hierarchy) {
      throw new Error(`[AutoRig] Worker returned an invalid skeleton for session ${session.id}.`);
    }

    const expected = session.vertexCount * 4;
    if (skinIndices.length !== expected || skinWeights.length !== expected) {
      throw new Error(
        `[AutoRig] Skinning buffer mismatch for session ${session.id}: ` +
        `expected ${expected} entries for ${session.vertexCount} vertices, ` +
        `got skinIndex=${skinIndices.length}, skinWeight=${skinWeights.length}.`
      );
    }

    const skinnedMesh = this.analyzer.bindSkeletonWithWeights(session.mesh, rig, skinIndices, skinWeights);

    // Only a fully successful session becomes the active skeleton / IK target.
    this.activeSkeleton = skinnedMesh.skeleton;
    this.activeSessionId = session.id;

    return skinnedMesh;
  }

  /**
   * Dual-Pipe Autonomous Auto-Rigging:
   * 1. If crossOriginIsolated & SharedArrayBuffer are available: zero-copy shared memory.
   * 2. Otherwise: zero-copy Transferable ArrayBuffers (works anywhere without COOP/COEP headers).
   *
   * Each call runs in its own session; concurrent calls each resolve with a
   * SkinnedMesh whose skinIndex/skinWeight match their own mesh's vertex count.
   */
  async rig(mesh: THREE.Mesh): Promise<THREE.SkinnedMesh> {
    if (this.isDisposed) {
      throw new Error('[AutoRig] Engine has been disposed. rig() is no longer available.');
    }
    if (!this.isInitialized || !this.worker) {
      throw new Error('[AutoRig] Engine not initialized. Call init() before rig().');
    }

    const session = this.createSession(mesh);
    console.log(`[AutoRig] Analyzing topology & detecting joints in Worker (session ${session.id}, ${session.mode} mode)...`);

    if (session.mode === 'SAB') {
      const payload = await this.postWorkerMessage('RIG', {
        mode: 'SAB',
        posBuffer: session.posBuffer,
        indicesBuffer: session.indicesBuffer,
        weightsBuffer: session.weightsBuffer,
        falloff: this.options.skinningFalloff ?? 2.0
      });

      console.log('[AutoRig] Applying procedural skin weights (SAB mode)...');
      return this.commitSession(
        session,
        payload,
        new Uint16Array(session.indicesBuffer),
        new Float32Array(session.weightsBuffer)
      );
    }

    const payload = await this.postWorkerMessage('RIG', {
      mode: 'TRANSFERABLE',
      posBuffer: session.posBuffer,
      indicesBuffer: session.indicesBuffer,
      weightsBuffer: session.weightsBuffer,
      falloff: this.options.skinningFalloff ?? 2.0
    }, [session.posBuffer as ArrayBuffer, session.indicesBuffer as ArrayBuffer, session.weightsBuffer as ArrayBuffer]);

    return this.commitSession(
      session,
      payload,
      new Uint16Array(payload.indicesBuffer),
      new Float32Array(payload.weightsBuffer)
    );
  }

  /**
   * Alias for rig(mesh) for backward compatibility.
   */
  async autoRig(mesh: THREE.Mesh): Promise<THREE.SkinnedMesh> {
    return this.rig(mesh);
  }

  /**
   * Runs the IK solver against the currently active skeleton only — the one
   * produced by the most recent successful rig() session. Skeletons returned
   * by earlier sessions are never touched.
   */
  animate(): void {
    if (this.isDisposed) return;
    if (this.activeSkeleton) {
      this.ikSolver.solve(this.activeSkeleton);
    }
  }

  /**
   * Registers an IK target. Targets are applied by joint name to whichever
   * skeleton is active when animate() runs.
   */
  setIKTarget(target: IKTarget): void {
    this.ikSolver.addTarget(target);
  }
}

export { AutoRigger as RiggingEngine };
