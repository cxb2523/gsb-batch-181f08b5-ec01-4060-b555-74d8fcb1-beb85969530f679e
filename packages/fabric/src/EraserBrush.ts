import { erase, type Region } from '@erase2d/core';
import * as fabric from 'fabric';
import { FabricObject, Group, Path } from 'fabric';
import { ClippingGroup } from './ClippingGroup.js';
import { draw } from './ErasingEffect.js';

export type EventDetailMap = {
  start: fabric.TEvent<fabric.TPointerEvent>;
  move: fabric.TEvent<fabric.TPointerEvent>;
  end: {
    path: fabric.Path;
    targets: fabric.FabricObject[];
    /**
     * identifies the gesture that produced this event.
     * Pass it to {@link EraserBrush.isBatchStale} before acting on
     * asynchronous results (e.g. transparency detection).
     */
    batch: ErasingBatch;
  };
  redraw: { type: 'start' | 'render' };
  cancel: never;
};

export type ErasingEventType = keyof EventDetailMap;

export type ErasingEvent<T extends ErasingEventType> = CustomEvent<
  EventDetailMap[T]
>;

/**
 * Identifies a single erasing gesture (one pointer down → up cycle).
 *
 * Every {@link EraserBrush.commit} is stamped with the batch of the gesture it belongs to.
 * Asynchronous work spawned by a commit (e.g. transparency detection for
 * "remove fully erased objects") must check {@link EraserBrush.isBatchStale}
 * before acting on its results: a newer gesture or {@link EraserBrush.dispose}
 * invalidates the batch, so stale results have to be discarded.
 */
export type ErasingBatch = {
  /** monotonically increasing, unique per brush instance */
  readonly id: number;
};

function walk(objects: FabricObject[], path: Path): FabricObject[] {
  return objects.flatMap((object) => {
    if (!object.erasable || !object.intersectsWithObject(path)) {
      return [];
    } else if (object instanceof Group && object.erasable === 'deep') {
      return walk(object.getObjects(), path);
    } else {
      return [object];
    }
  });
}

const assertClippingGroup = (object: fabric.FabricObject) => {
  const curr = object.clipPath;

  if (curr instanceof ClippingGroup) {
    return curr;
  }

  const strokeWidth = object.strokeWidth;
  const strokeWidthFactor = new fabric.Point(strokeWidth, strokeWidth);
  const strokeVector = object.strokeUniform
    ? strokeWidthFactor.divide(object.getObjectScaling())
    : strokeWidthFactor;

  const next = new ClippingGroup([], {
    width: object.width + strokeVector.x,
    height: object.height + strokeVector.y,
  });

  if (curr) {
    const { x, y } = curr.translateToOriginPoint(
      new fabric.Point(),
      curr.originX,
      curr.originY
    );
    curr.originX = curr.originY = 'center';
    fabric.util.sendObjectToPlane(
      curr,
      undefined,
      fabric.util.createTranslateMatrix(x, y)
    );
    next.add(curr as FabricObject);
  }

  return (object.clipPath = next);
};

export function commitErasing(
  object: fabric.FabricObject,
  sourceInObjectPlane: fabric.Path
) {
  const clipPath = assertClippingGroup(object);
  clipPath.add(sourceInObjectPlane);
  clipPath.set('dirty', true);
  object.set('dirty', true);
}

export async function eraseObject(
  object: fabric.FabricObject,
  source: fabric.Path
) {
  const clone = await source.clone();
  fabric.util.sendObjectToPlane(clone, undefined, object.calcTransformMatrix());
  commitErasing(object, clone);
  return clone;
}

export async function eraseCanvasDrawable(
  object: fabric.FabricObject,
  vpt: fabric.TMat2D | undefined,
  source: fabric.Path
) {
  const clone = await source.clone();
  const d =
    vpt &&
    object.translateToOriginPoint(
      new fabric.Point(),
      object.originX,
      object.originY
    );
  fabric.util.sendObjectToPlane(
    clone,
    undefined,
    d
      ? fabric.util.multiplyTransformMatrixArray([
          [1, 0, 0, 1, d.x, d.y],
          // apply vpt from center of drawable
          vpt,
          [1, 0, 0, 1, -d.x, -d.y],
          object.calcTransformMatrix(),
        ])
      : object.calcTransformMatrix()
  );
  commitErasing(object, clone);
  return clone;
}

const setCanvasDimensions = (
  el: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  { width, height }: fabric.TSize,
  retinaScaling = 1
) => {
  el.width = width;
  el.height = height;
  if (retinaScaling > 1) {
    el.setAttribute('width', (width * retinaScaling).toString());
    el.setAttribute('height', (height * retinaScaling).toString());
    ctx.scale(retinaScaling, retinaScaling);
  }
};

/**
 * Supports **selective** erasing: only erasable objects are affected by the eraser brush.
 *
 * Supports **{@link inverted}** erasing: the brush can "undo" erasing.
 *
 * Supports **alpha** erasing: setting the alpha channel of the `color` property controls the eraser intensity.
 *
 * In order to support selective erasing, the brush clips the entire canvas and
 * masks all non-erasable objects over the erased path, see {@link draw}.
 *
 * If **{@link inverted}** draws all objects, erasable objects without their eraser, over the erased path.
 * This achieves the desired effect of seeming to erase or undo erasing on erasable objects only.
 *
 * After erasing is done the `end` event {@link ErasingEndEvent} is fired, after which erasing will be committed to the tree.
 * @example
 * canvas = new Canvas();
 * const eraser = new EraserBrush(canvas);
 * canvas.freeDrawingBrush = eraser;
 * canvas.isDrawingMode = true;
 * eraser.on('start', (e) => {
 *    console.log('started erasing');
 *    // prevent erasing
 *    e.preventDefault();
 * });
 * eraser.on('end', (e) => {
 *    const { targets: erasedTargets, path } = e.detail;
 *    e.preventDefault(); // prevent erasing being committed to the tree
 *    eraser.commit({ targets: erasedTargets, path }); // commit manually since default was prevented
 * });
 *
 * In case of performance issues trace {@link drawEffect} calls and consider preventing it from executing
 * @example
 * const eraser = new EraserBrush(canvas);
 * eraser.on('redraw', (e) => {
 *    // prevent effect redraw on pointer down (e.g. useful if canvas didn't change)
 *    e.detail.type === 'start' && e.preventDefault());
 *    // prevent effect redraw after canvas has rendered (effect will become stale)
 *    e.detail.type === 'render' && e.preventDefault());
 * });
 */
export class EraserBrush extends fabric.PencilBrush {
  /**
   * When set to `true` the brush will create a visual effect of undoing erasing
   */
  inverted = false;

  /**
   * context of the offscreen effect canvas.
   * Released (set to `undefined`) by {@link dispose}; all render paths guard
   * against it so a disposed brush never throws.
   */
  effectContext: CanvasRenderingContext2D | undefined;

  private eventEmitter: EventTarget;
  /**
   * user listeners registered through {@link on}, tracked so {@link dispose}
   * can remove them all (EventTarget exposes no enumeration API)
   */
  private listeners = new Map<
    ErasingEventType,
    Set<{ cb: EventListener; options?: boolean | AddEventListenerOptions }>
  >();
  private active = false;
  private _disposer?: VoidFunction;
  /**
   * `true` once {@link dispose} ran.
   * A disposed brush no longer reacts to pointer events or `after:render`
   * and its effect canvas is released.
   */
  private disposed = false;
  /**
   * the batch of the ongoing gesture, if any
   */
  private activeBatch?: ErasingBatch;
  /**
   * the last batch handed out, used to mint unique batch ids
   */
  private lastBatchId = 0;
  /**
   * number of points drawn by the last render, see {@link _getDirtyRegion}
   */
  private _renderedPoints = 0;

  constructor(canvas: fabric.Canvas) {
    super(canvas);
    const el = document.createElement('canvas');
    const ctx = el.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to get context');
    }
    setCanvasDimensions(el, ctx, canvas, this.canvas.getRetinaScaling());
    this.effectContext = ctx;
    this.eventEmitter = new EventTarget();
  }

  /**
   * @returns disposer make sure to call it to avoid memory leaks
   */
  on<T extends ErasingEventType>(
    type: T,
    cb: (evt: ErasingEvent<T>) => any,
    options?: boolean | AddEventListenerOptions
  ) {
    const listener = cb as EventListener;
    this.eventEmitter.addEventListener(type, listener, options);
    const entry = { cb: listener, options };
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(entry);
    return () => {
      this.eventEmitter.removeEventListener(type, listener, options);
      this.listeners.get(type)?.delete(entry);
    };
  }

  drawEffect() {
    if (this.disposed || !this.effectContext) {
      return;
    }
    draw(
      this.effectContext,
      {
        opacity: new fabric.Color(this.color).getAlpha(),
        inverted: this.inverted,
      },
      { canvas: this.canvas }
    );
  }

  /**
   * @override
   */
  _setBrushStyles(ctx: CanvasRenderingContext2D = this.canvas.contextTop) {
    super._setBrushStyles(ctx);
    ctx.strokeStyle = 'black';
  }

  /**
   * @override strictly speaking the eraser needs a full render only if it has opacity set.
   * However since {@link PencilBrush} is designed for subclassing that is what we have to work with.
   */
  needsFullRender(): boolean {
    return true;
  }

  /**
   * @override erase
   *
   * Composites the entire canvas.
   * Pointer moves render through {@link _renderMove} instead.
   */
  _render(ctx: CanvasRenderingContext2D = this.canvas.getTopContext()): void {
    if (this.disposed || !this.effectContext) {
      return;
    }
    super._render(ctx);
    erase(this.canvas.getContext(), ctx, this.effectContext);
    this._renderedPoints = this['_points'].length;
  }

  /**
   * The pixel bounds of the part of the path that changed since the last render.
   * The path is smoothed through the midpoints of its points,
   * so adding a point changes the curve from the 2 points before the last rendered one.
   * @returns `undefined` when the entire canvas has to be composited:
   * a straight line moves its end point instead of adding one, and a shadow is drawn outside of the stroke.
   */
  private _getDirtyRegion(): Region | undefined {
    if (this['_hasStraightLine'] || this.shadow) {
      return;
    }
    const points: fabric.Point[] = this['_points'];
    const from = Math.max(0, this._renderedPoints - 3);
    if (from === 0 || points.length - from < 2) {
      return;
    }
    const { canvas } = this;
    const el = canvas.getTopContext().canvas;
    const scale = canvas.getRetinaScaling();
    const t = fabric.util.multiplyTransformMatrices(
      [scale, 0, 0, scale, 0, 0],
      canvas.viewportTransform
    );
    // how far the stroke extends from its points: square caps reach the corners, miter joins up to the miter limit
    const extent = Math.max(
      this.strokeLineCap === 'square' ? Math.SQRT2 : 1,
      this.strokeLineJoin === 'miter' ? this.strokeMiterLimit : 1
    );
    // in pixels, with a margin for antialiasing
    const pad =
      (this.width / 2) *
        extent *
        Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3])) +
      2;
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (let i = from; i < points.length; i++) {
      const { x, y } = fabric.util.transformPoint(points[i], t);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    const x = Math.max(0, Math.floor(minX - pad));
    const y = Math.max(0, Math.floor(minY - pad));
    const width = Math.min(el.width, Math.ceil(maxX + pad)) - x;
    const height = Math.min(el.height, Math.ceil(maxY + pad)) - y;
    if (width <= 0 || height <= 0) {
      return;
    }
    return { x, y, width, height };
  }

  /**
   * Renders only {@link region}: the rest of the top context already holds the effect of the previous render
   * and the rest of the main context is already erased by it.
   */
  private _renderRegion(region: Region) {
    if (this.disposed || !this.effectContext) {
      return;
    }
    const ctx = this.canvas.getTopContext();
    ctx.save();
    const transform = ctx.getTransform();
    ctx.resetTransform();
    ctx.beginPath();
    ctx.rect(region.x, region.y, region.width, region.height);
    ctx.clip();
    ctx.clearRect(region.x, region.y, region.width, region.height);
    ctx.setTransform(transform);
    // the full path is stroked but only the region is rasterized
    fabric.PencilBrush.prototype._render.call(this, ctx);
    ctx.restore();
    erase(this.canvas.getContext(), ctx, this.effectContext, region);
    this._renderedPoints = this['_points'].length;
  }

  /**
   * Renders the point added by a pointer move:
   * only the part of the path that changed if possible, see {@link _getDirtyRegion}, the entire canvas otherwise.
   */
  private _renderMove() {
    const region = this._getDirtyRegion();
    if (region) {
      this._renderRegion(region);
      return;
    }
    this.canvas.clearContext(this.canvas.contextTop);
    this._render();
  }

  /**
   * @override {@link drawEffect}
   */
  onMouseDown(
    pointer: fabric.Point,
    context: fabric.TEvent<fabric.TPointerEvent>
  ): void {
    // a disposed brush must not react to pointer events nor register listeners
    if (this.disposed) {
      return;
    }
    if (
      !this.eventEmitter.dispatchEvent(
        new CustomEvent('start', { detail: context, cancelable: true })
      )
    ) {
      return;
    }

    this.active = true;
    // every gesture gets its own batch so async results can be expired
    this.activeBatch = { id: ++this.lastBatchId };

    this.eventEmitter.dispatchEvent(
      new CustomEvent('redraw', {
        detail: { type: 'start' },
        cancelable: true,
      })
    ) && this.drawEffect();

    // consider a different approach
    this._disposer = this.canvas.on('after:render', ({ ctx }) => {
      // stop compositing once the gesture ended, the tool switched
      // (listener disposed) or the brush was released
      if (
        this.disposed ||
        !this.active ||
        ctx !== this.canvas.getContext()
      ) {
        return;
      }
      this.eventEmitter.dispatchEvent(
        new CustomEvent('redraw', {
          detail: { type: 'render' },
          cancelable: true,
        })
      ) && this.drawEffect();
      this._render();
    });

    super.onMouseDown(pointer, context);
  }

  /**
   * @override run if active.
   * Same as {@link fabric.PencilBrush#onMouseMove} except that it does not clear the entire top context,
   * since {@link _renderMove} may redraw only the part of it that changed.
   */
  onMouseMove(
    pointer: fabric.Point,
    context: fabric.TEvent<fabric.TPointerEvent>
  ): void {
    if (
      this.disposed ||
      !this.active ||
      !this.eventEmitter.dispatchEvent(
        new CustomEvent('move', { detail: context, cancelable: true })
      )
    ) {
      return;
    }
    const { e } = context;
    if (!this.canvas._isMainEvent(e)) {
      return;
    }
    this.drawStraightLine = !!this.straightLineKey && e[this.straightLineKey];
    if (this.limitedToCanvasSize === true && this._isOutSideCanvas(pointer)) {
      return;
    }
    if (this._addPoint(pointer) && this['_points'].length > 1) {
      this._renderMove();
    }
  }

  /**
   * @override run if active, dispose of {@link drawEffect} listener
   */
  onMouseUp(context: fabric.TEvent<fabric.TPointerEvent>): boolean {
    if (this.disposed) {
      return false;
    }
    this.active && super.onMouseUp(context);
    this.active = false;
    // keep `activeBatch` around: the gesture's commit (and any asynchronous
    // work it spawned) still identifies through it. It is replaced on the
    // next pointer down and invalidated by {@link dispose}.
    this._disposer?.();
    delete this._disposer;
    return false;
  }

  /**
   * @override {@link fabric.PencilBrush} logic
   */
  convertPointsToSVGPath(points: fabric.Point[]): fabric.util.TSimplePathData {
    return super.convertPointsToSVGPath(
      this.decimate ? this.decimatePoints(points, this.decimate) : points
    );
  }

  /**
   * @override
   */
  createPath(pathData: fabric.util.TSimplePathData) {
    const path = super.createPath(pathData);
    path.set(
      this.inverted
        ? {
            globalCompositeOperation: 'source-over',
            stroke: 'white',
          }
        : {
            globalCompositeOperation: 'destination-out',
            stroke: 'black',
            opacity: new fabric.Color(this.color).getAlpha(),
          }
    );
    return path;
  }

  /**
   * The batch of the gesture currently in progress, if any.
   * The same instance is exposed on the {@link EventDetailMap.end} event.
   */
  getCurrentBatch(): ErasingBatch | undefined {
    return this.activeBatch;
  }

  /**
   * @returns `true` when `batch` no longer represents the latest state:
   * a newer gesture started, the brush was disposed, or the batch is unknown.
   *
   * Asynchronous work spawned by a commit (e.g. transparency detection) must
   * discard its results when this returns `true`, otherwise an old round could
   * remove an object that a newer round already redrew.
   */
  isBatchStale(batch: ErasingBatch): boolean {
    return this.disposed || batch.id !== this.lastBatchId;
  }

  /**
   * Whether the brush was released via {@link dispose}.
   */
  isDisposed(): boolean {
    return this.disposed;
  }

  async commit(
    {
      path,
      targets,
    }: Pick<EventDetailMap['end'], 'path' | 'targets'>,
    batch: ErasingBatch = this.activeBatch ?? { id: ++this.lastBatchId }
  ): Promise<Map<fabric.FabricObject, fabric.Path>> {
    const { canvas } = this;
    // a target may have been removed (e.g. by an earlier async round) before
    // this commit runs; never append clip paths to detached objects.
    // a disposed brush must not mutate the tree at all.
    const isAttached = (object: fabric.FabricObject) =>
      object === canvas.backgroundImage ||
      object === canvas.overlayImage ||
      !!object.group ||
      canvas.getObjects().includes(object);
    const liveTargets =
      this.disposed || this.isBatchStale(batch)
        ? []
        : targets.filter(isAttached);
    return new Map(
      await Promise.all([
        ...liveTargets.map(async (object) => {
          return [object, await eraseObject(object, path)] as const;
        }),
        ...(
          [
            [
              this.canvas.backgroundImage,
              !this.canvas.backgroundVpt
                ? this.canvas.viewportTransform
                : undefined,
            ],
            [
              this.canvas.overlayImage,
              !this.canvas.overlayVpt
                ? this.canvas.viewportTransform
                : undefined,
            ],
          ] as const
        )
          .filter(
            ([object]) =>
              !!object?.erasable &&
              !this.disposed &&
              !this.isBatchStale(batch) &&
              isAttached(object)
          )
          .map(async ([object, vptFlag]) => {
            return [
              object,
              await eraseCanvasDrawable(object as FabricObject, vptFlag, path),
            ] as [fabric.FabricObject, fabric.Path];
          }),
      ])
    );
  }

  /**
   * @override handle events
   */
  _finalizeAndAddPath(): void {
    if (this.disposed) {
      return;
    }
    const points = this['_points'];

    if (points.length < 2) {
      this.eventEmitter.dispatchEvent(
        new CustomEvent('cancel', {
          cancelable: false,
        })
      );
      return;
    }

    const path = this.createPath(this.convertPointsToSVGPath(points));
    const targets = walk(this.canvas.getObjects(), path);
    // the gesture's batch, minted on pointer down; always defined here
    const batch = this.activeBatch ?? { id: ++this.lastBatchId };

    this.eventEmitter.dispatchEvent(
      new CustomEvent('end', {
        detail: {
          path,
          targets,
          batch,
        },
        cancelable: true,
      })
    ) && this.commit({ path, targets }, batch);

    this.canvas.clearContext(this.canvas.contextTop);
    this.canvas.requestRenderAll();

    this._resetShadow();
  }

  /**
   * Explicit release of the brush.
   *
   * Call it when the brush is replaced (tool switch) or when the owning
   * component unmounts. After disposal:
   * - pointer events are ignored and no `after:render` listener remains
   * - the effect canvas is reset to a zero size and dereferenced
   * - every batch minted so far becomes stale, so pending asynchronous
   *   results (e.g. transparency detection) are discarded
   *
   * Safe to call repeatedly.
   */
  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.active = false;
    this.activeBatch = undefined;
    // invalidate every batch handed out so far
    this.lastBatchId = -1;
    // remove the after:render listener of an interrupted gesture
    this._disposer?.();
    delete this._disposer;
    // drop all user listeners so nothing can react to a dead brush
    this.listeners.forEach((set, type) => {
      set.forEach(({ cb, options }) =>
        this.eventEmitter.removeEventListener(type, cb, options)
      );
      set.clear();
    });
    this.listeners.clear();
    // prompt GC and release the effect canvas reference
    const el = this.effectContext?.canvas;
    if (el) {
      el.width = 0;
      el.height = 0;
    }
    this.effectContext = undefined as unknown as CanvasRenderingContext2D;
  }
}
