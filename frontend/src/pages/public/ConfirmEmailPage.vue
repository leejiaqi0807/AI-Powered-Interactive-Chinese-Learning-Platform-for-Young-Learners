<template>
  <section ref="cardRef" class="panel confirm-email" aria-labelledby="confirm-email-title">
    <span
      class="state-icon confirm-email-icon"
      :class="state === 'retryable' ? 'is-failed' : `is-${state ?? 'checking'}`"
      aria-hidden="true"
    >
      <span v-if="!state || state === 'checking'" class="spinner" />
      <IconGlyph v-else :name="state === 'done' ? 'check' : 'alert'" :size="24" />
    </span>

    <template v-if="!state || state === 'checking'">
      <h1 id="confirm-email-title">{{ signup ? t('recovery.signupConfirmTitle') : t('recovery.confirmTitle') }}</h1>
      <p role="status">{{ signup ? t('recovery.signupConfirming') : t('recovery.confirming') }}</p>
    </template>

    <template v-else-if="state === 'done'">
      <h1 id="confirm-email-title">{{ t(signup ? 'recovery.signupConfirmedTitle' : 'recovery.confirmedTitle') }}</h1>
      <p role="status" data-testid="confirm-email-done">
        {{
          t(
            signup
              ? 'recovery.signupConfirmedCopy'
              : otherAccountSignedIn
                ? 'recovery.confirmedOtherAccountCopy'
                : 'recovery.confirmedCopy',
            { email: newEmail },
          )
        }}
      </p>
      <div v-if="homePath && otherAccountSignedIn" class="btn-group">
        <RouterLink class="btn btn-primary btn-lg" :to="homePath">
          {{ homeCtaLabel }}
          <IconGlyph name="chevronRight" :size="18" />
        </RouterLink>
        <button
          type="button"
          class="btn btn-secondary btn-lg"
          :disabled="signingOut"
          :aria-busy="signingOut"
          data-testid="confirm-email-switch-account"
          @click="signOutTo(EMAIL_CHANGED_AUTH_ROUTE)"
        >
          {{ t('common.signIn') }}
        </button>
      </div>
      <RouterLink v-else-if="homePath && signup" class="btn btn-primary btn-lg" :to="homePath">
        {{ homeCtaLabel }}
        <IconGlyph name="chevronRight" :size="18" />
      </RouterLink>
      <button
        v-else-if="!signup && auth.isAuthenticated && unconfirmedSession"
        type="button"
        class="btn btn-primary btn-lg"
        :disabled="signingOut"
        :aria-busy="signingOut"
        data-testid="confirm-email-sign-in"
        @click="signOutTo(EMAIL_CHANGED_AUTH_ROUTE)"
      >
        {{ t('common.signIn') }}
        <IconGlyph name="chevronRight" :size="18" />
      </button>
      <RouterLink v-else class="btn btn-primary btn-lg" :to="signup ? '/auth' : EMAIL_CHANGED_AUTH_ROUTE">
        {{ t('common.signIn') }}
        <IconGlyph v-if="!signup" name="chevronRight" :size="18" />
      </RouterLink>
    </template>

    <template v-else>
      <h1 id="confirm-email-title">{{ failureTitle }}</h1>
      <p role="alert" data-testid="confirm-email-error">{{ errorMessage }}</p>
      <p v-if="state === 'failed' && !outcomeUnknown">{{ failedHint }}</p>
      <template v-if="state === 'failed' || outcomeUnknown">
        <template v-if="signup && studentHomePath">
          <div
            v-if="newLink"
            class="callout"
            :class="{ 'is-success': newLink.deliveryAvailable }"
            role="status"
            data-testid="confirm-email-sent"
          >
            <IconGlyph name="mail" :size="18" />
            <span>{{
              t(newLink.deliveryAvailable ? 'studentHome.linkSent' : 'studentHome.emailUnavailable', {
                email: newLink.email,
              })
            }}</span>
          </div>
          <div v-else-if="sendError" class="callout is-danger" role="alert" data-testid="confirm-email-send-error">
            <IconGlyph name="alert" :size="18" />
            <span>{{ sendError }}</span>
          </div>
          <div class="btn-group">
            <RouterLink class="btn btn-primary btn-lg" :to="studentHomePath">{{ homeCtaLabel }}</RouterLink>
            <!-- Home offers this too, but a new learner gets there only after the plan setup. -->
            <button
              v-if="state === 'failed' && newLink?.deliveryAvailable !== false"
              ref="sendButton"
              class="btn btn-secondary btn-lg"
              type="button"
              :disabled="sending"
              :aria-busy="sending"
              data-testid="confirm-email-send"
              @click="sendNewLink"
            >
              {{ t('studentHome.sendLink') }}
            </button>
          </div>
        </template>
        <RouterLink
          v-else-if="!signup && accountPath && !outcomeUnknown"
          class="btn btn-primary btn-lg"
          :to="accountPath"
          >{{ t('recovery.openAccount') }}</RouterLink
        >
        <button
          v-else-if="auth.isAuthenticated"
          type="button"
          class="btn btn-primary btn-lg"
          :disabled="signingOut"
          :aria-busy="signingOut"
          data-testid="confirm-email-switch-account"
          @click="signOutTo('/auth')"
        >
          {{ t(outcomeUnknown ? 'recovery.signOutToSignIn' : 'common.signIn') }}
        </button>
        <RouterLink v-else class="btn btn-primary btn-lg" to="/auth">{{ t('common.signIn') }}</RouterLink>
      </template>
      <button
        v-if="state === 'retryable'"
        ref="retryButton"
        :class="outcomeUnknown ? 'btn btn-secondary' : 'btn btn-primary btn-lg'"
        type="button"
        :disabled="signingOut"
        data-testid="confirm-email-retry"
        @click="confirmLink"
      >
        {{ t('common.retry') }}
      </button>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { accountOpsApi } from '@/api/ops'
import { authApi } from '@/api/services'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { clearLinkTokens, finishSessionEndNavigation } from '@/composables/usePageNavigation'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { recoveryMessages } from '@/plugins/recoveryMessages'
import { studentHomeMessages } from '@/plugins/studentHomeMessages'
import { useAuthStore } from '@/stores/auth'
import type { EmailConfirmation } from '@/types/plan'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { defaultRouteForRole, workspacePathForRole } from '@/utils/role'
import { firstQueryText } from '@/utils/routeQuery'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

/**
 * Opens an e-mailed confirmation link: a changed address (Account; the server signs the account out everywhere) or,
 * with `kind=signup`, a new account's address (nothing else changes and learning goes on).
 */

/** The sign-in page after a changed address, with its "e-mail changed" notice. */
const EMAIL_CHANGED_AUTH_ROUTE: RouteLocationRaw = { name: 'auth', query: { email: 'changed' } }

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const { t } = useLocalMessages({ recovery: recoveryMessages, studentHome: studentHomeMessages })

const token = firstQueryText(route.query.token)
const signup = firstQueryText(route.query.kind) === 'signup'

void clearLinkTokens(router, 'confirm-email', route.query)

const state = ref<'checking' | 'done' | 'failed' | 'retryable'>()
const newEmail = ref('')
const unconfirmedSession = ref(false)
const signingOut = ref(false)
const outcomeUnknown = ref(false)
const failure = shallowRef<unknown>()
const cardRef = ref<HTMLElement | null>(null)
const retryButton = ref<HTMLButtonElement | null>(null)

const sending = ref(false)
/** The answer to the learner's request for a new sign-up link. */
const newLink = ref<EmailConfirmation | null>(null)
const { failure: sendFailure, error: sendError } = useRequestFailure((reason) =>
  isWriteOutcomeUnknown(reason)
    ? t('common.emailLinkUnconfirmed')
    : resolveApiError(reason, t('studentHome.sendError')),
)
const sendButton = ref<HTMLButtonElement | null>(null)

watch([() => auth.isAuthenticated, () => auth.activeRole], () => {
  unconfirmedSession.value = false
  newLink.value = null
  sendFailure.value = null
})
const failureTitle = computed(() => {
  if (outcomeUnknown.value) return t(signup ? 'recovery.signupConfirmTitle' : 'recovery.confirmTitle')
  if (state.value === 'retryable') return t('recovery.checkFailedTitle')
  if (signup) return t('recovery.signupConfirmTitle')
  // Opened again after its token was used (a reload, or Back): nothing is known to be wrong.
  return t(token ? 'recovery.confirmFailedTitle' : 'recovery.confirmTitle')
})
const errorMessage = computed(() => {
  if (!token) return t(signup ? 'recovery.missingSignupConfirmLink' : 'recovery.missingConfirmLink')
  if (outcomeUnknown.value) return t(signup ? 'recovery.signupConfirmationUncertain' : 'recovery.emailChangeUncertain')
  return resolveApiError(failure.value, t('recovery.confirmFailedFallback'))
})

const accountPath = computed(() => (auth.activeRole ? workspacePathForRole(auth.activeRole, 'account') : null))
const homePath = computed(() => (auth.activeRole ? defaultRouteForRole(auth.activeRole) : null))
/** Not the changed account itself: it can have signed in again in another tab, with its new address. */
const otherAccountSignedIn = computed(
  () => !signup && auth.isAuthenticated && !unconfirmedSession.value && auth.currentUser?.email !== newEmail.value,
)
const studentHomePath = computed(() => (auth.activeRole === 'STUDENT' ? homePath.value : null))
const homeCtaLabel = computed(() => (auth.activeRole === 'ADMIN' ? t('nav.dashboard') : t('recovery.continueLearning')))
const failedHint = computed(() => {
  if (!signup) return t('recovery.confirmFailedHint')
  return studentHomePath.value ? t('recovery.signupFailedHintSignedIn') : t('recovery.signupFailedHint')
})

const { isUnmounted, guardRequest } = useStaleGuard()

async function checkChangedSession(version: number): Promise<void> {
  // A link may belong to another account. Only a definite refusal invalidates the current session.
  if (!auth.isAuthenticated || version !== getAuthSessionVersion()) return
  const live = await auth.hasLiveSession().catch(() => undefined)
  if (version !== getAuthSessionVersion()) return
  if (live === false) {
    auth.clearSessionInAllTabs()
    if (isUnmounted()) await finishSessionEndNavigation(router, EMAIL_CHANGED_AUTH_ROUTE, false)
  } else {
    unconfirmedSession.value = live === undefined
  }
}

async function confirmLink(): Promise<void> {
  if (!token) {
    state.value = 'failed'
    return
  }
  if (state.value === 'checking' || signingOut.value) return
  const version = getAuthSessionVersion()
  const hadRetryFocus = Boolean(retryButton.value && document.activeElement === retryButton.value)
  state.value = 'checking'
  try {
    const confirmed = await (signup ? authApi.confirmSignupEmail(token) : authApi.confirmEmail(token))
    if (!signup) await checkChangedSession(version)
    if (isUnmounted()) return
    newEmail.value = confirmed.email
    state.value = 'done'
  } catch (reason) {
    if (isUnmounted()) return
    failure.value = reason
    // Once a response is missing, a later refusal may mean that our first request consumed the link.
    if (isWriteOutcomeUnknown(reason)) outcomeUnknown.value = true
    state.value = apiErrorStatus(reason) === 400 ? 'failed' : 'retryable'
  }
  if (!isUnmounted() && hadRetryFocus) {
    await restoreFocusIfDropped(
      () => cardRef.value?.querySelector<HTMLElement>('button, a'),
      () => !isUnmounted(),
    )
  }
}

/** A new link for the learner signed in here. An address that is confirmed by now turns this into the good outcome. */
async function sendNewLink(): Promise<void> {
  if (sending.value) return
  const isStale = guardRequest()
  sending.value = true
  newLink.value = null
  sendFailure.value = null
  try {
    const email = await accountOpsApi.resendEmailConfirmation()
    if (!isStale()) newLink.value = email
  } catch (reason) {
    if (isStale()) return
    if (auth.currentUser && hasServerMessage(reason, SERVER_MESSAGE.EMAIL_ALREADY_CONFIRMED)) {
      newEmail.value = auth.currentUser.email
      state.value = 'done'
    } else {
      sendFailure.value = { reason }
    }
  } finally {
    if (!isUnmounted()) sending.value = false
  }
  await restoreFocusIfDropped(
    () => sendButton.value ?? cardRef.value?.querySelector<HTMLElement>('a'),
    () => !isUnmounted(),
  )
}

async function signOutTo(target: RouteLocationRaw): Promise<void> {
  if (signingOut.value || state.value === 'checking') return
  const trigger =
    document.activeElement instanceof HTMLElement && cardRef.value?.contains(document.activeElement)
      ? document.activeElement
      : null
  signingOut.value = true
  try {
    const signedOut = await auth.logout()
    if (signedOut) {
      await finishSessionEndNavigation(router, target, !isUnmounted()).catch(() => undefined)
    }
  } finally {
    if (!isUnmounted()) {
      signingOut.value = false
      if (trigger) {
        await restoreFocusIfDropped(
          () =>
            trigger.isConnected && !(trigger instanceof HTMLButtonElement && trigger.disabled)
              ? trigger
              : cardRef.value?.querySelector<HTMLElement>('button, a'),
          () => !isUnmounted(),
        )
      }
    }
  }
}

onMounted(confirmLink)
</script>
