import { aiVoiceMessages } from '@/plugins/aiVoiceMessages'
import { appLocale } from '@/plugins/i18n'
import { routeTitle } from '@/router/pageTitle'
import type { StudentAiResponseReportResponse } from '@/types/ai'

type Snapshot = Pick<StudentAiResponseReportResponse, 'featureKey' | 'promptSnapshot' | 'aiResponseSnapshot'>

/** The server's own words in a reported pronunciation score (AiPracticeCheckService.reportSnapshot). */
const PRONUNCIATION_HEADLINE = 'Pronunciation check complete.'

/** Relabels only what the server generated. The saved report and quoted user text stay intact. */
export function reportPrompt({ featureKey, promptSnapshot: prompt }: Snapshot): string | null | undefined {
  if (!prompt) return prompt
  if (featureKey === 'HINT') {
    // Older hint reports name the Revision item only by its id and page.
    const reference = /^(?:MISTAKE|REVISION) (#\d+ · \/student\/practice\/review\/?)$/.exec(prompt)
    return reference ? `${routeTitle({ name: 'student-practice-review' })} ${reference[1]}` : prompt
  }
  if (featureKey === 'PRACTICE_CHECK') {
    const words = aiVoiceMessages[appLocale.value]
    return prompt
      .replace(/^Recording(?= · )/, () => words.recording)
      .replace(/^Handwriting(?= · )/, () => words.handwriting)
  }
  return prompt
}

/** The reported answer. A pronunciation score is a list of fixed phrases, read in the interface language. */
export function reportAnswer({
  featureKey,
  promptSnapshot,
  aiResponseSnapshot: answer,
}: Snapshot): string | null | undefined {
  if (featureKey !== 'PRACTICE_CHECK' || !answer || promptSnapshot?.startsWith('Handwriting · ')) return answer
  const lines = answer.split('\n')
  if (!lines[0]?.endsWith(` / 100 · ${PRONUNCIATION_HEADLINE}`)) return answer
  const words = aiVoiceMessages[appLocale.value]
  const score = (value: string) => (value === '-' ? words.notMeasured : value)
  const tone = (value: string) => words[`pronunciationTone${value as '1' | '2' | '3' | '4'}`]
  return lines
    .map((line, index) => {
      if (index === 0) return line.replace(PRONUNCIATION_HEADLINE, words.pronunciationResult)
      const parts = /^Accuracy (\d+|-) · Fluency (\d+|-) · Completeness (\d+|-)$/.exec(line)
      if (parts) {
        return [
          `${words.pronunciationAccuracy} ${score(parts[1]!)}`,
          `${words.pronunciationFluency} ${score(parts[2]!)}`,
          `${words.pronunciationCompleteness} ${score(parts[3]!)}`,
        ].join(' · ')
      }
      return line
        .replace(/ · Possible omission$/, () => ` · ${words.pronunciationOmitted}`)
        .replace(/ · Possible pronunciation issue$/, () => ` · ${words.pronunciationMisread}`)
        .replace(
          / · Expected tone ([1-4]), detected tone ([1-4])$/,
          (_, target: string, detected: string) =>
            ` · ${words.toneDiagramLabels.replace('{target}', tone(target)).replace('{detected}', tone(detected))}`,
        )
    })
    .join('\n')
}
