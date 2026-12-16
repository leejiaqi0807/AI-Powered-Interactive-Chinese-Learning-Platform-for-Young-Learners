<template>
  <p v-if="auth.unconfirmedLanguage" class="callout is-warning" role="alert">
    {{ t('chrome.languageSaveUnconfirmed') }}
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
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterView, START_LOCATION, useRoute, useRouter } from 'vue-router'

import StatePanel from '@/components/common/StatePanel.vue'
import { applyDocumentTitle } from '@/router/pageTitle'
import { useAuthStore } from '@/stores/auth'

const { t, locale } = useI18n({ useScope: 'global' })
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

// Drop private views and their cached drafts even if the next route is still loading or fails to open.
const workspaceClosed = computed(() => {
  const roles = route.meta.roles
  return roles?.length && !roles.some((role) => auth.roles.includes(role))
})

// A failed initial lazy import leaves no layout to display an error. A later navigation can still use the current page.
const initialRouteFailed = ref(false)
onBeforeUnmount(
  router.onError(() => {
    if (router.currentRoute.value === START_LOCATION) initialRouteFailed.value = true
  }),
)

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
    if (!failure) initialRouteFailed.value = false
    if (failure || from === START_LOCATION || to.path === from.path || to.hash) return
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
.route-fallback {
  display: grid;
  min-height: 100dvh;
  place-items: center;
}
</style>
