import { computed, reactive } from 'vue'

import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'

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
  const dirty = computed(() => extraDirty() || [...drafts.values()].some((value) => value.trim()))
  const { leaveDialog } = useEditorLeaveGuard((route) => route.name === pageName, dirty)
  return { draft, leaveDialog, clearDraft: (id: number) => drafts.delete(id) }
}
