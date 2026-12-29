import { lessonEditorApi } from '@/api/adminClasses'
import type { LessonEditor } from '@/types/adminClasses'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown } from '@/utils/apiError'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

/** A missing child (question, unit, video) does not imply that the whole lesson has gone. */
export function lessonRemoved(reason: unknown): boolean {
  return (
    apiErrorStatus(reason) === 404 &&
    (hasServerMessage(reason, SERVER_MESSAGE.LESSON_NOT_FOUND) ||
      hasServerMessage(reason, SERVER_MESSAGE.CLASS_NOT_FOUND))
  )
}

/** What this change replaces was changed elsewhere meanwhile: sending it again would undo that unseen. */
export class LessonOvertakenError extends Error {
  readonly response = { status: 409 }
  readonly latest: LessonEditor

  constructor(latest: LessonEditor) {
    super('The lesson was changed elsewhere.')
    this.name = 'LessonOvertakenError'
    this.latest = latest
  }
}

/** A lost reply leaves a possible save behind. Recognise our own edits if the same drawer is reopened. */
export function trackDrawerChanges(options: {
  editor: () => LessonEditor
  isCurrent: () => boolean
  canRefresh: () => boolean
  update: (latest: LessonEditor) => void
}) {
  const unconfirmed = new Set<string>()
  let lastKey: string | number | undefined
  let readAgain = false

  function open(key: typeof lastKey): void {
    if (!readAgain || key !== lastKey) unconfirmed.clear()
    lastKey = key
  }

  function reset(): void {
    readAgain = false
    unconfirmed.clear()
  }

  async function refreshOnClose(): Promise<void> {
    readAgain ||= unconfirmed.size > 0
    if (!readAgain) return
    const shown = options.editor()
    const latest = await lessonEditorApi.get(shown.lessonId).catch(() => null)
    // Another drawer must keep the version it opened from so that its save can detect intervening edits.
    if (!latest || !options.isCurrent() || !options.canRefresh() || options.editor() !== shown) return
    reset()
    options.update(latest)
  }

  return { unconfirmed, open, reset, refreshOnClose }
}

export interface LessonChange {
  /** Takes the ids from `version`: a working copy made elsewhere gives every part of the lesson a new one. */
  send: (version: LessonEditor) => Promise<LessonEditor>
  /**
   * The lesson as read again has the change. After a lost answer it was saved from here; after a refusal (`refused`)
   * another tab or admin has written, perhaps the same and perhaps the opposite.
   */
  applied: (latest: LessonEditor, refused: boolean) => boolean
  /** For changes whose values alone cannot prove which write succeeded. A receipt mismatch returns 409. */
  readAfterLoss?: () => Promise<LessonEditor>
  /** Opt into one retry only if the part being edited is unchanged. Lesson-wide actions need a fresh review. */
  stillApplies?: (latest: LessonEditor) => boolean
}

/**
 * Sends one change of a lesson. The server refuses it (409) when anything in the lesson was changed in another tab or by
 * another admin: the lesson is then read again, and the change is sent once more if it still applies to that version.
 * It is read again too when the answer was lost, as the change may have been saved.
 */
export async function sendLessonChange(
  lesson: LessonEditor,
  { send, applied, readAfterLoss, stillApplies }: LessonChange,
  isCurrent: () => boolean,
): Promise<LessonEditor> {
  const reload = () => lessonEditorApi.get(lesson.lessonId)
  let version = lesson
  for (;;) {
    try {
      return await send(version)
    } catch (reason) {
      const refused = apiErrorStatus(reason) === 409
      if ((!refused && !isWriteOutcomeUnknown(reason)) || !isCurrent()) throw reason
      let latest: LessonEditor
      try {
        latest = await (!refused && readAfterLoss ? readAfterLoss() : reload())
      } catch (readError) {
        if (lessonRemoved(readError)) throw readError
        if (refused || !readAfterLoss || apiErrorStatus(readError) !== 409 || !isCurrent()) throw reason
        // A different upload can look identical. Show the current version without crediting or repeating our write.
        const changed = await reload().catch(() => null)
        if (!changed || changed.updatedAt === version.updatedAt || !isCurrent()) throw reason
        throw new LessonOvertakenError(changed)
      }
      if (!isCurrent()) throw reason
      if (applied(latest, refused)) return latest
      if (latest.updatedAt === version.updatedAt) throw reason
      if (!stillApplies?.(latest)) throw new LessonOvertakenError(latest)
      // Only a refusal rules out a late write. Check the retry's result too, but never write a third time.
      if (!refused || version !== lesson) throw reason
      version = latest
    }
  }
}
