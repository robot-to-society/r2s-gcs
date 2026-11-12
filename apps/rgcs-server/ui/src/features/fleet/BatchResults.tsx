import type { Dict } from '../../shared/i18n'
import { IconError, IconLoader, IconMinus, IconOk } from '../../shared/ui/icons'
import { PROBLEM_KEY } from './ProblemChip'
import type { SkipWhy } from './plan'
import type { BatchRow, RowStatus } from './results'

const WHY_KEY = {
  armed: 'fpSkipArmed',
  no_takeoff: 'fpSkipNoTakeoff',
  arm_first: 'fpSkipArmFirst',
  vtol_unknown: 'fpSkipVtolUnknown',
  no_land: 'fpSkipNoLand',
  lost: 'fleetSkipLost',
  disarmed: 'fleetSkipDisarmed',
} as const

/** Why a vehicle is left out of a batch, as text (used by the confirmation and the results). */
export function skipText(why: SkipWhy, dict: Dict): string {
  return typeof why === 'string' ? dict[WHY_KEY[why]] : dict[PROBLEM_KEY[why.problem]]
}

function StatusIcon({ status }: { readonly status: RowStatus }) {
  if (status === 'ok') return <IconOk size={14} />
  if (status === 'fail') return <IconError size={14} />
  if (status === 'skipped') return <IconMinus size={14} />
  return <IconLoader size={14} className={status === 'sending' ? 'fp-spin' : undefined} />
}

function rowText(row: BatchRow, dict: Dict): string {
  if (row.status === 'skipped') return row.why === null ? dict.fpSkipped : skipText(row.why, dict)
  if (row.status === 'fail') return row.reason ?? dict.fpFail
  if (row.status === 'ok' && row.sentMode !== null) return dict.fpSentMode.replace('{mode}', row.sentMode)
  if (row.status === 'ok') return dict.fpOk
  if (row.status === 'sent') return row.sentMode === null ? dict.fpSent : dict.fpSentMode.replace('{mode}', row.sentMode)
  return ''
}

/** Per-vehicle outcome of the last batch. */
export function BatchResults({ rows, dict }: { readonly rows: readonly BatchRow[]; readonly dict: Dict }) {
  if (rows.length === 0) return null
  return (
    <section className="fp-results" aria-label={dict.fpResults}>
      <div className="fp-sub">{dict.fpResults}</div>
      <ul className="fp-list">
        {rows.map((row) => (
          <li key={row.sysid} className={`fp-row ${row.status}`} data-testid={`fp-result-${row.sysid}`}>
            <StatusIcon status={row.status} />
            <span className="fp-name">{row.name}</span>
            <span className="t3">{rowText(row, dict)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
