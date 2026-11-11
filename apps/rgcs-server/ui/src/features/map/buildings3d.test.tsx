import { StrictMode, type ReactNode } from 'react'
import { act, renderHook } from '@testing-library/react'
import type { IControl, Map as MlMap } from 'maplibre-gl'
import { describe, expect, it, vi } from 'vitest'
import { Tile3DLayer } from '@deck.gl/geo-layers'
import { Tiles3DLoader } from '@loaders.gl/3d-tiles'
import { useBuildings3d } from './buildings3d'

// WebGL is unavailable in jsdom; keep real layers and replace only the GPU control.
vi.mock('@deck.gl/mapbox', () => ({
  MapboxOverlay: class {
    readonly props: { interleaved: boolean; layers: Tile3DLayer[] }
    constructor(props: { interleaved: boolean; layers: Tile3DLayer[] }) { this.props = props }
    onAdd() { return document.createElement('div') }
    onRemove() {}
  },
}))
vi.mock('maplibre-gl', () => ({
  AttributionControl: class {
    readonly options: { customAttribution: string; compact: boolean }
    constructor(options: { customAttribution: string; compact: boolean }) { this.options = options }
    onAdd() { return document.createElement('div') }
    onRemove() {}
  },
}))

class FakeMap {
  controls = new Set<IControl>()
  handlers = new Map<string, Set<() => void>>()
  on(event: string, callback: () => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set())
    this.handlers.get(event)!.add(callback)
  }
  off(event: string, callback: () => void) { this.handlers.get(event)?.delete(callback) }
  fire(event: string) { this.handlers.get(event)?.forEach((callback) => callback()) }
  addControl(control: IControl) { this.controls.add(control) }
  hasControl(control: IControl) { return this.controls.has(control) }
  removeControl(control: IControl) {
    if (!this.controls.delete(control)) throw new Error('Control already removed')
  }
  remove() { this.controls.clear(); this.fire('remove') }
}
const URL = 'https://buildings.local/tileset.json'
type Props = { mode: '2d' | '3d'; buildingsTileset: string | null }
function setup(initialProps: Props, ready = true, strict = false) {
  const m = new FakeMap()
  const map = { current: m as unknown as MlMap }
  const loaded = { current: ready }
  const hook = renderHook((props: Props) => useBuildings3d({ map, loaded, terrainTiles: 'https://dem.local/{z}/{x}/{y}.png', ...props }), {
    initialProps,
    wrapper: strict ? ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode> : undefined,
  })
  return { m, loaded, ...hook }
}

describe('3D buildings lifecycle', () => {
  it.each<Props>([{ mode: '2d', buildingsTileset: URL }, { mode: '3d', buildingsTileset: null }])('adds nothing for %j', (props) => {
    const { m } = setup(props)
    expect(m.controls.size).toBe(0)
  })

  it('adds one interleaved tileset and visible building credit only while in 3D', () => {
    const { m, rerender, unmount } = setup({ mode: '2d', buildingsTileset: URL })
    for (let i = 0; i < 3; i++) {
      rerender({ mode: '3d', buildingsTileset: URL })
      expect(m.controls.size).toBe(2)
      const [overlay, credit] = [...m.controls] as unknown as [
        { props: { interleaved: boolean; layers: Tile3DLayer[] } },
        { options: { customAttribution: string; compact: boolean } },
      ]
      expect(overlay.props.interleaved).toBe(true)
      expect(overlay.props.layers).toHaveLength(1)
      const layer = overlay.props.layers[0]!
      expect(layer).toBeInstanceOf(Tile3DLayer)
      expect(layer.props.data).toBe(URL)
      expect(layer.props.loaders).toEqual([Tiles3DLoader])
      expect(layer.props.pickable).toBe(false)
      expect(credit.options.customAttribution).toContain('Buildings: PLATEAU')
      expect(credit.options.compact).toBe(false)
      rerender({ mode: '2d', buildingsTileset: URL })
      expect(m.controls.size).toBe(0)
    }
    unmount()
    expect([...m.handlers.values()].every((h) => h.size === 0)).toBe(true)
  })

  it('replaces the old overlay on URL changes and removes it when disabled', () => {
    const { m, rerender } = setup({ mode: '3d', buildingsTileset: URL })
    const old = [...m.controls]
    const replacement = 'https://city.local/tileset.json'
    rerender({ mode: '3d', buildingsTileset: replacement })
    expect(old.every((control) => !m.controls.has(control))).toBe(true)
    expect(m.controls.size).toBe(2)
    const overlay = [...m.controls][0] as unknown as { props: { layers: Tile3DLayer[] } }
    expect(overlay.props.layers[0]!.props.data).toBe(replacement)
    rerender({ mode: '3d', buildingsTileset: null })
    expect(m.controls.size).toBe(0)
  })

  it('waits for load and does not duplicate controls on later load events', () => {
    const { m, loaded, unmount } = setup({ mode: '3d', buildingsTileset: URL }, false)
    expect(m.controls.size).toBe(0)
    act(() => { loaded.current = true; m.fire('load'); m.fire('load') })
    expect(m.controls.size).toBe(2)
    unmount()
    expect(m.controls.size).toBe(0)
  })

  it('cancels pending creation when leaving 3D before load', () => {
    const { m, rerender } = setup({ mode: '3d', buildingsTileset: URL }, false)
    rerender({ mode: '2d', buildingsTileset: URL })
    act(() => m.fire('load'))
    expect(m.controls.size).toBe(0)
  })

  it('cancels pending creation on unmount', () => {
    const { m, unmount } = setup({ mode: '3d', buildingsTileset: URL }, false)
    unmount()
    act(() => m.fire('load'))
    expect(m.controls.size).toBe(0)
  })

  it('cleans up StrictMode replay and tolerates map removal before unmount', () => {
    const { m, unmount } = setup({ mode: '3d', buildingsTileset: URL }, true, true)
    expect(m.controls.size).toBe(2)
    act(() => m.remove())
    unmount()
    expect(m.controls.size).toBe(0)
    expect([...m.handlers.values()].every((h) => h.size === 0)).toBe(true)
  })
})
