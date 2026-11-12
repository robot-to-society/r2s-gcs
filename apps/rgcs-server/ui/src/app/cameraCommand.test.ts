import { afterEach, describe, expect, it, vi } from 'vitest'
import { setMonitorMode } from '../shared/api/monitorMode'
import type { CommandResult } from '../shared/api/types'
import { t } from '../shared/i18n'

const sendCameraCommand = vi.fn(async () => ({}))
vi.mock('../features/camera', async (orig) => ({ ...(await orig<object>()), sendCameraCommand: (...a: unknown[]) => sendCameraCommand(...(a as [])) }))
const results: CommandResult[] = []
vi.mock('../features/vehicles/store', () => ({ vehicleStore: { pushLocalResult: (r: CommandResult) => results.push(r) } }))
const { runCameraCommand } = await import('./cameraCommand')

describe('runCameraCommand', () => {
  afterEach(() => {
    setMonitorMode(false)
    sendCameraCommand.mockClear()
    results.length = 0
  })

  it('sends the command and marks it pending in normal mode', () => {
    const setPending = vi.fn()
    runCameraCommand(2, { cmd: 'photo' }, { dict: t('ja'), setPending })
    expect(setPending).toHaveBeenCalledTimes(1)
    expect(sendCameraCommand).toHaveBeenCalledWith(2, { cmd: 'photo' })
  })

  it('monitor mode logs the refusal and neither marks pending nor sends', () => {
    setMonitorMode(true)
    const setPending = vi.fn()
    runCameraCommand(2, { cmd: 'photo' }, { dict: t('ja'), setPending })
    expect(setPending).not.toHaveBeenCalled()
    expect(sendCameraCommand).not.toHaveBeenCalled()
    expect(results).toEqual([expect.objectContaining({ sysid: 2, cmd: 'camera:photo', ok: false, reason: '監視モードのため操作できません' })])
  })
})
