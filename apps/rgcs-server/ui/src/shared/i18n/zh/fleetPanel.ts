import type { fleetPanelJa } from '../fleetPanel'

export const fleetPanelZh: Record<keyof typeof fleetPanelJa, string> = {
  fpProbLost: '通信中断',
  fpProbDelay: '通信延迟',
  fpProbGps: 'GPS 不良',
  fpProbBatt: '电量低',
  fpProbPrearm: 'PreArm',
  fpProbFailed: '上次失败',
}
