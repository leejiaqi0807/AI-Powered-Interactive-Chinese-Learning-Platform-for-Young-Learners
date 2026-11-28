import { getAuthSessionVersion } from '@/api/http'
import { planApi } from '@/api/plan'
import type { AppLanguage } from '@/types/api'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useRequestFailure } from '@/composables/useResource'
import type { LearningPlan } from '@/types/plan'
import { resolveApiError } from '@/utils/apiError'

import { goalInput, goalSignature, type GoalDraft } from './goalDraft'

/** A retry keeps the exact goal and generation language whose receipt the server recorded. */
export function planGoalSubmission() {
  const submission = retryableSubmission()
  let request: { id: string; goal: ReturnType<typeof goalInput>; language: AppLanguage } | undefined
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

export interface BuiltPlan {
  readonly plan: LearningPlan
  readonly draft?: GoalDraft
}

interface PlanBuilderOptions {
  readonly isBuilding: () => boolean
  readonly canStart: () => boolean
  readonly beforeRequest: () => Promise<unknown>
  readonly onStart: () => void
  readonly onBuilt: (built: BuiltPlan) => void
  readonly fallbackError: () => string
}

/**
 * Keeps build results scoped to the active learner and lets a skip wait for the pending draft write.
 */
export function usePlanBuilder(options: PlanBuilderOptions) {
  const isUnmounted = useIsUnmounted()
  const {
    failure,
    error: buildError,
    errorStatus: buildErrorStatus,
    errorReason: buildErrorReason,
  } = useRequestFailure((reason) => resolveApiError(reason, options.fallbackError()))

  let lastRequest: (() => Promise<BuiltPlan>) | null = null
  let pendingBuild: Promise<BuiltPlan | null> | null = null

  async function run(request: () => Promise<BuiltPlan>): Promise<void> {
    if (pendingBuild || !options.canStart()) return
    lastRequest = request
    failure.value = null
    options.onStart()

    const session = getAuthSessionVersion()
    const stillBuilding = () => !isUnmounted() && options.isBuilding() && session === getAuthSessionVersion()

    try {
      pendingBuild = options.beforeRequest().then(() => (stillBuilding() ? request() : null))
      const built = await pendingBuild
      if (!built || !stillBuilding()) return

      options.onBuilt(built)
    } catch (reason) {
      if (stillBuilding()) {
        failure.value = { reason }
      }
    } finally {
      pendingBuild = null
    }
  }

  function retry(): void {
    if (lastRequest) void run(lastRequest)
  }

  async function waitForPending(): Promise<BuiltPlan | null> {
    if (!pendingBuild) return null
    return pendingBuild.catch(() => null)
  }

  return { buildError, buildErrorStatus, buildErrorReason, run, retry, waitForPending }
}
