import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { VehicleState } from '../../shared/api/types'
import { t } from '../../shared/i18n'
import { BatchConfirm } from './BatchConfirm'
import type { Problem } from './health'
import { planBatch } from './plan'

const dict = t('ja')
const v = (sysid: number, patch: Partial<VehicleState> = {}) =>
  ({ sysid, name: `UAV-0${sysid}`, kind: 'copter', vtol: false, armed: true, link: 'ok', ...patch }) as VehicleState
const none = new Map<number, readonly Problem[]>()

describe('BatchConfirm', () => {
  it('notes TKOFF_ALT for a plain plane', () => {
    const plan = planBatch('takeoff', [v(1, { kind: 'plane', vtol_state: 'fw' } as Partial<VehicleState>)], none, { alt: 30 })
    render(<BatchConfirm plan={plan} problems={none} dict={dict} onExecute={() => {}} onCancel={() => {}} />)
    expect(screen.getByText(dict.fpTkoffAltNote)).toBeInTheDocument()
  })

  it('Enter executes, Escape cancels', () => {
    const onExecute = vi.fn()
    const onCancel = vi.fn()
    const plan = planBatch('arm', [v(1, { armed: false })], none, {})
    render(<BatchConfirm plan={plan} problems={none} dict={dict} onExecute={onExecute} onCancel={onCancel} />)
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(onExecute).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('no targets disables execute', () => {
    const onExecute = vi.fn()
    const plan = planBatch('arm', [v(1, { armed: true })], none, {})
    render(<BatchConfirm plan={plan} problems={none} dict={dict} onExecute={onExecute} onCancel={() => {}} />)
    expect(screen.getByRole('button', { name: '実行' })).toBeDisabled()
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(onExecute).not.toHaveBeenCalled()
  })
})
