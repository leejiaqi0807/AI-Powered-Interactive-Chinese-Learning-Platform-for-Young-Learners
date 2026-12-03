import { effectScope, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { deferred } from '@/test/helpers'
import { learningPlan, planStep } from '@/test/planFixtures'
import type { LearningPlan } from '@/types/plan'

const mocks = vi.hoisted(() => ({
  pickClass: vi.fn(),
  plan: vi.fn(),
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

function setupPick(pickedClassId: number | null = null, fallback = () => 'Could not save pick.') {
  const plan = ref<LearningPlan | null>(makePlan(pickedClassId))
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const state = scope.run(() => usePlanPick(plan, fallback))!
  return { plan, state }
}

describe('usePlanPick', () => {
  beforeEach(() => {
    mocks.pickClass.mockReset()
    mocks.plan.mockReset().mockResolvedValue(null)
  })

  it('preserves pickError when a follow-up pick fails right after an earlier pick patched the plan', async () => {
    const first = deferred<LearningPlan>()
    const second = deferred<LearningPlan>()
    mocks.pickClass.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    const fallback = ref('Could not save pick.')
    const { state } = setupPick(null, () => fallback.value)

    state.togglePick(10)
    await Promise.resolve()
    state.togglePick(20)
    expect(state.picked.value).toBe(20)

    first.resolve(makePlan(10))
    await nextTick()
    second.reject(new Error('network'))
    await state.whenSaved()
    await nextTick()

    expect(mocks.pickClass).toHaveBeenCalledTimes(2)
    expect(state.pickError.value).toBe('Could not save pick.')
    fallback.value = '无法保存选择。'
    expect(state.pickError.value).toBe('无法保存选择。')
    expect(mocks.pickClass).toHaveBeenCalledTimes(2)
    expect(state.picked.value).toBe(10)
  })

  it('shows an explicit refusal without re-reading the plan', async () => {
    mocks.pickClass.mockRejectedValueOnce({ response: { status: 409, data: { message: 'The plan changed.' } } })
    const { state } = setupPick(10, () => 'Unconfirmed.')
    state.togglePick(20)
    await state.whenSaved()
    expect(mocks.plan).not.toHaveBeenCalled()
    expect(state.pickError.value).toBe('The plan changed.')
    expect(state.picked.value).toBe(10)
  })

  it('recovers the persisted class choice from the active plan or setup draft when a response is lost', async () => {
    mocks.pickClass.mockRejectedValueOnce(new Error('network'))
    mocks.plan.mockResolvedValueOnce(makePlan(10))
    const { state } = setupPick()
    state.togglePick(10)
    await state.whenSaved()
    expect(mocks.plan).toHaveBeenCalledExactlyOnceWith(true)
    expect(state.picked.value).toBe(10)
    expect(state.pickError.value).toBeNull()
  })

  it('does not treat the same class pick on a replacement plan as confirmation of a lost response', async () => {
    mocks.pickClass.mockRejectedValueOnce(new Error('offline'))
    mocks.plan.mockResolvedValueOnce({ ...makePlan(10), id: 2 })
    const { state } = setupPick()
    state.togglePick(10)
    await state.whenSaved()
    expect(state.picked.value).toBeNull()
    expect(state.pickError.value).toBe('Could not save pick.')
  })

  it('coalesces intermediate rapid toggles before the first request starts', async () => {
    mocks.pickClass.mockResolvedValueOnce(makePlan(20))
    const { state, plan } = setupPick()

    state.togglePick(10)
    state.togglePick(20)
    await state.whenSaved()

    expect(mocks.pickClass).toHaveBeenCalledExactlyOnceWith(20, plan.value!.id)
    expect(plan.value?.pickedClassId).toBe(20)
  })

  it('ignores an in-flight pick response after the plan is replaced externally', async () => {
    const inFlight = deferred<LearningPlan>()
    mocks.pickClass.mockReturnValueOnce(inFlight.promise)

    const { state, plan } = setupPick()

    state.togglePick(10)
    expect(state.picked.value).toBe(10)
    await Promise.resolve()
    expect(mocks.pickClass).toHaveBeenCalledExactlyOnceWith(10, plan.value!.id)

    // Parent replaces the plan (e.g. after updating goal) while pickClass(10) is still in flight.
    plan.value = makePlan(20)
    expect(state.picked.value).toBe(20)

    inFlight.resolve(makePlan(10))
    await state.whenSaved()
    await nextTick()

    expect(plan.value?.pickedClassId).toBe(20)
    expect(state.picked.value).toBe(20)
  })
})
