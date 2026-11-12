import { useEffect, useState } from 'react'
import type { VehicleState } from '../../shared/api/types'
import { cmdLabel, type Dict } from '../../shared/i18n'
import { IconClose, IconHouse, IconLand, IconPause, IconPower, IconPowerOff, IconTakeoff } from '../../shared/ui/icons'
import { TAKEOFF_ALT_DEFAULT } from '../commands/catalog'
import { commonModes } from './airframe'
import { BatchConfirm } from './BatchConfirm'
import { BatchResults } from './BatchResults'
import type { Problem } from './health'
import { NEEDS_ONE_CONFIRM, planBatch, type BatchAction, type BatchOpts, type BatchPlan } from './plan'
import { ProblemChip } from './ProblemChip'
import type { BatchRow } from './results'

export interface FleetPanelProps {
  readonly vehicles: readonly VehicleState[]
  readonly problems: ReadonlyMap<number, readonly Problem[]>
  readonly rows: readonly BatchRow[]
  readonly dict: Dict
  readonly onRun: (plan: BatchPlan) => void
  readonly onClose: () => void
  /** The batch confirmation opened (true) or closed (false); the Esc rule of the shell needs it. */
  readonly onConfirmChange?: (open: boolean) => void
  /** Monitor mode: every action is off, with this as the reason. */
  readonly disabledReason?: string
}

interface ActionProps {
  readonly dict: Dict
  readonly alt: string
  readonly setAlt: (v: string) => void
  readonly disabled: boolean
  readonly reason?: string
  readonly press: (action: BatchAction) => void
}

function ActionButtons({ dict, alt, setAlt, disabled, reason, press }: ActionProps) {
  const altNum = alt.trim() === '' ? NaN : Number(alt)
  const btn = (action: BatchAction, icon: React.ReactNode, off = false) => (
    <button type="button" className="btn" disabled={disabled || off} title={reason} onClick={() => press(action)}>
      {icon}
      {cmdLabel(action, dict)}
    </button>
  )
  return (
    <div className="fp-actions">
      {btn('arm', <IconPower size={16} />)}
      {btn('disarm', <IconPowerOff size={16} />)}
      <label className="fp-alt">
        <span className="t3">{dict.fpTakeoffAlt}</span>
        <input type="number" value={alt} onChange={(e) => setAlt(e.target.value)} />
      </label>
      {btn('takeoff', <IconTakeoff size={16} />, !(Number.isFinite(altNum) && altNum > 0))}
      {btn('pause', <IconPause size={16} />)}
      {btn('land', <IconLand size={16} />)}
      {btn('rtl', <IconHouse size={16} />)}
    </div>
  )
}

interface ModeProps {
  readonly dict: Dict
  readonly modes: readonly string[]
  readonly mode: string
  readonly setMode: (m: string) => void
  readonly disabled: boolean
  readonly reason?: string
  readonly apply: () => void
}

function ModeRow({ dict, modes, mode, setMode, disabled, reason, apply }: ModeProps) {
  if (modes.length === 0) return <div className="hint-line t3">{dict.fpNoCommonMode}</div>
  return (
    <div className="fp-mode">
      <select aria-label={cmdLabel('set_mode', dict)} value={mode} onChange={(e) => setMode(e.target.value)}>
        {modes.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <button type="button" className="btn" disabled={disabled || mode === ''} title={reason} onClick={apply}>
        {dict.fpModeApply}
      </button>
    </div>
  )
}

function PickedList({ vehicles, problems, dict }: Pick<FleetPanelProps, 'vehicles' | 'problems' | 'dict'>) {
  return (
    <ul className="fp-list">
      {vehicles.map((v) => (
        <li key={v.sysid} className="fp-row">
          <span className="fp-name">{v.name}</span>
          <span className="t3 num">{v.mode}</span>
          <ProblemChip problems={problems.get(v.sysid) ?? []} dict={dict} />
        </li>
      ))}
    </ul>
  )
}

/** Batch actions for the picked vehicles; arm and takeoff go through one confirmation. */
export function FleetPanel({ vehicles, problems, rows, dict, onRun, onClose, onConfirmChange, disabledReason }: FleetPanelProps) {
  const [alt, setAlt] = useState(String(TAKEOFF_ALT_DEFAULT))
  const [pickedMode, setMode] = useState('')
  const [pending, setPending] = useState<BatchPlan | null>(null)
  const confirmOpen = pending !== null
  useEffect(() => onConfirmChange?.(confirmOpen), [confirmOpen, onConfirmChange])
  useEffect(() => () => onConfirmChange?.(false), [onConfirmChange])
  const modes = commonModes(vehicles)
  const mode = modes.includes(pickedMode) ? pickedMode : (modes[0] ?? '')
  const disabled = disabledReason !== undefined
  const run = (action: BatchAction, opts: BatchOpts) => {
    const plan = planBatch(action, vehicles, problems, opts)
    if (NEEDS_ONE_CONFIRM.has(action)) setPending(plan)
    else onRun(plan)
  }
  const press = (action: BatchAction) => {
    const n = Number(alt)
    if (action === 'takeoff' && !(alt.trim() !== '' && Number.isFinite(n) && n > 0)) return
    run(action, action === 'takeoff' ? { alt: n } : {})
  }
  const execute = () => {
    if (pending) onRun(pending)
    setPending(null)
  }
  return (
    <aside className="fleet-panel g panel float" aria-label={dict.fpTitle.replace('{n}', String(vehicles.length))}>
      <header className="fp-head">
        <span className="h2">{dict.fpTitle.replace('{n}', String(vehicles.length))}</span>
        <button type="button" className="btn-icon sm" aria-label={dict.fpClear} title={dict.fpClear} onClick={onClose}>
          <IconClose size={16} />
        </button>
      </header>
      {disabled && <div className="hint-line t3">{disabledReason}</div>}
      <ActionButtons dict={dict} alt={alt} setAlt={setAlt} disabled={disabled} reason={disabledReason} press={press} />
      <ModeRow dict={dict} modes={modes} mode={mode} setMode={setMode} disabled={disabled} reason={disabledReason} apply={() => run('set_mode', { mode })} />
      <PickedList vehicles={vehicles} problems={problems} dict={dict} />
      <BatchResults rows={rows} dict={dict} />
      {pending && <BatchConfirm plan={pending} problems={problems} dict={dict} onExecute={execute} onCancel={() => setPending(null)} />}
    </aside>
  )
}
