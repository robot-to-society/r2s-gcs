import type { monitorJa } from '../monitor'

// English text until a ko translation is reviewed.
export const monitorKo: Record<keyof typeof monitorJa, string> = {
  monitorMode: 'Monitor mode',
  monitorModeTitle: 'Mission Planner is flying. RGCS only watches',
  monitorModeHint: 'Monitor mode: controls are off',
  serverMode: '운용 모드',
  serverModeNote: '전환하면 서버가 다시 시작됩니다',
  serverModeNormal: '일반 모드',
  serverModeNormalNote: 'RGCS 가 기체에 연결하여 조작합니다',
  serverModeMonitor: '감시 모드',
  serverModeMonitorNote: 'Mission Planner 의 전달(UDP 14552)을 받아 표시만 합니다',
  serverModeToNormalWarn: '일반 모드에서는 RGCS 가 기체에 송신을 시작합니다. 서버가 다시 시작되고 몇 초 동안 표시가 멈춥니다.',
  serverModeToMonitorWarn: '감시 모드에서는 RGCS 가 어떤 기체에도 송신하지 않습니다. 서버가 다시 시작되고 몇 초 동안 표시가 멈춥니다.',
  serverModeApply: '전환하고 다시 시작',
  serverModeRestarting: '서버를 다시 시작하는 중…',
  serverModeNoUrl: 'config.toml 에 mavlink_url 이 없어 일반 모드로 전환할 수 없습니다',
  serverModeBusy: '미션 전송 중이므로 끝난 뒤 전환하십시오',
  serverModeTimeout: '다시 시작을 확인하지 못했습니다. 페이지를 새로 고치십시오',
  serverModeAdminOnly: '관리자만 변경 가능',
}
