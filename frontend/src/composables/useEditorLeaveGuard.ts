import { computed, inject, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { routerKey, type RouteLocationNormalized, type RouteLocationRaw } from 'vue-router'

import { i18n } from '@/plugins/i18n'

type LeaveTarget = RouteLocationRaw | (() => void)

/**
 * Keep edits across an editor's tabs and confirm before leaving the edited record.
 * When a save is in progress, leave after its acknowledgement so a failed save keeps its form and error.
 */
export function useEditorLeaveGuard(
  isEditorRoute: (route: RouteLocationNormalized) => boolean,
  dirty: Readonly<Ref<boolean>>,
  saving?: Readonly<Ref<boolean>>,
  /** What the page asks when the user leaves it themselves. */
  title = () => i18n.global.t('common.leaveTitle'),
) {
  // Drawers may also close locally, without a route change.
  const router = inject(routerKey, null)
  const prompt = ref<{ target: LeaveTarget; status: 'ready' | 'pending' | 'failed'; outage: boolean } | null>(null)
  let confirmedPath: string | null = null
  let leaveVersion = 0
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

  function askToLeave(target: LeaveTarget, outage = false) {
    leaveVersion++
    prompt.value = { target, status: 'ready', outage }
  }

  const removeGuard = router?.beforeEach(async (to, from) => {
    // Even switching tabs within the editor supersedes a departure still waiting for a save.
    const version = ++leaveVersion
    if (to.fullPath === confirmedPath || !isEditorRoute(from) || isEditorRoute(to)) return
    // Access revocation must take effect immediately. A service outage still allows the editor to keep a draft.
    if (to.name === 'unauthorized') return
    // Visitors can choose to sign in while drafting a message on a public page.
    if (to.name === 'auth' && (from.meta.roles?.length || to.query.reason === 'expired')) return
    if (saving?.value) return false
    // Independent forms can save concurrently or start another save while the first one is pending.
    while (pendingSaves.size && [...pendingSaves.values()].every((matches) => matches())) {
      const saved = await Promise.all(pendingSaves.keys())
      if (version !== leaveVersion || saved.includes(false)) return false
    }
    if (!pendingSaves.size && !dirty.value) return
    askToLeave(to.fullPath, to.name === 'maintenance')
    return false
  })

  function warnOnUnload(event: BeforeUnloadEvent): void {
    // Asked and answered: the page opens as a fresh document.
    if (confirmedPath !== null) return
    if (dirty.value || saving?.value || pendingSaves.size) event.preventDefault()
  }

  onMounted(() => window.addEventListener('beforeunload', warnOnUnload))
  onBeforeUnmount(() => {
    removeGuard?.()
    window.removeEventListener('beforeunload', warnOnUnload)
  })

  async function leaveTo(target: RouteLocationRaw) {
    if (!router) return true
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
    if (typeof current.target === 'function') {
      prompt.value = null
      current.target()
      return
    }
    current.status = 'pending'
    const failed = await leaveTo(current.target).catch(() => true)
    if (prompt.value !== current) return
    if (failed) current.status = 'failed'
    else prompt.value = null
  }

  const leaveDialog = computed(() => ({
    open: prompt.value !== null,
    // The user did not ask to leave when the service went away, so the question says why it is asked.
    title: prompt.value?.outage ? i18n.global.t('common.leaveOutageTitle') : title(),
    confirmLabel: i18n.global.t('common.leaveConfirm'),
    cancelLabel: i18n.global.t('common.keepEditing'),
    busy: prompt.value?.status === 'pending',
    error: prompt.value?.status === 'failed' ? i18n.global.t('common.openPageError') : null,
    onCancel: () => {
      prompt.value = null
    },
    onConfirm: leaveWithoutSaving,
  }))

  /** The question is asked because the service went away, not because the user left. */
  const outage = computed(() => prompt.value?.outage === true)

  return { leaveDialog, outage, leaveTo, trackSave, askToLeave }
}
