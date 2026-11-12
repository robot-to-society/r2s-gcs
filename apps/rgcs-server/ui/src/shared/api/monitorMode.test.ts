import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { isMonitorMode, setMonitorMode, useMonitorMode } from './monitorMode'

describe('monitor mode store', () => {
  afterEach(() => setMonitorMode(false))

  it('defaults to false', () => {
    expect(isMonitorMode()).toBe(false)
    expect(renderHook(() => useMonitorMode()).result.current).toBe(false)
  })

  it('useMonitorMode re-renders when setMonitorMode changes', () => {
    const { result } = renderHook(() => useMonitorMode())
    act(() => setMonitorMode(true))
    expect(result.current).toBe(true)
    expect(isMonitorMode()).toBe(true)
    act(() => setMonitorMode(false))
    expect(result.current).toBe(false)
  })
})
