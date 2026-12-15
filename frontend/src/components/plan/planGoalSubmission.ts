import { planApi } from '@/api/plan'
import type { AppLanguage } from '@/types/api'
import { retryableSubmission } from '@/utils/retryableSubmission'
import type { GoalInput } from '@/types/plan'

import { goalInput, goalSignature, type GoalDraft } from './goalDraft'

/** A retry keeps the exact goal and generation language whose receipt the server recorded. */
export function planGoalSubmission() {
  const submission = retryableSubmission()
  let request: { id: string; goal: GoalInput; language: AppLanguage } | undefined
  return {
    reset: submission.reset,
    send(draft: GoalDraft, language: AppLanguage, base?: number) {
      return submission.send([base, goalSignature(draft)], (id) => {
        if (request?.id !== id) request = { id, goal: goalInput(draft), language }
        return planApi.updateGoal(request.goal, request.language, base, id)
      })
    },
  }
}
