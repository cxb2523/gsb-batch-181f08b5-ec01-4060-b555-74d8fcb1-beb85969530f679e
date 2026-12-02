import { calculateMortonCode } from './morton';

export interface SplatTileDescriptor {
  tileId: number;
  mortonStart: number;
  mortonEnd: number;
  center: [number, number, number];
  splatCount: number;
  lodLevel: number; // 0 = Full detail, 1 = 50%, 2 = 25%
  isResidentInVRAM: boolean;
}

export class SplatLODTileManager {
  private tiles: Map<number, SplatTileDescriptor> = new Map();
  private maxTileCapacity: number;
  /** VRAM budget expressed as the maximum number of resident splats. */
  private maxResidentSplats: number;

  constructor(maxTileCapacity: number = 65536, maxResidentSplats: number = Number.POSITIVE_INFINITY) {
    this.maxTileCapacity = maxTileCapacity;
    this.maxResidentSplats = maxResidentSplats;
  }

  registerTile(descriptor: SplatTileDescriptor): void {
    this.tiles.set(descriptor.tileId, descriptor);
  }

  getTile(tileId: number): SplatTileDescriptor | undefined {
    return this.tiles.get(tileId);
  }

  getAllTiles(): SplatTileDescriptor[] {
    return Array.from(this.tiles.values());
  }

  getResidentTiles(): SplatTileDescriptor[] {
    return this.getAllTiles().filter((tile) => tile.isResidentInVRAM);
  }

  /**
   * Evaluates camera distance to each tile center and assigns dynamic LoD level.
   * Tiles closer than nearDist get LOD 0 (100% density).
   * Tiles between nearDist and farDist get LOD 1 (50% density).
   * Tiles beyond farDist get LOD 2 (25% density).
   *
   * Boundary distances are inclusive: dist == nearDist -> LOD 0,
   * dist == farDist -> LOD 1.
   */
  updateLOD(cameraPos: [number, number, number], nearDist: number, farDist: number): void {
    for (const tile of this.tiles.values()) {
      const dx = tile.center[0] - cameraPos[0];
      const dy = tile.center[1] - cameraPos[1];
      const dz = tile.center[2] - cameraPos[2];
      const dist = Math.hypot(dx, dy, dz);

      if (dist <= nearDist) {
        tile.lodLevel = 0;
      } else if (dist <= farDist) {
        tile.lodLevel = 1;
      } else {
        tile.lodLevel = 2;
      }
    }
  }

  /**
   * Sorts tiles by paging priority: nearest first; at equal distance the
   * higher-precision tile (lower LOD level) pages in first. This is the
   * order in which tiles are made resident by pageTiles().
   */
  prioritizeTiles(cameraPos: [number, number, number]): SplatTileDescriptor[] {
    return Array.from(this.tiles.values()).sort((a, b) => {
      const distA = Math.hypot(a.center[0] - cameraPos[0], a.center[1] - cameraPos[1], a.center[2] - cameraPos[2]);
      const distB = Math.hypot(b.center[0] - cameraPos[0], b.center[1] - cameraPos[1], b.center[2] - cameraPos[2]);
      if (distA !== distB) return distA - distB;
      if (a.lodLevel !== b.lodLevel) return a.lodLevel - b.lodLevel;
      return a.tileId - b.tileId;
    });
  }

  /**
   * Pages tiles in priority order (nearest, highest precision first) until
   * the VRAM splat budget is exhausted. Tiles that do not fit are evicted:
   * the farthest, lowest-precision tiles lose their residency flag. When the
   * budget is exactly filled, all paged tiles stay resident and nothing is
   * evicted. The operation is a pure function of the current tile set, so
   * repeated updateLOD()/pageTiles() cycles leave tiles in a consistent
   * state.
   *
   * Returns the paging order that was applied.
   */
  pageTiles(cameraPos: [number, number, number]): SplatTileDescriptor[] {
    const ordered = this.prioritizeTiles(cameraPos);
    let usedSplats = 0;
    let budgetExhausted = false;

    for (const tile of ordered) {
      if (!budgetExhausted && usedSplats + tile.splatCount <= this.maxResidentSplats) {
        tile.isResidentInVRAM = true;
        usedSplats += tile.splatCount;
      } else {
        budgetExhausted = true;
        tile.isResidentInVRAM = false;
      }
    }

    return ordered;
  }
}
