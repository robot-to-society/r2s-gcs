// Copy for monitor mode (Mission Planner flies, RGCS only watches). ja is the key source; en is typed against it.

export const monitorJa = {
  monitorMode: '監視モード',
  monitorModeTitle: 'Mission Planner が操縦中です。RGCS は表示だけを行います',
  monitorModeHint: '監視モードのため操作できません',
}

export const monitorEn: Record<keyof typeof monitorJa, string> = {
  monitorMode: 'Monitor mode',
  monitorModeTitle: 'Mission Planner is flying. RGCS only watches',
  monitorModeHint: 'Monitor mode: controls are off',
}
