// Copy for the fleet batch panel. ja is the key source; en is typed against it.

export const fleetPanelJa = {
  fpProbLost: '通信断',
  fpProbDelay: '通信遅延',
  fpProbGps: 'GPS 不良',
  fpProbBatt: 'バッテリー低下',
  fpProbPrearm: 'PreArm',
  fpProbFailed: '前回失敗',
} as const

export const fleetPanelEn: Record<keyof typeof fleetPanelJa, string> = {
  fpProbLost: 'Link lost',
  fpProbDelay: 'Link delayed',
  fpProbGps: 'GPS poor',
  fpProbBatt: 'Battery low',
  fpProbPrearm: 'PreArm',
  fpProbFailed: 'Last command failed',
}
