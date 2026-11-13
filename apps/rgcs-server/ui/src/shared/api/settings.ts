import { useEffect, useSyncExternalStore } from 'react'
import { apiFetch } from './client'
import type { AppSettings, MapSettings, MavlinkSettings } from './types'

export const DEFAULT_SETTINGS: AppSettings = {
  lang: 'ja',
  map_tile_url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  map_attribution: '© OpenStreetMap contributors',
  map: { gimbal_ground_projection: false, track_minutes: 10 },
  mavlink: { gcs_sysid: 255 },
  server: { monitor_mode: false, can_normal: true },
  restarting: false,
  terrain_tiles: null,
  terrain_encoding: 'terrarium',
  basemaps: [{ id: 'map', label: '地図', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap contributors', max_zoom: 19, overlay: null }],
}

let cached: Promise<AppSettings> | null = null
let current: AppSettings | null = null
const listeners = new Set<() => void>()

function publish(s: AppSettings): AppSettings {
  current = s
  listeners.forEach((l) => l())
  return s
}

/** `GET /api/settings/app`, fetched once per page; falls back to defaults when unreachable. */
export function loadAppSettings(): Promise<AppSettings> {
  cached ??= apiFetch<AppSettings>('/api/settings/app')
    .catch(() => DEFAULT_SETTINGS)
    .then((s) => (current ? current : publish(s)))
  return cached
}

/** `PUT /api/settings/app` with only the changed map values; every component using the settings sees the result. */
export async function saveMapSettings(map: Partial<MapSettings>): Promise<AppSettings> {
  const saved = await apiFetch<AppSettings>('/api/settings/app', { method: 'PUT', body: { map } })
  cached = Promise.resolve(saved)
  return publish(saved)
}

/** `PUT /api/settings/app {mavlink}` (admin): the RGCS SYSID, applied by the server at once. */
export async function saveMavlinkSettings(mavlink: MavlinkSettings): Promise<AppSettings> {
  const saved = await apiFetch<AppSettings>('/api/settings/app', { method: 'PUT', body: { mavlink } })
  cached = Promise.resolve(saved)
  return publish(saved)
}

/** `PUT /api/settings/app {server}` (admin): 運用モード; a change restarts the server. */
export async function saveServerMode(monitorMode: boolean): Promise<void> {
  await apiFetch<AppSettings>('/api/settings/app', { method: 'PUT', body: { server: { monitor_mode: monitorMode } } })
}

/** `GET /api/health` monitor flag; `null` while the server is down (restarting). */
export async function healthMonitorMode(): Promise<boolean | null> {
  try {
    return (await apiFetch<{ monitor_mode: boolean }>('/api/health')).monitor_mode
  } catch {
    return null
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useAppSettings(): AppSettings | null {
  useEffect(() => {
    void loadAppSettings()
  }, [])
  return useSyncExternalStore(subscribe, () => current)
}
