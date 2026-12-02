/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Arena, getArenaDefinition } from '@hookblast/game-core';
import { Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { ArenaView } from './ArenaView';
import { calculateWorldAnchoredTileOffset, type ViewportSize } from './backdropMath';
import { KENNEY_TILE_SEAM_OVERLAP, LOGICAL_TILE_SIZE } from '../../assets/kenney/constants';
import { GENERATED_VISUALS } from '../maps/generated/visuals';
import type { ViewTransform } from '../viewMath';

const tileAssets = vi.hoisted(() => {
  const pending: Array<{
    resolve: (sheet: unknown) => void;
    reject: (error: Error) => void;
  }> = [];
  const load = vi.fn(
    () =>
      new Promise<unknown>((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
  );
  return { pending, load };
});

vi.mock('../../assets/kenney/tile-assets', () => ({
  loadKenneyTilesSheet: tileAssets.load,
  // Tag each generated texture with the sheet it came from so stale vs. fresh
  // tile layers can be told apart after their async load resolves.
  getKenneyTileTexture: (sheet: unknown, frame: string) =>
    new Texture({ label: `${(sheet as { tag?: string }).tag ?? 'sheet'}:${frame}` }),
}));

function childrenByLabel(view: ArenaView): Map<string, TilingSprite> {
  return new Map(view.deathOverlayLayer.children.map((child) => [child.label, child as TilingSprite]));
}

function worldLayer(view: ArenaView): Container {
  return (view as unknown as { worldLayer: Container }).worldLayer;
}

function tileSprites(view: ArenaView): Sprite[] {
  return worldLayer(view)
    .children.filter((child): child is Container => child instanceof Container)
    .flatMap((child) => child.children)
    .filter((child): child is Sprite => child instanceof Sprite);
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Kenney lava death floor', () => {
  afterEach(() => {
    tileAssets.load.mockClear();
    tileAssets.pending.length = 0;
    vi.restoreAllMocks();
  });

  it('reuses two shared atlas textures without old sci-fi markers', () => {
    const top = new Texture();
    const body = new Texture();
    const view = new ArenaView();
    view.init({ deathTextures: { top, body } });

    const sprites = childrenByLabel(view);
    expect(sprites.size).toBe(2);
    expect(sprites.get('death-lava-surface')?.texture).toBe(top);
    expect(sprites.get('death-lava-body')?.texture).toBe(body);
    expect(sprites.get('death-lava-surface')?.alpha).toBe(1);
    expect(sprites.get('death-lava-body')?.tint).toBe(0xffffff);
    expect(sprites.get('death-lava-body')?.alpha).toBe(1);
    expect(sprites.get('death-lava-surface')?.roundPixels).toBe(false);
    expect(sprites.get('death-lava-body')?.roundPixels).toBe(false);

    const source = readFileSync('src/game/render/ArenaView.ts', 'utf8');
    expect(source).not.toContain('deathDashes');
    expect(source).not.toContain('deathChevrons');
    expect(source).not.toContain('deathLine');
    expect(source).not.toContain('deathBackground');
    expect(source).not.toContain('roundPixels');
    expect(KENNEY_TILE_SEAM_OVERLAP).toBe(1);

    view.deathOverlayLayer.destroy({ children: true });
    view.destroy({ children: true });
    expect(top.destroyed).toBe(false);
    expect(body.destroyed).toBe(false);
    top.destroy();
    body.destroy();
  });

  it('places full-bright surface at exact fallDeathY and body below it', () => {
    const top = new Texture();
    const body = new Texture();
    const view = new ArenaView();
    const arena = new Arena(getArenaDefinition('skyline'));
    view.init({ deathTextures: { top, body } });
    view.sync(arena);
    view.updateCamera(
      { centerX: 625, centerY: 380, pivotX: 1344, pivotY: arena.fallDeathY, scale: 1, rotation: 0 },
      { x: 1250, y: 760 },
      0,
    );

    const sprites = childrenByLabel(view);
    const surface = sprites.get('death-lava-surface')!;
    const lavaBody = sprites.get('death-lava-body')!;
    expect(view.deathOverlayLayer.visible).toBe(true);
    expect(surface.y).toBe(arena.fallDeathY);
    expect(surface.height).toBe(64);
    expect(lavaBody.y).toBe(arena.fallDeathY + 64);
    expect(lavaBody.height).toBeGreaterThanOrEqual(256);
    expect(surface.tilePosition.x).toBe(calculateWorldAnchoredTileOffset(surface.x, 64));
    expect(lavaBody.tilePosition.x).toBe(surface.tilePosition.x);

    view.deathOverlayLayer.destroy({ children: true });
    view.destroy({ children: true });
    top.destroy();
    body.destroy();
  });
});

describe('ArenaView arena switching', () => {
  afterEach(() => {
    tileAssets.load.mockClear();
    tileAssets.pending.length = 0;
    vi.restoreAllMocks();
  });

  it('discards stale tile loads so only the last arena enters the world layer', async () => {
    const view = new ArenaView();
    const hookcrypt = new Arena(getArenaDefinition('hookcrypt'));
    const foundry = new Arena(getArenaDefinition('foundry'));

    // First arena starts an async Kenney sheet load.
    view.sync(hookcrypt);
    expect(tileAssets.load).toHaveBeenCalledTimes(1);
    expect(worldLayer(view).children).toHaveLength(0);

    // First switch: the procedural arena synchronously draws its own terrain.
    view.sync(foundry);
    expect(tileAssets.load).toHaveBeenCalledTimes(1);
    expect(worldLayer(view).children).toHaveLength(1);
    expect(worldLayer(view).children[0]).toBeInstanceOf(Graphics);

    // Second switch back to hookcrypt clears that terrain and starts a fresh load.
    view.sync(hookcrypt);
    expect(tileAssets.load).toHaveBeenCalledTimes(2);
    expect(tileAssets.pending).toHaveLength(2);
    expect(worldLayer(view).children).toHaveLength(0);
    expect(tileSprites(view)).toHaveLength(0);

    // The stale first request resolves after the map already changed twice.
    tileAssets.pending[0].resolve({ tag: 'first' });
    await flushMicrotasks();
    expect(tileSprites(view)).toHaveLength(0);
    expect(worldLayer(view).children).toHaveLength(0);

    // The current request resolves and its tiles win the world layer.
    const expectedTileCount = GENERATED_VISUALS.hookcrypt.tiles.length;
    tileAssets.pending[1].resolve({ tag: 'last' });
    await flushMicrotasks();

    const layer = worldLayer(view);
    expect(layer.children).toHaveLength(1);
    const sprites = tileSprites(view);
    expect(sprites).toHaveLength(expectedTileCount);
    expect(sprites.every((sprite) => (sprite.texture.label ?? '').startsWith('last:'))).toBe(true);
    expect(sprites.some((sprite) => (sprite.texture.label ?? '').startsWith('first:'))).toBe(false);

    view.destroy({ children: true });
  });

  it('does not run the procedural fallback when a failed tile load is already stale', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = new ArenaView();
    const hookcrypt = new Arena(getArenaDefinition('hookcrypt'));
    const skyline = new Arena(getArenaDefinition('skyline'));

    view.sync(hookcrypt);
    // Switch away before the sheet finishes: the hookcrypt request is now stale.
    view.sync(skyline);
    expect(tileAssets.load).toHaveBeenCalledTimes(1);

    const layer = worldLayer(view);
    const childrenBeforeRejection = layer.children.length;
    expect(childrenBeforeRejection).toBe(1); // skyline's synchronous procedural terrain

    tileAssets.pending[0].reject(new Error('stale sheet load failed'));
    await flushMicrotasks();

    // No fallback Graphics may be appended for the dead hookcrypt request.
    expect(layer.children).toHaveLength(childrenBeforeRejection);
    expect(tileSprites(view)).toHaveLength(0);
    expect(layer.children.every((child) => child instanceof Graphics)).toBe(true);

    view.destroy({ children: true });
  });

  it('falls back to procedural terrain only when the failing request is still current', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = new ArenaView();
    const hookcrypt = new Arena(getArenaDefinition('hookcrypt'));

    view.sync(hookcrypt);
    tileAssets.pending[0].reject(new Error('sheet load failed'));
    await flushMicrotasks();

    const layer = worldLayer(view);
    expect(layer.children).toHaveLength(1);
    expect(layer.children[0]).toBeInstanceOf(Graphics);
    expect(tileSprites(view)).toHaveLength(0);

    view.destroy({ children: true });
  });

  it('hides the death band on switch and recomputes it from the current fallDeathY', () => {
    const top = new Texture();
    const body = new Texture();
    const view = new ArenaView();
    view.init({ deathTextures: { top, body } });
    const skyline = new Arena(getArenaDefinition('skyline'));
    const foundry = new Arena(getArenaDefinition('foundry'));

    const cameraAt = (pivotY: number): { transform: ViewTransform; viewport: ViewportSize } => ({
      transform: { centerX: 0, centerY: 0, pivotX: 0, pivotY, scale: 1, rotation: 0 },
      viewport: { x: 800, y: 600 },
    });

    view.sync(skyline);
    expect(view.deathOverlayLayer.visible).toBe(false);
    view.updateCamera(cameraAt(skyline.fallDeathY).transform, cameraAt(skyline.fallDeathY).viewport, 0);

    const sprites = childrenByLabel(view);
    const surface = sprites.get('death-lava-surface')!;
    const lavaBody = sprites.get('death-lava-body')!;
    expect(view.deathOverlayLayer.visible).toBe(true);
    expect(surface.y).toBe(skyline.fallDeathY);

    // Switching arenas must hide the band immediately, before any camera update.
    view.sync(foundry);
    expect(view.deathOverlayLayer.visible).toBe(false);

    // A camera still aimed at the OLD depth must not leave old geometry behind.
    view.updateCamera(cameraAt(skyline.fallDeathY).transform, cameraAt(skyline.fallDeathY).viewport, 0);
    expect(view.deathOverlayLayer.visible).toBe(true);
    expect(surface.y).toBe(foundry.fallDeathY);
    expect(lavaBody.y).toBe(foundry.fallDeathY + LOGICAL_TILE_SIZE);
    const visibleBottom = skyline.fallDeathY + 600 / 2 + 120; // pivot + half viewport + overscan
    const expectedBandBottom = foundry.fallDeathY + Math.max(visibleBottom - foundry.fallDeathY, LOGICAL_TILE_SIZE * 5);
    expect(lavaBody.y + lavaBody.height).toBe(expectedBandBottom);

    // Switching back re-anchors the band to the first map again.
    view.sync(skyline);
    view.updateCamera(cameraAt(foundry.fallDeathY).transform, cameraAt(foundry.fallDeathY).viewport, 0);
    expect(surface.y).toBe(skyline.fallDeathY);
    expect(lavaBody.y).toBe(skyline.fallDeathY + LOGICAL_TILE_SIZE);

    view.deathOverlayLayer.destroy({ children: true });
    view.destroy({ children: true });
    top.destroy();
    body.destroy();
  });
});
