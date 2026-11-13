import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadTrackHistory, rowsToTracks } from './trackHistory'
import { TracksStore } from './tracksStore'

const envelope = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } })

describe('track history', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('rows_become_map_points_lon_lat_alt_time', () => {
    const t = rowsToTracks({ '3': [[1_000, 35.01, 138.53, 50, 52, 1]] })
    expect(t.get(3)).toEqual([[138.53, 35.01, 50, 1_000]])
  })

  it('loads_the_kept_window_from_the_server_into_the_store', async () => {
    const f = vi.fn<typeof fetch>(async () => envelope({ '1': [[95_000, 35, 138, 10, 12, 1]] }))
    vi.stubGlobal('fetch', f)
    const store = new TracksStore()
    store.setKeepMinutes(1, 100_000)
    await loadTrackHistory(1, store, 100_000)
    expect(String(f.mock.calls[0]![0])).toBe('/api/tracks?since=40000&until=100000')
    expect(store.getState().get(1)).toEqual([[138, 35, 10, 95_000]])
  })

  it('keeps_no_history_when_the_track_is_off', async () => {
    const f = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', f)
    await loadTrackHistory(0, new TracksStore(), 100_000)
    expect(f).not.toHaveBeenCalled()
  })
})
