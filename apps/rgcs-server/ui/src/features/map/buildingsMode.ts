import type { MapMode } from './mapMode'

/** Respect the effective map mode, including config that disables 3D. */
export function buildingsEnabled(mode: MapMode, tileset: string | null, terrainTiles: string | null): boolean {
  return mode === '3d' && !!tileset && terrainTiles !== null
}
