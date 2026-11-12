import type { RoiTarget } from '../../shared/api/types'
import { useMonitorMode } from '../../shared/api/monitorMode'
import type { Dict } from '../../shared/i18n'
import { isSet } from './schema'

interface Props {
  readonly targets: readonly RoiTarget[]
  readonly activeId: string | null
  readonly onStart: (id: string) => void
  readonly onStop: () => void
  readonly dict: Dict
}

/** Cockpit ROI chips (prototype line 788): one per set preset, the active one lit, then 停止. */
export function RoiChips({ targets, activeId, onStart, onStop, dict }: Props) {
  const monitor = useMonitorMode()
  const off = monitor ? dict.monitorModeHint : undefined
  return (
    <div className="g-ctl chips">
      <span className="t3" style={{ fontSize: 11, fontWeight: 600 }}>
        ROI
      </span>
      {targets.filter(isSet).map((r) => {
        const on = r.id === activeId
        return (
          <button key={r.id} type="button" className={on ? 'chip on' : 'chip'} aria-pressed={on} title={off ?? (on ? dict.roiStop : dict.roiStart)} disabled={monitor} onClick={() => (on ? onStop() : onStart(r.id))}>
            {r.name}
          </button>
        )
      })}
      <button type="button" className="chip" style={{ color: 'var(--text-3)', borderColor: 'transparent' }} title={off ?? dict.roiStop} disabled={monitor} onClick={onStop}>
        {dict.roiStopAction}
      </button>
    </div>
  )
}
