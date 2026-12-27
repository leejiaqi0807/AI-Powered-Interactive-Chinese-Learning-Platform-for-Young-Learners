/**
 * Which optional class of a plan the learner wants first ("Pick this first" on the road map). The pick is kept with the
 * plan (the setup's draft too, which "Start my path" makes the plan), so Home shows the same class on any device
 * (S3.19/S3.20). It counts only while the plan offers that class among others.
 */
import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { planApi } from '@/api/plan'
import { notifyDataChanged } from '@/composables/dataChanges'
import { useRequestFailure } from '@/composables/useResource'
import type { LearningPlan, PlanStep } from '@/types/plan'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'

/** The classes a student can still choose between. */
export function optionalClassSteps(plan: LearningPlan): PlanStep[] {
  return plan.steps.filter((step) => step.status === 'OPTIONAL')
}

/** Those classes in the order they come: a picked one takes the first place. */
export function optionalClassesInOrder(plan: LearningPlan, picked: number | null): PlanStep[] {
  return optionalClassSteps(plan).sort((a, b) => Number(b.refId === picked) - Number(a.refId === picked))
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
export function usePlanPick(
  plan: Ref<LearningPlan | null>,
  unconfirmedMessage: () => string,
  target: 'draft' | 'active' = 'active',
) {
  /** The pick on screen while its save runs; null once the plan has it. */
  const pending = shallowRef<{ classId: number | null } | null>(null)
  const { failure: pickFailure, error: pickError } = useRequestFailure((reason) =>
    isWriteOutcomeUnknown(reason) ? unconfirmedMessage() : resolveApiError(reason),
  )
  const session = getAuthSessionVersion()
  let planEpoch = 0
  let saving = Promise.resolve()
  let patching = false

  function reset() {
    planEpoch++
    pending.value = null
    pickFailure.value = null
  }
  onScopeDispose(reset)
  watch(
    plan,
    () => {
      if (!patching) reset()
    },
    { flush: 'sync' },
  )

  /** Only a class of this plan, and only when there is a choice to make. */
  const picked = computed<number | null>(() => {
    const value = pending.value ? pending.value.classId : plan.value?.pickedClassId
    if (value == null || !plan.value) return null
    const options = optionalClassSteps(plan.value)
    return options.length > 1 && options.some((step) => step.refId === value) ? value : null
  })

  async function togglePick(classId: number): Promise<boolean> {
    const basePlanId = plan.value?.id
    if (basePlanId === undefined || session !== getAuthSessionVersion()) return false
    const request = { classId: picked.value === classId ? null : classId }
    const epoch = planEpoch
    pending.value = request
    pickFailure.value = null

    const samePlan = () => epoch === planEpoch && session === getAuthSessionVersion()
    const currentRequest = () => samePlan() && request === pending.value

    function reconcile(saved: LearningPlan | null) {
      if (target === 'active') notifyDataChanged('study', session, { current: samePlan() })
      if (!saved || saved.id !== basePlanId || !samePlan() || !plan.value) return
      patching = true
      try {
        plan.value = { ...plan.value, pickedClassId: saved.pickedClassId }
      } finally {
        patching = false
      }
    }

    saving = saving.then(async () => {
      try {
        if (!currentRequest()) return
        const saved = await planApi.pickClass(request.classId, { basePlanId, draftOnly: target === 'draft' })
        reconcile(saved)
      } catch (reason) {
        if (isWriteOutcomeUnknown(reason)) {
          const latest = currentRequest() ? await planApi.plan(true).catch(() => null) : null
          reconcile(latest)
          if (latest?.id === basePlanId && latest.pickedClassId === request.classId) return
        }
        if (currentRequest()) pickFailure.value = { reason }
      } finally {
        if (request === pending.value) pending.value = null
      }
    })
    await saving
    return pickFailure.value === null
  }

  return { picked, picking: computed(() => pending.value !== null), togglePick, pickError, whenSaved: () => saving }
}
