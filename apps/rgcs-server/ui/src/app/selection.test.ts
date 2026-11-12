import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EMPTY_SELECTION, collapse, isMulti, primary, prune, single, toggle, useSelection } from './selection'

describe('selection', () => {
  it('toggle adds then removes and the last added is primary', () => {
    const s = toggle(toggle(single(1), 3), 2)
    expect(s.ids).toEqual([1, 3, 2])
    expect(primary(s)).toBe(2)
    expect(isMulti(s)).toBe(true)
    expect(primary(toggle(s, 2))).toBe(3)
  })

  it('single replaces a multi-selection', () => {
    expect(single(5).ids).toEqual([5])
    expect(single(null)).toEqual(EMPTY_SELECTION)
  })

  it('collapse keeps only the primary', () => {
    expect(collapse(toggle(toggle(single(1), 3), 2)).ids).toEqual([2])
  })

  it('prunes ids that no longer exist', () => {
    const s = { ids: [1, 2, 3] }
    const p = prune(s, (id) => id !== 3)
    expect(p.ids).toEqual([1, 2])
    expect(primary(p)).toBe(2)
    expect(prune(s, () => true)).toBe(s)
  })

  it('toggle on an empty selection holds just the clicked id', () => {
    expect(toggle(EMPTY_SELECTION, 4).ids).toEqual([4])
    expect(primary(EMPTY_SELECTION)).toBeNull()
  })
})

describe('useSelection', () => {
  const setup = () => {
    const hook = renderHook(({ live }: { live: readonly number[] }) => useSelection((id) => live.includes(id)), { initialProps: { live: [1, 2, 3] } })
    act(() => hook.result.current.setSelected(1))
    act(() => hook.result.current.toggleSelected(2))
    act(() => hook.result.current.toggleSelected(3))
    return hook
  }

  it('a vehicle that drops out leaves picked, and selected falls back to the last remaining', () => {
    const { result, rerender } = setup()
    expect(result.current.selected).toBe(3)
    rerender({ live: [1, 2] })
    expect([...result.current.picked]).toEqual([1, 2])
    expect(result.current.selected).toBe(2)
    expect(result.current.multi).toBe(true)
    rerender({ live: [1] })
    expect(result.current.multi).toBe(false)
    expect(result.current.selected).toBe(1)
  })

  it('a vehicle that reappears does not rejoin the selection', () => {
    const { result, rerender } = setup()
    rerender({ live: [1, 2] })
    rerender({ live: [1, 2, 3] })
    expect([...result.current.picked]).toEqual([1, 2])
    expect(result.current.selected).toBe(2)
  })
})
