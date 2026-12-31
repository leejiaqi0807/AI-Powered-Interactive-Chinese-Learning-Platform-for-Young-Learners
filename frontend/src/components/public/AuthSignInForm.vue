<template>
  <form class="auth-form" novalidate @submit.prevent="submit">
    <!-- One line each: why the visitor is here (a notice), or what went wrong. A problem takes the notice's place. -->
    <p
      v-if="lockedMinutes"
      id="login-locked"
      class="callout is-warning"
      role="alert"
      :aria-live="lockTicked ? 'off' : 'assertive'"
      data-testid="auth-locked"
    >
      <IconGlyph name="lock" :size="18" />
      <span>{{ t('auth.locked', { minutes: lockedMinutes }, lockedMinutes) }}</span>
    </p>
    <!-- A deactivated account (an admin can reactivate it): the way out is the Help page form, open to visitors. -->
    <p
      v-else-if="deactivated"
      id="login-deactivated"
      class="callout is-danger"
      role="alert"
      data-testid="auth-deactivated"
    >
      <IconGlyph name="lock" :size="18" />
      <I18nT keypath="auth.deactivated" tag="span">
        <template #link>
          <RouterLink class="auth-notice-link" to="/help#contact" data-testid="auth-deactivated-contact">
            {{ t('auth.deactivatedLink') }}
          </RouterLink>
        </template>
      </I18nT>
    </p>
    <p v-else-if="loginError" id="login-error" class="callout is-danger" role="alert" data-testid="auth-error">
      <IconGlyph name="alert" :size="18" />
      <span>{{ loginError }}</span>
    </p>
    <p
      v-else-if="notice"
      class="callout"
      :class="{ 'is-success': notice.tone === 'success' }"
      role="status"
      data-testid="auth-notice"
    >
      <IconGlyph :name="notice.tone === 'success' ? 'correct' : 'info'" :size="18" />
      <span>{{ t(notice.message) }}</span>
    </p>

    <div class="field">
      <label class="field-label" for="login-email">
        {{ t('auth.email') }}<span class="required-mark" aria-hidden="true">*</span>
      </label>
      <input
        id="login-email"
        v-model="form.email"
        class="input"
        type="email"
        name="username"
        autocomplete="username"
        required
        :maxlength="EMAIL_MAX_LENGTH"
        :placeholder="t('auth.emailPlaceholder')"
        :aria-invalid="loginFailure === 'fields' && !addressValid"
        :aria-describedby="describedBy"
      />
    </div>

    <div class="field">
      <label class="field-label" for="login-password">
        {{ t('auth.password') }}<span class="required-mark" aria-hidden="true">*</span>
      </label>
      <PasswordInput
        id="login-password"
        v-model="form.password"
        name="password"
        autocomplete="current-password"
        required
        :placeholder="t('auth.passwordPlaceholder')"
        :aria-invalid="loginFailure === 'fields' && isBlankPassword(form.password)"
        :aria-describedby="describedBy"
      />
    </div>

    <label v-if="challenge" class="field"
      >{{ security.otp }}
      <input
        id="login-otp"
        v-model.trim="otp"
        type="password"
        inputmode="numeric"
        maxlength="6"
        autocomplete="one-time-code"
      />
    </label>
    <p v-if="challenge" class="callout">{{ security.expiry }}</p>
    <div class="auth-form-row">
      <label class="choice auth-choice">
        <input v-model="form.keepSignedIn" :disabled="challenge" type="checkbox" data-testid="keep-signed-in" />
        <span>{{ t('auth.keepSignedIn') }}</span>
      </label>
      <!-- The page to go back to after signing in goes along, and comes back with "Back to sign in". -->
      <RouterLink
        class="btn btn-link auth-text-link"
        :to="{ path: '/forgot-password', query: { redirect: route.query.redirect } }"
      >
        {{ t('auth.forgotPassword') }}
      </RouterLink>
    </div>

    <!-- Paused after too many failed attempts, or refused for a deactivated account, until another address is typed:
       the ways on stay open (Forgot password?, Create account, the logo, contact us). -->
    <button
      ref="submitButton"
      class="btn btn-primary btn-lg btn-block"
      type="submit"
      :disabled="Boolean(blockedNoticeId) || busy"
      :aria-busy="busy"
      :aria-describedby="blockedNoticeId"
      data-testid="login-submit"
    >
      <span>{{ busy ? t('auth.signingIn') : t('common.signIn') }}</span>
      <IconGlyph name="chevronRight" :size="18" />
    </button>
    <AdminRecovery />
  </form>
</template>

<script setup lang="ts">
import { securityText as security } from '@/api/adminSecurity'
import AdminRecovery from '@/components/account/AdminRecovery.vue'
import { isCancel } from 'axios'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { I18nT } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PasswordInput from '@/components/common/PasswordInput.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { authMessages } from '@/plugins/authMessages'
import { useAuthStore } from '@/stores/auth'
import { apiErrorStatus, hasServerMessage, resolveApiError, retryAfterSeconds } from '@/utils/apiError'
import { signedInDestination } from '@/utils/appRoute'
import { EMAIL_MAX_LENGTH, isPlausibleAccountEmail, normalizeEmail } from '@/utils/email'
import { focusStayedOrDropped } from '@/utils/focus'
import { isBlankPassword, passwordEncodingIssue } from '@/utils/password'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

import { setRecoveryEmail } from './recoveryEmail'
import { useAuthForm } from './useAuthForm'

/** The sign-in lockout lasts 15 minutes; the server's Retry-After header says how much of it is left. */
const DEFAULT_LOCK_SECONDS = 15 * 60

const NOTICES = {
  created: { message: 'auth.createdSignIn', tone: 'success' },
  reset: { message: 'auth.noticeReset', tone: 'success' },
  email: { message: 'auth.noticeEmail', tone: 'success' },
  invite: { message: 'auth.noticeInvite', tone: 'success' },
  expired: { message: 'auth.noticeExpired', tone: 'info' },
} as const

const props = defineProps<{
  initialEmail: string
  registration: { email: string; created: boolean } | null
}>()

const auth = useAuthStore()
const route = useRoute()
const { t } = useLocalMessages({ auth: authMessages })

const form = reactive({ email: props.initialEmail, password: '', keepSignedIn: false })
const address = computed(() => normalizeEmail(form.email))
const addressValid = computed(() => isPlausibleAccountEmail(address.value))
const {
  submitting,
  failure: loginFailure,
  isShown,
  isUnmounted,
  enter,
  finishSubmit,
} = useAuthForm<'fields' | 'credentials'>()
const loginError = computed(() => {
  const failure = loginFailure.value
  if (!failure) return null
  if (failure === 'credentials') return challenge.value ? security.value.error : t('auth.wrongCredentials')
  if (failure === 'fields') {
    if (!addressValid.value) return t('common.emailInvalid')
    return isBlankPassword(form.password) ? t('auth.passwordRequired') : null
  }
  return resolveApiError(failure.reason, failure.navigation ? t('common.errorTitle') : t('auth.signInFailed'))
})
/** The sign-in made here. If only the page after it failed to open, trying again does not sign in twice. */
let signedIn: { email: string; keepSignedIn: boolean; session: number } | null = null
const lockedMinutes = ref<number | null>(null)
const lockTicked = ref(false)
const deactivated = ref(false)
let unlockTimer: ReturnType<typeof setTimeout> | undefined

const notice = computed(() => {
  if (props.registration?.created && props.registration.email === address.value) return NOTICES.created
  if (route.query.reset === 'done') return NOTICES.reset
  if (route.query.email === 'changed') return NOTICES.email
  if (route.query.invite === 'done') return NOTICES.invite
  if (route.query.reason === 'expired') return NOTICES.expired
  return null
})

const blockedNoticeId = computed(() => {
  if (lockedMinutes.value) return 'login-locked'
  return deactivated.value ? 'login-deactivated' : undefined
})
const describedBy = computed(() => blockedNoticeId.value ?? (loginError.value ? 'login-error' : undefined))

// The lockout and the refusal belong to one e-mail address; another address may be tried.
const challenge = ref(false),
  otp = ref('')
watch(address, () => {
  challenge.value = false
  otp.value = ''
})
watch(address, endPause)

function endPause(): void {
  clearTimeout(unlockTimer)
  lockedMinutes.value = null
  deactivated.value = false
}

watch(loginError, (message) => {
  if (loginFailure.value === 'fields' && message === null) loginFailure.value = null
})

// KeepAlive preserves ordinary tab edits. Each registration handoff is new, even for the same address.
watch(
  [() => props.registration, () => (route.query.reason === 'expired' ? auth.endedSessionEmail : null)],
  ([registration, expiredEmail]) => {
    const email = registration?.email ?? expiredEmail
    if (!email) return
    // The pause of an address that had no account ended when it got one.
    if (registration?.created && registration.email === address.value) endPause()
    form.email = email
    form.password = ''
    form.keepSignedIn = false
    signedIn = null
  },
  { immediate: true },
)
// Only a confirmed route change hands over the address, before the next form mounts.
watch(
  () => route.name,
  (name) => {
    if (name === 'forgot-password' && isShown() && addressValid.value) setRecoveryEmail(address.value)
  },
  { flush: 'sync' },
)

/** Refresh the displayed minutes at each boundary and unlock at the server's deadline. */
function pauseSignIn(seconds: number): void {
  clearTimeout(unlockTimer)
  const deadline = Date.now() + seconds * 1000
  function updateRemaining(ticked: boolean): void {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      lockedMinutes.value = null
      return
    }
    lockTicked.value = ticked
    lockedMinutes.value = Math.ceil(remaining / 60_000)
    unlockTimer = setTimeout(() => updateRemaining(true), remaining % 60_000 || 60_000)
  }
  updateRemaining(false)
}

onBeforeUnmount(() => clearTimeout(unlockTimer))

function focusField(id: 'login-email' | 'login-password' | 'login-otp', previous = document.activeElement): void {
  void nextTick(() => {
    if (isShown() && focusStayedOrDropped(previous)) document.getElementById(id)?.focus()
  })
}

const busy = computed(() => auth.loading || submitting.value)

async function submit(): Promise<void> {
  if (blockedNoticeId.value || busy.value) return
  loginFailure.value = null
  const currentAddress = address.value
  const password = form.password
  const keepSignedIn = form.keepSignedIn
  if (!addressValid.value || isBlankPassword(password)) {
    loginFailure.value = 'fields'
    focusField(addressValid.value ? 'login-password' : 'login-email')
    return
  }
  if (passwordEncodingIssue(password)) {
    form.password = ''
    loginFailure.value = 'credentials'
    focusField('login-password')
    return
  }
  const focusAtSubmit = document.activeElement
  submitting.value = true
  try {
    const alreadySignedIn =
      signedIn?.session === getAuthSessionVersion() &&
      signedIn.email === currentAddress &&
      signedIn.keepSignedIn === keepSignedIn
    if (!alreadySignedIn) {
      try {
        if (challenge.value) {
          if (!/^[0-9]{6}$/.test(otp.value)) {
            focusField('login-otp')
            return
          }
          await auth.login(currentAddress, password, false, otp.value)
        } else await auth.login(currentAddress, password, keepSignedIn)
        signedIn = { email: currentAddress, keepSignedIn, session: getAuthSessionVersion() }
      } catch (reason) {
        if (isUnmounted() || currentAddress !== address.value || isCancel(reason)) return
        otp.value = ''
        if (apiErrorStatus(reason) === 412) {
          challenge.value = true
          form.keepSignedIn = false
          await nextTick()
          focusField('login-otp')
          return
        }
        handleLoginFailure(reason, password, focusAtSubmit)
        return
      }
    }
    await enter(signedInDestination(route.query.redirect, auth.roles))
  } finally {
    finishSubmit(focusAtSubmit, 'navigation')
  }
}

function handleLoginFailure(reason: unknown, password: string, previous: Element | null): void {
  const status = apiErrorStatus(reason)
  // A limit on all requests of one network says so itself: nobody has mistyped anything.
  const lockedOut = status === 429 && hasServerMessage(reason, SERVER_MESSAGE.TOO_MANY_PASSWORDS)
  // Keep the password on transient failures and never clear a newer edit.
  if ((status === 401 || status === 403 || lockedOut) && form.password === password) form.password = ''
  if (status === 403 && hasServerMessage(reason, SERVER_MESSAGE.ACCOUNT_UNAVAILABLE)) {
    deactivated.value = true
  } else if (lockedOut) {
    pauseSignIn(retryAfterSeconds(reason) ?? DEFAULT_LOCK_SECONDS)
  } else {
    if (!isShown()) return
    loginFailure.value = status === 401 || (status === 403 && challenge.value) ? 'credentials' : { reason }
    focusField('login-password', previous)
    return
  }
  focusField('login-email', previous)
}
</script>
