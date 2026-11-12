import { describe, expect, it } from 'vitest'
import type { Map as MlMap } from 'maplibre-gl'
import { LAYER_ORDER } from './layers'
import { addPredictedLayer, PREDICTED_CASING, PREDICTED_LINE } from './predictedLayer'

interface Added {
  readonly id: string
  readonly paint: Record<string, unknown>
}

function fakeMap() {
  const layers: Added[] = []
  const m = {
    layers,
    addSource: () => undefined,
    getSource: () => ({ setData: () => undefined }),
    addLayer: (l: Added) => {
      layers.push(l)
    },
  }
  return m as typeof m & MlMap
}

describe('predicted path layer', () => {
  it('draws a dark casing under the pale dashed line so it reads on light base maps too', () => {
    const m = fakeMap()
    addPredictedLayer(m, null)
    expect(m.layers.map((l) => l.id)).toEqual([PREDICTED_CASING, PREDICTED_LINE])
    const casing = m.layers[0].paint
    expect(casing['line-color']).toBe('#0b1b2e')
    expect(casing['line-width']).toBeGreaterThan(m.layers[1].paint['line-width'] as number)
  })

  it('keeps the casing right below the line on the operations map', () => {
    const at = (id: string) => LAYER_ORDER.indexOf(id as (typeof LAYER_ORDER)[number])
    expect(at(PREDICTED_CASING)).toBe(at(PREDICTED_LINE) - 1)
    expect(at(PREDICTED_CASING)).toBeGreaterThan(at('mission-path-line'))
  })
})
