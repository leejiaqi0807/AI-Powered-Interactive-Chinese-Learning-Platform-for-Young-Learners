import { beforeEach, describe, expect, it, vi } from 'vitest'

const build = vi.hoisted(() => vi.fn())
vi.mock('@/api/plan', () => ({ planApi: { build } }))

import { learningPlan } from '@/test/planFixtures'
import type { BuildPlanPayload } from '@/types/plan'

import { draftFromPlan } from './goalDraft'
import { planBuildSubmission } from './planGoalSubmission'

const refused = (message: string) => ({ response: { status: 409, data: { message } } })
const levelCheck: BuildPlanPayload['levelCheck'] = { selfLevel: 'NEW_TO_MANDARIN', skipped: true, answers: [] }

describe('planBuildSubmission', () => {
  beforeEach(() => {
    build.mockReset()
  })

  it.each([
    ['Your learning plan changed while this request was running. Reload it and try again.', false],
    ['This plan update is in progress. Please try again shortly.', true],
  ])('retries after "%s" with the same operation: %s', async (message, sameOperation) => {
    build.mockRejectedValueOnce(refused(message)).mockResolvedValueOnce({ id: 3 })
    const submit = planBuildSubmission()
    const goal = draftFromPlan(learningPlan())
    await expect(submit(goal, 'en', levelCheck)).rejects.toBeDefined()
    await submit(goal, 'en', levelCheck)
    const [first, second] = build.mock.calls.map(([request]) => request.operationId)
    expect(first === second).toBe(sameOperation)
  })
})
