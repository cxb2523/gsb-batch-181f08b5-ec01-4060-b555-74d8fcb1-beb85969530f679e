import { preparePaletteColor } from '../../packages/core/src/color.js';
import miniStarter12 from '../../examples/palettes/mini-starter-12.json' with { type: 'json' };
import monochrome8Json from '../../examples/palettes/monochrome-8.json' with { type: 'json' };
import { MARD_PALETTE_SOURCE, MARD_SERIES, PALETTE } from './mard221.js';

/**
 * Versioned palette-provider registry.
 *
 * The UI and conversion engine consume this contract instead of treating a
 * manufacturer name as an application-wide identity. Future providers must
 * bring their own documented, licensed color data; this registry must never
 * imply a brand relationship or invent cross-brand code mappings.
 */
export const DEFAULT_PALETTE_PROVIDER_ID = 'mard-compatible-base-221';

const mardCompatibleBase221 = Object.freeze({
  id: DEFAULT_PALETTE_PROVIDER_ID,
  labelKey: 'palette.provider',
  colors: PALETTE,
  source: MARD_PALETTE_SOURCE,
  series: Object.freeze(Object.keys(MARD_SERIES)),
  anchors: Object.freeze({ transparent: 'H1', white: 'H2', black: 'H7' }),
  autoMatchable: (color) => !color.isTransparent,
});

// Project-owned CC0 example catalogs live in `examples/palettes`. Registering
// them as built-in providers makes palette switching a real user flow without
// claiming any new manufacturer data. Colors are prepared once (rgb/OKLab/
// CIELAB) so switching never re-computes color space per cell.
function defineProvider({ id, name, labelKey, source, colors, anchors = {}, series }) {
  const prepared = Object.freeze(colors.map((entry, index) => Object.freeze(preparePaletteColor({
    code: entry.code,
    name: entry.name || entry.code,
    hex: entry.hex.toUpperCase(),
    displayHex: entry.displayHex || entry.hex.toUpperCase(),
    index,
    series: entry.series || entry.code[0] || 'A',
    isTransparent: Boolean(entry.isTransparent),
  }))));
  return Object.freeze({
    id,
    name,
    labelKey,
    colors: prepared,
    source,
    series: Object.freeze(series || [...new Set(prepared.map((color) => color.series))]),
    anchors: Object.freeze({
      transparent: anchors.transparent || prepared.find((color) => color.isTransparent)?.code || null,
      white: anchors.white || prepared.find((color) => color.hex === '#FFFFFF')?.code || null,
      black: anchors.black || prepared.find((color) => color.hex === '#000000')?.code || null,
    }),
    autoMatchable: (color) => !color.isTransparent,
  });
}

const starter12 = defineProvider({
  id: miniStarter12.id,
  name: miniStarter12.name,
  labelKey: 'palette.provider.starter12',
  source: 'Bead Grid Studio CC0 example palette (examples/palettes/mini-starter-12.json)',
  anchors: miniStarter12.anchors,
  colors: miniStarter12.colors,
});

const monochrome8 = defineProvider({
  id: monochrome8Json.id,
  name: monochrome8Json.name,
  labelKey: 'palette.provider.monochrome8',
  source: 'Bead Grid Studio CC0 example palette (examples/palettes/monochrome-8.json)',
  anchors: monochrome8Json.anchors,
  colors: monochrome8Json.colors,
});

export const PALETTE_PROVIDERS = Object.freeze({
  [mardCompatibleBase221.id]: mardCompatibleBase221,
  [starter12.id]: starter12,
  [monochrome8.id]: monochrome8,
});

/** Stable, user-facing provider order for the palette switcher. */
export const PALETTE_PROVIDER_ORDER = Object.freeze([
  mardCompatibleBase221.id,
  starter12.id,
  monochrome8.id,
]);

export function getPaletteProvider(id = DEFAULT_PALETTE_PROVIDER_ID) {
  return PALETTE_PROVIDERS[id] || mardCompatibleBase221;
}

export function paletteProviderLabel(provider) {
  if (provider?.labelKey) return provider.labelKey;
  return provider?.name || provider?.id || DEFAULT_PALETTE_PROVIDER_ID;
}
