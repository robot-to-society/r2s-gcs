import type { Dict } from '../../shared/i18n'
import { IconWarn } from '../../shared/ui/icons'
import type { Problem } from './health'

export const PROBLEM_KEY: Record<Problem, 'fpProbLost' | 'fpProbDelay' | 'fpProbGps' | 'fpProbBatt' | 'fpProbPrearm' | 'fpProbFailed'> = {
  link_lost: 'fpProbLost',
  link_delay: 'fpProbDelay',
  gps: 'fpProbGps',
  battery: 'fpProbBatt',
  prearm: 'fpProbPrearm',
  failed: 'fpProbFailed',
}

/** First problem as text; the tooltip lists them all. */
export function ProblemChip({ problems, dict }: { readonly problems: readonly Problem[]; readonly dict: Dict }) {
  if (problems.length === 0) return null
  return (
    <span className="problem-chip" title={problems.map((p) => dict[PROBLEM_KEY[p]]).join(' / ')}>
      <IconWarn size={13} />
      {dict[PROBLEM_KEY[problems[0]]]}
    </span>
  )
}
