import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { cmdLabel, type Dict } from '../../shared/i18n'
import { DESTRUCTIVE } from '../commands/catalog'
import { useConfirmKeys } from '../commands/confirmKeys'
import { skipText } from './BatchResults'
import type { Problem } from './health'
import type { BatchPlan } from './plan'

interface Props {
  readonly plan: BatchPlan
  readonly problems: ReadonlyMap<number, readonly Problem[]>
  readonly dict: Dict
  readonly onExecute: () => void
  readonly onCancel: () => void
}

/** One confirmation for the whole batch: targets by name, skipped vehicles with the reason. */
export function BatchConfirm({ plan, dict, onExecute, onCancel }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const count = plan.targets.length
  const title = dict.fpConfirmTitle.replace('{n}', String(count)).replace('{cmd}', cmdLabel(plan.action, dict))
  useConfirmKeys(box, count > 0 ? onExecute : null, onCancel)
  const note = plan.targets.some((t) => t.tkoffAlt)
  return createPortal(
    <div className="modal-backdrop">
      <div ref={box} className="g-strong confirm" role="dialog" aria-label={title}>
        <div className="h2">{title}</div>
        <div className={count === 0 ? 'hint caution fleet-scope' : 't2 fleet-scope'}>{dict.fpScope.replace('{n}', String(count))}</div>
        <ul className="fleet-list">
          {plan.targets.map((t) => (
            <li key={t.vehicle.sysid} data-testid={`fleet-${t.vehicle.sysid}`}>
              <span>{t.vehicle.name}</span>
              <span className="t3 num">{t.vehicle.mode}</span>
            </li>
          ))}
        </ul>
        {plan.skipped.length > 0 && (
          <ul className="fleet-list skipped" aria-label={dict.fpSkipped}>
            {plan.skipped.map(({ vehicle, why }) => (
              <li key={vehicle.sysid} data-testid={`fleet-skip-${vehicle.sysid}`}>
                <span>{vehicle.name}</span>
                <span className="t3">{skipText(why, dict)}</span>
              </li>
            ))}
          </ul>
        )}
        {note && <div className="t3 fp-note">{dict.fpTkoffAltNote}</div>}
        <div className="confirm-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            {dict.cancel}
          </button>
          <button type="button" className={`btn ${DESTRUCTIVE.has(plan.action) ? 'btn-danger' : 'btn-primary'}`} disabled={count === 0} onClick={onExecute}>
            {dict.execute}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
