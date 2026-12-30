import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { levelCheckApi } from '@/api/learn'
import type { planApi } from '@/api/plan'
import { studyVersion } from '@/composables/dataChanges'
import { storageKeys } from '@/utils/storage'
import { mountAtRoute } from '@/test/routes'
import { apiStatusError, canUnload, deferred } from '@/test/helpers'
import { checkDone, checkStep, planSummary } from '@/test/planFixtures'
import type { RetakeResult } from '@/types/plan'

const api = vi.hoisted(() => ({
  overview: vi.fn<typeof planApi.overview>(),
  retake: vi.fn<typeof planApi.retake>(),
  next: vi.fn<typeof levelCheckApi.next>(),
}))
const invalidateHintSettings = vi.hoisted(() => vi.fn())

vi.mock('@/api/plan', () => ({ planApi: { overview: api.overview, retake: api.retake } }))
vi.mock('@/api/learn', () => ({ levelCheckApi: { next: api.next } }))
vi.mock('@/composables/useHintSettings', () => ({ invalidateHintSettings }))

import StudentLevelCheckPage from './StudentLevelCheckPage.vue'

const SKIPPED = { correct: false, skipped: true, correctAnswer: 'Hello', explanation: null }

function mountPage() {
  return mountAtRoute(StudentLevelCheckPage, '/student/progress/plan/level-check')
}

async function answerOnce(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="skip"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('No problem!')
  await wrapper.get('[data-testid="continue"]').trigger('click')
  await flushPromises()
}

describe('StudentLevelCheckPage', () => {
  beforeEach(() => {
    setAccessToken(null)
    api.overview.mockResolvedValue({ plan: planSummary() })
    // A test that leaves in the middle of the check uses only the first answer: the second must not reach the next test.
    api.next.mockResolvedValueOnce(checkStep()).mockResolvedValueOnce(checkDone({ feedback: SKIPPED }))
  })

  it('starts at the plan’s level and says the plan stays when the level is the same', async () => {
    api.retake.mockResolvedValue({ level: 'BEGINNER_1', changed: false, pathFinished: false })
    const { wrapper } = await mountPage()

    expect(api.next).toHaveBeenCalledWith('BEGINNER_1', [], undefined)
    expect(wrapper.get('.focus-topbar-label').text()).toBe('Level check')
    await answerOnce(wrapper)

    expect(api.retake).toHaveBeenCalledWith(
      [{ questionId: 1, optionId: null }],
      'en',
      'signed-result',
      1,
      expect.any(String),
    )
    const done = wrapper.get('[data-testid="level-check-done"]')
    expect(done.get('h2').text()).toBe('You’re still at HSK 1 (Basic)')
    expect(done.get('[data-testid="level-check-lead"]').text()).toBe('Your plan stays the same.')
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^study:/)
    expect(invalidateHintSettings).not.toHaveBeenCalled()
    // No scoring rules, and no way to a new goal: the plan is the same.
    expect(done.text()).not.toMatch(/\d of \d/)
    expect(wrapper.find('[data-testid="retake-new-goal"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="back-to-plan"]').attributes('href')).toBe('/student/progress/plan')
  })

  it.each(['NEW_TO_MANDARIN', 'BEGINNER_2', 'ELEMENTARY', 'INTERMEDIATE'] as const)(
    'keeps %s until the learner accepts a different level',
    async (level) => {
      api.overview.mockResolvedValue({ plan: planSummary({ level, targetLevel: level }) })
      api.retake.mockResolvedValue({ level: 'BEGINNER_1', changed: true, pathFinished: false })
      const { wrapper } = await mountPage()
      await answerOnce(wrapper)
      expect(wrapper.get('[data-testid="placement-result"]').text()).toContain('Keep your current level')
      expect(wrapper.get('[data-testid="keep-level"]').attributes('href')).toBe('/student/progress/plan')
      expect(api.retake).not.toHaveBeenCalled()
      await wrapper.get('[data-testid="apply-placement"]').trigger('click')
      await flushPromises()
      expect(api.retake).toHaveBeenCalledOnce()
      expect(wrapper.get('[data-testid="level-check-done"] h2').text()).toContain('HSK 1')
    },
  )

  it('says the target level is reached, offers a new goal, and confirms the level on the plan', async () => {
    api.retake.mockResolvedValue({ level: 'BEGINNER_2', changed: true, pathFinished: false })
    const { wrapper, router } = await mountPage()
    await answerOnce(wrapper)

    const done = wrapper.get('[data-testid="level-check-done"]')
    expect(done.get('h2').text()).toBe('You reached HSK 2 (Survival)')
    expect(done.get('[data-testid="level-check-lead"]').text()).toBe('That’s the target level of your plan.')
    const newGoal = wrapper.get('[data-testid="retake-new-goal"]')
    expect(newGoal.text()).toBe('Set a new goal')
    expect(newGoal.attributes('href')).toBe('/student/progress/plan?edit=goal')
    expect(newGoal.classes()).toContain('btn-secondary')
    const back = wrapper.get('[data-testid="back-to-plan"]')
    expect(back.classes()).toContain('btn-primary')
    expect(back.attributes('href')).toBe('/student/progress/plan?updated=level')
    await newGoal.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/progress/plan?edit=goal')
  })

  it('does not call a level above the target the target, and still offers a new goal', async () => {
    api.retake.mockResolvedValue({ level: 'ELEMENTARY', changed: true, pathFinished: false })
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)

    expect(wrapper.get('[data-testid="level-check-done"] h2').text()).toBe('You reached HSK 3 (Conversational)')
    expect(wrapper.get('[data-testid="level-check-lead"]').text()).toBe(
      'We rebuilt your plan from your new level. Your progress is kept.',
    )
    expect(wrapper.find('[data-testid="retake-new-goal"]').exists()).toBe(true)
  })

  it('says the plan was rebuilt when the level went up but not yet to the target', async () => {
    api.overview.mockResolvedValue({ plan: planSummary({ level: 'NEW_TO_MANDARIN', targetLevel: 'BEGINNER_2' }) })
    api.retake.mockResolvedValue({ level: 'BEGINNER_1', changed: true, pathFinished: false })
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)
    await wrapper.get('[data-testid="apply-placement"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="level-check-done"] h2').text()).toBe('You reached HSK 1 (Basic)')
    expect(wrapper.get('[data-testid="level-check-lead"]').text()).toBe(
      'We rebuilt your plan from your new level. Your progress is kept.',
    )
    expect(wrapper.find('[data-testid="retake-new-goal"]').exists()).toBe(false)
  })

  it('says that the plan stays when the level went up and has no lesson of its own, and reads the hint rules again', async () => {
    api.overview.mockResolvedValue({ plan: planSummary({ level: 'NEW_TO_MANDARIN', targetLevel: 'BEGINNER_2' }) })
    api.retake.mockResolvedValue({ level: 'BEGINNER_1', changed: false, pathFinished: false })
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)
    await wrapper.get('[data-testid="apply-placement"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="level-check-done"] h2').text()).toBe('You reached HSK 1 (Basic)')
    expect(wrapper.get('[data-testid="level-check-lead"]').text()).toBe('Your plan stays the same.')
    expect(wrapper.get('[data-testid="back-to-plan"]').attributes('href')).toBe('/student/progress/plan')
    expect(invalidateHintSettings).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'offers a new goal on a kept plan only while lessons are left (finished: %s)',
    async (done) => {
      api.retake.mockResolvedValue({ level: 'BEGINNER_2', changed: false, pathFinished: done })
      const { wrapper } = await mountPage()
      await answerOnce(wrapper)

      expect(wrapper.get('[data-testid="level-check-done"] h2').text()).toBe('You reached HSK 2 (Survival)')
      expect(wrapper.find('[data-testid="retake-new-goal"]').exists()).toBe(!done)
    },
  )

  it('says where the learner is now when the level went down', async () => {
    api.retake.mockResolvedValue({ level: 'NEW_TO_MANDARIN', changed: true, pathFinished: false })
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)

    expect(wrapper.get('[data-testid="level-check-done"] h2').text()).toBe('Your level is now Pre-HSK (New)')
    expect(wrapper.find('[data-testid="retake-new-goal"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="back-to-plan"]').attributes('href')).toBe('/student/progress/plan?updated=level')
  })

  it('finishes straight away when no question is published', async () => {
    api.next.mockReset()
    api.next.mockResolvedValue(checkDone())

    const { wrapper, router } = await mountPage()

    expect(api.retake).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="check-unavailable"]').text()).toContain('Your plan is unchanged')
    await wrapper.get('[data-testid="check-unavailable"] a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/progress/plan')
  })

  it('keeps the plan when too few questions remain after a submitted answer', async () => {
    api.next
      .mockReset()
      .mockResolvedValueOnce(checkStep())
      .mockResolvedValueOnce(checkDone({ result: null, runToken: null, feedback: SKIPPED }))
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)
    expect(wrapper.get('[data-testid="check-unavailable"]').text()).toContain('Your plan is unchanged')
    expect(wrapper.find('[data-testid="placement-result"]').exists()).toBe(false)
    expect(api.retake).not.toHaveBeenCalled()
  })

  it('asks before leaving in the middle of the check: the level stays and the answers are not saved', async () => {
    const { wrapper, router } = await mountPage()

    const close = wrapper.get('[data-testid="focus-close"]')
    expect(close.text()).toBe('Skip level check')
    await close.trigger('click')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Leave the level check?')
    expect(dialog.text()).toContain('Your level stays HSK 1 (Basic). Answers from this try aren’t saved.')
    expect(wrapper.get('[data-testid="confirm-dialog-cancel"]').text()).toBe('Keep going')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-plan')
    expect(api.retake).not.toHaveBeenCalled()
    expect(localStorage.getItem(storageKeys.changeMarker)).toBeNull()
  })

  it('asks on Back too, once a question is answered, and goes where the learner was going', async () => {
    api.next
      .mockReset()
      .mockResolvedValueOnce(checkStep())
      .mockResolvedValueOnce(checkStep({ answeredCount: 1, feedback: SKIPPED }))
    const { wrapper, router } = await mountPage()
    await answerOnce(wrapper)
    await router.push({ name: 'student-home' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-level-check')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Answers from this try aren’t saved.')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-home')
    expect(api.retake).not.toHaveBeenCalled()
  })

  it.each(['chosen', 'submitted'])('protects the first answer before feedback arrives (%s)', async (stage) => {
    const feedback = deferred<ReturnType<typeof checkDone>>()
    api.next.mockReset().mockResolvedValueOnce(checkStep()).mockReturnValueOnce(feedback.promise)
    const { wrapper, router } = await mountPage()
    expect(canUnload()).toBe(true)
    if (stage === 'chosen') await wrapper.get('[data-testid="option-1"]').trigger('click')
    else await wrapper.get('[data-testid="skip"]').trigger('click')
    expect(canUnload()).toBe(false)
    await router.push({ name: 'student-home' })
    expect(router.currentRoute.value.name).toBe('student-level-check')
    feedback.resolve(checkDone({ feedback: SKIPPED }))
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find(stage === 'chosen' ? '[aria-pressed="true"]' : '[data-testid="continue"]').exists()).toBe(true)
  })

  it('protects the first answer while feedback is still on screen', async () => {
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="skip"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="check-bar"]').text()).toContain('No problem!')
    await router.push({ name: 'student-home' })
    expect(router.currentRoute.value.name).toBe('student-level-check')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="continue"]').exists()).toBe(true)
    expect(api.next).toHaveBeenCalledTimes(2)
  })

  it('keeps checking after “Keep going”', async () => {
    const { wrapper, router } = await mountPage()

    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('student-level-check')
    expect(wrapper.find('[data-testid="question-stage"]').exists()).toBe(true)
  })

  it('leaves the finished result without asking', async () => {
    api.retake.mockResolvedValue({ level: 'BEGINNER_1', changed: false, pathFinished: false })
    const { wrapper, router } = await mountPage()
    await answerOnce(wrapper)

    const close = wrapper.get('[data-testid="focus-close"]')
    expect(close.text()).toBe('')
    expect(close.attributes('aria-label')).toBe('Leave the level check')
    await close.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('student-plan')
  })

  it('waits for the submitted retake before offering to leave', async () => {
    const pending = deferred<RetakeResult>()
    api.retake.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)
    const close = wrapper.get<HTMLButtonElement>('[data-testid="focus-close"]')
    expect(close.element.disabled).toBe(true)
    pending.resolve({ level: 'BEGINNER_1', changed: false, pathFinished: false })
    await flushPromises()
    expect(close.element.disabled).toBe(false)
  })

  it.each(['success', 'failure'])('keeps the sent answer selected until a pending check ends: %s', async (outcome) => {
    const second = deferred<ReturnType<typeof checkDone>>()
    api.next.mockReset()
    api.next.mockResolvedValueOnce(checkStep()).mockReturnValueOnce(second.promise)
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="option-1"]').trigger('click')
    await wrapper.get('[data-testid="check"]').trigger('click')
    await wrapper.get('[data-testid="option-0"]').trigger('click')
    expect(api.next).toHaveBeenLastCalledWith('BEGINNER_1', [{ questionId: 1, optionId: 12 }], 'signed-step')
    expect(wrapper.get('[data-testid="option-1"]').attributes('aria-pressed')).toBe('true')

    if (outcome === 'success') {
      second.resolve(checkDone())
      await flushPromises()
      expect(wrapper.get('[data-testid="option-1"]').attributes('disabled')).toBeDefined()
    } else {
      second.reject(new Error('offline'))
      await flushPromises()
      await wrapper.get('[data-testid="option-0"]').trigger('click')
      expect(wrapper.get('[data-testid="option-0"]').attributes('aria-pressed')).toBe('true')
      expect(wrapper.get('[data-testid="check"]').attributes('disabled')).toBeUndefined()
    }
  })

  it('retries a failed retake save with the preserved answers and signed runToken without restarting the check', async () => {
    api.retake
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ level: 'BEGINNER_2', changed: true, pathFinished: false })
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)

    expect(api.retake).toHaveBeenCalledExactlyOnceWith(
      [{ questionId: 1, optionId: null }],
      'en',
      'signed-result',
      1,
      expect.any(String),
    )
    expect(wrapper.text()).toContain('We couldn’t confirm whether your result was saved')
    expect(localStorage.getItem(storageKeys.changeMarker)).toBeNull()
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()

    expect(api.retake).toHaveBeenCalledTimes(2)
    expect(api.retake.mock.calls[1]).toEqual(api.retake.mock.calls[0])
    expect(invalidateHintSettings).toHaveBeenCalledOnce()
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^study:/)
    expect(wrapper.get('[data-testid="level-check-done"] h2').text()).toBe('You reached HSK 2 (Survival)')
  })

  it('retries the same submission while the server is still building the updated plan', async () => {
    api.retake
      .mockRejectedValueOnce(apiStatusError(409, 'This plan update is in progress. Please try again shortly.'))
      .mockResolvedValueOnce({ level: 'BEGINNER_2', changed: true, pathFinished: false })
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)
    expect(wrapper.find('[data-testid="retake-restart"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="retake-check-plan"]').attributes('href')).toBe('/student/progress/plan')
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()
    expect(api.retake).toHaveBeenCalledTimes(2)
    expect(api.retake.mock.calls[1]).toEqual(api.retake.mock.calls[0])
    expect(api.next).toHaveBeenCalledTimes(2)
  })

  it('never submits the previous account’s placement after changing accounts on the review screen', async () => {
    api.overview.mockResolvedValue({ plan: planSummary({ level: 'BEGINNER_2' }) })
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)
    setAccessToken('another-account')
    await wrapper.get('[data-testid="apply-placement"]').trigger('click')
    expect(api.retake).not.toHaveBeenCalled()
  })

  it('refreshes hint rules before restarting a retake after a lost receipt and a later conflict', async () => {
    api.retake.mockRejectedValueOnce(new Error('Response lost')).mockRejectedValueOnce(apiStatusError(409, 'Changed'))
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()
    expect(invalidateHintSettings).not.toHaveBeenCalled()
    api.next.mockResolvedValueOnce(checkStep())
    await wrapper.get('[data-testid="retake-restart"]').trigger('click')
    await flushPromises()
    expect(invalidateHintSettings).toHaveBeenCalledOnce()
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^study:/)
    expect(api.overview).toHaveBeenCalledTimes(2)
  })

  it('refreshes hint rules when the learner leaves an unconfirmed retake without retrying', async () => {
    api.retake.mockRejectedValueOnce(new Error('Lost response'))
    const { wrapper } = await mountPage()
    await answerOnce(wrapper)
    expect(localStorage.getItem(storageKeys.changeMarker)).toBeNull()
    wrapper.unmount()
    expect(invalidateHintSettings).toHaveBeenCalledOnce()
    expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^study:/)
  })

  it('allows the learner to check the plan after a lost response and a later refused retry', async () => {
    api.retake.mockRejectedValueOnce(new Error('Response lost')).mockRejectedValueOnce({ response: { status: 429 } })
    const { wrapper, router } = await mountPage()
    await answerOnce(wrapper)
    expect(wrapper.get('[data-testid="retake-check-plan"]').attributes('href')).toBe('/student/progress/plan')
    await wrapper.get('.state-panel button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('We couldn’t confirm whether your result was saved')
    await wrapper.get('[data-testid="retake-check-plan"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('student-plan')
    expect(api.retake).toHaveBeenCalledTimes(2)
  })

  it('shows the no-plan empty state and closes directly without confirming when plan is null', async () => {
    api.overview.mockResolvedValue({ plan: null })
    const { wrapper, router } = await mountPage()

    expect(wrapper.text()).toContain('Build your learning plan first')
    await wrapper.get('[data-testid="focus-close"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('student-plan')
  })

  it.each([
    [false, 'saved'],
    [true, 'saved'],
    [false, 'unknown'],
    [true, 'unknown'],
  ] as const)(
    'refreshes the open plan after a late retake only for its own session (switched=%s, %s)',
    async (switched, result) => {
      const pending = deferred<RetakeResult>()
      api.retake.mockReturnValueOnce(pending.promise)
      const { wrapper } = await mountPage()
      await answerOnce(wrapper)

      const before = studyVersion.value
      if (switched) setAccessToken('new-session-after-retake')
      wrapper.unmount()
      if (result === 'saved') pending.resolve({ level: 'BEGINNER_2', changed: true, pathFinished: false })
      else pending.reject(new Error('Lost response'))
      await flushPromises()

      expect(invalidateHintSettings).toHaveBeenCalledTimes(switched ? 0 : 1)
      expect(studyVersion.value).toBe(before + (switched ? 0 : 1))
      if (switched) expect(localStorage.getItem(storageKeys.changeMarker)).toBeNull()
      else expect(localStorage.getItem(storageKeys.changeMarker)).toMatch(/^study:/)
    },
  )

  it.each([400, 409] as const)(
    'offers Start level check again instead of resending expired answers on %i retake failure',
    async (status) => {
      api.retake.mockRejectedValueOnce(apiStatusError(status, 'Start the level check again.'))
      const { wrapper } = await mountPage()
      await answerOnce(wrapper)

      expect(wrapper.get('[data-testid="retake-restart"]').text()).toBe('Start level check again')
      api.next.mockResolvedValueOnce(checkStep())
      // Another tab may have moved the plan to a new level: the check starts from the level it has now.
      api.overview.mockResolvedValueOnce({ plan: planSummary({ level: 'BEGINNER_2' }) })
      await wrapper.get('[data-testid="retake-restart"]').trigger('click')
      await flushPromises()

      expect(api.retake).toHaveBeenCalledTimes(1)
      expect(api.next).toHaveBeenLastCalledWith('BEGINNER_2', [], undefined)
      expect(api.overview).toHaveBeenCalledTimes(2)
      expect(wrapper.find('[data-testid="question-stage"]').exists()).toBe(true)
    },
  )
})
