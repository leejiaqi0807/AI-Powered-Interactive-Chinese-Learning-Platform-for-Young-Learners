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
  undoJoin?: { label: string; run: (classId: number, enrolmentId: number) => void },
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

  it('discards a notice whose navigation failed or ended on another page', () => {
    queueClassNotice({ message: 'Lesson completed.', targetRoute: 'student-class-lesson' })
    reconcileClassNoticeNavigation('student-class-lesson', true)
    expect(mountConsumer('student-class-lesson').toast.value).toBeNull()

    queueClassNotice({ message: 'Lesson completed.', targetRoute: 'student-class-lesson' })
    reconcileClassNoticeNavigation('student-home', false)
    expect(mountConsumer('student-class-lesson').toast.value).toBeNull()
  })

  it('offers the next page an Undo for the class just joined', () => {
    const undo = vi.fn()
    queueClassNotice({
      message: 'Joined.',
      targetRoute: 'student-classes',
      joined: { classId: 7, enrolmentId: 37 },
    })
    reconcileClassNoticeNavigation('student-classes', false)
    const { toast, toastAction } = mountConsumer('student-classes', { label: 'Undo', run: undo })
    expect(toast.value).toBe('Joined.')
    toastAction.value!.run()
    expect(undo).toHaveBeenCalledExactlyOnceWith(7, 37)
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
