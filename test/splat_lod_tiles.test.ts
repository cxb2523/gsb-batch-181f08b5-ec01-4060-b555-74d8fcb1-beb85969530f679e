import { describe, it, expect } from 'vitest';
import { SplatLODTileManager, SplatTileDescriptor } from '../src/core/SplatLODTileManager';

describe('SplatLODTileManager', () => {
  it('updates dynamic LoD levels and prioritizes streaming order by camera distance', () => {
    const manager = new SplatLODTileManager();

    const tileNear: SplatTileDescriptor = {
      tileId: 1,
      mortonStart: 0,
      mortonEnd: 100,
      center: [0, 0, 5],
      splatCount: 1000,
      lodLevel: 0,
      isResidentInVRAM: true,
    };

    const tileFar: SplatTileDescriptor = {
      tileId: 2,
      mortonStart: 101,
      mortonEnd: 200,
      center: [0, 0, 50],
      splatCount: 1000,
      lodLevel: 0,
      isResidentInVRAM: false,
    };

    manager.registerTile(tileNear);
    manager.registerTile(tileFar);

    const cameraPos: [number, number, number] = [0, 0, 0];
    manager.updateLOD(cameraPos, 10, 30);

    // tileNear is at dist 5 <= 10 -> lodLevel 0
    expect(manager.getTile(1)?.lodLevel).toBe(0);
    // tileFar is at dist 50 > 30 -> lodLevel 2
    expect(manager.getTile(2)?.lodLevel).toBe(2);

    // Prioritized list should place closest tile first
    const prioritized = manager.prioritizeTiles(cameraPos);
    expect(prioritized[0].tileId).toBe(1);
    expect(prioritized[1].tileId).toBe(2);
  });

  it('assigns boundary distances inclusively: dist == nearDist -> LOD 0, dist == farDist -> LOD 1', () => {
    const manager = new SplatLODTileManager();
    const cameraPos: [number, number, number] = [0, 0, 0];

    manager.registerTile({ tileId: 1, mortonStart: 0, mortonEnd: 1, center: [0, 0, 10], splatCount: 100, lodLevel: 2, isResidentInVRAM: false });
    manager.registerTile({ tileId: 2, mortonStart: 1, mortonEnd: 2, center: [0, 0, 30], splatCount: 100, lodLevel: 2, isResidentInVRAM: false });
    manager.registerTile({ tileId: 3, mortonStart: 2, mortonEnd: 3, center: [0, 0, 30.0001], splatCount: 100, lodLevel: 0, isResidentInVRAM: false });

    manager.updateLOD(cameraPos, 10, 30);

    expect(manager.getTile(1)?.lodLevel).toBe(0); // exactly at nearDist
    expect(manager.getTile(2)?.lodLevel).toBe(1); // exactly at farDist
    expect(manager.getTile(3)?.lodLevel).toBe(2); // just beyond farDist
  });

  it('keeps every tile resident when the VRAM budget is exactly filled', () => {
    // Budget fits exactly 3000 splats = the sum of all three tiles
    const manager = new SplatLODTileManager(65536, 3000);
    const cameraPos: [number, number, number] = [0, 0, 0];

    manager.registerTile({ tileId: 1, mortonStart: 0, mortonEnd: 1, center: [0, 0, 5], splatCount: 1000, lodLevel: 0, isResidentInVRAM: false });
    manager.registerTile({ tileId: 2, mortonStart: 1, mortonEnd: 2, center: [0, 0, 20], splatCount: 1000, lodLevel: 0, isResidentInVRAM: false });
    manager.registerTile({ tileId: 3, mortonStart: 2, mortonEnd: 3, center: [0, 0, 50], splatCount: 1000, lodLevel: 0, isResidentInVRAM: false });

    manager.updateLOD(cameraPos, 10, 30);
    manager.pageTiles(cameraPos);

    expect(manager.getResidentTiles().map((t) => t.tileId).sort()).toEqual([1, 2, 3]);
    expect(manager.getAllTiles().every((t) => t.isResidentInVRAM)).toBe(true);
  });

  it('evicts the farthest, lowest-precision tiles when the VRAM budget is exceeded', () => {
    // Budget fits 2500 splats: two 1000-splat tiles fit, the third does not
    const manager = new SplatLODTileManager(65536, 2500);
    const cameraPos: [number, number, number] = [0, 0, 0];

    manager.registerTile({ tileId: 1, mortonStart: 0, mortonEnd: 1, center: [0, 0, 5], splatCount: 1000, lodLevel: 0, isResidentInVRAM: true });
    manager.registerTile({ tileId: 2, mortonStart: 1, mortonEnd: 2, center: [0, 0, 20], splatCount: 1000, lodLevel: 0, isResidentInVRAM: true });
    manager.registerTile({ tileId: 3, mortonStart: 2, mortonEnd: 3, center: [0, 0, 50], splatCount: 1000, lodLevel: 0, isResidentInVRAM: true });

    manager.updateLOD(cameraPos, 10, 30);
    const order = manager.pageTiles(cameraPos);

    // Paging order is nearest-first
    expect(order.map((t) => t.tileId)).toEqual([1, 2, 3]);

    // Near tiles stay resident; the farthest tile is evicted and flagged
    expect(manager.getTile(1)?.isResidentInVRAM).toBe(true);
    expect(manager.getTile(2)?.isResidentInVRAM).toBe(true);
    expect(manager.getTile(3)?.isResidentInVRAM).toBe(false);
    expect(manager.getResidentTiles().map((t) => t.tileId).sort()).toEqual([1, 2]);
  });

  it('prefers higher-precision tiles at equal distance when evicting', () => {
    // Budget fits only one 1000-splat tile
    const manager = new SplatLODTileManager(65536, 1000);
    const cameraPos: [number, number, number] = [0, 0, 0];

    // Both tiles at distance 10; tile 2 is low precision (LOD 2)
    manager.registerTile({ tileId: 1, mortonStart: 0, mortonEnd: 1, center: [0, 0, 10], splatCount: 1000, lodLevel: 0, isResidentInVRAM: false });
    manager.registerTile({ tileId: 2, mortonStart: 1, mortonEnd: 2, center: [10, 0, 0], splatCount: 1000, lodLevel: 2, isResidentInVRAM: false });

    const order = manager.pageTiles(cameraPos);

    expect(order[0].tileId).toBe(1); // high precision pages in first
    expect(manager.getTile(1)?.isResidentInVRAM).toBe(true);
    expect(manager.getTile(2)?.isResidentInVRAM).toBe(false);
  });

  it('keeps tile state consistent across repeated updateLOD/pageTiles cycles', () => {
    const manager = new SplatLODTileManager(65536, 2000);
    const cameraNear: [number, number, number] = [0, 0, 0];

    manager.registerTile({ tileId: 1, mortonStart: 0, mortonEnd: 1, center: [0, 0, 5], splatCount: 1000, lodLevel: 0, isResidentInVRAM: false });
    manager.registerTile({ tileId: 2, mortonStart: 1, mortonEnd: 2, center: [0, 0, 20], splatCount: 1000, lodLevel: 0, isResidentInVRAM: false });
    manager.registerTile({ tileId: 3, mortonStart: 2, mortonEnd: 3, center: [0, 0, 50], splatCount: 1000, lodLevel: 0, isResidentInVRAM: false });

    // First cycle: tiles 1 and 2 fit, tile 3 is evicted
    manager.updateLOD(cameraNear, 10, 30);
    manager.pageTiles(cameraNear);
    const firstPass = manager.getAllTiles().map((t) => t.isResidentInVRAM);

    // Repeating the same cycle is idempotent
    manager.updateLOD(cameraNear, 10, 30);
    manager.pageTiles(cameraNear);
    expect(manager.getAllTiles().map((t) => t.isResidentInVRAM)).toEqual(firstPass);
    expect(firstPass).toEqual([true, true, false]);

    // Camera moves next to the far tile: residency follows the new distances
    const cameraFar: [number, number, number] = [0, 0, 50];
    manager.updateLOD(cameraFar, 10, 30);
    manager.pageTiles(cameraFar);

    expect(manager.getTile(3)?.lodLevel).toBe(0);
    expect(manager.getTile(3)?.isResidentInVRAM).toBe(true);
    expect(manager.getTile(2)?.isResidentInVRAM).toBe(true);
    expect(manager.getTile(1)?.isResidentInVRAM).toBe(false); // now farthest -> evicted
    expect(manager.getResidentTiles().length).toBe(2);
  });
});
