import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useRouter, type RouteLocationNormalized, type RouteLocationRaw } from 'vue-router'

import { i18n } from '@/plugins/i18n'

/**
 * Keep edits across an editor's tabs and confirm before leaving the edited record.
 * When a save is in progress, leave after its acknowledgement so a failed save keeps its form and error.
 */
export function useEditorLeaveGuard(
  isEditorRoute: (route: RouteLocationNormalized) => boolean,
  dirty: Readonly<Ref<boolean>>,
) {
  const router = useRouter()
  const prompt = ref<{ path: string; status: 'ready' | 'pending' | 'failed' } | null>(null)
  let confirmedPath: string | null = null
  const pendingSaves = new Map<Promise<boolean>, () => boolean>()

  watch(dirty, (isDirty) => {
    if (!isDirty) prompt.value = null
  })

  async function trackSave(result: Promise<boolean>, matchesDraft: () => boolean = () => true): Promise<void> {
    pendingSaves.set(result, matchesDraft)
    try {
      await result
    } finally {
      pendingSaves.delete(result)
    }
  }

  const removeGuard = router.beforeEach(async (to, from) => {
    if (to.fullPath === confirmedPath || !isEditorRoute(from) || isEditorRoute(to)) return
    // Access revocation must take effect immediately. A service outage still allows the editor to keep a draft.
    if (to.name === 'auth' || to.name === 'unauthorized') return
    // Independent forms can save concurrently or start another save while the first one is pending.
    while (pendingSaves.size && [...pendingSaves.values()].every((matches) => matches())) {
      const saved = await Promise.all(pendingSaves.keys())
      if (saved.includes(false)) return false
    }
    if (!pendingSaves.size && !dirty.value) return
    prompt.value = { path: to.fullPath, status: 'ready' }
    return false
  })

  function warnOnUnload(event: BeforeUnloadEvent): void {
    if (dirty.value || pendingSaves.size) event.preventDefault()
  }

  onMounted(() => window.addEventListener('beforeunload', warnOnUnload))
  onBeforeUnmount(() => {
    removeGuard()
    window.removeEventListener('beforeunload', warnOnUnload)
  })

  async function leaveTo(target: RouteLocationRaw) {
    const path = router.resolve(target).fullPath
    confirmedPath = path
    try {
      return await router.push(target)
    } finally {
      if (confirmedPath === path) confirmedPath = null
    }
  }

  async function leaveWithoutSaving(): Promise<void> {
    const current = prompt.value
    if (!current || current.status === 'pending') return
    current.status = 'pending'
    const failed = await leaveTo(current.path).catch(() => true)
    if (prompt.value !== current) return
    if (failed) current.status = 'failed'
    else prompt.value = null
  }

  const leaveDialog = computed(() => ({
    open: prompt.value !== null,
    title: i18n.global.t('common.leaveTitle'),
    confirmLabel: i18n.global.t('common.leaveConfirm'),
    cancelLabel: i18n.global.t('common.keepEditing'),
    busy: prompt.value?.status === 'pending',
    error: prompt.value?.status === 'failed' ? i18n.global.t('common.openPageError') : null,
    onCancel: () => {
      prompt.value = null
    },
    onConfirm: leaveWithoutSaving,
  }))

  return { leaveDialog, leaveTo, trackSave }
}
