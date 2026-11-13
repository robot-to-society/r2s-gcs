import type { monitorJa } from '../monitor'

// English text until a zh translation is reviewed.
export const monitorZh: Record<keyof typeof monitorJa, string> = {
  monitorMode: 'Monitor mode',
  monitorModeTitle: 'Mission Planner is flying. RGCS only watches',
  monitorModeHint: 'Monitor mode: controls are off',
  serverMode: '运行模式',
  serverModeNote: '切换后服务器将重启',
  serverModeNormal: '通常模式',
  serverModeNormalNote: 'RGCS 连接机体并进行操作',
  serverModeMonitor: '监视模式',
  serverModeMonitorNote: '仅显示 Mission Planner 转发的数据（UDP 14552）',
  serverModeToNormalWarn: '通常模式下 RGCS 将开始向机体发送。服务器将重启，显示会暂停几秒。',
  serverModeToMonitorWarn: '监视模式下 RGCS 不向任何机体发送。服务器将重启，显示会暂停几秒。',
  serverModeApply: '切换并重启',
  serverModeRestarting: '正在重启服务器…',
  serverModeNoUrl: 'config.toml 中没有 mavlink_url，无法切换到通常模式',
  serverModeBusy: '正在传输任务，请结束后再切换',
  serverModeTimeout: '无法确认重启。请刷新页面',
  serverModeAdminOnly: '仅管理员可更改',
}
