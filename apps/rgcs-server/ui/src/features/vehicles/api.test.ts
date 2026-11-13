import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetVehicle } from './api'

describe('vehicle api', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('forget_sends_delete_to_the_vehicle', async () => {
    const f = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ success: true, data: { sysid: 4 } }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', f)
    await forgetVehicle(4)
    expect(f.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([['/api/vehicles/4', 'DELETE']])
  })
})
