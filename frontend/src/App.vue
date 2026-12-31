<template>
  <p v-if="auth.unconfirmedLanguage" class="callout is-warning language-notice" role="alert">
    <IconGlyph name="alert" :size="18" />
    <span>{{ t('chrome.languageSaveUnconfirmed') }}</span>
  </p>
  <main v-if="initialRouteFailed || workspaceClosed" id="main-content" class="route-fallback">
    <h1 class="sr-only">MandarinSpark</h1>
    <a v-if="workspaceClosed" class="btn btn-primary" :href="router.resolve({ name: 'auth' }).href">
      {{ t('common.signIn') }}
    </a>
    <StatePanel
      v-else
      heading-tag="h2"
      tone="error"
      spacious
      :title="t('common.errorTitle')"
      :message="t('common.openPageError')"
      @retry="reloadPage"
    />
  </main>
  <RouterView v-else :key="route.meta.roles?.length ? auth.currentUser?.id : undefined" />
  <ConfirmDialog
    v-if="privacyPrompt"
    :title="privacyText[privacyPrompt.purpose]"
    :message="privacyText.detail[privacyPrompt.purpose] + ' ' + privacyText.hint"
    :confirm-label="privacyText.allow"
    :cancel-label="privacyText.deny"
    @confirm="finishChoice(true)"
    @cancel="finishChoice(false)"
  />
  <AdminStepUp v-if="verification" :key="auth.currentUser?.id" />
  <AppToast :message="toast" :action="toastAction" />
</template>

<script setup lang="ts">
import { verification } from '@/api/adminSecurity'
import AdminStepUp from '@/components/account/AdminStepUp.vue'
import { prompt as privacyPrompt, privacyText, finishChoice, notice as privacyNotice } from '@/api/privacy'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import { computed, nextTick, onBeforeUnmount, onErrorCaptured, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterView, START_LOCATION, useRoute, useRouter } from 'vue-router'

import AppToast from '@/components/common/AppToast.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import { onOtherTabSignIn } from '@/composables/useOtherTabSignIn'
import { sameOriginPageUrl } from '@/composables/usePageNavigation'
import { useToast } from '@/composables/useToast'
import { applyDocumentTitle } from '@/router/pageTitle'
import { useAuthStore } from '@/stores/auth'
import { recordFault } from '@/utils/diagnostics'
import { mayOpenPage } from '@/utils/role'

onErrorCaptured(() => recordFault('component'))

const { t, locale } = useI18n()
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

// Drop private views and their cached drafts even if the next route is still loading or fails to open.
const workspaceClosed = computed(() => !mayOpenPage(route.meta.roles, auth.roles))

/** The sign-in page decides for itself (AuthPage), and "No access" leads through it to the page that was refused. */
const LEADS_TO_SIGN_IN: ReadonlySet<unknown> = new Set(['auth', 'unauthorized'])

// Another tab signed in: a page for visitors shows that account from then on, without a reload. A protected page has
// just ended the session of its own account, and the sign-in page it leads to says so.
onOtherTabSignIn(() => {
  if (route.meta.roles?.length || LEADS_TO_SIGN_IN.has(route.name)) return
  void auth.bootstrap().catch(() => undefined)
})

// A failed initial lazy import leaves no layout to display an error. A later navigation can still use the current page.
const initialRouteFailed = ref(false)
onBeforeUnmount(
  router.onError((_error, to) => {
    recordFault('navigation')
    if (router.currentRoute.value === START_LOCATION) {
      initialRouteFailed.value = true
      return
    }
    // A link only navigates, so nobody else says that its page could not be loaded (buttons use openPage).
    const href = sameOriginPageUrl(router.resolve(to.redirectedFrom?.fullPath ?? to.fullPath).href)?.href
    if (!href || href !== clickedLink) return
    clickedLink = undefined
    showToast(
      { text: t('common.openPageError'), tone: 'error' },
      // A fresh document fetches the page again, also after a new version replaced its files.
      { label: t('common.retry'), run: () => window.location.assign(href) },
    )
  }),
)

const { toast, toastAction, showToast, hideToast } = useToast()
watch(privacyNotice, (msg) => {
  if (msg) showToast(msg)
})
watch([() => route.fullPath, () => auth.currentUser?.id], () => finishChoice(null))
let clickedLink: string | undefined
// A disabled button gets a press but no click. Track identity without keeping detached forms and files alive.
let pressed: WeakRef<Element> | null = null
let pressedBefore: WeakRef<Element> | null = null
function controlOf(target: EventTarget | null): Element | null {
  const control =
    target instanceof Element ? target.closest('a[href], button, input, label, select, summary, [role="button"]') : null
  // A label and the box it belongs to are one control.
  return control instanceof HTMLLabelElement ? (control.control ?? control) : control
}
function rememberPress(event: Event): void {
  pressedBefore = pressed
  const control = controlOf(event.target)
  pressed = control && new WeakRef(control)
}
/**
 * The second half of a double click must not press what the first half has put in the button's place: the next step's
 * button, a result nobody has read yet, or a row behind the drawer that just closed. Presses that follow in quick
 * succession count again.
 */
function rememberClick(event: MouseEvent): void {
  const control = controlOf(event.target)
  // Behind a row that was removed, the next one moves up to the same button.
  const previous = pressedBefore && pressedBefore.deref()
  const replaced = control !== previous || control?.hasAttribute('data-row-remove')
  if (event.detail === 2 && replaced) {
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
  clickedLink = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]')?.href : undefined
}
/** An Enter key held down repeats, and would press what has the focus by then: Continue below a result nobody has read. */
function ignoreHeldEnter(event: KeyboardEvent): void {
  if (event.repeat && event.key === 'Enter' && controlOf(event.target)) event.preventDefault()
}
window.addEventListener('pointerdown', rememberPress, true)
window.addEventListener('click', rememberClick, true)
window.addEventListener('keydown', ignoreHeldEnter, true)
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', rememberPress, true)
  window.removeEventListener('click', rememberClick, true)
  window.removeEventListener('keydown', ignoreHeldEnter, true)
})

function reloadPage(): void {
  // Reload the same document (including the intended destination) to retry cached failed imports.
  window.location.reload()
}

// FRLANG02: switching the interface language re-localises the browser tab title.
watch(locale, () => applyDocumentTitle(route))

// On a new page the next Tab starts in its content. A selected section tab keeps its place for further navigation.
// Initial load stays on the document start so the skip-to-main link remains the first Tab stop.
onBeforeUnmount(
  router.afterEach(async (to, from, failure) => {
    if (failure) return
    initialRouteFailed.value = false
    clickedLink = undefined
    if (from === START_LOCATION || to.path === from.path) return
    // A retry for the previous page could take the visitor away from their new work.
    hideToast()
    if (to.hash) return
    const tab = document.activeElement?.closest<HTMLAnchorElement>('.route-tabs a[href]')
    const followsTab = tab?.pathname === to.path
    await nextTick()
    if (route.path !== to.path || route.hash || document.activeElement?.closest('[aria-modal="true"]')) return
    const main = document.getElementById('main-content')
    const target = followsTab ? main?.querySelector<HTMLElement>('.route-tab[aria-current="page"]') : null
    ;(target ?? main)?.focus({ preventScroll: true })
  }),
)
</script>

<style scoped>
/* A band across the window, above the page. */
.language-notice {
  border-radius: 0;
}

.route-fallback {
  display: grid;
  min-height: 100dvh;
  place-items: center;
}
</style>
