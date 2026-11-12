import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMonitorMode } from '../../shared/api/monitorMode'
import type { Mission, VehicleState } from '../../shared/api/types'
import { usePredicted } from './usePredicted'

const vehicle = { sysid: 1, name: 'UAV-01', kind: 'plane' } as VehicleState
const mission = { items: [] } as unknown as Mission

describe('usePredicted params pick', () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { values: {}, missing: [] } }), { status: 200, headers: { 'content-type': 'application/json' } }))
  beforeEach(() => {
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    setMonitorMode(false)
  })

  it('asks the vehicle for its path params in normal mode', async () => {
    renderHook(() => usePredicted(mission, vehicle))
    await vi.advanceTimersByTimeAsync(50)
    expect(fetchMock).toHaveBeenCalled()
  })

  it('no params pick in monitor mode', async () => {
    setMonitorMode(true)
    const { result } = renderHook(() => usePredicted(mission, vehicle))
    await vi.advanceTimersByTimeAsync(50)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current).toBeNull()
  })
})
