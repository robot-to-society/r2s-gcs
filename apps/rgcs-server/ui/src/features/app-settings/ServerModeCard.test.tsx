import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { t } from '../../shared/i18n'
import { ServerModeCard, type ServerModeDeps } from './ServerModeCard'

const d = t('ja')

function deps(over: Partial<ServerModeDeps> = {}): ServerModeDeps {
  return {
    save: vi.fn(async () => {}),
    healthMonitor: vi.fn(async () => false),
    reload: vi.fn(),
    pollMs: 10,
    ...over,
  }
}

describe('ServerModeCard', () => {
  it('shows_the_running_mode', () => {
    render(<ServerModeCard dict={d} isAdmin server={{ monitor_mode: true, can_normal: true }} deps={deps()} />)
    expect(screen.getByRole('radio', { name: d.serverModeMonitor })).toBeChecked()
    expect(screen.getByRole('radio', { name: d.serverModeNormal })).not.toBeChecked()
  })

  it('an_operator_cannot_switch', () => {
    render(<ServerModeCard dict={d} isAdmin={false} server={{ monitor_mode: false, can_normal: true }} deps={deps()} />)
    expect(screen.getByRole('radio', { name: d.serverModeMonitor })).toBeDisabled()
    expect(screen.getByText(d.serverModeAdminOnly)).toBeInTheDocument()
  })

  it('normal_mode_is_off_without_a_mavlink_url', () => {
    render(<ServerModeCard dict={d} isAdmin server={{ monitor_mode: true, can_normal: false }} deps={deps()} />)
    expect(screen.getByRole('radio', { name: d.serverModeNormal })).toBeDisabled()
    expect(screen.getByText(d.serverModeNoUrl)).toBeInTheDocument()
  })

  it('choosing_the_other_mode_warns_and_cancel_sends_nothing', () => {
    const dp = deps()
    render(<ServerModeCard dict={d} isAdmin server={{ monitor_mode: true, can_normal: true }} deps={dp} />)
    fireEvent.click(screen.getByRole('radio', { name: d.serverModeNormal }))
    expect(screen.getByText(d.serverModeToNormalWarn)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: d.cancel }))
    expect(screen.queryByText(d.serverModeToNormalWarn)).toBeNull()
    expect(dp.save).not.toHaveBeenCalled()
  })

  it('applying_saves_waits_for_the_new_mode_then_reloads', async () => {
    let restarted = false
    const dp = deps({ healthMonitor: vi.fn(async () => (restarted ? true : false)) })
    render(<ServerModeCard dict={d} isAdmin server={{ monitor_mode: false, can_normal: true }} deps={dp} />)
    fireEvent.click(screen.getByRole('radio', { name: d.serverModeMonitor }))
    expect(screen.getByText(d.serverModeToMonitorWarn)).toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: d.serverModeApply })))
    expect(dp.save).toHaveBeenCalledWith(true)
    expect(screen.getByText(d.serverModeRestarting)).toBeInTheDocument()
    expect(dp.reload).not.toHaveBeenCalled()
    restarted = true
    await vi.waitFor(() => expect(dp.reload).toHaveBeenCalled())
  })

  it('a_refusal_is_shown_and_nothing_reloads', async () => {
    const { ApiError } = await import('../../shared/api/client')
    const dp = deps({ save: vi.fn(async () => Promise.reject(new ApiError(409, 'busy', 'x'))) })
    render(<ServerModeCard dict={d} isAdmin server={{ monitor_mode: false, can_normal: true }} deps={dp} />)
    fireEvent.click(screen.getByRole('radio', { name: d.serverModeMonitor }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: d.serverModeApply })))
    expect(await screen.findByText(d.serverModeBusy)).toBeInTheDocument()
    expect(dp.reload).not.toHaveBeenCalled()
  })
})
