// Per-vehicle result rows of a batch: sending -> sent (queued) -> ok / fail (command_result).
import type { CommandResult } from '../../shared/api/types'
import type { FleetResult } from '../commands/fleet'
import type { BatchPlan, SkipWhy } from './plan'

export type RowStatus = 'sending' | 'sent' | 'ok' | 'fail' | 'skipped'

export interface BatchRow {
  readonly sysid: number
  readonly name: string
  readonly status: RowStatus
  readonly id: number | null
  readonly sentMode: string | null
  readonly why: SkipWhy | null
  readonly reason: string | null
}

export function startRows(plan: BatchPlan): readonly BatchRow[] {
  const targets = plan.targets.map((t): BatchRow => ({ sysid: t.vehicle.sysid, name: t.vehicle.name, status: 'sending', id: null, sentMode: t.sentMode, why: null, reason: null }))
  const skipped = plan.skipped.map((s): BatchRow => ({ sysid: s.vehicle.sysid, name: s.vehicle.name, status: 'skipped', id: null, sentMode: null, why: s.why, reason: null }))
  return [...targets, ...skipped]
}

export function onQueued(rows: readonly BatchRow[], r: FleetResult): readonly BatchRow[] {
  return rows.map((row) => {
    if (row.sysid !== r.sysid || row.status !== 'sending') return row
    if (r.ok) return { ...row, status: 'sent', id: r.id ?? null }
    return { ...row, status: 'fail', reason: r.message ?? null }
  })
}

export function settleRows(rows: readonly BatchRow[], results: readonly CommandResult[], prearm: (sysid: number) => string | null): readonly BatchRow[] {
  let changed = false
  const next = rows.map((row) => {
    if (row.status !== 'sent' || row.id === null) return row
    const res = results.find((x) => x.id === row.id)
    if (res === undefined) return row
    changed = true
    if (res.ok) return { ...row, status: 'ok' as const }
    return { ...row, status: 'fail' as const, reason: prearm(row.sysid) ?? res.reason }
  })
  return changed ? next : rows
}

export function failedIds(rows: readonly BatchRow[]): ReadonlySet<number> {
  return new Set(rows.filter((r) => r.status === 'fail').map((r) => r.sysid))
}
