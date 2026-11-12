import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMonitorMode } from '../../shared/api/monitorMode'
import type { VehicleState } from '../../shared/api/types'
import { t } from '../../shared/i18n'
import { EmergencyRow } from './EmergencyRow'

const vehicle = { sysid: 1, name: 'UAV-01', kind: 'copter', link: 'ok' } as VehicleState

describe('EmergencyRow', () => {
  afterEach(() => setMonitorMode(false))

  it('emergency buttons call onCommand in normal mode', () => {
    const onCommand = vi.fn()
    render(<EmergencyRow vehicle={vehicle} dict={t('ja')} onCommand={onCommand} />)
    fireEvent.click(screen.getByRole('button', { name: '帰還' }))
    expect(onCommand).toHaveBeenCalledWith({ cmd: 'rtl' })
  })

  describe('in monitor mode', () => {
    beforeEach(() => setMonitorMode(true))
    it('emergency buttons are disabled in monitor mode', () => {
      const onCommand = vi.fn()
      render(<EmergencyRow vehicle={vehicle} dict={t('ja')} onCommand={onCommand} />)
      const buttons = screen.getAllByRole('button')
      expect(buttons).toHaveLength(3)
      for (const b of buttons) {
        expect(b).toBeDisabled()
        expect(b).toHaveAttribute('title', '監視モードのため操作できません')
        fireEvent.click(b)
      }
      expect(onCommand).not.toHaveBeenCalled()
    })
  })
})
