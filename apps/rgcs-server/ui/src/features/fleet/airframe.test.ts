import { describe, expect, it } from 'vitest'
import type { VehicleState } from '../../shared/api/types'
import { modesFor } from '../commands/catalog'
import { commonModes, landCommand, mapMode, pauseModeFor, regime, type Regime } from './airframe'

const veh = (p: Partial<VehicleState>) => p as VehicleState

describe('regime', () => {
  it("reads a QuadPlane's vtol_state and treats a missing one as unknown", () => {
    expect(regime({ kind: 'plane', vtol: true, vtol_state: 'to_mc' })).toBe('quad_mc')
    expect(regime({ kind: 'plane', vtol: true, vtol_state: 'mc' })).toBe('quad_mc')
    expect(regime({ kind: 'plane', vtol: true, vtol_state: 'fw' })).toBe('quad_fw')
    expect(regime({ kind: 'plane', vtol: true, vtol_state: 'to_fw' })).toBe('quad_fw')
    expect(regime({ kind: 'plane', vtol: false })).toBe('unknown')
    expect(regime({ kind: 'plane', vtol: false, vtol_state: 'unknown' })).toBe('unknown')
    expect(regime({ kind: 'plane', vtol: false, vtol_state: 'fw' })).toBe('plane')
    expect(regime({ kind: 'rover', vtol: false })).toBe('rover')
    expect(regime({ kind: 'other' } as VehicleState)).toBe('copter')
    expect(regime({ kind: 'copter', vtol: false })).toBe('copter')
  })
})

describe('pauseModeFor', () => {
  it('names the display mode per regime', () => {
    const cases: [Regime, string | null][] = [['copter', 'BRAKE'], ['rover', 'HOLD'], ['plane', 'LOITER'], ['quad_mc', 'QLOITER'], ['quad_fw', 'LOITER'], ['unknown', null]]
    for (const [r, m] of cases) expect(pauseModeFor(r)).toBe(m)
  })
})

describe('mapMode', () => {
  it('maps modes per regime', () => {
    expect(mapMode('quad_mc', 'LOITER')).toBe('QLOITER')
    expect(mapMode('quad_mc', 'LAND')).toBe('QLAND')
    expect(mapMode('quad_mc', 'AUTO')).toBe('AUTO')
    expect(mapMode('quad_fw', 'LOITER')).toBe('LOITER')
    expect(mapMode('unknown', 'LOITER')).toBeNull()
    expect(mapMode('unknown', 'LAND')).toBeNull()
    expect(mapMode('unknown', 'RTL')).toBe('RTL')
  })
})

describe('landCommand', () => {
  it('lands only where a land command exists', () => {
    expect(landCommand('copter')).toEqual({ cmd: 'land' })
    expect(landCommand('quad_mc')).toEqual({ cmd: 'set_mode', args: { mode: 'QLAND' } })
    for (const r of ['plane', 'quad_fw', 'rover', 'unknown'] as const) expect(landCommand(r)).toBeNull()
  })
})

describe('commonModes', () => {
  const copter = veh({ kind: 'copter', vtol: false })
  const plane = veh({ kind: 'plane', vtol: false })
  const rover = veh({ kind: 'rover', vtol: false })
  it('is empty for no vehicles', () => {
    expect(commonModes([])).toEqual([])
  })
  it('keeps the whole list for a single copter', () => {
    expect(commonModes([copter])).toEqual([...modesFor(copter).all])
  })
  it('intersects copter + plane + rover in copter order', () => {
    const expected = modesFor(copter).all.filter((m) => modesFor(plane).all.includes(m) && modesFor(rover).all.includes(m))
    expect(commonModes([copter, plane, rover])).toEqual(expected)
    expect(expected).toEqual(['LOITER', 'GUIDED', 'AUTO', 'CIRCLE', 'RTL', 'ACRO'])
  })
})
