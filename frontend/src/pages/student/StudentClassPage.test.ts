import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { studentClassesApi } from '@/api/classes'
import { setAccessToken } from '@/api/http'
import { receiveProgressChange } from '@/composables/useProgressRefresh'
import { apiStatusError, buttonNamed, deferred } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'
import { mountAtRoute } from '@/test/routes'
import type { ClassCard, ClassEnrolment, StudentClass } from '@/types/classes'

const api = vi.hoisted(() => ({
  classPage: vi.fn<typeof studentClassesApi.classPage>(),
  join: vi.fn<typeof studentClassesApi.join>(),
  leave: vi.fn<typeof studentClassesApi.leave>(),
}))
const queueClassNotice = vi.hoisted(() => vi.fn())
const clearClassNotice = vi.hoisted(() => vi.fn())

vi.mock('@/api/classes', () => ({ studentClassesApi: api }))
vi.mock('@/composables/useClassNotice', () => ({ queueClassNotice, clearClassNotice }))

import StudentClassPage from './StudentClassPage.vue'

const card: ClassCard = {
  id: 7,
  title: 'Mandarin for Campus Life',
  description: 'Campus scenarios for exchange students.',
  topicName: 'Study or exchange',
  bestAfterUnit: 3,
  lessonCount: 2,
}

function preview(): StudentClass {
  return {
    joined: false,
    enrolment: null,
    archived: false,
    archivedAt: null,
    summary: card,
    preview: [{ id: 1, number: 1, title: 'First Conversations', lessons: [{ id: 11, title: 'Meeting Classmates' }] }],
    completedLessons: 0,
    nextStep: null,
    units: [],
  }
}

function joined(): StudentClass {
  return {
    ...preview(),
    joined: true,
    enrolment: { id: 37, requestId: null },
    completedLessons: 1,
    nextStep: {
      lessonId: 12,
      lessonTitle: 'Room Numbers',
      lessonNumber: 2,
      stepsDone: 3,
      stepsTotal: 4,
    },
    units: [
      {
        id: 1,
        number: 1,
        title: 'First Conversations',
        lessonCount: 2,
        completedCount: 1,
        lessons: [
          {
            id: 11,
            title: 'Meeting Classmates',
            status: 'COMPLETED',
            available: true,
            hasResults: false,
          },
          {
            id: 12,
            title: 'Room Numbers',
            status: 'IN_PROGRESS',
            available: true,
            hasResults: false,
          },
        ],
      },
    ],
  }
}

/** Echo the request ID so only the tab that joined can offer Undo. */
function joinReceipt(callIndex = 0, id = 37): ClassEnrolment {
  const [, requestId] = itemAt(api.join.mock.calls, callIndex)
  return { id, requestId: requestId ?? null }
}

function mountPage(options?: { attachTo?: HTMLElement }) {
  return mountAtRoute(StudentClassPage, '/student/classes/7', options)
}

describe('StudentClassPage', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    queueClassNotice.mockReset()
    clearClassNotice.mockReset()
    api.classPage.mockResolvedValue(preview())
    api.join.mockImplementation(async (_, requestId) => ({ id: 37, requestId: requestId ?? null }))
  })

  it('keeps the way to the results of a lesson that was withdrawn, and only to those', async () => {
    const course = joined()
    const [first, second] = course.units[0]!.lessons
    course.units[0]!.lessons = [
      { ...first!, available: false, hasResults: true },
      { ...second!, available: false, hasResults: false },
    ]
    api.classPage.mockResolvedValue(course)
    const { wrapper } = await mountPage()
    const rows = wrapper.findAll('.student-class-lessons > li')
    expect(rows[0]!.get('a').attributes('href')).toBe('/student/classes/7/lessons/11')
    expect(rows[0]!.text()).toContain('No longer available · results')
    expect(rows[1]!.find('a').exists()).toBe(false)
  })

  it('previews a class not joined yet with its lessons locked until joining', async () => {
    const { wrapper } = await mountPage()

    expect(wrapper.get('h1').text()).toBe('Mandarin for Campus Life')
    // The way back is to Find classes, where the class was found.
    const back = wrapper.get('.breadcrumb a')
    expect(back.text()).toBe('Find classes')
    expect(back.attributes('href')).toBe('/student/classes/find')
    expect(wrapper.get('.class-avatar').text()).toBe('MC')
    expect(wrapper.get('.class-page-header .page-title-copy p').text()).toBe('Study or exchange')
    expect(wrapper.text()).toContain('Campus scenarios for exchange students.')
    expect(wrapper.get('[data-testid="class-preview-facts"]').text()).toBe(
      'Free · Beginner · best after Unit 3 of Learn · join to open the lessons',
    )
    expect(wrapper.get('.student-class-locked').text()).toBe('Meeting Classmates')
    expect(wrapper.find('.student-class-locked a').exists()).toBe(false)
    expect(wrapper.find('[data-testid="leave-class"]').exists()).toBe(false)
  })

  it('joins, then lands in My classes with a notice whose Undo can leave the class again', async () => {
    const { wrapper, router } = await mountPage()

    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()

    expect(api.join).toHaveBeenCalledWith(7, expect.any(String))
    expect(queueClassNotice).toHaveBeenCalledWith({
      message: 'Mandarin for Campus Life is in My classes.',
      targetRoute: 'student-classes',
      joined: { classId: 7, enrolmentId: 37 },
    })
    expect(router.currentRoute.value.name).toBe('student-classes')
  })

  it('continues to My classes when the join committed before the connection failed', async () => {
    api.classPage.mockResolvedValueOnce(preview()).mockImplementationOnce(async () => ({
      ...joined(),
      enrolment: joinReceipt(),
    }))
    api.join.mockRejectedValue(new Error('Lost response'))
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-classes')
    expect(api.join).toHaveBeenCalledTimes(1)
    expect(queueClassNotice).toHaveBeenCalledWith(expect.objectContaining({ joined: { classId: 7, enrolmentId: 37 } }))
  })

  it.each([true, false])('never offers Undo for a join in a different tab (acknowledged: %s)', async (ack) => {
    api.classPage.mockResolvedValueOnce(preview()).mockResolvedValueOnce(joined())
    if (ack) api.join.mockResolvedValueOnce({ id: 37, requestId: 'different-join' })
    else api.join.mockRejectedValueOnce(new Error('Lost response'))
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-classes')
    expect(queueClassNotice).toHaveBeenCalledExactlyOnceWith({
      targetRoute: 'student-classes',
      message: 'Mandarin for Campus Life is in My classes.',
    })
  })

  it.each(['join', 'leave'] as const)('checks an unconfirmed %s again without repeating the write', async (action) => {
    const joining = action === 'join'
    api.classPage
      .mockResolvedValueOnce(joining ? preview() : joined())
      .mockRejectedValueOnce(new Error('Read offline'))
      .mockResolvedValueOnce(joining ? joined() : preview())
    api[action].mockRejectedValue(new Error('Write response lost'))
    const { wrapper } = await mountPage()
    await wrapper.get(`[data-testid="${action}-class"]`).trigger('click')
    if (!joining) await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('We couldn’t confirm your class membership.')
    expect(wrapper.find('[data-testid="join-class"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="leave-class"]').exists()).toBe(false)
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(api.classPage).toHaveBeenCalledTimes(3)
    expect(api[action]).toHaveBeenCalledTimes(1)
    expect(wrapper.find(`[data-testid="${joining ? 'leave' : 'join'}-class"]`).exists()).toBe(true)
    expect(queueClassNotice).not.toHaveBeenCalled()
  })

  it('says that the class is gone when it was archived before the learner joined', async () => {
    const gone = apiStatusError(404, 'Class was not found.')
    api.classPage.mockResolvedValueOnce(preview()).mockRejectedValue(gone)
    api.join.mockRejectedValue(gone)
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Class was not found.')
    expect(wrapper.text()).not.toContain('We couldn’t confirm your class membership.')
  })

  it('shows a definitive withdrawal when retrying an unconfirmed membership check', async () => {
    api.classPage
      .mockResolvedValueOnce(preview())
      .mockRejectedValueOnce(new Error('Read offline'))
      .mockRejectedValueOnce(apiStatusError(404, 'Class was not found.'))
    api.join.mockRejectedValueOnce(new Error('Write response lost'))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('.state-panel').text()).toContain('Class was not found.')
    expect(wrapper.find('.state-panel button').exists()).toBe(false)
    expect(api.join).toHaveBeenCalledOnce()
  })

  it('removes obsolete actions if the class disappears while refreshing', async () => {
    api.classPage.mockResolvedValueOnce(joined()).mockRejectedValueOnce(apiStatusError(404, 'Class was not found.'))
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="leave-class"]').trigger('click')
    receiveProgressChange('study')
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="continue-class"]').exists()).toBe(false)
    expect(wrapper.get('.state-panel').text()).toContain('Class was not found.')
    expect(api.leave).not.toHaveBeenCalled()
  })

  it('reuses the verified membership if the redirect after a lost join response is blocked', async () => {
    api.classPage.mockResolvedValueOnce(preview()).mockResolvedValueOnce(joined())
    api.join.mockRejectedValue(new Error('Lost response'))
    const { wrapper, router } = await mountPage()
    router.beforeEach(() => false)
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="leave-class"]').exists()).toBe(true)
    expect(api.classPage).toHaveBeenCalledTimes(2)
    expect(clearClassNotice).toHaveBeenCalledOnce()
  })

  it('refreshes membership when a different navigation is pending and then cancelled', async () => {
    const result = deferred<ClassEnrolment>()
    const destination = deferred<boolean>()
    api.join.mockReturnValue(result.promise)
    api.classPage.mockResolvedValueOnce(preview()).mockResolvedValueOnce(joined())
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    router.beforeResolve(() => destination.promise)
    const leaving = router.push('/student/home')
    await flushPromises()
    result.resolve(joinReceipt())
    await flushPromises()
    destination.resolve(false)
    await leaving
    expect(wrapper.find('[data-testid="leave-class"]').exists()).toBe(true)
    expect(queueClassNotice).not.toHaveBeenCalled()
  })

  it('shows the error, stays and restores focus to Join when joining fails', async () => {
    const failed = deferred<never>()
    api.join.mockReturnValueOnce(failed.promise)
    const { wrapper, router } = await mountPage({ attachTo: document.body })

    const join = wrapper.get<HTMLButtonElement>('[data-testid="join-class"]')
    join.element.focus()
    await join.trigger('click')
    // Simulate browser dropping focus to document.body when the button disables during the request.
    join.element.blur()
    failed.reject(new Error('nope'))
    await flushPromises()

    expect(wrapper.text()).toContain('You could not join this class.')
    expect(router.currentRoute.value.name).toBe('student-class')
    expect(document.activeElement).toBe(join.element)
  })

  it('clears the queued notice and reloads when returning to My classes is cancelled', async () => {
    api.classPage.mockResolvedValueOnce(preview()).mockResolvedValueOnce(joined())
    const { wrapper, router } = await mountPage()
    router.beforeEach((to) => to.name !== 'student-classes')

    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()

    expect(clearClassNotice).toHaveBeenCalledOnce()
    expect(api.classPage).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.name).toBe('student-class')
  })

  it.each(['success', 'failure'] as const)('ignores an old join %s while joining another class', async (outcome) => {
    const first = deferred<ClassEnrolment>()
    const second = deferred<ClassEnrolment>()
    api.classPage.mockImplementation(async (id: number) => ({
      ...preview(),
      summary: { ...card, id, title: `Class ${id}` },
    }))
    api.join.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await router.push('/student/classes/8')
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('[data-testid="join-class"]')
    expect(button.element.disabled).toBe(false)
    await button.trigger('click')
    expect(api.join.mock.calls).toEqual([
      [7, expect.any(String)],
      [8, expect.any(String)],
    ])

    if (outcome === 'success') first.resolve(joinReceipt())
    else first.reject(new Error('Old class join failed'))
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/classes/8')
    expect(wrapper.text()).not.toContain('You could not join this class.')
    expect(button.element.disabled).toBe(true)
    expect(queueClassNotice).not.toHaveBeenCalled()

    second.resolve(joinReceipt(1, 38))
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('student-classes')
    expect(queueClassNotice).toHaveBeenCalledWith(expect.objectContaining({ joined: { classId: 8, enrolmentId: 38 } }))
  })

  it.each(['confirmed', 'lost'])(
    'refreshes a revisited class without navigating again when a previous join finishes (%s response)',
    async (response) => {
      const request = deferred<ClassEnrolment>()
      api.join.mockReturnValueOnce(request.promise)
      const { wrapper, router } = await mountPage()
      await wrapper.get('[data-testid="join-class"]').trigger('click')
      await router.push('/student/classes/8')
      await router.push('/student/classes/7')
      await flushPromises()
      expect(wrapper.find('[data-testid="join-class"]').exists()).toBe(true)

      api.classPage.mockResolvedValueOnce(joined())
      if (response === 'confirmed') request.resolve(joinReceipt())
      else request.reject(new Error('Response lost'))
      await flushPromises()
      expect(wrapper.find('[data-testid="leave-class"]').exists()).toBe(true)
      expect(router.currentRoute.value.fullPath).toBe('/student/classes/7')
      expect(queueClassNotice).not.toHaveBeenCalled()
    },
  )

  it('does not navigate or leave a notice when a join finishes after unmount', async () => {
    const request = deferred<ClassEnrolment>()
    api.join.mockReturnValue(request.promise)
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    wrapper.unmount()
    await router.push('/student/classes/find')
    request.resolve(joinReceipt())
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/student/classes/find')
    expect(queueClassNotice).not.toHaveBeenCalled()
  })

  it('sends only one join when clicks arrive before the button is disabled', async () => {
    const request = deferred<ClassEnrolment>()
    api.join.mockReturnValue(request.promise)
    const { wrapper } = await mountPage()
    const button = wrapper.get<HTMLButtonElement>('[data-testid="join-class"]').element
    button.click()
    button.click()
    expect(api.join).toHaveBeenCalledTimes(1)
    request.resolve(joinReceipt())
    await flushPromises()
  })

  it('shows the next step and each lesson with its status, made by the team (no teacher anywhere)', async () => {
    api.classPage.mockResolvedValue(joined())
    const { wrapper } = await mountPage()

    expect(wrapper.get('.class-page-header .page-title-copy p').text()).toBe('1 of 2 lessons done · Beginner')
    expect(wrapper.get('[data-testid="class-next"]').text()).toContain('Room Numbers · 3 of 4 steps done')
    expect(wrapper.get('[data-testid="continue-class"]').text()).toBe('Continue: Room Numbers')
    expect(wrapper.get('[data-testid="continue-class"]').classes()).toContain('btn-wrap')
    expect(wrapper.get('[data-testid="continue-class"]').attributes('href')).toBe('/student/classes/7/lessons/12')
    expect(wrapper.text()).toContain('1 of 2 done')
    const rows = wrapper.findAll('a.student-class-lesson')
    expect(rows.map((row) => row.attributes('title'))).toEqual(['Open Meeting Classmates', 'Open Room Numbers'])
    expect(rows[0]!.text()).toContain('Completed')
    expect(rows[1]!.text()).toContain('In progress')
    expect(wrapper.text()).not.toMatch(/teacher|Li Wei|live session/i)
  })

  it('offers to start the next lesson when it is not begun yet, from the real progress', async () => {
    const current = joined()
    current.units[0]!.lessons[1] = { ...current.units[0]!.lessons[1]!, status: 'NOT_STARTED' }
    current.nextStep = { ...current.nextStep!, stepsDone: 0 }
    api.classPage.mockResolvedValue(current)
    const { wrapper } = await mountPage()

    expect(wrapper.get('[data-testid="class-next"]').text()).toContain('Room Numbers · not started yet')
    expect(wrapper.get('[data-testid="continue-class"]').text()).toBe('Start: Room Numbers')
  })

  it('asks before leaving, and leaving ends in My classes with a notice without Undo', async () => {
    api.classPage.mockResolvedValue(joined())
    api.leave.mockResolvedValue(undefined)
    const { wrapper, router } = await mountPage()

    await wrapper.get('[data-testid="leave-class"]').trigger('click')
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.text()).toContain('Leave Mandarin for Campus Life?')
    expect(dialog.text()).toContain('Your XP, rank and streak stay')
    expect(dialog.text()).toContain('If you join again, your finished lessons and quiz scores come back.')

    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(api.leave).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="leave-class"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog-cancel"]').text()).toBe('Stay in class')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(api.leave).toHaveBeenCalledWith(7, 37)
    expect(queueClassNotice).toHaveBeenCalledWith({
      message: 'You left Mandarin for Campus Life.',
      targetRoute: 'student-classes',
    })
    expect(router.currentRoute.value.name).toBe('student-classes')
  })

  it('closes a stale confirmation and requires a fresh one after rejoining', async () => {
    api.classPage.mockResolvedValueOnce(joined()).mockResolvedValueOnce({
      ...joined(),
      enrolment: { id: 38, requestId: null },
    })
    const message = 'You joined this class again. Your new membership is unchanged.'
    api.leave.mockRejectedValueOnce(apiStatusError(409, message))
    const { wrapper } = await mountPage()
    const confirmLeave = async () => {
      await wrapper.get('[data-testid="leave-class"]').trigger('click')
      expect(wrapper.get('[data-testid="confirm-dialog"]').text()).not.toContain(message)
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      await flushPromises()
    }
    await confirmLeave()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(message)
    expect(api.leave).toHaveBeenCalledExactlyOnceWith(7, 37)
    await confirmLeave()
    expect(api.leave).toHaveBeenLastCalledWith(7, 38)
  })

  it('closes the leave dialog immediately when a refresh finds the class archived', async () => {
    api.classPage.mockResolvedValueOnce(joined()).mockResolvedValueOnce({ ...joined(), archived: true })
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="leave-class"]').trigger('click')
    receiveProgressChange('study:archive')
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(api.leave).not.toHaveBeenCalled()
  })

  it('closes the leave dialog if the class was archived while it was open', async () => {
    api.classPage.mockResolvedValueOnce(joined()).mockResolvedValueOnce({ ...joined(), archived: true })
    api.leave.mockRejectedValueOnce({ response: { status: 409 } })
    const { wrapper } = await mountPage()
    await wrapper.get('[data-testid="leave-class"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="class-archived"]').text()).toContain('archived')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="leave-class"]').exists()).toBe(false)
    expect(queueClassNotice).not.toHaveBeenCalled()
  })

  it('ignores an old join and releases its button when the session changes during readback', async () => {
    const verifying = deferred<StudentClass>()
    api.classPage.mockResolvedValueOnce(preview()).mockReturnValueOnce(verifying.promise)
    api.join.mockRejectedValueOnce(new Error('Response lost'))
    const { wrapper, router } = await mountPage()
    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()
    setAccessToken('different-class-session')
    verifying.resolve(preview())
    await flushPromises()

    expect(wrapper.get<HTMLButtonElement>('[data-testid="join-class"]').element.disabled).toBe(false)
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('student-class')
    expect(queueClassNotice).not.toHaveBeenCalled()
  })

  it('keeps the dialog open with the reason when leaving fails', async () => {
    api.classPage.mockResolvedValue(joined())
    api.leave.mockRejectedValue(new Error('offline'))
    const { wrapper, router } = await mountPage()

    await wrapper.get('[data-testid="leave-class"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('You could not leave this class. Try again.')
    expect(router.currentRoute.value.name).toBe('student-class')
    expect(queueClassNotice).not.toHaveBeenCalled()
  })

  it('shows an archived class read-only: the banner with its date, no next step and no Leave', async () => {
    api.classPage.mockResolvedValue({
      ...joined(),
      archived: true,
      archivedAt: '2026-05-02T09:00:00',
      completedLessons: 2,
      nextStep: null,
    })
    const { wrapper } = await mountPage()

    expect(wrapper.get('.class-page-header .page-title-copy p').text()).toBe(
      'Archived · 2 of 2 lessons done · Beginner',
    )
    expect(wrapper.get('[data-testid="class-archived"]').text()).toBe(
      'This class was archived on 2 May. You can still open its lessons and your results.',
    )
    expect(wrapper.text()).not.toContain('spring term')
    expect(wrapper.find('[data-testid="class-next"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="leave-class"]').exists()).toBe(false)
    expect(wrapper.findAll('a.student-class-lesson')).toHaveLength(2)
  })

  it('leads on from a finished class to the other classes', async () => {
    api.classPage.mockResolvedValue({ ...joined(), completedLessons: 2, nextStep: null })
    const { wrapper } = await mountPage()

    const next = wrapper.get('[data-testid="class-next"]')
    expect(next.text()).toContain('You finished every lesson of this class.')
    expect(next.get('a').text()).toBe('Find classes')
    expect(next.get('a').attributes('href')).toBe('/student/classes/find')
  })

  it('does not claim all lessons are finished when a joined class has zero lessons', async () => {
    api.classPage.mockResolvedValue({
      ...joined(),
      summary: { ...card, lessonCount: 0 },
      completedLessons: 0,
      nextStep: null,
      units: [],
    })
    const { wrapper } = await mountPage()

    expect(wrapper.find('[data-testid="class-next"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('You finished every lesson of this class.')
  })

  it('keeps the reload error and Retry button when navigation and reload both fail after joining', async () => {
    api.classPage
      .mockResolvedValueOnce(preview())
      .mockRejectedValueOnce(new Error('Reload offline'))
      .mockResolvedValueOnce(joined())
    const { wrapper, router } = await mountPage()
    vi.spyOn(router, 'push').mockRejectedValueOnce(new Error('Chunk load failed'))

    await wrapper.get('[data-testid="join-class"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="join-class"]').exists()).toBe(false)
    await buttonNamed(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.find('[data-testid="leave-class"]').exists()).toBe(true)
  })
})
