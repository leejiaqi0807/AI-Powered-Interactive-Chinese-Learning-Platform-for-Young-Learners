import { appLocale } from '@/plugins/i18n'
import { planSummaryMessages } from '@/plugins/planSummaryMessages'
import type { PlanReason } from '@/types/plan'

/** The class themes the platform installs (DataSeeder) are the reasons a learner gives in setup, under the same names. */
const THEME_REASONS: ReadonlyMap<string, PlanReason> = new Map([
  ['Travel', 'TRAVEL'],
  ['Work and career', 'WORK'],
  ['Study or exchange', 'STUDY'],
  ['Daily life', 'EVERYDAY'],
  ['Personal interest', 'JUST_FOR_ME'],
])

/** A class theme in the interface language. The API and `?theme=` keep the stored English name. */
export function classThemeLabel(name: string): string {
  const reason = THEME_REASONS.get(name)
  return reason ? planSummaryMessages[appLocale.value].reason[reason] : name
}
