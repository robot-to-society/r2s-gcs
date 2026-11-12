import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { t } from '../../shared/i18n'
import { setMonitorMode } from '../../shared/api/monitorMode'
import { UploadTargets } from './UploadTargets'

const dict = t('ja')
const vehicles = [
  { sysid: 1, name: 'UAV-01' },
  { sysid: 2, name: 'UAV-02' },
  { sysid: 3, name: 'UAV-03' },
]

describe('UploadTargets', () => {
  it('starts with the mission target ticked; all / none and single toggles pick the vehicles to write', () => {
    const onWrite = vi.fn()
    render(<UploadTargets vehicles={vehicles} target={2} dict={dict} onWrite={onWrite} onClose={vi.fn()} />)
    const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(name) }) as HTMLInputElement
    expect([box('UAV-01').checked, box('UAV-02').checked, box('UAV-03').checked]).toEqual([false, true, false])
    fireEvent.click(screen.getByRole('button', { name: 'すべて選択' }))
    expect(screen.getByRole('button', { name: '3 機に書き込む' })).toBeEnabled()
    fireEvent.click(box('UAV-02'))
    fireEvent.click(screen.getByRole('button', { name: '2 機に書き込む' }))
    expect(onWrite).toHaveBeenCalledWith([1, 3])
  })

  it('cannot write with nothing ticked', () => {
    render(<UploadTargets vehicles={vehicles} target={1} dict={dict} onWrite={vi.fn()} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'すべて解除' }))
    expect(screen.getByRole('button', { name: '0 機に書き込む' })).toBeDisabled()
  })
})

describe('UploadTargets in monitor mode', () => {
  afterEach(() => setMonitorMode(false))

  it('write_buttons_disabled_in_monitor_mode', () => {
    setMonitorMode(true)
    const onWrite = vi.fn()
    render(<UploadTargets vehicles={vehicles} target={2} dict={dict} onWrite={onWrite} onClose={vi.fn()} />)
    const write = screen.getByRole('button', { name: '1 機に書き込む' })
    expect(write).toBeDisabled()
    expect(write).toHaveAttribute('title', dict.monitorModeHint)
    fireEvent.click(write)
    expect(onWrite).not.toHaveBeenCalled()
  })

  it('write_button_enabled_in_normal_mode', () => {
    render(<UploadTargets vehicles={vehicles} target={2} dict={dict} onWrite={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('button', { name: '1 機に書き込む' })).toBeEnabled()
  })
})
