import type { fleetPanelJa } from '../fleetPanel'

export const fleetPanelKo: Record<keyof typeof fleetPanelJa, string> = {
  fpProbLost: '통신 끊김',
  fpProbDelay: '통신 지연',
  fpProbGps: 'GPS 불량',
  fpProbBatt: '배터리 부족',
  fpProbPrearm: 'PreArm',
  fpProbFailed: '직전 실패',
}
