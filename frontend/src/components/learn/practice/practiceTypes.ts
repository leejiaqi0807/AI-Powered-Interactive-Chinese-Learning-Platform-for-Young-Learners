import type { PracticeResult } from '@/types/learn'

/**
 * What a player of answered items (Listening, Drag & Drop, Typing) saw of its finished run beyond the server's result:
 * the done card says from it how many items were answered and whether anything went to Revision.
 */
export interface RunTally {
  /** Items whose first answer was given, not skipped. */
  readonly answered: number
  /**
   * Checks of the run that put an item on the Revision list: wrong answers (once more ones too) and skips, but not a
   * skip whose audio did not play.
   */
  readonly revisionItems: number
  /** An answer whose check was never confirmed was changed: the server may have put that item on the list as well. */
  readonly unsure: boolean
}

/** What a practice player sends when a run finishes. */
export interface PracticeCompletion {
  readonly result: PracticeResult
  readonly recap?: string
  readonly tally?: RunTally | null
}
