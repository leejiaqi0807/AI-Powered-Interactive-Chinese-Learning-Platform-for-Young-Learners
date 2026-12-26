import { computed, reactive } from 'vue'

import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { formText } from '@/utils/formText'

/** Keep separate replies in this mounted page only. A late receipt clears only its own record. */
export function useRecordDrafts(
  pageName: string,
  currentId: () => number | null,
  extraDirty: () => boolean = () => false,
) {
  const drafts = reactive(new Map<number, string>())
  const draft = computed({
    get: () => {
      const id = currentId()
      return id === null ? '' : (drafts.get(id) ?? '')
    },
    set: (value: string) => {
      const id = currentId()
      if (id === null) return
      if (value) drafts.set(id, value)
      else drafts.delete(id)
    },
  })
  const cleanDraft = computed(() => formText(draft.value))
  const dirty = computed(() => extraDirty() || [...drafts.values()].some(formText))
  const { leaveDialog, trackSave } = useEditorLeaveGuard((route) => route.name === pageName, dirty)
  /** Leaving waits for a message on its way: one that fails (false) keeps its text here, with the reason. */
  function trackSend(id: number, result: Promise<boolean>): Promise<void> {
    const sent = drafts.get(id)
    return trackSave(result, () => (drafts.get(id) ?? sent) === sent)
  }
  return { draft, cleanDraft, leaveDialog, trackSend, clearDraft: (id: number) => drafts.delete(id) }
}
