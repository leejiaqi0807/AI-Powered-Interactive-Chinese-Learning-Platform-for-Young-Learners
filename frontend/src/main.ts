import { createPinia } from 'pinia'
import { createApp } from 'vue'

import { AUTH_INVALIDATED_EVENT, SERVICE_UNAVAILABLE_EVENT } from './api/http'
import { systemApi } from './api/services'
import App from './App.vue'
import { openSessionDestination } from './composables/usePageNavigation'
import { i18n } from './plugins/i18n'
import { router } from './router'
import { createMaintenanceCheck, sessionExpiredRedirect } from './router/redirects'
import { useAuthStore } from './stores/auth'
import { storageKeys } from './utils/storage'
import localTypefaces from './styles/local-typefaces.css?url'

import './styles/main.css'
import './styles/workspace-theme.css'
import './styles/learning-theme.css'
import './styles/workspace-palette.css'

const pinia = createPinia()

function handleAuthInvalidated(): void {
  const auth = useAuthStore(pinia)
  // Read before the session is cleared: a signed-in page sends its user to sign in again, a public page stays open.
  const redirect = sessionExpiredRedirect(router.currentRoute.value)

  auth.clearSession()

  if (redirect) {
    void openSessionDestination(router, redirect, true).catch(() => undefined)
  }
}

window.addEventListener(AUTH_INVALIDATED_EVENT, handleAuthInvalidated)

// A sign-in or sign-out in another tab: a tab still showing the previous account ends its session (stores/auth.ts).
window.addEventListener('storage', (event) => {
  if (event.key === storageKeys.sessionOwner) useAuthStore(pinia).followOtherTabSession(event.newValue)
})

const checkMaintenance = createMaintenanceCheck(router, () => systemApi.health())
window.addEventListener(SERVICE_UNAVAILABLE_EVENT, () => {
  // The route guard and retry button handle restoration errors and preserve the requested page.
  if (!useAuthStore(pinia).isRestoringSession()) void checkMaintenance()
})

createApp(App).use(pinia).use(i18n).use(router).mount('#app')

// Start with the system fonts so the app remains usable while the optional typefaces load.
const fonts = document.createElement('link')
fonts.rel = 'stylesheet'
fonts.href = localTypefaces
document.head.append(fonts)
