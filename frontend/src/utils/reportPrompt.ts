import { routeTitle } from '@/router/pageTitle'
import type { StudentAiResponseReportResponse } from '@/types/ai'

/** Only relabel the generated hint reference. Keep the saved report and quoted user text intact. */
export function reportPrompt(report: StudentAiResponseReportResponse): string | null | undefined {
  const prompt = report.promptSnapshot
  if (report.featureKey !== 'HINT' || !prompt) return prompt
  const reference = /^(?:MISTAKE|REVISION) (#\d+ · \/student\/practice\/review\/?)$/.exec(prompt)
  return reference ? `${routeTitle({ name: 'student-practice-review' })} ${reference[1]}` : prompt
}
