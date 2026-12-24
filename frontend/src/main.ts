import { createPinia } from 'pinia'
import { createApp } from 'vue'

import { AUTH_INVALIDATED_EVENT, SERVICE_UNAVAILABLE_EVENT } from './api/http'
import { systemApi } from './api/services'
import App from './App.vue'
import { clearClassNotice, reconcileClassNoticeNavigation } from './composables/useClassNotice'
import { openSessionDestination, reopenFailedPages } from './composables/usePageNavigation'
import { receiveProgressChange } from './composables/useProgressRefresh'
import { i18n } from './plugins/i18n'
import { router } from './router'
import { resolveNavigation } from './router/guard'
import { applyDocumentTitle } from './router/pageTitle'
import { createMaintenanceCheck, sessionExpiredRedirect } from './router/redirects'
import { useAuthStore } from './stores/auth'
import { sessionOwner, storageKeys } from './utils/storage'
import './styles/main.css'

const pinia = createPinia()
const auth = useAuthStore(pinia)

router.beforeEach((to) => resolveNavigation(to, auth))
reopenFailedPages(router)

// Defense in depth: if another tab signs out or a background 401 invalidates the session while a protected
// route's lazy chunk is still downloading, catch it right before commit instead of mounting DashboardLayout unauthenticated.
router.beforeResolve((to) => (auth.isAuthenticated ? true : (sessionExpiredRedirect(to) ?? true)))

// FRLANG02: the tab title follows the committed route and the interface language (App.vue re-applies it on change).
router.afterEach((to, _from, failure) => {
  reconcileClassNoticeNavigation(to.name, Boolean(failure))
  if (!failure) applyDocumentTitle(to)
})
router.onError(clearClassNotice)

window.addEventListener(AUTH_INVALIDATED_EVENT, () => {
  // Read before the session is cleared: a signed-in page sends its user to sign in again, a public page stays open.
  const redirect = sessionExpiredRedirect(router.currentRoute.value)

  auth.clearSession()

  if (redirect) {
    void openSessionDestination(router, redirect, true).catch(() => undefined)
  }
})

// A sign-in or sign-out in another tab: a tab still showing the previous account ends its session, and one without an
// account can take the new session over (stores/auth.ts).
window.addEventListener('storage', (event) => {
  if (event.key === storageKeys.sessionOwner) auth.followOtherTabSession(event.newValue)
  if (event.key === storageKeys.progressMarker && event.newValue && auth.currentUser) {
    const owner = sessionOwner()
    if (owner === undefined || owner === auth.currentUser.id) receiveProgressChange(event.newValue)
  }
})

const checkMaintenance = createMaintenanceCheck(router, () => systemApi.health())
window.addEventListener(SERVICE_UNAVAILABLE_EVENT, () => {
  // The route guard and retry button handle restoration errors and preserve the requested page.
  if (!auth.isRestoringSession()) void checkMaintenance()
})

createApp(App).use(pinia).use(i18n).use(router).mount('#app')

// Start with the system fonts so the app remains usable while the optional typefaces load.
const fonts = document.createElement('link')
fonts.rel = 'stylesheet'
fonts.href =
  'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600;700&family=Noto+Serif+SC:wght@700&family=Onest:wght@400;500;600;700&display=swap'
document.head.append(fonts)
