import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CommandResult, LogEntry, VehicleState } from '../shared/api/types'
import type { FleetDeps } from '../features/commands/fleet'
import type { BatchPlan } from '../features/fleet/plan'
import { useState } from 'react'
import { FleetPanel } from '../features/fleet'
import { t } from '../shared/i18n'
import { useEscapeWhile, useFleetBatch } from './useFleetBatch'

const veh = (sysid: number) => ({ sysid, name: `UAV-0${sysid}` }) as VehicleState
const plan = (...sysids: number[]): BatchPlan => ({
  action: 'pause',
  targets: sysids.map((s) => ({ vehicle: veh(s), command: { cmd: 'set_mode', args: { mode: 'BRAKE' } } as never, sentMode: 'BRAKE', tkoffAlt: false })),
  skipped: [],
})
const res = (id: number, sysid: number, ok: boolean): CommandResult => ({ id, sysid, cmd: 'set_mode', ok, reason: ok ? null : 'denied', ts: Date.now() })
const prearm = (sysid: number, text: string): LogEntry =>
  ({ id: 1, ts: Date.now(), sysid, source: 'vehicle', severity: 'warn', text, ackable: false, acked_by: null, acked_at: null }) as LogEntry

/** A send that answers with the next id; `gate` holds the answers back until released. */
function fakeDeps(): { deps: FleetDeps; send: ReturnType<typeof vi.fn> } {
  let n = 0
  const send = vi.fn(async () => {
    n += 1
    return { status: 'queued', id: 100 + n }
  })
  return { deps: { confirm: vi.fn(async () => ({ confirm_token: 't' })) as never, send: send as never }, send }
}
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

interface Props {
  results: readonly CommandResult[]
  entries: readonly LogEntry[]
}
function setup(deps: FleetDeps, initial: Props = { results: [], entries: [] }) {
  return renderHook((p: Props & { open?: boolean }) => useFleetBatch({ open: true, ...p, deps }), { initialProps: initial as Props & { open?: boolean } })
}

describe('useFleetBatch', () => {
  it('run shows sending, then sent, then ok when the command_result arrives', async () => {
    const { deps } = fakeDeps()
    const h = setup(deps)
    act(() => h.result.current.run(plan(1)))
    expect(h.result.current.rows[0].status).toBe('sending')
    await flush()
    expect(h.result.current.rows[0].status).toBe('sent')
    h.rerender({ results: [res(101, 1, true)], entries: [] })
    expect(h.result.current.rows[0].status).toBe('ok')
  })

  it('a refusal shows the PreArm reason', async () => {
    const { deps } = fakeDeps()
    const h = setup(deps)
    act(() => h.result.current.run(plan(1)))
    await flush()
    h.rerender({ results: [res(101, 1, false)], entries: [prearm(1, 'PreArm: Compass not calibrated')] })
    expect(h.result.current.rows[0].status).toBe('fail')
    expect(h.result.current.rows[0].reason).toBe('PreArm: Compass not calibrated')
  })

  it('a new batch replaces the old rows', async () => {
    const { deps } = fakeDeps()
    const h = setup(deps)
    act(() => h.result.current.run(plan(1)))
    await flush()
    act(() => h.result.current.run(plan(2, 3)))
    expect(h.result.current.rows.map((r) => r.sysid)).toEqual([2, 3])
  })

  it('reset clears the rows', async () => {
    const { deps } = fakeDeps()
    const h = setup(deps)
    act(() => h.result.current.run(plan(1)))
    act(() => h.result.current.reset())
    expect(h.result.current.rows).toEqual([])
  })

  it('a late queued answer of an older batch does not touch the newer rows', async () => {
    const releases: Array<() => void> = []
    const send = vi.fn(
      () =>
        new Promise((resolve) => {
          const id = 101 + releases.length
          releases.push(() => resolve({ status: 'queued', id }))
        }),
    )
    const deps = { confirm: vi.fn(async () => ({ confirm_token: 't' })) as never, send: send as never }
    const h = setup(deps)
    act(() => h.result.current.run(plan(1)))
    act(() => h.result.current.run(plan(1)))
    expect(releases).toHaveLength(2)
    releases[0]()
    await flush()
    expect(h.result.current.rows[0].status).toBe('sending')
    releases[1]()
    await flush()
    expect(h.result.current.rows[0]).toMatchObject({ status: 'sent', id: 102 })
  })
})

describe('useFleetBatch closing the panel', () => {
  it('rows are cleared when the panel closes by any cause', async () => {
    const { deps } = fakeDeps()
    const h = setup(deps)
    act(() => h.result.current.run(plan(1)))
    await flush()
    expect(h.result.current.rows).toHaveLength(1)
    h.rerender({ results: [], entries: [], open: false })
    expect(h.result.current.rows).toEqual([])
    h.rerender({ results: [res(101, 1, true)], entries: [], open: true })
    expect(h.result.current.rows).toEqual([])
  })

  it('an answer that arrives after the close leaves the rows empty', async () => {
    const releases: Array<() => void> = []
    const send = vi.fn(() => new Promise((resolve) => releases.push(() => resolve({ status: 'queued', id: 101 }))))
    const deps = { confirm: vi.fn(async () => ({ confirm_token: 't' })) as never, send: send as never }
    const h = setup(deps)
    act(() => h.result.current.run(plan(1)))
    h.rerender({ results: [], entries: [], open: false })
    releases[0]()
    await flush()
    h.rerender({ results: [res(101, 1, true)], entries: [], open: true })
    expect(h.result.current.rows).toEqual([])
  })
})

describe('useEscapeWhile', () => {
  it('Esc is delivered only while active', () => {
    const fn = vi.fn()
    const h = renderHook(({ on }) => useEscapeWhile(on, fn), { initialProps: { on: false } })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(fn).not.toHaveBeenCalled()
    h.rerender({ on: true })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

/** FleetPanel + the real BatchConfirm, with the Esc rule wired the way Shell wires it. */
function Host({ collapse }: { collapse: () => void }) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  useEscapeWhile(!confirmOpen, collapse)
  const vs = [{ ...veh(1), kind: 'copter', armed: false, link: 'ok', mode: 'GUIDED' }] as VehicleState[]
  return <FleetPanel vehicles={vs} problems={new Map()} rows={[]} dict={t('ja')} onRun={() => {}} onClose={() => {}} onConfirmChange={setConfirmOpen} />
}

describe('Esc with the batch confirm open', () => {
  it('closes the confirm only; a second Esc collapses the selection', () => {
    const collapse = vi.fn()
    render(<Host collapse={collapse} />)
    fireEvent.click(screen.getByRole('button', { name: 'アーム' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(collapse).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(collapse).toHaveBeenCalledTimes(1)
  })
})

describe('useFleetBatch monitor hint', () => {
  it('the default live deps refuse in the UI language without sending', async () => {
    const { setMonitorMode } = await import('../shared/api/monitorMode')
    const { vehicleStore } = await import('../features/vehicles/store')
    const push = vi.spyOn(vehicleStore, 'pushLocalResult')
    setMonitorMode(true)
    try {
      const h = renderHook(() => useFleetBatch({ results: [], entries: [], open: true, monitorHint: 'HINT' }))
      act(() => h.result.current.run(plan(1)))
      await flush()
      expect(push).toHaveBeenCalledWith(expect.objectContaining({ sysid: 1, ok: false, reason: expect.stringContaining('HINT') }))
    } finally {
      setMonitorMode(false)
      push.mockRestore()
    }
  })
})
