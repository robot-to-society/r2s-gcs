// Batch state of the fleet panel: rows per vehicle, fed by the queued answers and the command_results.
import { useCallback, useEffect, useRef, useState } from 'react'
import { requestConfirm, sendCommand, runBatch, localResult } from '../features/commands'
import { prearmReasons } from '../features/commands/prearm'
import type { FleetDeps, FleetResult } from '../features/commands/fleet'
import type { BatchPlan } from '../features/fleet/plan'
import { onQueued, settleRows, startRows, type BatchRow } from '../features/fleet/results'
import { vehicleStore } from '../features/vehicles/store'
import type { CommandResult, LogEntry } from '../shared/api/types'

const LIVE_DEPS: FleetDeps = { confirm: requestConfirm, send: sendCommand }

export interface UseFleetBatchOpts {
  readonly results: readonly CommandResult[]
  readonly entries: readonly LogEntry[]
  /** Whether the fleet panel is showing; the batch is dropped whenever it is not. */
  readonly open: boolean
  readonly deps?: FleetDeps
  /** The refusal text shown per vehicle in monitor mode (the UI language). */
  readonly monitorHint?: string
}

export interface UseFleetBatch {
  readonly rows: readonly BatchRow[]
  readonly run: (plan: BatchPlan) => void
  readonly reset: () => void
}

export function useFleetBatch({ results, entries, open, deps = LIVE_DEPS, monitorHint }: UseFleetBatchOpts): UseFleetBatch {
  const [rows, setRows] = useState<readonly BatchRow[]>([])
  // onQueued matches rows by sysid, so answers of an older batch must never reach a newer one.
  const generation = useRef(0)
  const run = useCallback(
    (plan: BatchPlan) => {
      const mine = ++generation.current
      setRows(startRows(plan))
      const cmdOf = new Map(plan.targets.map((t) => [t.vehicle.sysid, t.command]))
      const onEach = (r: FleetResult) => {
        if (generation.current !== mine) return
        setRows((rs) => onQueued(rs, r))
        const command = cmdOf.get(r.sysid)
        if (!r.ok && command) vehicleStore.pushLocalResult({ ...localResult(r.sysid, command, r.message ?? ''), id: -Date.now() - r.sysid })
      }
      void runBatch(plan.targets.map((t) => ({ sysid: t.vehicle.sysid, command: t.command })), monitorHint === undefined ? deps : { ...deps, monitorHint }, onEach)
    },
    [deps, monitorHint],
  )
  const reset = useCallback(() => {
    generation.current += 1
    setRows([])
  }, [])
  useEffect(() => {
    if (open) return
    generation.current += 1
    setRows((rs) => (rs.length === 0 ? rs : []))
  }, [open])
  useEffect(() => {
    setRows((rs) => settleRows(rs, results, (sysid) => prearmReasons(entries, sysid, Date.now())[0] ?? null))
  }, [results, entries, rows])
  return { rows, run, reset }
}

/** Calls `fn` on Escape while `active`. */
export function useEscapeWhile(active: boolean, fn: () => void): void {
  const latest = useRef(fn)
  useEffect(() => {
    latest.current = fn
  })
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') latest.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])
}
