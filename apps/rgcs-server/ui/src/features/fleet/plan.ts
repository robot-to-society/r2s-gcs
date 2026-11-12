// Batch skip rules (pure): which vehicles an action reaches and why the others are left out.
import type { VehicleCommand, VehicleState } from '../../shared/api/types'
import { takeoffKind } from '../commands/catalog'
import { landCommand, mapMode, pauseModeFor, regime, type Regime } from './airframe'
import type { Problem } from './health'

export type BatchAction = 'arm' | 'disarm' | 'takeoff' | 'pause' | 'land' | 'rtl' | 'set_mode'
export type SkipWhy =
  | 'lost'
  | 'armed'
  | 'disarmed'
  | 'no_takeoff'
  | 'arm_first'
  | 'vtol_unknown'
  | 'no_land'
  | { readonly problem: Problem }

export interface BatchTarget {
  readonly vehicle: VehicleState
  readonly command: VehicleCommand
  /** The mode actually set (pause / land / set_mode), for the "changed to X" note. */
  readonly sentMode: string | null
  /** Plain plane takeoff: the altitude field is ignored by the vehicle. */
  readonly tkoffAlt: boolean
}
export interface BatchSkip {
  readonly vehicle: VehicleState
  readonly why: SkipWhy
}
export interface BatchPlan {
  readonly action: BatchAction
  readonly targets: readonly BatchTarget[]
  readonly skipped: readonly BatchSkip[]
}
export interface BatchOpts {
  readonly alt?: number
  readonly mode?: string
}

export const NEEDS_ONE_CONFIRM: ReadonlySet<BatchAction> = new Set<BatchAction>(['arm', 'disarm', 'takeoff'])

function armSkip(action: BatchAction, v: VehicleState): SkipWhy | null {
  if (action === 'arm') return v.armed ? 'armed' : null
  if (v.armed) return null
  return action === 'takeoff' ? 'arm_first' : 'disarmed'
}

function airframeSkip(action: BatchAction, v: VehicleState, r: Regime): SkipWhy | null {
  if (action === 'takeoff') {
    if (takeoffKind(v) === null) return 'no_takeoff'
    return v.kind === 'plane' && r === 'unknown' ? 'vtol_unknown' : null
  }
  if (action === 'land') {
    if (r === 'unknown') return 'vtol_unknown'
    return landCommand(r) === null ? 'no_land' : null
  }
  return null
}

function vtolSkip(action: BatchAction, r: Regime, opts: BatchOpts): SkipWhy | null {
  if (action === 'pause' && pauseModeFor(r) === null) return 'vtol_unknown'
  if (action === 'set_mode' && mapMode(r, opts.mode ?? '') === null) return 'vtol_unknown'
  return null
}

function problemSkip(action: BatchAction, probs: readonly Problem[] | undefined): SkipWhy | null {
  if (action !== 'arm' && action !== 'takeoff') return null
  const first = (probs ?? []).find((p) => p !== 'failed')
  return first === undefined ? null : { problem: first }
}

function skipWhy(action: BatchAction, v: VehicleState, r: Regime, probs: readonly Problem[] | undefined, opts: BatchOpts): SkipWhy | null {
  if (v.link === 'lost') return 'lost'
  return armSkip(action, v) ?? airframeSkip(action, v, r) ?? vtolSkip(action, r, opts) ?? problemSkip(action, probs)
}

function build(action: BatchAction, v: VehicleState, r: Regime, opts: BatchOpts): BatchTarget {
  const base = { vehicle: v, sentMode: null, tkoffAlt: false }
  switch (action) {
    case 'arm':
      return { ...base, command: { cmd: 'arm' } }
    case 'disarm':
      return { ...base, command: { cmd: 'disarm' } }
    case 'takeoff':
      return { ...base, command: { cmd: 'takeoff', args: { alt_rel: opts.alt } } as VehicleCommand, tkoffAlt: takeoffKind(v) === 'tkoff_alt' }
    case 'pause':
      return { ...base, command: { cmd: 'pause' }, sentMode: pauseModeFor(r) }
    case 'rtl':
      return { ...base, command: { cmd: 'rtl' } }
    case 'land': {
      const command = landCommand(r) as VehicleCommand
      return { ...base, command, sentMode: command.cmd === 'set_mode' ? command.args.mode : null }
    }
    case 'set_mode': {
      const mode = mapMode(r, opts.mode ?? '') as string
      return { ...base, command: { cmd: 'set_mode', args: { mode } }, sentMode: mode }
    }
  }
}

export function planBatch(
  action: BatchAction,
  vehicles: readonly VehicleState[],
  problems: ReadonlyMap<number, readonly Problem[]>,
  opts: BatchOpts,
): BatchPlan {
  const targets: BatchTarget[] = []
  const skipped: BatchSkip[] = []
  for (const vehicle of [...vehicles].sort((a, b) => a.sysid - b.sysid)) {
    const r = regime(vehicle)
    const why = skipWhy(action, vehicle, r, problems.get(vehicle.sysid), opts)
    if (why === null) targets.push(build(action, vehicle, r, opts))
    else skipped.push({ vehicle, why })
  }
  return { action, targets, skipped }
}
