import { describe, expect, it } from 'vitest'
import type { LogEntry, VehicleState } from '../../shared/api/types'
import { problemMap, vehicleProblems } from './health'

const NOW = 1_000_000
const veh = (p: object, sysid = 1) => ({ sysid, link: 'ok', gps: { fix: 3 }, battery: { pct: 80 }, warn: false, ...p }) as unknown as VehicleState
const prearm = (sysid: number, ts: number) => ({ sysid, source: 'vehicle', text: 'PreArm: GPS not healthy', ts }) as unknown as LogEntry

describe('vehicleProblems', () => {
  it('a healthy vehicle has no problem', () => {
    expect(vehicleProblems(veh({}), [], NOW, false)).toEqual([])
  })
  it('lists every reason in order', () => {
    const v = veh({ link: 'delay', gps: { fix: 2 }, battery: { pct: 40 } })
    expect(vehicleProblems(v, [prearm(1, NOW - 5_000)], NOW, true)).toEqual(['link_delay', 'gps', 'battery', 'prearm', 'failed'])
  })
  it('reports a lost link first', () => {
    expect(vehicleProblems(veh({ link: 'lost' }), [], NOW, false)).toEqual(['link_lost'])
  })
  it('PreArm text older than 30 s is not a problem', () => {
    expect(vehicleProblems(veh({}), [prearm(1, NOW - 31_000)], NOW, false)).not.toContain('prearm')
  })
  it('warn alone is not a problem', () => {
    expect(vehicleProblems(veh({ warn: true }), [], NOW, false)).toEqual([])
  })
})

describe('problemMap', () => {
  it('keeps only vehicles with a problem', () => {
    const vs = [veh({}, 1), veh({ gps: { fix: 0 } }, 2), veh({}, 3)]
    const m = problemMap(vs, [], NOW, new Set([3]))
    expect([...m.keys()]).toEqual([2, 3])
    expect(m.get(2)).toEqual(['gps'])
    expect(m.get(3)).toEqual(['failed'])
  })
})
