import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { planApi } from '@/api/plan'
import { deferred } from '@/test/helpers'
import { learningPlan } from '@/test/planFixtures'
import type { BuildPlanPayload } from '@/types/plan'

const build = vi.hoisted(() => vi.fn<typeof planApi.build>())
vi.mock('@/api/plan', () => ({ planApi: { build } }))

import { draftFromPlan } from './goalDraft'
import { planBuildSubmission } from './planGoalSubmission'

const refused = (message: string) => ({ response: { status: 409, data: { message } } })
const levelCheck: BuildPlanPayload['levelCheck'] = { selfLevel: 'NEW_TO_MANDARIN', skipped: true, answers: [] }

describe('planBuildSubmission', () => {
  beforeEach(() => {
    build.mockReset()
  })

  it('keeps the submitted choice order when an editor reorders equivalent goals in place', async () => {
    const submit = planBuildSubmission()
    const draft = draftFromPlan(learningPlan())
    draft.goals = ['ORDER_FOOD', 'GO_SHOPPING']
    draft.focus = ['SPEAKING', 'READING']
    build.mockRejectedValueOnce(new Error('Unknown outcome')).mockResolvedValueOnce(learningPlan({ id: 4 }))

    await expect(submit(draft, 'en', levelCheck)).rejects.toThrow()
    const original = structuredClone(build.mock.calls[0])
    draft.goals.reverse()
    draft.focus.reverse()
    await submit(draft, 'ms', levelCheck)

    expect(build.mock.calls[1]).toEqual(original)
  })

  it('cannot reset the operation of a newer goal when an old refusal arrives late', async () => {
    const first = deferred<never>()
    build
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error('Lost response'))
      .mockResolvedValueOnce(learningPlan({ id: 4 }))
    const submit = planBuildSubmission()
    const goal = draftFromPlan(learningPlan())
    const changed = { ...goal, reasonText: 'A different goal', reason: 'OTHER' as const }
    const earlier = submit(goal, 'en', levelCheck)
    await expect(submit(changed, 'en', levelCheck)).rejects.toThrow('Lost response')
    first.reject(refused('Your learning plan changed while this request was running. Reload it and try again.'))
    await expect(earlier).rejects.toBeDefined()
    await submit(changed, 'ms', levelCheck)
    expect(build.mock.calls[1]![0].operationId).not.toBe(build.mock.calls[0]![0].operationId)
    expect(build.mock.calls[2]).toEqual(build.mock.calls[1])
  })

  it.each([
    ['Your learning plan changed while this request was running. Reload it and try again.', false],
    ['This plan update is in progress. Please try again shortly.', true],
  ])('retries after "%s" with the same operation: %s', async (message, sameOperation) => {
    build.mockRejectedValueOnce(refused(message)).mockResolvedValueOnce(learningPlan({ id: 3 }))
    const submit = planBuildSubmission()
    const goal = draftFromPlan(learningPlan())
    await expect(submit(goal, 'en', levelCheck)).rejects.toBeDefined()
    await submit(goal, 'en', levelCheck)
    const [first, second] = build.mock.calls.map(([request]) => request.operationId)
    expect(first === second).toBe(sameOperation)
  })
})
