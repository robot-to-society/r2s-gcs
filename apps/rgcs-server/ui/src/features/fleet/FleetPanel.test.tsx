import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { VehicleState } from '../../shared/api/types'
import { t } from '../../shared/i18n'
import { FleetPanel } from './FleetPanel'
import type { Problem } from './health'
import type { BatchRow } from './results'

const dict = t('ja')
const v = (sysid: number, patch: Partial<VehicleState> = {}) =>
  ({ sysid, name: `UAV-0${sysid}`, kind: 'copter', vtol: false, armed: true, link: 'ok', mode: 'GUIDED', ...patch }) as VehicleState
const none = new Map<number, readonly Problem[]>()

function setup(vehicles: VehicleState[], extra: Partial<Parameters<typeof FleetPanel>[0]> = {}) {
  const onRun = vi.fn()
  const onClose = vi.fn()
  render(<FleetPanel vehicles={vehicles} problems={none} rows={[]} dict={dict} onRun={onRun} onClose={onClose} {...extra} />)
  return { onRun, onClose }
}
const altInput = () => screen.getByLabelText('離陸高度 (m)') as HTMLInputElement

describe('FleetPanel', () => {
  it('pause runs at once with the plan', () => {
    const { onRun } = setup([v(1), v(2)])
    fireEvent.click(screen.getByRole('button', { name: '一時停止' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onRun).toHaveBeenCalledTimes(1)
    const plan = onRun.mock.calls[0][0]
    expect(plan.action).toBe('pause')
    expect(plan.targets).toHaveLength(2)
  })

  it('arm opens one confirmation listing targets and skipped', () => {
    const problems = new Map<number, readonly Problem[]>([[2, ['gps']]])
    const { onRun } = setup([v(1, { armed: false }), v(2, { armed: false })], { problems })
    fireEvent.click(screen.getByRole('button', { name: 'アーム' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('UAV-01')).toBeInTheDocument()
    expect(within(dialog).getByText('UAV-02')).toBeInTheDocument()
    expect(within(dialog).getByTestId('fleet-skip-2').textContent).toContain('GPS 不良')
    expect(onRun).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '実行' }))
    expect(onRun).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('disarm asks once like arm and runs only on execute', () => {
    const { onRun } = setup([v(1), v(2)])
    fireEvent.click(screen.getByRole('button', { name: 'ディスアーム' }))
    const dialog = screen.getByRole('dialog')
    expect(onRun).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('button', { name: '実行' })).toHaveClass('btn-danger')
    fireEvent.click(within(dialog).getByRole('button', { name: '実行' }))
    expect(onRun).toHaveBeenCalledTimes(1)
    expect(onRun.mock.calls[0][0].action).toBe('disarm')
  })

  it('takeoff is disabled for an invalid altitude', () => {
    setup([v(1)])
    for (const value of ['', '0', '-5']) {
      fireEvent.change(altInput(), { target: { value } })
      expect(screen.getByRole('button', { name: '離陸' })).toBeDisabled()
    }
  })

  it('takeoff uses one altitude for all', () => {
    const { onRun } = setup([v(1), v(2)])
    fireEvent.change(altInput(), { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: '離陸' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '実行' }))
    const plan = onRun.mock.calls[0][0]
    expect(plan.action).toBe('takeoff')
    expect(plan.targets.map((x: { command: { args: { alt_rel: number } } }) => x.command.args.alt_rel)).toEqual([45, 45])
  })

  it('the mode list holds only shared modes and maps LOITER for a hovering QuadPlane', () => {
    const quad = v(2, { kind: 'plane', vtol: true, vtol_state: 'mc' } as Partial<VehicleState>)
    const { onRun } = setup([v(1), quad])
    const select = screen.getByRole('combobox') as HTMLSelectElement
    const options = Array.from(select.options).map((o) => o.value)
    expect(options).toContain('LOITER')
    expect(options).not.toContain('BRAKE')
    expect(options).not.toContain('QHOVER')
    fireEvent.change(select, { target: { value: 'LOITER' } })
    fireEvent.click(screen.getByRole('button', { name: '変更' }))
    const plan = onRun.mock.calls[0][0]
    expect(plan.action).toBe('set_mode')
    expect(plan.targets.find((x: { vehicle: VehicleState }) => x.vehicle.sysid === 2).sentMode).toBe('QLOITER')
  })

  it('the confirmation renders outside the panel so it covers the screen', () => {
    const { container } = render(<FleetPanel vehicles={[v(1, { armed: false })]} problems={none} rows={[]} dict={dict} onRun={() => {}} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'アーム' }))
    const panel = container.querySelector('.fleet-panel') as HTMLElement
    const dialog = screen.getByRole('dialog')
    expect(panel.contains(dialog)).toBe(false)
    expect(document.body.contains(dialog)).toBe(true)
  })

  it('disabledReason disables every action', () => {
    const { onClose } = setup([v(1)], { disabledReason: '監視モード' })
    for (const name of ['アーム', 'ディスアーム', '離陸', '一時停止', '着陸', '帰還', '変更']) {
      const b = screen.getByRole('button', { name })
      expect(b).toBeDisabled()
      expect(b).toHaveAttribute('title', '監視モード')
    }
    fireEvent.click(screen.getByRole('button', { name: dict.fpClear }))
    expect(onClose).toHaveBeenCalled()
  })

  it('the close button clears the selection', () => {
    const { onClose } = setup([v(1)])
    fireEvent.click(screen.getByRole('button', { name: dict.fpClear }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('results show sent mode, failure reason and skip reason', () => {
    const rows: BatchRow[] = [
      { sysid: 1, name: 'UAV-01', status: 'ok', id: 1, sentMode: 'QLOITER', why: null, reason: null },
      { sysid: 2, name: 'UAV-02', status: 'fail', id: 2, sentMode: null, why: null, reason: 'denied' },
      { sysid: 3, name: 'UAV-03', status: 'skipped', id: null, sentMode: null, why: 'armed', reason: null },
    ]
    setup([v(1), v(2), v(3)], { rows })
    expect(screen.getByText('QLOITER に変更')).toBeInTheDocument()
    expect(screen.getByText('denied')).toBeInTheDocument()
    expect(screen.getByText('アーム済み')).toBeInTheDocument()
  })

  it('reports the confirmation opening and closing', () => {
    const onConfirmChange = vi.fn()
    setup([v(1, { armed: false })], { onConfirmChange })
    fireEvent.click(screen.getByRole('button', { name: 'アーム' }))
    expect(onConfirmChange).toHaveBeenLastCalledWith(true)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onConfirmChange).toHaveBeenLastCalledWith(false)
  })
})
