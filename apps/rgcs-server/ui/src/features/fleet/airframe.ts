// Per-airframe pause / mode / land mapping for the batch panel (pure). The UI sends `{cmd:'pause'}`
// and the server maps it per regime; this module is for display and for mode batches.
import type { VehicleCommand, VehicleState } from '../../shared/api/types'
import { modesFor } from '../commands/catalog'

export type Regime = 'copter' | 'rover' | 'plane' | 'quad_mc' | 'quad_fw' | 'unknown'

export function regime(v: Pick<VehicleState, 'kind' | 'vtol' | 'vtol_state'>): Regime {
  if (v.kind === 'rover') return 'rover'
  if (v.kind !== 'plane') return 'copter'
  if (v.vtol_state === undefined || v.vtol_state === 'unknown') return 'unknown'
  if (!v.vtol) return 'plane'
  return v.vtol_state === 'mc' || v.vtol_state === 'to_mc' ? 'quad_mc' : 'quad_fw'
}

const PAUSE_MODE: Readonly<Record<Regime, string | null>> = {
  copter: 'BRAKE',
  rover: 'HOLD',
  plane: 'LOITER',
  quad_mc: 'QLOITER',
  quad_fw: 'LOITER',
  unknown: null,
}

export function pauseModeFor(r: Regime): string | null {
  return PAUSE_MODE[r]
}

export function mapMode(r: Regime, mode: string): string | null {
  if (r === 'quad_mc') return mode === 'LOITER' ? 'QLOITER' : mode === 'LAND' ? 'QLAND' : mode
  if (r === 'unknown') return mode === 'LOITER' || mode === 'LAND' ? null : mode
  return mode
}

/** ArduPlane has no LAND mode, so only a copter and a QuadPlane in MC can land by command. */
export function landCommand(r: Regime): VehicleCommand | null {
  if (r === 'copter') return { cmd: 'land' }
  if (r === 'quad_mc') return { cmd: 'set_mode', args: { mode: 'QLAND' } }
  return null
}

export function commonModes(vs: readonly VehicleState[]): string[] {
  if (vs.length === 0) return []
  const lists = vs.map((v) => modesFor(v).all)
  return lists[0].filter((m) => lists.every((l) => l.includes(m)))
}
