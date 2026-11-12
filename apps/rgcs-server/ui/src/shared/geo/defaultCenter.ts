/** Where the maps open before any vehicle or plan gives them a place: 三保飛行場 (Miho airfield,
 * Shimizu, Shizuoka; GSI place-name search). Also the fallback position for a new waypoint. */
export const DEFAULT_CENTER = { lat: 35.0152548, lon: 138.5309761 } as const

/** MapLibre order: [lon, lat]. */
export const DEFAULT_CENTER_LNGLAT: [number, number] = [DEFAULT_CENTER.lon, DEFAULT_CENTER.lat]
