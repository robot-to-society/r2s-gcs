import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isMonitorMode, setMonitorMode } from '../shared/api/monitorMode'
import { vehicleStore } from '../features/vehicles/store'
import { Shell } from './Shell'

vi.mock('../features/map/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

let socket: FakeSocket | null = null

class FakeSocket {
  constructor() {
    socket = this
  }
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((ev: MessageEvent<string>) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null
  onerror: (() => void) | null = null
  send() {}
  close() {}
}

const meWith = (monitor_mode: boolean) => ({ username: 'op', role: 'operator' as const, dev_mode: false, hostname: 'rgcs', monitor_mode })

describe('Shell monitor mode sync', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocket', FakeSocket)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: 'not_found', message: 'x' } }), { status: 404, headers: { 'content-type': 'application/json' } })))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    setMonitorMode(false)
  })

  it('feeds me.monitor_mode into the store', () => {
    render(<Shell me={meWith(true)} lang="ja" />)
    expect(isMonitorMode()).toBe(true)
    expect(screen.getByTestId('monitor-badge')).toBeInTheDocument()
  })

  it('resets the store when the shell goes away (logout)', () => {
    const { unmount } = render(<Shell me={meWith(true)} lang="ja" />)
    unmount()
    expect(isMonitorMode()).toBe(false)
  })

  it('a normal-mode shell mounted after a monitor one never shows the badge', () => {
    render(<Shell me={meWith(true)} lang="ja" />).unmount()
    let badgeInserted = false
    const observer = new MutationObserver(() => {})
    observer.observe(document.body, { childList: true, subtree: true })
    render(<Shell me={meWith(false)} lang="ja" />)
    // a badge painted for one commit shows up as a removed node (it is gone again by now)
    for (const r of observer.takeRecords()) {
      r.removedNodes.forEach((n) => {
        if (n instanceof Element && (n.matches('[data-testid="monitor-badge"]') || n.querySelector('[data-testid="monitor-badge"]'))) badgeInserted = true
      })
    }
    observer.disconnect()
    expect(badgeInserted).toBe(false)
    expect(screen.queryByTestId('monitor-badge')).not.toBeInTheDocument()
  })
})

const vehicle = (sysid: number, name: string) => ({
  sysid, name, kind: 'copter', mode: 'AUTO', armed: true, lat: 36.25, lon: 137.63, alt_rel: 30, alt_msl: 1500, hdg: 0, ground_speed: 5, climb: 0,
  battery: { pct: 80, volt: 23, current: null }, link: 'ok', last_rx_ms: 0, gps: { fix: 3, sats: 10, hdop: 1 }, warn: false, unread: 0,
})

describe('Shell batch panel in monitor mode', () => {
  beforeEach(() => {
    socket = null
    vi.stubGlobal('WebSocket', FakeSocket)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: 'not_found', message: 'x' } }), { status: 404, headers: { 'content-type': 'application/json' } })))
  })
  afterEach(() => {
    vehicleStore.disconnect()
    vi.unstubAllGlobals()
    setMonitorMode(false)
  })

  async function openBatchPanel(monitor: boolean): Promise<HTMLElement> {
    vehicleStore.connect('ws://test/ws')
    render(<Shell me={meWith(monitor)} lang="ja" />)
    await act(async () => {
      if (socket) socket.readyState = 1
      socket?.onopen?.()
      socket?.onmessage?.({ data: JSON.stringify({ t: 'snapshot', vehicles: [vehicle(1, 'UAV-01'), vehicle(2, 'UAV-02')], cameras: [], video_sources: [] }) } as MessageEvent<string>)
    })
    fireEvent.click(await screen.findByRole('option', { name: /UAV-01/ }))
    fireEvent.click(screen.getByRole('option', { name: /UAV-02/ }), { ctrlKey: true })
    return document.querySelector('.fp-actions') as HTMLElement
  }

  it('the batch panel action buttons are disabled with the monitor hint in monitor mode', async () => {
    const actions = await openBatchPanel(true)
    const buttons = within(actions).getAllByRole('button')
    expect(buttons.length).toBeGreaterThan(0)
    for (const b of buttons) {
      expect(b).toBeDisabled()
      expect(b).toHaveAttribute('title', '監視モードのため操作できません')
    }
  })

  it('the batch panel action buttons are enabled in normal mode', async () => {
    const actions = await openBatchPanel(false)
    expect(within(actions).getByRole('button', { name: /一時停止/ })).toBeEnabled()
  })
})
