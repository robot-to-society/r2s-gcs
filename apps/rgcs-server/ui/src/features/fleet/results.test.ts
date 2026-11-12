import { describe, expect, it } from 'vitest'
import type { CommandResult, VehicleState } from '../../shared/api/types'
import type { BatchPlan } from './plan'
import { failedIds, onQueued, settleRows, startRows } from './results'

const v = (sysid: number) => ({ sysid, name: `UAV-0${sysid}` }) as VehicleState
const plan: BatchPlan = {
  action: 'arm',
  targets: [
    { vehicle: v(1), command: { cmd: 'arm' }, sentMode: null, tkoffAlt: false },
    { vehicle: v(2), command: { cmd: 'arm' }, sentMode: 'GUIDED', tkoffAlt: false },
  ],
  skipped: [{ vehicle: v(3), why: 'lost' }],
}
const res = (id: number, ok: boolean, reason: string | null = null) => ({ id, sysid: 1, cmd: 'arm', ok, reason, ts: 0 }) as CommandResult

describe('startRows', () => {
  it('lists targets sending then skipped', () => {
    expect(startRows(plan)).toEqual([
      { sysid: 1, name: 'UAV-01', status: 'sending', id: null, sentMode: null, why: null, reason: null },
      { sysid: 2, name: 'UAV-02', status: 'sending', id: null, sentMode: 'GUIDED', why: null, reason: null },
      { sysid: 3, name: 'UAV-03', status: 'skipped', id: null, sentMode: null, why: 'lost', reason: null },
    ])
  })
})

describe('onQueued', () => {
  it('marks sent with the id or fail with the message', () => {
    const rows = startRows(plan)
    const sent = onQueued(rows, { sysid: 1, ok: true, id: 7 })
    expect(sent[0]).toMatchObject({ status: 'sent', id: 7 })
    const failed = onQueued(sent, { sysid: 2, ok: false, message: 'busy' })
    expect(failed[1]).toMatchObject({ status: 'fail', reason: 'busy' })
    expect(rows[0].status).toBe('sending')
  })
})

describe('settleRows', () => {
  const sent = onQueued(startRows(plan), { sysid: 1, ok: true, id: 7 })
  it('marks ok', () => {
    expect(settleRows(sent, [res(7, true)], () => null)[0]).toMatchObject({ status: 'ok' })
  })
  it('uses the PreArm text for a refused arm', () => {
    const out = settleRows(sent, [res(7, false, 'denied')], () => 'PreArm: GPS not healthy')
    expect(out[0]).toMatchObject({ status: 'fail', reason: 'PreArm: GPS not healthy' })
  })
  it('falls back to the result reason', () => {
    expect(settleRows(sent, [res(7, false, 'denied')], () => null)[0].reason).toBe('denied')
  })
  it('ignores results whose id belongs to no row', () => {
    expect(settleRows(sent, [res(99, true)], () => null)).toBe(sent)
  })
})

describe('failedIds', () => {
  it('is the sysids with fail', () => {
    const rows = onQueued(startRows(plan), { sysid: 2, ok: false, message: 'x' })
    expect(failedIds(rows)).toEqual(new Set([2]))
  })
})
