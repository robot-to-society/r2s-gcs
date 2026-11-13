import { describe, expect, it } from 'vitest'
import { TRACK_PALETTE, trackColor, trackRgb } from './trackColor'

describe('track colour by vehicle id', () => {
  it('sysid_1_keeps_mission_planner_purple', () => {
    expect(trackColor(1)).toBe('#800080')
    expect(trackRgb(1)).toEqual([0x80 / 255, 0, 0x80 / 255])
  })

  it('the_first_eight_ids_get_distinct_colours_then_the_palette_repeats', () => {
    const eight = Array.from({ length: 8 }, (_, i) => trackColor(i + 1))
    expect(new Set(eight).size).toBe(8)
    expect(TRACK_PALETTE).toHaveLength(8)
    expect(trackColor(9)).toBe(trackColor(1))
    expect(trackColor(255)).toBe(TRACK_PALETTE[254 % 8])
  })
})
