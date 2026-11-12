import { describe, expect, it } from 'vitest'
import type { VehicleState } from '../../shared/api/types'
import type { Problem } from './health'
import { NEEDS_ONE_CONFIRM, planBatch, type BatchAction } from './plan'

const v = (sysid: number, patch: Partial<VehicleState> = {}) =>
  ({ sysid, kind: 'copter', vtol: false, armed: true, link: 'ok', ...patch }) as VehicleState

const ACTIONS: BatchAction[] = ['arm', 'disarm', 'takeoff', 'pause', 'land', 'rtl', 'set_mode']
const noProblems = new Map<number, readonly Problem[]>()
const skips = (p: ReturnType<typeof planBatch>) => p.skipped.map((s) => [s.vehicle.sysid, s.why])
const targets = (p: ReturnType<typeof planBatch>) => p.targets.map((t) => t.vehicle.sysid)

describe('planBatch', () => {
  it('a lost link skips every action', () => {
    for (const a of ACTIONS) {
      const p = planBatch(a, [v(1, { link: 'lost' })], noProblems, { alt: 30, mode: 'GUIDED' })
      expect(skips(p)).toEqual([[1, 'lost']])
      expect(p.targets).toEqual([])
    }
  })

  it('arm skips the armed and a vehicle with a problem; disarm ignores problems', () => {
    const probs = new Map<number, readonly Problem[]>([[2, ['gps']]])
    const vs = [v(1, { armed: true }), v(2, { armed: false }), v(3, { armed: false })]
    const p = planBatch('arm', vs, probs, {})
    expect(targets(p)).toEqual([3])
    expect(skips(p)).toEqual([[1, 'armed'], [2, { problem: 'gps' }]])
    const d = planBatch('disarm', [v(2, { armed: true })], probs, {})
    expect(targets(d)).toEqual([2])
    expect(d.targets[0].command).toEqual({ cmd: 'disarm' })
  })

  it('a failed last command alone does not skip an arm', () => {
    const probs = new Map<number, readonly Problem[]>([[3, ['failed']]])
    expect(targets(planBatch('arm', [v(3, { armed: false })], probs, {}))).toEqual([3])
  })

  it('takeoff: rover no_takeoff, disarmed arm_first, unknown plane vtol_unknown, plain plane flagged tkoffAlt', () => {
    const vs = [
      v(1, { kind: 'rover' }),
      v(2, { armed: false }),
      v(3, { kind: 'plane', vtol_state: 'unknown' }),
      v(4),
      v(5, { kind: 'plane', vtol: false, vtol_state: 'fw' }),
    ]
    const p = planBatch('takeoff', vs, noProblems, { alt: 30 })
    expect(skips(p)).toEqual([[1, 'no_takeoff'], [2, 'arm_first'], [3, 'vtol_unknown']])
    expect(targets(p)).toEqual([4, 5])
    expect(p.targets[0].command).toEqual({ cmd: 'takeoff', args: { alt_rel: 30 } })
    expect(p.targets[0].tkoffAlt).toBe(false)
    expect(p.targets[1].tkoffAlt).toBe(true)
  })

  it('takeoff skips an armed vehicle with a problem, on the first problem other than failed', () => {
    const probs = new Map<number, readonly Problem[]>([[1, ['gps']], [2, ['failed', 'gps']]])
    const p = planBatch('takeoff', [v(1), v(2)], probs, { alt: 30 })
    expect(p.targets).toEqual([])
    expect(skips(p)).toEqual([[1, { problem: 'gps' }], [2, { problem: 'gps' }]])
  })

  it('takeoff on a disarmed vehicle with a problem says arm_first, not the problem', () => {
    const probs = new Map<number, readonly Problem[]>([[1, ['gps']]])
    const p = planBatch('takeoff', [v(1, { armed: false })], probs, { alt: 30 })
    expect(skips(p)).toEqual([[1, 'arm_first']])
  })

  it('pause, land, RTL and mode never skip for a problem', () => {
    const probs = new Map<number, readonly Problem[]>([[1, ['battery', 'gps']]])
    for (const a of ['pause', 'land', 'rtl', 'set_mode'] as const) {
      expect(targets(planBatch(a, [v(1)], probs, { mode: 'GUIDED' }))).toEqual([1])
    }
  })

  it('pause names the mode each airframe gets', () => {
    const vs = [
      v(1),
      v(2, { kind: 'rover' }),
      v(3, { kind: 'plane', vtol: true, vtol_state: 'mc' }),
      v(4, { kind: 'plane', vtol: true, vtol_state: 'fw' }),
      v(5, { kind: 'plane', vtol: true, vtol_state: 'unknown' }),
    ]
    const p = planBatch('pause', vs, noProblems, {})
    expect(p.targets.map((t) => t.sentMode)).toEqual(['BRAKE', 'HOLD', 'QLOITER', 'LOITER'])
    expect(p.targets.every((t) => t.command.cmd === 'pause')).toBe(true)
    expect(skips(p)).toEqual([[5, 'vtol_unknown']])
  })

  it('land sends QLAND to a hovering QuadPlane and skips what cannot land', () => {
    const vs = [
      v(1),
      v(2, { kind: 'plane', vtol: true, vtol_state: 'mc' }),
      v(3, { kind: 'rover' }),
      v(4, { kind: 'plane', vtol: false, vtol_state: 'fw' }),
      v(5, { kind: 'plane', vtol_state: 'unknown' }),
    ]
    const p = planBatch('land', vs, noProblems, {})
    expect(targets(p)).toEqual([1, 2])
    expect(p.targets[1].command).toEqual({ cmd: 'set_mode', args: { mode: 'QLAND' } })
    expect(p.targets[1].sentMode).toBe('QLAND')
    expect(skips(p)).toEqual([[3, 'no_land'], [4, 'no_land'], [5, 'vtol_unknown']])
  })

  it('mode LOITER becomes QLOITER on a hovering QuadPlane', () => {
    const vs = [v(1, { kind: 'plane', vtol: true, vtol_state: 'mc' }), v(2, { armed: false })]
    const p = planBatch('set_mode', vs, noProblems, { mode: 'LOITER' })
    expect(p.targets[0].sentMode).toBe('QLOITER')
    expect(skips(p)).toEqual([[2, 'disarmed']])
  })

  it('arm, disarm and takeoff need one confirm', () => {
    expect([...NEEDS_ONE_CONFIRM]).toEqual(['arm', 'disarm', 'takeoff'])
  })
})
