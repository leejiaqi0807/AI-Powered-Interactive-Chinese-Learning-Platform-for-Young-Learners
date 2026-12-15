import { planApi } from '@/api/plan'
import type { AppLanguage } from '@/types/api'
import { retryableSubmission } from '@/utils/retryableSubmission'
import type { BuildPlanPayload, GoalInput } from '@/types/plan'

import { goalInput, goalSignature, type GoalDraft } from './goalDraft'

/** A retry keeps the original request, including its language and the order of the goal choices. */
export function planSubmission<T>() {
  const submission = retryableSubmission()
  let request: { id: string; payload: T } | undefined
  return {
    reset() {
      request = undefined
      submission.reset()
    },
    send<R>(key: unknown, payload: T, submit: (payload: T, id: string) => Promise<R>) {
      return submission.send(key, (id) => {
        if (request?.id !== id) request = { id, payload }
        return submit(request.payload, id)
      })
    },
  }
}

export function planGoalSubmission() {
  const submission = planSubmission<{ goal: GoalInput; language: AppLanguage }>()
  return {
    reset: submission.reset,
    send(draft: GoalDraft, language: AppLanguage, base?: number) {
      return submission.send([base, goalSignature(draft)], { goal: goalInput(draft), language }, (request, id) =>
        planApi.updateGoal(request.goal, request.language, base, id),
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
