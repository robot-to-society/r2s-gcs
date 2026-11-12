// Why a vehicle needs attention in the batch panel (pure). `v.warn` is deliberately not read:
// it only means an unread warning, not a problem with the vehicle.
import type { LogEntry, VehicleState } from '../../shared/api/types'
import { prearmReasons } from '../commands/prearm'
import { battLow } from '../vehicles/format'

export type Problem = 'link_lost' | 'link_delay' | 'gps' | 'battery' | 'prearm' | 'failed'

export function vehicleProblems(v: VehicleState, entries: readonly LogEntry[], now: number, failed: boolean): Problem[] {
  const checks: readonly [Problem, boolean][] = [
    ['link_lost', v.link === 'lost'],
    ['link_delay', v.link === 'delay'],
    ['gps', v.gps.fix < 3],
    ['battery', battLow(v)],
    ['prearm', prearmReasons(entries, v.sysid, now).length > 0],
    ['failed', failed],
  ]
  return checks.filter(([, on]) => on).map(([p]) => p)
}

export function problemMap(
  vs: readonly VehicleState[],
  entries: readonly LogEntry[],
  now: number,
  failed: ReadonlySet<number>,
): ReadonlyMap<number, readonly Problem[]> {
  const out = new Map<number, readonly Problem[]>()
  for (const v of vs) {
    const ps = vehicleProblems(v, entries, now, failed.has(v.sysid))
    if (ps.length > 0) out.set(v.sysid, ps)
  }
  return out
}
