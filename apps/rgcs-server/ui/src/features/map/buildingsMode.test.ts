import { describe, expect, it } from 'vitest'
import { buildingsEnabled } from './buildingsMode'

describe('buildings availability', () => {
  it('does not load buildings when terrain config disables 3D despite a saved 3D preference', () => {
    expect(buildingsEnabled('3d', 'https://buildings.local/tileset.json', null)).toBe(false)
  })
  it.each([
    ['2d', null, false],
    ['2d', 'https://buildings.local/tileset.json', false],
    ['3d', null, false],
    ['3d', '', false],
    ['3d', 'https://buildings.local/tileset.json', true],
  ] as const)('%s with %s is enabled: %s', (mode, tileset, expected) => {
    expect(buildingsEnabled(mode, tileset, 'https://dem.local/{z}/{x}/{y}.png')).toBe(expected)
  })
})
