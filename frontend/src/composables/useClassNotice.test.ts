import { afterEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import { withSetup } from '@/test/helpers'

import {
  clearClassNotice,
  queueClassNotice,
  queueClassNoticeOnPlainClick,
  reconcileClassNoticeNavigation,
  useClassNotice,
} from './useClassNotice'

function mountConsumer(
  routeName: string,
  undoJoin?: { label: string; run: (classId: number, title?: string) => void },
) {
  return withSetup(() => useClassNotice(routeName, undoJoin)).result
}

afterEach(() => {
  clearClassNotice()
  setAccessToken(null)
})

describe('useClassNotice', () => {
  it('displays a queued notice on the matching route and clears it after showing', () => {
    queueClassNotice({ message: 'Lesson completed.', targetRoute: 'student-class-lesson' })
    expect(mountConsumer('student-class-lesson').toast.value).toBe('Lesson completed.')

    expect(mountConsumer('student-class-lesson').toast.value).toBeNull()
  })

  it('drops a notice when mounted on a different route, cleared, or after a session switch', () => {
    queueClassNotice({ message: 'Lesson completed.', targetRoute: 'student-class-lesson' })
    expect(mountConsumer('student-classes').toast.value).toBeNull()
    expect(mountConsumer('student-class-lesson').toast.value).toBeNull()

    queueClassNotice({ message: 'Class joined.', targetRoute: 'student-classes' })
    clearClassNotice()
    expect(mountConsumer('student-classes').toast.value).toBeNull()

    queueClassNotice({ message: 'Class joined.', targetRoute: 'student-classes' })
    setAccessToken('next-session-token')
    expect(mountConsumer('student-classes').toast.value).toBeNull()
  })

  it('reconciles router transitions by discarding notices on failed or diverted navigations', () => {
    queueClassNotice({ message: 'Lesson completed.', targetRoute: 'student-class-lesson' })
    reconcileClassNoticeNavigation('student-class-lesson', true)
    expect(mountConsumer('student-class-lesson').toast.value).toBeNull()

    queueClassNotice({ message: 'Lesson completed.', targetRoute: 'student-class-lesson' })
    reconcileClassNoticeNavigation('student-home', false)
    expect(mountConsumer('student-class-lesson').toast.value).toBeNull()

    const undo = vi.fn()
    queueClassNotice({
      message: 'Joined.',
      targetRoute: 'student-classes',
      joinedClassId: 7,
      joinedClassTitle: 'Mandarin 101',
    })
    reconcileClassNoticeNavigation('student-classes', false)
    const matched = mountConsumer('student-classes', { label: 'Undo', run: undo })
    expect(matched.toast.value).toBe('Joined.')
    expect(matched.toastAction.value).not.toBeNull()
    matched.toastAction.value!.run()
    expect(undo).toHaveBeenCalledWith(7, 'Mandarin 101')

    undo.mockClear()
    queueClassNotice({
      message: 'Joined.',
      targetRoute: 'student-classes',
      joinedClassId: 7,
      joinedClassTitle: 'Mandarin 101',
    })
    reconcileClassNoticeNavigation('student-classes', false)
    const stale = mountConsumer('student-classes', { label: 'Undo', run: undo })
    expect(stale.toastAction.value).not.toBeNull()
    setAccessToken('other-session')
    stale.toastAction.value!.run()
    expect(undo).not.toHaveBeenCalled()
  })

  it('queues a notice on plain primary click only and ignores modified or non-primary clicks', () => {
    const notice = { message: 'Lesson completed.', targetRoute: 'student-class-lesson' }
    for (const init of [
      { button: 1 },
      { button: 0, ctrlKey: true },
      { button: 0, metaKey: true },
      { button: 0, shiftKey: true },
      { button: 0, altKey: true },
    ]) {
      queueClassNoticeOnPlainClick(new MouseEvent('click', init), notice)
      expect(mountConsumer('student-class-lesson').toast.value).toBeNull()
    }

    queueClassNoticeOnPlainClick(new MouseEvent('click', { button: 0 }), notice)
    expect(mountConsumer('student-class-lesson').toast.value).toBe('Lesson completed.')
  })
})
