import { computed, reactive, ref, shallowRef } from 'vue'

import { aiHelperApi } from '@/api/ai'
import { getAuthSessionVersion } from '@/api/http'
import { useRequestFailure } from '@/composables/useResource'
import type { ToastEvent } from '@/composables/useToast'
import { appLocale } from '@/plugins/i18n'
import type { XiaomeiMemoryNote, XiaomeiScenario, XiaomeiSummary, XiaomeiTurn } from '@/types/ai'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { serverMessageOr } from '@/utils/serverMessages'

interface UseXiaomeiSummaryMemoryOptions {
  getConversation: () => number
  getContext: () => { scenario: XiaomeiScenario; turns: XiaomeiTurn[] }
  /** Whether the notes are on screen: in a chat's summary, or opened in the rail. */
  showsNotes: () => boolean
  /** The same for a tab that is kept but not on screen. */
  hasNotesView: () => boolean
  t: (key: string) => string
  onUsed: () => void
  onToast: (...args: ToastEvent) => void
}

/**
 * Owns Xiaomei's end-of-conversation summary request and serialized memory-note Forget/Restore operations under the
 * signing-in account that started the tab.
 */
export function useXiaomeiSummaryMemory(options: UseXiaomeiSummaryMemoryOptions) {
  const owner = getAuthSessionVersion()
  const ownsSession = () => getAuthSessionVersion() === owner
  const currentConversation = (id: number) => ownsSession() && id === options.getConversation()
  const summary = shallowRef<XiaomeiSummary | null>(null)
  const summaryLoading = ref(false)
  const { failure: summaryFailure, error: summaryError } = useRequestFailure()
  const summaryReported = ref(false)
  /** The last server snapshot, with pending removals hidden until the server confirms or refuses them. */
  const remembered = shallowRef<XiaomeiMemoryNote[] | null>(null)
  const forgetting = reactive(new Set<number>())
  const memory = computed(() => remembered.value?.filter((note) => !forgetting.has(note.id)) ?? null)
  const { failure: memoryFailure, error: memoryError } = useRequestFailure()

  /** Forget and Undo reach the server one at a time, under the account that owns these notes. */
  let memoryChanges: Promise<unknown> = Promise.resolve()
  let latestRead = 0

  function reset(): void {
    summary.value = null
    summaryFailure.value = null
    summaryLoading.value = false
    summaryReported.value = false
    remembered.value = null
    memoryFailure.value = null
  }

  /**
   * Read the latest notes without overwriting a newer summary or a completed Forget/Undo. `report`: the learner asked
   * for the notes themselves, so not knowing them is an error.
   */
  async function loadMemory(mine: number, report = false): Promise<void> {
    if (!ownsSession()) return
    const read = ++latestRead
    const previous = remembered.value
    try {
      const notes = await aiHelperApi.xiaomeiMemory()
      if (read === latestRead && currentConversation(mine) && remembered.value === previous) remembered.value = notes
    } catch (reason) {
      // Nothing is known about the notes: a summary goes on without them.
      if (report && read === latestRead && currentConversation(mine)) {
        memoryFailure.value = { reason, fallback: () => options.t('aiHelper.memoryLoadError') }
      }
    }
  }

  function openNotes(): Promise<void> {
    memoryFailure.value = null
    return loadMemory(options.getConversation(), true)
  }

  /** `notesOnly`: text replies are blocked, so nothing is asked of the AI and only the notes are shown. */
  async function loadSummary(notesOnly = false): Promise<void> {
    if (summaryLoading.value || !ownsSession()) return
    memoryFailure.value = null
    if (notesOnly) {
      summaryFailure.value = { reason: null, fallback: () => options.t('aiHelper.summaryBlockedHint') }
      return loadMemory(options.getConversation())
    }
    // A fallback from the previous attempt must not look like a concurrent Forget or Undo.
    latestRead++
    const mine = options.getConversation()
    const previousNotes = remembered.value
    summaryLoading.value = true
    summaryFailure.value = null
    summary.value = null
    try {
      const result = await aiHelperApi.xiaomeiSummary({
        ...options.getContext(),
        languagePreference: appLocale.value,
      })
      if (!currentConversation(mine)) return
      if (result.status === 'SUCCESS') summary.value = result
      else {
        const { message } = result
        summaryFailure.value = {
          reason: null,
          fallback: () => serverMessageOr(message, options.t('aiHelper.summaryError')),
        }
      }
      if (result.memory && remembered.value === previousNotes) remembered.value = result.memory
      else void loadMemory(mine)
    } catch (reason) {
      if (!currentConversation(mine)) return
      summaryFailure.value = { reason, fallback: () => options.t('aiHelper.summaryError') }
      void loadMemory(mine)
    } finally {
      if (mine === options.getConversation()) summaryLoading.value = false
      if (ownsSession()) options.onUsed()
    }
  }

  async function changedNotes(id: number, action: 'forget' | 'restore'): Promise<XiaomeiMemoryNote[]> {
    try {
      return await (action === 'forget' ? aiHelperApi.forgetXiaomeiNote(id) : aiHelperApi.restoreXiaomeiNote(id))
    } catch (reason) {
      if (!ownsSession() || !isWriteOutcomeUnknown(reason)) throw reason
      const notes = await aiHelperApi.xiaomeiMemory().catch(() => null)
      if (!notes || notes.some((note) => note.id === id) !== (action === 'restore')) throw reason
      return notes
    }
  }

  function changeMemory(id: number, action: 'forget' | 'restore'): Promise<boolean> {
    const applied = memoryChanges.then(async () => {
      if (!ownsSession()) return false
      const previous = remembered.value
      const notes = await changedNotes(id, action)
      if (!ownsSession()) return false
      const current = remembered.value
      if (current === previous || current === null) {
        remembered.value = notes
      } else {
        // A summary or notes read finished during the write. Keep its other facts until the latest snapshot arrives.
        const others = current.filter((note) => note.id !== id)
        const restored = notes.find((note) => note.id === id)
        remembered.value = restored ? [...others, restored] : others
        if (options.hasNotesView()) void loadMemory(options.getConversation())
      }
      return true
    })
    memoryChanges = applied.catch(() => undefined)
    return applied
  }

  async function forgetNote(note: XiaomeiMemoryNote): Promise<void> {
    const mine = options.getConversation()
    const undo = { label: options.t('common.undo'), run: () => void restoreNote(note, mine) }
    memoryFailure.value = null
    forgetting.add(note.id)
    try {
      const forgotten = await changeMemory(note.id, 'forget')
      if (!forgotten || !currentConversation(mine)) return
      options.onToast(options.t('aiHelper.memoryForgotten'), undo)
    } catch (reason) {
      if (!currentConversation(mine)) return
      if (isWriteOutcomeUnknown(reason))
        options.onToast({ text: options.t('aiHelper.memoryForgetUnconfirmed'), tone: 'info' }, undo)
      else memoryFailure.value = { reason, fallback: () => options.t('aiHelper.memoryForgetError') }
    } finally {
      forgetting.delete(note.id)
    }
  }

  async function restoreNote(note: XiaomeiMemoryNote, originConversation: number): Promise<void> {
    if (originConversation === options.getConversation()) memoryFailure.value = null
    try {
      await changeMemory(note.id, 'restore')
    } catch (reason) {
      if (!ownsSession()) return
      if (isWriteOutcomeUnknown(reason)) {
        options.onToast(
          { text: options.t('aiHelper.memoryRestoreUnconfirmed'), tone: 'info' },
          {
            label: options.t('common.retry'),
            run: () => void restoreNote(note, originConversation),
          },
        )
        return
      }
      const fallback = () => options.t('aiHelper.memoryRestoreError')
      if (currentConversation(originConversation) && options.showsNotes()) {
        memoryFailure.value = { reason, fallback }
      } else options.onToast({ text: resolveApiError(reason, fallback()), tone: 'error' })
    }
  }

  return {
    summary,
    summaryLoading,
    summaryError,
    summaryReported,
    memory,
    memoryError,
    reset,
    loadSummary,
    openNotes,
    forgetNote,
  }
}
