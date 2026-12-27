import { effectScope, ref } from 'vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { planApi } from '@/api/plan'
import { studyVersion } from '@/composables/dataChanges'
import { apiStatusError, deferred } from '@/test/helpers'
import { learningPlan, planStep } from '@/test/planFixtures'
import type { LearningPlan } from '@/types/plan'

const mocks = vi.hoisted(() => ({
  pickClass: vi.fn<typeof planApi.pickClass>(),
  plan: vi.fn<typeof planApi.plan>(),
}))

vi.mock('@/api/plan', () => ({
  planApi: mocks,
}))

import { usePlanPick } from './usePlanPick'

function makePlan(pickedClassId: number | null = null): LearningPlan {
  return learningPlan({
    pickedClassId,
    steps: [
      planStep({ position: 1, kind: 'CLASS', refId: 10, status: 'OPTIONAL', joined: false }),
      planStep({ position: 2, kind: 'CLASS', refId: 20, status: 'OPTIONAL', joined: false }),
    ],
  })
}

function setupPicker(initial = makePlan(), target: 'active' | 'draft' = 'active') {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const plan = ref(initial)
  const fallback = ref('Could not save pick.')
  const state = scope.run(() => usePlanPick(plan, () => fallback.value, target))!
  return { plan, fallback, state, scope }
}

describe('usePlanPick', () => {
  beforeEach(() => {
    mocks.plan.mockResolvedValue(null)
  })

  it('preserves pickError when a follow-up pick fails right after an earlier pick patched the plan', async () => {
    const first = deferred<LearningPlan>()
    const second = deferred<LearningPlan>()
    mocks.pickClass.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    const { state, fallback } = setupPicker()
    const earlier = state.togglePick(10)
    await Promise.resolve()
    const later = state.togglePick(20)
    expect(state.picked.value).toBe(20)

    first.resolve(makePlan(10))
    await expect(earlier).resolves.toBe(true)
    expect(state.picking.value).toBe(true)
    second.reject(new Error('network'))
    await state.whenSaved()
    expect(state.picking.value).toBe(false)
    await expect(later).resolves.toBe(false)
    expect(state.pickError.value).toBe('Could not save pick.')
    fallback.value = '无法保存选择。'
    expect(state.pickError.value).toBe('无法保存选择。')
    expect(mocks.pickClass).toHaveBeenCalledTimes(2)
    expect(state.picked.value).toBe(10)
  })

  it('shows an explicit refusal without re-reading the plan', async () => {
    mocks.pickClass.mockRejectedValueOnce(apiStatusError(409, 'The plan changed.'))
    const { state } = setupPicker(makePlan(10))
    await expect(state.togglePick(20)).resolves.toBe(false)
    expect(mocks.plan).not.toHaveBeenCalled()
    expect(state.pickError.value).toBe('The plan changed.')
    expect(state.picked.value).toBe(10)
  })

  it('keeps a plan’s class choices in the session that loaded them', async () => {
    const { state } = setupPicker()
    setAccessToken('another-session')
    onTestFinished(() => setAccessToken(null))
    await expect(state.togglePick(10)).resolves.toBe(false)
    expect(mocks.pickClass).not.toHaveBeenCalled()
  })

  it('recovers the persisted class choice from the active plan or setup draft when a response is lost', async () => {
    mocks.pickClass.mockRejectedValueOnce(new Error('network'))
    mocks.plan.mockResolvedValueOnce(makePlan(10))
    const { state } = setupPicker()
    await expect(state.togglePick(10)).resolves.toBe(true)
    expect(mocks.plan).toHaveBeenCalledExactlyOnceWith(true)
    expect(state.picked.value).toBe(10)
    expect(state.pickError.value).toBeNull()
  })

  it('does not treat the same class pick on a replacement plan as confirmation of a lost response', async () => {
    mocks.pickClass.mockRejectedValueOnce(new Error('offline'))
    mocks.plan.mockResolvedValueOnce({ ...makePlan(10), id: 2 })
    const { state } = setupPicker()
    await expect(state.togglePick(10)).resolves.toBe(false)
    expect(state.picked.value).toBeNull()
    expect(state.pickError.value).toBe('Could not save pick.')
  })

  it('coalesces intermediate rapid toggles before the first request starts', async () => {
    mocks.pickClass.mockResolvedValueOnce(makePlan(20))
    const { plan, state } = setupPicker()

    await expect(Promise.all([state.togglePick(10), state.togglePick(20)])).resolves.toEqual([true, true])

    expect(mocks.pickClass).toHaveBeenCalledExactlyOnceWith(20, { basePlanId: plan.value.id, draftOnly: false })
    expect(plan.value.pickedClassId).toBe(20)
  })

  it.each([
    ['active', 'saved', 1],
    ['active', 'unknown', 1],
    ['active', 'refused', 0],
    ['draft', 'saved', 0],
  ] as const)('refreshes a replacement page after a late %s pick (%s): %i time(s)', async (target, result, changes) => {
    const inFlight = deferred<LearningPlan>()
    mocks.pickClass.mockReturnValueOnce(inFlight.promise)
    const { plan, state, scope } = setupPicker(makePlan(), target)
    const saving = state.togglePick(10)
    await Promise.resolve()
    expect(mocks.pickClass).toHaveBeenCalledOnce()
    scope.stop()
    const before = studyVersion.value
    if (result === 'saved') inFlight.resolve(makePlan(10))
    else inFlight.reject(result === 'unknown' ? new Error('Lost response') : { response: { status: 422 } })
    await saving
    expect(studyVersion.value).toBe(before + changes)
    expect(plan.value.pickedClassId).toBeNull()
    expect(mocks.plan).not.toHaveBeenCalled()
  })

  it('ignores an in-flight pick response after the plan is replaced externally', async () => {
    const inFlight = deferred<LearningPlan>()
    mocks.pickClass.mockReturnValueOnce(inFlight.promise)

    const { plan, state } = setupPicker()

    const saving = state.togglePick(10)
    expect(state.picked.value).toBe(10)
    await Promise.resolve()
    expect(mocks.pickClass).toHaveBeenCalledExactlyOnceWith(10, { basePlanId: plan.value.id, draftOnly: false })

    // Parent replaces the plan (e.g. after updating goal) while pickClass(10) is still in flight.
    plan.value = makePlan(20)
    expect(state.picked.value).toBe(20)

    inFlight.resolve(makePlan(10))
    await saving

    expect(plan.value.pickedClassId).toBe(20)
    expect(state.picked.value).toBe(20)
  })
})
