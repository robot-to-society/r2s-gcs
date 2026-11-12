import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isMonitorMode, setMonitorMode } from '../shared/api/monitorMode'
import { Shell } from './Shell'

vi.mock('../features/map/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

class FakeSocket {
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
