import type { monitorJa } from '../monitor'

// English text until a ko translation is reviewed.
export const monitorKo: Record<keyof typeof monitorJa, string> = {
  monitorMode: 'Monitor mode',
  monitorModeTitle: 'Mission Planner is flying. RGCS only watches',
  monitorModeHint: 'Monitor mode: controls are off',
}
