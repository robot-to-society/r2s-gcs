// 運用モード (user 2026-11-13): normal / monitor chosen here instead of config.toml. Saving a
// different mode restarts the server; the page waits for /api/health to report it, then reloads.
import { useState } from 'react'
import { ApiError } from '../../shared/api/client'
import { healthMonitorMode, saveServerMode } from '../../shared/api/settings'
import type { ServerModeSettings } from '../../shared/api/types'
import type { Dict } from '../../shared/i18n'

export interface ServerModeDeps {
  readonly save: (monitor: boolean) => Promise<void>
  readonly healthMonitor: () => Promise<boolean | null>
  readonly reload: () => void
  readonly pollMs: number
}

const DEFAULT_DEPS: ServerModeDeps = { save: saveServerMode, healthMonitor: healthMonitorMode, reload: () => window.location.reload(), pollMs: 1000 }
/** Give up on the restart after this long (a Pi boot of the service is a few seconds). */
const RESTART_TIMEOUT_MS = 90_000

type Status = 'idle' | 'restarting' | 'busy' | 'no_url' | 'failed' | 'timeout'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function waitForMode(deps: ServerModeDeps, want: boolean): Promise<boolean> {
  const until = Date.now() + RESTART_TIMEOUT_MS
  while (Date.now() < until) {
    await sleep(deps.pollMs)
    if ((await deps.healthMonitor()) === want) return true
  }
  return false
}

function errorStatus(e: unknown): Status {
  if (e instanceof ApiError && e.code === 'busy') return 'busy'
  if (e instanceof ApiError && e.code === 'no_mavlink_url') return 'no_url'
  return 'failed'
}

interface Props {
  readonly dict: Dict
  readonly isAdmin: boolean
  readonly server: ServerModeSettings | null
  readonly deps?: ServerModeDeps
}

export function ServerModeCard({ dict, isAdmin, server, deps = DEFAULT_DEPS }: Props) {
  const [want, setWant] = useState<boolean | null>(null)
  const [status, setStatus] = useState<Status>('idle')
  const running = server?.monitor_mode ?? false
  const chosen = want ?? running
  const locked = !isAdmin || server === null || status === 'restarting'
  const apply = async () => {
    if (want === null) return
    setStatus('restarting')
    try {
      await deps.save(want)
    } catch (e) {
      return setStatus(errorStatus(e))
    }
    if (await waitForMode(deps, want)) deps.reload()
    else setStatus('timeout')
  }
  const message = { idle: '', restarting: dict.serverModeRestarting, busy: dict.serverModeBusy, no_url: dict.serverModeNoUrl, failed: dict.failed, timeout: dict.serverModeTimeout }[status]
  const option = (monitor: boolean, label: string, note: string, disabled: boolean) => (
    <label className="row" style={{ gap: 8, alignItems: 'flex-start', opacity: disabled ? 0.55 : 1 }}>
      <input type="radio" name="server-mode" aria-label={label} aria-describedby={`server-mode-${monitor ? 'monitor' : 'normal'}`} checked={chosen === monitor} disabled={disabled} onChange={() => setWant(monitor === running ? null : monitor)} />
      <span>
        <span style={{ fontSize: 14, fontWeight: 500 }}>{label}</span>
        <span id={`server-mode-${monitor ? 'monitor' : 'normal'}`} className="t3" style={{ display: 'block', fontSize: 12, marginTop: 2 }}>
          {note}
        </span>
      </span>
    </label>
  )
  return (
    <div className="surface" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="server-mode-card">
      <div>
        <div className="h1">{dict.serverMode}</div>
        <div className="t3" style={{ fontSize: 12, marginTop: 3 }}>
          {isAdmin ? dict.serverModeNote : dict.serverModeAdminOnly}
        </div>
      </div>
      <div role="radiogroup" aria-label={dict.serverMode} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {option(false, dict.serverModeNormal, dict.serverModeNormalNote, locked || !(server?.can_normal ?? false))}
        {option(true, dict.serverModeMonitor, dict.serverModeMonitorNote, locked)}
      </div>
      {server && !server.can_normal && <div className="t3" style={{ fontSize: 12 }}>{dict.serverModeNoUrl}</div>}
      {want !== null && status !== 'restarting' && (
        <div className="hint caution" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span>{want ? dict.serverModeToMonitorWarn : dict.serverModeToNormalWarn}</span>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn primary" onClick={() => void apply()}>
              {dict.serverModeApply}
            </button>
            <button type="button" className="btn" onClick={() => setWant(null)}>
              {dict.cancel}
            </button>
          </div>
        </div>
      )}
      {message && <div className={status === 'restarting' ? 't3' : 'hint caution'}>{message}</div>}
    </div>
  )
}
