<template>
  <AuthShell @input="noteTyping">
    <template #heading>
      <h1 class="auth-title">
        {{ activeTab === 'register' ? t('shell.createAccount') : t('auth.signInTitle') }}
      </h1>
    </template>

    <div class="auth-tabs" role="tablist" :aria-label="t('auth.views')" @keydown="onTabKeydown">
      <button
        v-for="tab in TABS"
        :id="`auth-tab-${tab.id}`"
        :key="tab.id"
        class="route-tab"
        :class="{ 'is-active': activeTab === tab.id }"
        type="button"
        role="tab"
        :aria-controls="`auth-panel-${tab.id}`"
        :aria-selected="activeTab === tab.id"
        :tabindex="activeTab === tab.id ? 0 : -1"
        @click="showTab(tab.id)"
      >
        <IconGlyph :name="tab.icon" :size="16" />
        <span class="route-tab-label" :data-label="t(tab.label)">{{ t(tab.label) }}</span>
      </button>
    </div>

    <!-- Each form is kept while the other tab is open: what was typed, and a sign-in pause, survive a look at it. -->
    <div id="auth-panel-signin" role="tabpanel" aria-labelledby="auth-tab-signin" :hidden="activeTab !== 'signin'">
      <KeepAlive>
        <AuthSignInForm v-if="activeTab === 'signin'" :initial-email="recoveryEmail" :registration="registration" />
      </KeepAlive>
    </div>

    <div
      id="auth-panel-register"
      role="tabpanel"
      aria-labelledby="auth-tab-register"
      :hidden="activeTab !== 'register'"
    >
      <KeepAlive>
        <AuthRegisterForm v-if="activeTab === 'register'" @fallback-sign-in="onFallbackSignIn" />
      </KeepAlive>
    </div>
  </AuthShell>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import IconGlyph from '@/components/common/IconGlyph.vue'
import AuthRegisterForm from '@/components/public/AuthRegisterForm.vue'
import AuthShell from '@/components/public/AuthShell.vue'
import AuthSignInForm from '@/components/public/AuthSignInForm.vue'
import { takeRecoveryEmail } from '@/components/public/recoveryEmail'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { onOtherTabSignIn } from '@/composables/useOtherTabSignIn'
import { openSessionDestination, useQuerySync } from '@/composables/usePageNavigation'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { authMessages } from '@/plugins/authMessages'
import { useAuthStore } from '@/stores/auth'
import { signedInDestination } from '@/utils/appRoute'
import { restoreFocusIfDropped } from '@/utils/focus'
import { isPlainKey } from '@/utils/questionShortcut'
import { withoutQueryKeys } from '@/utils/routeQuery'

const TABS = [
  { id: 'signin', icon: 'profile', label: 'common.signIn' },
  { id: 'register', icon: 'userPlus', label: 'shell.createAccount' },
] as const
type AuthTab = (typeof TABS)[number]['id']

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const isUnmounted = useIsUnmounted()
const syncQuery = useQuerySync()
const { t } = useLocalMessages({ auth: authMessages })

const activeTab = ref<AuthTab>('signin')
// Consume the handoff for this visit, even if the registration tab opens first.
const recoveryEmail = takeRecoveryEmail()
/** The address submitted at registration and whether the server confirmed creating it. */
const registration = ref<{ email: string; created: boolean } | null>(null)

watch(
  () => route.query.tab,
  (tab) => {
    activeTab.value = tab === 'register' ? 'register' : 'signin'
    if (tab === 'register') registration.value = null
  },
  { immediate: true },
)

function showTab(tab: AuthTab): void {
  if (tab === activeTab.value) return
  activeTab.value = tab
  registration.value = null
  // Changing the URL would join a pending sign-in and redirect away from the user's draft.
  if (auth.isAuthenticated || auth.isRestoringSession()) return
  // The address keeps the open tab (a reload or a shared link opens it again) and drops a one-time notice.
  const query = withoutQueryKeys(route.query, 'reset', 'email', 'invite', 'reason', 'tab')
  if (tab === 'register') query.tab = 'register'
  syncQuery({ path: route.path, query })
}

function onFallbackSignIn(email: string, created: boolean): void {
  showTab('signin')
  registration.value = { email, created }
  void restoreFocusIfDropped(() => document.getElementById('login-password'))
}

/** The visitor entered something, which only this page holds. What a password manager fills in is there again next time. */
const typed = ref(false)
function noteTyping(event: Event): void {
  if (event instanceof InputEvent && event.inputType !== 'insertReplacementText') typed.value = true
}

/**
 * Another tab signed in, so this page leads on as after a sign-in here. It stays where that would lose something typed,
 * and where it offers the address of a session that ended here while the other tab signed in someone else. The next page
 * opened in this tab then belongs to the new session (router/guard.ts).
 */
onOtherTabSignIn(async () => {
  const offered = route.query.reason === 'expired' ? auth.endedAccountId : null
  if (typed.value || auth.loading || (offered && offered !== auth.signedInElsewhere)) return
  await auth.bootstrap().catch(() => undefined)
  // Restoring the shared session may take longer than starting a new form here.
  if (isUnmounted() || typed.value || auth.loading || !auth.isAuthenticated) return
  if (offered && offered !== auth.currentUser?.id) return
  const destination = signedInDestination(route.query.redirect, auth.roles)
  await openSessionDestination(router, destination, true).catch(() => undefined)
})

/** Arrow keys, Home and End move between the two tabs (only the selected tab is in the Tab order). */
function onTabKeydown(event: KeyboardEvent): void {
  if (!isPlainKey(event)) return
  const other: AuthTab = activeTab.value === 'signin' ? 'register' : 'signin'
  const target: Partial<Record<string, AuthTab>> = {
    ArrowLeft: other,
    ArrowRight: other,
    Home: 'signin',
    End: 'register',
  }
  const tab = target[event.key]
  if (!tab) return
  event.preventDefault()
  showTab(tab)
  void nextTick(() => document.getElementById(`auth-tab-${tab}`)?.focus())
}
</script>
