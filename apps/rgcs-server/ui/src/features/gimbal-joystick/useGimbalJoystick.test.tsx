import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setMonitorMode } from '../../shared/api/monitorMode'
import type { ClientMessage } from '../../shared/api/types'
import { DEFAULT_PROFILE } from './profile'

const sent: ClientMessage[] = []
vi.mock('../vehicles/store', () => ({ vehicleStore: { send: (m: ClientMessage) => (sent.push(m), true) } }))
const { useGimbalJoystick } = await import('./useGimbalJoystick')

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useGimbalJoystick', () => {
  afterEach(() => {
    sent.length = 0
    setVisibility('visible')
  })

  it('re-targets the currently selected vehicle when the tab comes back, not the one selected at mount', () => {
    const { rerender, unmount } = renderHook(({ sysid }: { sysid: number | null }) => useGimbalJoystick(sysid, DEFAULT_PROFILE, () => {}), {
      initialProps: { sysid: 1 },
    })
    rerender({ sysid: 2 })
    sent.length = 0
    act(() => setVisibility('hidden'))
    act(() => setVisibility('visible'))
    expect(sent.filter((m) => m.t === 'select')).toEqual([{ t: 'select', sysid: 2 }])
    unmount()
  })
})

describe('useGimbalJoystick gimbal frames', () => {
  const pad = { id: 'pad', axes: [1, 1, 1, 1], buttons: [] }
  afterEach(() => {
    sent.length = 0
    setMonitorMode(false)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function run(): void {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [pad] })
    const { unmount } = renderHook(() => useGimbalJoystick(1, DEFAULT_PROFILE, () => {}))
    act(() => vi.advanceTimersByTime(300))
    unmount()
  }

  it('sends gimbal_rate frames in normal mode', () => {
    run()
    expect(sent.some((m) => m.t === 'gimbal_rate')).toBe(true)
  })

  it('no gimbal_rate frames in monitor mode', () => {
    setMonitorMode(true)
    run()
    expect(sent.filter((m) => m.t === 'gimbal_rate' || m.t === 'input_hb')).toEqual([])
  })
})
