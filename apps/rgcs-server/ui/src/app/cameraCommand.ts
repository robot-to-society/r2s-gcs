// A camera command from any cockpit surface (bar, overlay click, joystick button, settings sheet):
// marked pending, sent, and a failure goes to the log. Monitor mode refuses before anything is marked or sent.
import type { Dispatch, SetStateAction } from 'react'
import { clearPending, cameraErrorText, markPending, sendCameraCommand, type PendingState } from '../features/camera'
import { vehicleStore } from '../features/vehicles/store'
import { isMonitorMode } from '../shared/api/monitorMode'
import type { CameraCommand } from '../shared/api/types'
import type { Dict } from '../shared/i18n'

interface Deps {
  readonly dict: Dict
  readonly setPending: Dispatch<SetStateAction<PendingState>>
}

function logFailure(sysid: number, cmd: CameraCommand, reason: string): void {
  vehicleStore.pushLocalResult({ id: -Date.now(), sysid, cmd: `camera:${cmd.cmd}`, ok: false, reason, ts: Date.now() })
}

export function runCameraCommand(sysid: number, cmd: CameraCommand, { dict, setPending }: Deps): void {
  if (isMonitorMode()) {
    logFailure(sysid, cmd, dict.monitorModeHint)
    return
  }
  setPending((p) => markPending(p, sysid, cmd.cmd, Date.now()))
  sendCameraCommand(sysid, cmd).catch((e: unknown) => {
    setPending((p) => clearPending(p, sysid))
    logFailure(sysid, cmd, cameraErrorText(e, dict))
  })
}
