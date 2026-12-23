import { planApi } from '@/api/plan'
import type { AppLanguage } from '@/types/api'
import { hasServerMessage } from '@/utils/apiError'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import type { BuildPlanPayload, GoalInput } from '@/types/plan'

import { goalInput, goalSignature, type GoalDraft } from './goalDraft'

/** A retry keeps the original request, including its language and the order of the goal choices. */
export function planSubmission<T>() {
  const submission = retryableSubmission()
  let request: { id: string; payload: T } | undefined
  function reset() {
    request = undefined
    submission.reset()
  }
  return {
    reset,
    async send<R>(key: unknown, payload: T, submit: (payload: T, id: string) => Promise<R>) {
      try {
        return await submission.send(key, (id) => {
          if (request?.id !== id) request = { id, payload }
          return submit(request.payload, id)
        })
      } catch (reason) {
        // This attempt is over. Its ID stays reserved for a while, so trying again needs a new one.
        if (hasServerMessage(reason, SERVER_MESSAGE.PLAN_CHANGED)) reset()
        throw reason
      }
    },
  }
}

export function planGoalSubmission(target: 'draft' | 'active') {
  const submission = planSubmission<{ goal: GoalInput; language: AppLanguage }>()
  return {
    reset: submission.reset,
    send(draft: GoalDraft, language: AppLanguage, basePlanId: number) {
      return submission.send(
        [basePlanId, goalSignature(draft)],
        { goal: goalInput(draft), language },
        (request, operationId) =>
          planApi.updateGoal(request.goal, request.language, {
            basePlanId,
            operationId,
            draftOnly: target === 'draft',
          }),
      )
    },
  }
}

export function planBuildSubmission() {
  const submission = planSubmission<BuildPlanPayload>()
  return (draft: GoalDraft, language: AppLanguage, levelCheck: BuildPlanPayload['levelCheck']) =>
    submission.send(
      [goalSignature(draft), levelCheck],
      { goal: goalInput(draft), levelCheck, language },
      (request, operationId) => planApi.build({ ...request, operationId }),
    )
}
