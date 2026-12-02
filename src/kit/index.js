// K — the shared drawing kit handed to every scene.
//
//   K.brush            p5.brush namespace (counted)        K.seed(...key)   seed the next marks
//   K.flush()          composite queued brush marks now (call before native p5 drawing that must go on top)
//   K.bake(key,w,h,fn) offscreen framebuffer painted once (call from init only)
//   K.layer(key,w,h,fn) cached Canvas2D layer: fn(ctx2d, g) → frozen p5.Image
//   K.text(opts,x,y,scale,alpha)  draw a text sprite;  K.textSprite(opts)
//   K.paper.sheet(opts) procedural paper/silk/rock ground (p5.Graphics)
//   K.rig.pose / placed / drawPen      the pelican puppet
//   + all of math.js (rng, hash, noise2, fbm, smoothstep, lerp, keys, ribbon, ...)
//   + K.TL (timeline constants)
import * as M from './math.js';
import { brush, brushLib, flush, stats, resetStats, resetBrush } from './brush.js';
import { seed } from './seed.js';
import { textSprite, drawText } from './text.js';
import * as paper from './paper.js';
import * as frames from './frames.js';
import * as rigMod from '../rig/pelican.js';
import { drawPen } from '../rig/pen.js';
import { rigParts, BIRD_FILL_ROLES } from '../rig/parts.js';
import * as TL from '../beat/timeline.js';

// ------------------------------------------------------------------ bakes (LRU)
// A bake belongs to a scene prefix. Two things can release one:
//   • dropBakes(prefix) — the scene is being unloaded, so everything it owns goes;
//   • evict()          — the global byte budget is full and the oldest bake is freed.
// The second case can hit a scene that is still initialised: its render() keeps
// holding `this.wall` / `this.main` … which now point at a removed framebuffer.
// So every eviction records the owning prefix; the film's render path asks
// bakeEvicted(prefix) and rebuilds the scene instead of drawing freed layers.
// While a scene is initialised its prefixes are pinned, so eviction only touches
// pinned layers when the budget cannot otherwise be met.
const bakes = new Map();
const BUDGET = 1400 * 1024 * 1024;     // total GPU bytes we allow for baked layers
const SCENE_BUDGET = 64 * 1024 * 1024;  // per scene-prefix soft limit (warned)
let total = 0;
let budgetOverride = null;             // tooling: force a smaller budget to exercise eviction
const state = { inPass: false, scenePrefix: '' };
const pinned = new Map();              // prefix → pin count (initialised scenes)
const evicted = new Set();             // prefixes whose bakes the budget took away
const everBaked = new Set();           // prefixes that have baked at least one layer
const sceneKeys = new Map();           // prefix → the exact bake keys the scene owns

function evict() {
  const budget = budgetOverride ?? BUDGET;
  while (total > budget && bakes.size > 1) {
    // LRU: Map iteration is insertion order. Never rob the prefix we are baking
    // right now, and prefer unpinned (unloaded) scenes over initialised ones.
    let pick = null, fallback = null, fallbackPinned = null;
    for (const [k, v] of bakes) {
      if (v.prefix === state.scenePrefix) continue;
      if (fallback == null) fallback = k;
      if (pinned.has(v.prefix)) { if (fallbackPinned == null) fallbackPinned = k; }
      else { pick = k; break; }
    }
    // A scene whose later layers would be left orphaned in the cache is taken
    // whole: sweep the rest of its keys, so a partially-evicted scene is
    // unmistakably "missing" rather than "some layers present".
    const k = pick ?? fallbackPinned ?? fallback;
    if (k == null) break;
    const v = bakes.get(k);
    evicted.add(v.prefix);
    sweepPrefix(v.prefix, state.scenePrefix);
  }
}

/** Remove every cached bake of `prefix` (except the one being baked right now). */
function sweepPrefix(prefix, own) {
  for (const [k, v] of [...bakes]) {
    if (v.prefix !== prefix) continue;
    if (own && prefix === own) continue;
    bakes.delete(k); total -= v.bytes;
    try { v.fb.remove(); } catch {}
  }
}

/** Mark a prefix as initialised: its bakes are not the first candidates for eviction. */
function pinBakes(prefix) { if (prefix) pinned.set(prefix, (pinned.get(prefix) || 0) + 1); }
function unpinBakes(prefix) {
  const n = (pinned.get(prefix) || 0) - 1;
  if (n > 0) pinned.set(prefix, n); else pinned.delete(prefix);
}
/** True if the budget took at least one bake away from this scene since we last checked. */
function bakeEvicted(prefix) { return evicted.has(prefix); }
function ackBakeEvicted(prefix) { evicted.delete(prefix); }
/** True if this scene's bake set is incomplete: it baked before and some key it had is gone now. */
function bakesMissing(prefix) {
  const keys = sceneKeys.get(prefix);
  if (!keys || !keys.size) return false;
  for (const k of keys) if (!bakes.has(k)) return true;
  return false;
}

/** Tooling: shrink the global bake budget (bytes; null restores the default) and evict down to it. */
function setBakeBudget(bytes) {
  budgetOverride = bytes == null ? null : bytes;
  evict();
  return budgetOverride;
}
function bakeBudget() { return { limit: budgetOverride ?? BUDGET, used: total, defaultLimit: BUDGET }; }

/** True if the framebuffer is still registered with p5's renderer (remove() unregisters it). */
function isLiveFramebuffer(fb) {
  const r = window.p5?.instance?._renderer;
  if (!r?.framebuffers) return true;           // not WebGL2 / no registry: assume live
  return r.framebuffers.has(fb) && !!fb.color;
}

/**
 * Bake a static layer once into a framebuffer (w×h px). paint(K, w, h) draws
 * with brush or native p5 in a top-left origin, pixel-unit space. Call from init().
 */
function bake(key, w, h, paint) {
  if (!key.includes(':')) key = `${state.scenePrefix}:${key}`;   // scope to the calling scene
  const hit = bakes.get(key);
  if (hit) {
    // A returned framebuffer must be live. Frames are removed from p5's own
    // framebuffer set by remove(); if a removed one is still cached, a scene that
    // failed to drop its bakes on re-init would bake onto freed GPU memory.
    if (!isLiveFramebuffer(hit.fb)) {
      bakes.delete(key); total -= hit.bytes; evicted.add(hit.prefix);
    } else {
      bakes.delete(key); bakes.set(key, hit); return hit.fb;
    }
  }
  if (state.inPass) throw new Error(`K.bake('${key}') called during render(); bake in init() instead`);
  w = Math.round(w); h = Math.round(h);
  const fb = createFramebuffer({ width: w, height: h, density: 1, depth: false, antialias: false });
  fb.begin();
  clear();
  push();
  translate(-w / 2, -h / 2);
  brushLib.load(fb);
  resetBrush();
  paint(K, w, h);
  flush();
  pop();
  fb.end();
  brushLib.load();
  const bytes = w * h * 4;
  const prefix = key.split(':')[0];
  everBaked.add(prefix);
  let keys = sceneKeys.get(prefix);
  if (!keys) sceneKeys.set(prefix, keys = new Set());
  keys.add(key);
  bakes.set(key, { fb, bytes, prefix });
  total += bytes;
  let sum = 0;
  for (const [k, v] of bakes) if (k.split(':')[0] === prefix) sum += v.bytes;
  if (sum > SCENE_BUDGET) console.warn(`[kit] bakes for "${prefix}" use ${(sum / 1048576).toFixed(0)} MB (> 64 MB budget)`);
  evict();
  // This prefix was evicted and is being re-baked: whatever is now in the cache
  // for it is fresh again, so the stale-eviction mark can go.
  evicted.delete(prefix);
  return fb;
}

/** Drop all bakes whose key starts with prefix + ':' and forget any eviction mark (scene unload). */
function dropBakes(prefix) {
  for (const [k, v] of [...bakes]) {
    if (k.startsWith(prefix + ':')) { bakes.delete(k); total -= v.bytes; try { v.fb.remove(); } catch {} }
  }
  evicted.delete(prefix);
}

/** Remove every bake that belongs to this scene (any key it may have used) and clear its marks. */
function dropAllBakes(prefix) {
  dropBakes(prefix);
  for (const [k, v] of [...bakes]) if (v.prefix === prefix) { bakes.delete(k); total -= v.bytes; try { v.fb.remove(); } catch {} }
  evicted.delete(prefix);
}

/** True if the scene prefix currently has live bakes in the cache. */
function hasBakes(prefix) {
  for (const [k, v] of bakes) if (v.prefix === prefix) return true;
  return false;
}

const layers = new Map();
/**
 * Cached Canvas2D layer. paint(ctx, g) runs once; returns a frozen p5.Image
 * (has .canvas) so its texture uploads once — drawing a p5.Graphics with image()
 * re-uploads it on every call.
 */
function layer(key, w, h, paint) {
  if (!key.includes(':')) key = `${state.scenePrefix}:${key}`;
  if (layers.has(key)) return layers.get(key);
  const g = createGraphics(Math.round(w), Math.round(h));
  g.pixelDensity(1);
  paint(g.drawingContext, g);
  const img = g.get();
  g.remove();
  layers.set(key, img);
  return img;
}

export const K = {
  ...M,
  brush, flush, seed, stats, resetStats, resetBrush,
  bake, dropBakes, dropAllBakes, pinBakes, unpinBakes, bakeEvicted, ackBakeEvicted, hasBakes, bakesMissing,
  setBakeBudget, bakeBudget, layer,
  text: drawText, textSprite,
  paper, frames,
  rig: { ...rigMod, drawPen, parts: rigParts, BIRD_FILL_ROLES },
  TL,
  _state: state,
  bakeBytes: () => total,
};

export default K;
