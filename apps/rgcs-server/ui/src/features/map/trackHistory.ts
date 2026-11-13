// The server's recorded tracks (GET /api/tracks) loaded into the map's track store, so a reload or
// another screen shows the same track (user 2026-11-13).
import { apiFetch } from '../../shared/api/client'
import type { Point, Tracks } from './tracks'
import type { TracksStore } from './tracksStore'

/** [ts, lat, lon, alt_rel, alt_msl, armed] as the server sends it. */
export type TrackRow = readonly [number, number, number, number, number, number]

export function rowsToTracks(data: Readonly<Record<string, readonly TrackRow[]>>): Tracks {
  const out = new Map<number, readonly Point[]>()
  for (const [sysid, rows] of Object.entries(data)) out.set(Number(sysid), rows.map(([ts, lat, lon, alt]) => [lon, lat, alt, ts] as const))
  return out
}

/** Fetches the kept window (nothing when the track is off) and seeds the store. */
export async function loadTrackHistory(keepMinutes: number, store: TracksStore, now: number = Date.now()): Promise<void> {
  if (keepMinutes <= 0) return
  const since = now - keepMinutes * 60_000
  const data = await apiFetch<Record<string, TrackRow[]>>(`/api/tracks?since=${since}&until=${now}`)
  store.seed(rowsToTracks(data), now)
}
