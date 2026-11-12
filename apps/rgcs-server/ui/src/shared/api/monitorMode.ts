import { useSyncExternalStore } from 'react'
import { monitorJa } from '../i18n/monitor'
import { ApiError } from './client'

let current = false
const listeners = new Set<() => void>()

/** Monitor mode (Mission Planner flies, RGCS only watches). Fed from `Me.monitor_mode` by the Shell. */
export function setMonitorMode(on: boolean): void {
  if (on === current) return
  current = on
  listeners.forEach((l) => l())
}

export function isMonitorMode(): boolean {
  return current
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useMonitorMode(): boolean {
  return useSyncExternalStore(subscribe, isMonitorMode)
}

/** For an API helper that must never reach the vehicle in monitor mode: refuses like the server would (403). */
export function refuseInMonitor(): void {
  if (current) throw new ApiError(403, 'monitor_mode', monitorJa.monitorModeHint)
}
