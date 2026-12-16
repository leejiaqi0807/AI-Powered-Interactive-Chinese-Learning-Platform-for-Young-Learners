/**
 * The learning plan module's endpoints: Home, the setup, the plan page, a new goal and a retaken level check.
 */
import type { AppLanguage } from '@/types/api'
import type { LevelCheckAnswer } from '@/types/learn'
import type {
  BuildPlanPayload,
  GoalInput,
  HomeView,
  LearningPlan,
  PlanOptions,
  PlanOverview,
  RetakeResult,
} from '@/types/plan'

import { apiGet, apiPost, apiPut } from './request'

/** SparkBot may take a while to read the goal; the server falls back to rules when it does not answer. */
const BUILD_CONFIG = { timeout: 60_000 }

interface PlanEdit {
  basePlanId: number
  draftOnly: boolean
}

function planVersion(basePlanId?: number) {
  return basePlanId === undefined ? undefined : { params: { basePlanId } }
}

export const planApi = {
  home() {
    return apiGet<HomeView>('/students/home')
  },
  options() {
    return apiGet<PlanOptions>('/students/plan/options')
  },
  /** Null without a plan. */
  plan(includeDraft = false) {
    return apiGet<LearningPlan | null>('/students/plan', includeDraft ? { params: { includeDraft: true } } : undefined)
  },
  overview() {
    return apiGet<PlanOverview>('/students/plan/overview')
  },
  /** "Build my plan": the plan is saved as a draft until `confirm` ("Start my path"). */
  build(payload: BuildPlanPayload) {
    return apiPost<LearningPlan>('/students/plan', payload, BUILD_CONFIG)
  },
  /**
   * "Start my path": the draft becomes the learner's plan; 409 when it was built more than a day ago or its goal date has
   * passed.
   */
  confirm(basePlanId?: number) {
    return apiPost<LearningPlan>('/students/plan/confirm', undefined, planVersion(basePlanId))
  },
  /** Changes the plan, or, before "Start my path", rebuilds the setup's draft. */
  updateGoal(goal: GoalInput, language: AppLanguage, edit: PlanEdit & { operationId: string }) {
    return apiPut<LearningPlan>('/students/plan/goal', { goal, language, ...edit }, BUILD_CONFIG)
  },
  /** "Pick this first": the optional class to take first (null for the plan's own order), on the plan or the draft. */
  pickClass(classId: number | null, { basePlanId, draftOnly }: PlanEdit) {
    return apiPut<LearningPlan>('/students/plan/class-pick', { classId, draftOnly }, planVersion(basePlanId))
  },
  retake(
    answers: readonly LevelCheckAnswer[],
    language: AppLanguage,
    runToken?: string | null,
    basePlanId?: number,
    operationId?: string,
  ) {
    const body = { answers, language, runToken: runToken ?? undefined, basePlanId, operationId }
    return apiPost<RetakeResult>('/students/plan/level-check', body, BUILD_CONFIG)
  },
  /** Leave setup before building a plan, or discard the specific draft currently on screen. */
  skip(basePlanId?: number) {
    return apiPost<void>(
      '/students/plan/skip',
      undefined,
      planVersion(basePlanId) ?? { params: { discardDraft: false } },
    )
  },
}
