import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useRouter, type RouteLocationNormalized, type RouteLocationRaw } from 'vue-router'

/**
 * Keep edits across an editor's tabs and confirm before leaving the edited record.
 * When a save is in progress, leave after its acknowledgement so a failed save keeps its form and error.
 */
export function useEditorLeaveGuard(
  isEditorRoute: (route: RouteLocationNormalized) => boolean,
  dirty: Readonly<Ref<boolean>>,
) {
  const router = useRouter()
  const leaveTarget = ref<string | null>(null)
  let confirmedPath: string | null = null
  let pendingSave: { result: Promise<boolean>; matchesDraft: () => boolean } | null = null

  watch(dirty, (isDirty) => {
    if (!isDirty) leaveTarget.value = null
  })

  async function trackSave(result: Promise<boolean>, matchesDraft: () => boolean): Promise<void> {
    pendingSave = { result, matchesDraft }
    try {
      await result
    } finally {
      if (pendingSave?.result === result) pendingSave = null
    }
  }

  const removeGuard = router.beforeEach(async (to, from) => {
    if (to.fullPath === confirmedPath || !isEditorRoute(from) || isEditorRoute(to)) return
    // The app's own redirects (session ended, access denied, service down) never wait for an answer.
    if (to.name === 'auth' || to.name === 'unauthorized' || to.name === 'maintenance') return
    const save = pendingSave
    if (save?.matchesDraft()) {
      if (!(await save.result)) return false
      if (!dirty.value) return
    } else if (!save && !dirty.value) {
      return
    }
    leaveTarget.value = to.fullPath
    return false
  })

  function warnOnUnload(event: BeforeUnloadEvent): void {
    if (dirty.value || pendingSave) event.preventDefault()
  }

  onMounted(() => window.addEventListener('beforeunload', warnOnUnload))
  onBeforeUnmount(() => {
    removeGuard()
    window.removeEventListener('beforeunload', warnOnUnload)
  })

  async function leaveTo(target: RouteLocationRaw): Promise<void> {
    const path = router.resolve(target).fullPath
    confirmedPath = path
    try {
      await router.push(target)
    } finally {
      if (confirmedPath === path) confirmedPath = null
    }
  }

  async function leaveWithoutSaving(): Promise<void> {
    const target = leaveTarget.value
    leaveTarget.value = null
    if (target) await leaveTo(target)
  }

  return { leaveTarget, leaveTo, leaveWithoutSaving, trackSave }
}
