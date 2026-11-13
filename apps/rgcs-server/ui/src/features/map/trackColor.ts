// Track colour per vehicle id (user 2026-11-13): sysid 1 keeps Mission Planner's purple, the next
// ones get colours that stay apart on imagery and dark maps; ids past 8 repeat the palette.
import type { Rgb } from './air'

export const TRACK_PALETTE = ['#800080', '#ff8a1f', '#2fd3ff', '#ffe14d', '#ff4fa8', '#5be36b', '#ffffff', '#4d6bff'] as const

export function trackColor(sysid: number): string {
  const n = TRACK_PALETTE.length
  return TRACK_PALETTE[(((sysid - 1) % n) + n) % n]!
}

/** The same colour as 0–1 RGB for the 3D lines. */
export function trackRgb(sysid: number): Rgb {
  const hex = trackColor(sysid)
  const ch = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255
  return [ch(1), ch(3), ch(5)]
}
