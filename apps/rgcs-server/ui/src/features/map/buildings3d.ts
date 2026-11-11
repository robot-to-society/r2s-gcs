import { useEffect, type RefObject } from 'react'
import { AttributionControl, type Map as MlMap } from 'maplibre-gl'
import { MapboxOverlay } from '@deck.gl/mapbox'
import { Tile3DLayer } from '@deck.gl/geo-layers'
import { Tiles3DLoader } from '@loaders.gl/3d-tiles'
import type { MapMode } from './mapMode'
import { buildingsEnabled } from './buildingsMode'

interface Args {
  readonly map: RefObject<MlMap | null>
  readonly loaded: RefObject<boolean>
  readonly mode: MapMode
  readonly terrainTiles: string | null
  readonly buildingsTileset: string | null
}

/** Own the buildings and their credit for exactly the active 3D map lifetime. */
export function useBuildings3d({ map, loaded, mode, buildingsTileset, terrainTiles }: Args): void {
  useEffect(() => {
    const m = map.current
    if (!m || !buildingsEnabled(mode, buildingsTileset, terrainTiles)) return
    let overlay: MapboxOverlay | null = null
    let credit: AttributionControl | null = null
    const add = () => {
      if (overlay) return
      overlay = new MapboxOverlay({
        interleaved: true,
        layers: [new Tile3DLayer({ id: 'plateau-buildings', data: buildingsTileset!, loaders: [Tiles3DLoader], pickable: false })],
      })
      credit = new AttributionControl({ customAttribution: 'Buildings: PLATEAU', compact: false })
      m.addControl(overlay)
      m.addControl(credit, 'bottom-right')
    }
    const dispose = () => {
      m.off('load', add)
      m.off('remove', dispose)
      // Map.remove() already removes every control before it emits 'remove'.
      if (overlay && m.hasControl(overlay)) m.removeControl(overlay)
      if (credit && m.hasControl(credit)) m.removeControl(credit)
    }
    m.on('remove', dispose)
    if (loaded.current) add()
    else m.on('load', add)
    return dispose
  }, [map, loaded, mode, buildingsTileset, terrainTiles])
}
