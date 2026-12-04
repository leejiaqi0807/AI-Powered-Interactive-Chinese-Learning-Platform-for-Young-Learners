/**
 * Which optional class of a plan the learner wants first ("Pick this first" on the road map). The pick is kept with the
 * plan (the setup's draft too, which "Start my path" makes the plan), so Home shows the same class on any device
 * (S3.19/S3.20). It counts only while the plan offers that class among others.
 */
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { planApi } from '@/api/plan'
import { useRequestFailure } from '@/composables/useResource'
import type { LearningPlan, PlanStep } from '@/types/plan'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'

/** The classes a student can still choose between. */
export function optionalClassSteps(plan: LearningPlan): PlanStep[] {
  return plan.steps.filter((step) => step.status === 'OPTIONAL')
}

/** Those classes in the order they come: a picked one takes the first place. */
export function optionalClassesInOrder(plan: LearningPlan, picked: number | null): PlanStep[] {
  const options = optionalClassSteps(plan)
  return picked === null ? options : options.sort((a, b) => Number(b.refId === picked) - Number(a.refId === picked))
}

/**
 * The Learn unit a class is best taken after ("Best after Unit 4"): the class's own setting when the plan sends it,
 * else the last unit before the class in the plan.
 */
export function bestAfterUnit(plan: LearningPlan, step: PlanStep): number | null {
  if (step.bestAfterUnit != null) return step.bestAfterUnit
  for (let index = plan.steps.length - 1; index >= 0; index--) {
    const other = plan.steps[index]!
    if (other.kind === 'LEARN_UNIT' && other.position < step.position) return other.unitNumber
  }
  return null
}

/**
 * The pick shows at once and is saved behind it, one save at a time and in order; each answer is the plan as the
 * server has it. An unconfirmed write shows the most recently confirmed pick and explains how to retry. The
 * page passes its own message: a composable must not open a second local i18n scope in the page's component.
 */
export function usePlanPick(plan: Ref<LearningPlan | null>, unconfirmedMessage: () => string) {
  /** The pick on screen while its save runs; undefined once the plan has it. */
  const pending = ref<number | null | undefined>(undefined)
  const { failure: pickFailure, error: pickError } = useRequestFailure((reason) =>
    isWriteOutcomeUnknown(reason) ? unconfirmedMessage() : resolveApiError(reason),
  )
  let latest = 0
  let planEpoch = 0
  let saving = Promise.resolve()
  let active = true
  let patching = false

  onScopeDispose(() => {
    active = false
  })

  watch(
    plan,
    () => {
      if (patching) return
      planEpoch += 1
      latest += 1
      pending.value = undefined
      pickFailure.value = null
    },
    { flush: 'sync' },
  )

  /** Only a class of this plan, and only when there is a choice to make. */
  const picked = computed<number | null>(() => {
    const value = pending.value === undefined ? (plan.value?.pickedClassId ?? null) : pending.value
    if (value === null || !plan.value) return null
    const options = optionalClassSteps(plan.value)
    return options.length > 1 && options.some((step) => step.refId === value) ? value : null
  })

  function togglePick(classId: number): void {
    const basePlanId = plan.value?.id
    if (basePlanId === undefined) return
    const next = picked.value === classId ? null : classId
    const request = ++latest
    const epoch = planEpoch
    const session = getAuthSessionVersion()
    pending.value = next
    pickFailure.value = null
    const samePlan = () => active && epoch === planEpoch && session === getAuthSessionVersion()
    saving = saving.then(async () => {
      try {
        if (!samePlan() || request !== latest) return
        let failure: { reason: unknown } | undefined
        const saved = await planApi.pickClass(next, basePlanId).catch(async (reason) => {
          if (!samePlan() || request !== latest || !isWriteOutcomeUnknown(reason)) throw reason
          failure = { reason }
          const current = await planApi.plan(true).catch(() => null)
          return current?.id === basePlanId ? current : null
        })
        if (samePlan() && plan.value && saved) {
          patching = true
          try {
            plan.value = { ...plan.value, pickedClassId: saved.pickedClassId }
          } finally {
            patching = false
          }
        }
        if (failure && (!saved || saved.pickedClassId !== next)) throw failure.reason
      } catch (reason) {
        if (samePlan() && request === latest) {
          pickFailure.value = { reason }
        }
      } finally {
        if (active && request === latest && epoch === planEpoch) pending.value = undefined
      }
    })
  }

  return { picked, togglePick, pickError, whenSaved: () => saving }
}
