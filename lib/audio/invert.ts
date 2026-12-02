import { layerDuration, patchContentDuration } from "./synth";
import type { Frequency, Layer, Patch, Source } from "./patch";
import { layersOf } from "./patch";

// The other side of a directional pair (open->close, on->off). For the in-app reverse
// preview it keeps the established musical twin: flip each layer's pitch sweep and
// transpose static tones down a minor third. For EXPORT the WAV pair is a true sample
// reversal of the same rendered performance (see export/index.ts), which is the exact
// realization of the timeline mirror this module computes.

const STATIC_TRANSPOSE_RATIO = Math.pow(2, -3 / 12);

function flip(freq: Frequency): Frequency {
  if (typeof freq === "number") return freq * STATIC_TRANSPOSE_RATIO;
  return { start: freq.end, end: freq.start };
}

// A recipe is reversible only when it is a non-empty patch whose layers carry renderable
// sources and finite timing. Data imported from elsewhere (or a malformed edit) can arrive
// as an empty `{ layers: [] }`, a layer without a source, or NaN timing; reversing those would
// schedule nothing and the export door would encode a silent placeholder. Callers fall back
// to keeping the original recipe instead.
export function isReversiblePatch(patch: unknown): patch is Patch {
  if (!patch || typeof patch !== "object") return false;
  let layers: Layer[];
  try {
    layers = layersOf(patch as Patch);
  } catch {
    return false;
  }
  if (!Array.isArray(layers) || layers.length === 0) return false;
  let usable = 0;
  for (const layer of layers) {
    if (!layer || typeof layer !== "object") continue;
    const source = (layer as Layer).source as Source | undefined;
    if (!source || typeof source !== "object" || typeof source.type !== "string") continue;
    const start = (layer as Layer).delay ?? 0;
    const span = layerDuration(layer as Layer);
    if (Number.isFinite(start) && Number.isFinite(span) && start + span >= 0) usable++;
  }
  return usable > 0;
}

// Mirror the recipe timeline around its total scheduled duration. A layer that occupies
// [delay, delay + span] in the forward recipe maps to [total - delay - span, total - delay]
// in the reverse one, so the layer that ENDED last in the forward schedule starts first in
// the reverse: the forward "last sound" is the reverse's first. Every layer is cloned first,
// so the input Patch (and every nested field) is never mutated.
export function invertPatch(patch: Patch): Patch {
  if (!isReversiblePatch(patch)) return patch;

  const originalLayers = layersOf(patch);
  const total = patchContentDuration(patch);
  if (!Number.isFinite(total) || total <= 0) return patch;

  const layers: Layer[] = originalLayers.map((l) => structuredClone(l));
  for (const layer of layers) {
    const start = layer.delay ?? 0;
    const span = layerDuration(layer);
    if (Number.isFinite(start) && Number.isFinite(span)) {
      const mirrored = total - start - span;
      // Non-positive mirror means this layer's mirrored onset is at the timeline origin;
      // omit the field so a zero delay serializes exactly like an un delayed layer.
      layer.delay = mirrored > 1e-6 ? mirrored : undefined;
    }
    if (layer.source.type !== "noise") {
      layer.source.frequency = flip(layer.source.frequency);
    }
  }
  return originalLayers.length === 1 ? layers[0] : { layers };
}
