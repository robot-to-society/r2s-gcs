import { describe, expect, it } from 'vitest'
import type { Map as MlMap } from 'maplibre-gl'
import { LAYER_ORDER } from './layers'
import { circleRing } from '../mission/geofenceModel'
import type { Predicted } from '../mission/missionAir'
import { addPredictedLayer, PREDICTED_CASING, PREDICTED_LINE, WP_RADIUS_LINE, wpRadiusGeoJson } from './predictedLayer'

interface Added {
  readonly id: string
  readonly paint: Record<string, unknown>
}

function fakeMap() {
  const layers: Added[] = []
  const m = {
    layers,
    addSource: () => undefined,
    getSource: () => ({ setData: () => undefined }),
    addLayer: (l: Added) => {
      layers.push(l)
    },
  }
  return m as typeof m & MlMap
}

describe('predicted path layer', () => {
  it('draws a dark casing under the pale dashed line so it reads on light base maps too', () => {
    const m = fakeMap()
    addPredictedLayer(m, null)
    expect(m.layers.map((l) => l.id)).toEqual([PREDICTED_CASING, PREDICTED_LINE, WP_RADIUS_LINE])
    const casing = m.layers[0].paint
    expect(casing['line-color']).toBe('#0b1b2e')
    expect(casing['line-width']).toBeGreaterThan(m.layers[1].paint['line-width'] as number)
  })

  it('keeps the casing right below the line on the operations map', () => {
    const at = (id: string) => LAYER_ORDER.indexOf(id as (typeof LAYER_ORDER)[number])
    expect(at(PREDICTED_CASING)).toBe(at(PREDICTED_LINE) - 1)
    expect(at(PREDICTED_CASING)).toBeGreaterThan(at('mission-path-line'))
  })

  it('draws WP_RADIUS as a white dashed ring round each waypoint, like Mission Planner', () => {
    const m = fakeMap()
    addPredictedLayer(m, null)
    const ring = m.layers.find((l) => l.id === WP_RADIUS_LINE)!.paint
    expect(ring['line-color']).toBe('#ffffff')
    expect(ring['line-dasharray']).toBeDefined()
  })

  it('makes one closed ring per waypoint centre, and none without circles', () => {
    const c = { lat: 36.26, lon: 137.6 }
    const p: Predicted = { home: c, points: [], wpCircles: { radius: 30, centers: [c, { lat: 36.27, lon: 137.6 }] } }
    const g = wpRadiusGeoJson(p)
    expect(g.features).toHaveLength(2)
    expect(g.features[0].geometry).toEqual({ type: 'LineString', coordinates: circleRing(c, 30).map((q) => [q.lon, q.lat]) })
    expect(wpRadiusGeoJson({ home: c, points: [] }).features).toHaveLength(0)
    expect(wpRadiusGeoJson(null).features).toHaveLength(0)
  })

  it('stacks the rings above the predicted line on the operations map', () => {
    expect(LAYER_ORDER.indexOf(WP_RADIUS_LINE as (typeof LAYER_ORDER)[number])).toBe(LAYER_ORDER.indexOf(PREDICTED_LINE) + 1)
  })
})
