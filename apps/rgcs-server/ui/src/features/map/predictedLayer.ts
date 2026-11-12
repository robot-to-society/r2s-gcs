// The predicted flight (flightpath) as a thin dashed 2D line, shared by the planner and the
// operations map; in 3D the AirPathLayer draws it instead (missionAirData `predicted`).
import type { FeatureCollection } from 'geojson'
import type { Map as MlMap } from 'maplibre-gl'
import { circleRing } from '../mission/geofenceModel'
import type { Predicted } from '../mission/missionAir'

export const PREDICTED_SOURCE = 'mission-predicted'
export const PREDICTED_LINE = 'mission-predicted-line'
// dark casing under the pale dash, as the mission path and the course vector have: readable on light base maps
export const PREDICTED_CASING = 'mission-predicted-casing'
// WP_RADIUS round each waypoint as a thin white dashed ring, as Mission Planner draws it
export const WP_RADIUS_SOURCE = 'mission-wp-radius'
export const WP_RADIUS_LINE = 'mission-wp-radius-line'

export function predictedGeoJson(p: Predicted | null): FeatureCollection {
  if (!p || p.points.length < 2) return { type: 'FeatureCollection', features: [] }
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: p.points.map((q) => [q.lon, q.lat]) } }] }
}

export function wpRadiusGeoJson(p: Predicted | null): FeatureCollection {
  const c = p?.wpCircles
  if (!c || !(c.radius > 0)) return { type: 'FeatureCollection', features: [] }
  return {
    type: 'FeatureCollection',
    features: c.centers.map((at) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: circleRing(at, c.radius).map((q) => [q.lon, q.lat]) } })),
  }
}

export function addPredictedLayer(m: MlMap, p: Predicted | null): void {
  m.addSource(PREDICTED_SOURCE, { type: 'geojson', data: predictedGeoJson(p) })
  m.addLayer({ id: PREDICTED_CASING, type: 'line', source: PREDICTED_SOURCE, layout: { 'line-join': 'round' }, paint: { 'line-color': '#0b1b2e', 'line-width': 5, 'line-opacity': 0.55 } })
  m.addLayer({ id: PREDICTED_LINE, type: 'line', source: PREDICTED_SOURCE, layout: { 'line-join': 'round' }, paint: { 'line-color': '#ece6ff', 'line-width': 2, 'line-opacity': 0.9, 'line-dasharray': [2, 1.5] } })
  m.addSource(WP_RADIUS_SOURCE, { type: 'geojson', data: wpRadiusGeoJson(p) })
  m.addLayer({ id: WP_RADIUS_LINE, type: 'line', source: WP_RADIUS_SOURCE, paint: { 'line-color': '#ffffff', 'line-width': 1.5, 'line-opacity': 0.9, 'line-dasharray': [3, 2] } })
  setPredicted(m, p)
}

export function setPredicted(m: MlMap | null, p: Predicted | null): void {
  ;(m?.getSource(PREDICTED_SOURCE) as { setData: (d: unknown) => void } | undefined)?.setData(predictedGeoJson(p))
  ;(m?.getSource(WP_RADIUS_SOURCE) as { setData: (d: unknown) => void } | undefined)?.setData(wpRadiusGeoJson(p))
}
