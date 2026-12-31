<template>
  <AuthShell class="auth-recovery">
    <template #heading>
      <RouterLink
        v-if="state && state !== 'checking' && !formSent"
        ref="signInLink"
        class="btn btn-link auth-text-link"
        :to="accountPath ?? '/auth'"
      >
        <IconGlyph name="chevronLeft" :size="16" />
        {{ t(accountPath ? 'recovery.openAccount' : 'recovery.backToSignIn') }}
      </RouterLink>
    </template>

    <div v-if="!state || state === 'checking'" class="auth-checking" role="status">
      <h1 class="sr-only">{{ formTitle }}</h1>
      <span class="spinner" aria-hidden="true" />
      <p>{{ t('recovery.checkingLink') }}</p>
    </div>

    <div v-else-if="formSent" class="auth-form">
      <RecoveryHeading
        :icon="mutationCompleted ? 'check' : headingIcon"
        :title="mutationCompleted ? t(isInvite ? 'auth.noticeInvite' : 'auth.noticeReset') : formTitle"
      />
      <p v-if="showUnconfirmed" class="callout is-warning" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{
          t(isInvite ? 'recovery.inviteUnconfirmed' : 'recovery.resetUnconfirmed', { email: linkEmail })
        }}</span>
      </p>
      <p v-if="state === 'unchecked'" class="field-error" role="alert">
        {{ checkError }}
      </p>
      <label v-if="challenge && state === 'ready'" class="field"
        >{{ security.otp
        }}<input v-model.trim="otp" type="password" inputmode="numeric" maxlength="6" autocomplete="one-time-code"
      /></label>
      <p v-if="submitError" class="field-error" role="alert">{{ submitError }}</p>
      <button
        ref="submitButton"
        class="btn btn-primary btn-lg btn-block"
        type="button"
        :disabled="submitting"
        :aria-busy="submitting"
        :data-testid="mutationCompleted ? 'link-completed-signin' : 'link-unconfirmed-signin'"
        @click="submit"
      >
        {{ t(auth.currentUser ? 'recovery.signOutToSignIn' : 'recovery.continueToSignIn') }}
      </button>
      <button
        v-if="showUnconfirmed && state !== 'invalid'"
        ref="retryButton"
        class="btn btn-secondary btn-lg btn-block"
        type="button"
        :disabled="submitting"
        data-testid="link-recheck"
        @click="checkLink"
      >
        {{ t('recovery.checkLinkAgain') }}
      </button>
      <template v-else-if="state === 'invalid'">
        <p class="field-hint">{{ invalidMessage }}</p>
        <RouterLink v-if="!isInvite" class="btn btn-link" to="/forgot-password">{{
          t('recovery.requestNewLink')
        }}</RouterLink>
      </template>
    </div>

    <div v-else-if="state === 'invalid'" ref="invalidSection" class="auth-form">
      <RecoveryHeading :icon="headingIcon" :title="invalidTitle" />
      <p class="callout is-warning" role="alert" data-testid="link-invalid">
        <IconGlyph name="alert" :size="18" />
        <span>{{ invalidMessage }}</span>
      </p>
      <!-- A new link ends the one in the inbox, which may still work when this page only lost its token. -->
      <RouterLink
        v-if="!isInvite"
        class="btn btn-lg btn-block"
        :class="token ? 'btn-primary' : 'btn-secondary'"
        to="/forgot-password"
      >
        {{ t('recovery.requestNewLink') }}
        <IconGlyph name="chevronRight" :size="18" />
      </RouterLink>
      <!-- A deactivated account gets no new link either: support is its way on. -->
      <I18nT v-if="!isInvite" keypath="recovery.moreHelp" tag="p" class="field-hint" data-testid="link-contact">
        <template #link>
          <RouterLink class="auth-notice-link" to="/help#contact">{{ t('shell.footerContact') }}</RouterLink>
        </template>
      </I18nT>
    </div>

    <!-- The check itself failed (offline, busy server): the link may well still work. -->
    <div v-else-if="state === 'unchecked'" class="auth-form">
      <RecoveryHeading :icon="headingIcon" :title="t('recovery.checkFailedTitle')" />
      <p class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ checkError }}</span>
      </p>
      <button
        ref="retryButton"
        class="btn btn-primary btn-lg btn-block"
        type="button"
        data-testid="link-retry"
        @click="checkLink"
      >
        {{ t('common.retry') }}
      </button>
    </div>

    <form v-else class="auth-form" novalidate @submit.prevent="submit">
      <RecoveryHeading :icon="headingIcon" :title="formTitle">
        <p class="auth-hint" data-testid="link-email">
          <IconGlyph name="mail" :size="16" />
          {{ t(isInvite ? 'recovery.inviteFor' : 'recovery.resetFor', { email: linkEmail }) }}
        </p>
      </RecoveryHeading>

      <p v-if="auth.currentUser" id="link-signout-notice" class="callout is-warning" role="status">
        <IconGlyph name="alert" :size="18" />
        <span>{{ t(resetsCurrentAccount ? 'recovery.resetSignsOutEverywhere' : 'recovery.otherAccountSignOut') }}</span>
      </p>

      <label v-if="challenge && state === 'ready'" class="field"
        >{{ security.otp
        }}<input v-model.trim="otp" type="password" inputmode="numeric" maxlength="6" autocomplete="one-time-code"
      /></label>
      <p v-if="submitError" id="reset-submit-error" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ submitError }}</span>
      </p>

      <div v-if="isInvite" class="field">
        <label class="field-label" for="invite-full-name">
          {{ t('common.fullName') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          id="invite-full-name"
          ref="fullNameInput"
          v-model="fullName"
          class="input"
          autocomplete="name"
          required
          maxlength="120"
          :readonly="submitting"
          :placeholder="t('common.fullNamePlaceholder')"
          :aria-invalid="Boolean(nameError)"
          :aria-describedby="nameError ? 'invite-name-error' : undefined"
          @blur="validateName"
        />
        <p v-if="nameError" id="invite-name-error" class="field-error" role="alert">
          {{ t(nameError) }}
        </p>
      </div>

      <div class="field">
        <label class="field-label" for="reset-password">
          {{ t('recovery.newPassword') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <PasswordInput
          id="reset-password"
          ref="passwordInput"
          v-model="password"
          autocomplete="new-password"
          required
          :readonly="submitting"
          :placeholder="t('recovery.newPasswordPlaceholder')"
          :aria-invalid="Boolean(encodingIssue)"
          :aria-describedby="encodingIssue ? 'reset-password-error reset-readiness' : 'reset-readiness'"
        />
        <p v-if="encodingIssue" id="reset-password-error" class="field-error" role="alert">
          {{ t(encodingIssue) }}
        </p>
      </div>

      <div class="field">
        <label class="field-label" for="reset-confirm">
          {{ t('recovery.confirmNewPassword') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <PasswordInput
          id="reset-confirm"
          v-model="confirmPassword"
          autocomplete="new-password"
          required
          :readonly="submitting"
          :placeholder="t('recovery.confirmPlaceholder')"
          aria-describedby="reset-readiness"
        />
      </div>

      <!-- The two rules under the fields they judge; Reset password works once both are met. -->
      <ul id="reset-readiness" class="auth-checks" :aria-label="t('recovery.readiness')" aria-live="polite">
        <li v-for="check in checks" :key="check.id" :class="{ 'is-met': check.met }">
          <span class="auth-check-mark" aria-hidden="true">
            <IconGlyph v-if="check.met" name="check" :size="12" />
          </span>
          <span
            >{{ check.label
            }}<span class="sr-only"> — {{ t(check.met ? 'recovery.ruleMet' : 'recovery.rulePending') }}</span></span
          >
        </li>
      </ul>

      <button
        ref="submitButton"
        class="btn btn-primary btn-lg btn-block"
        type="submit"
        :disabled="submitting || !passwordReady || Boolean(nameError)"
        :aria-busy="submitting"
        :aria-describedby="submitDescribedBy"
        @mousedown.prevent
      >
        <span>{{ submitLabel }}</span>
        <IconGlyph name="chevronRight" :size="18" />
      </button>
    </form>
  </AuthShell>
</template>

<script setup lang="ts">
import { securityText as security } from '@/api/adminSecurity'
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'
import { I18nT } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { authApi } from '@/api/services'
import IconGlyph from '@/components/common/IconGlyph.vue'
import AuthShell from '@/components/public/AuthShell.vue'
import RecoveryHeading from '@/components/public/RecoveryHeading.vue'
import PasswordInput from '@/components/common/PasswordInput.vue'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { clearLinkTokens, finishSessionEndNavigation } from '@/composables/usePageNavigation'
import { authMessages } from '@/plugins/authMessages'
import { recoveryMessages } from '@/plugins/recoveryMessages'
import { useAuthStore } from '@/stores/auth'
import { appLocale } from '@/plugins/i18n'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { normalizeDisplayName } from '@/utils/formText'
import { meetsPasswordMinimum, passwordEncodingIssue } from '@/utils/password'
import { accountPathForRole } from '@/utils/role'
import { firstQueryText } from '@/utils/routeQuery'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const { t } = useLocalMessages({ auth: authMessages, recovery: recoveryMessages })

// An admin invite opens this page with ?invite=…, a password reset with ?token=…
const inviteToken = firstQueryText(route.query.invite)
const token = inviteToken || firstQueryText(route.query.token)
const isInvite = Boolean(inviteToken) || (!token && firstQueryText(route.query.kind) === 'invite')

void clearLinkTokens(router, 'reset-password', route.query)

/** Someone signed in cannot open the sign-in page. */
const accountPath = computed(() => accountPathForRole(auth.activeRole))
const headingIcon = isInvite ? 'userPlus' : 'lock'
/** The heading while the link is checked, on the form and once a write is unconfirmed. */
const formTitle = computed(() => t(isInvite ? 'recovery.inviteTitle' : 'recovery.resetTitle'))
const state = ref<'checking' | 'ready' | 'invalid' | 'unchecked' | 'unconfirmed' | 'completed'>()
const linkEmail = ref('')
const resetsCurrentAccount = computed(
  () => !isInvite && auth.currentUser?.email.toLowerCase() === linkEmail.value.toLowerCase(),
)
// Once a write is unconfirmed, a failed status check cannot establish whether it was applied.
const showUnconfirmed = computed(
  () =>
    state.value === 'unconfirmed' ||
    ((state.value === 'invalid' || state.value === 'unchecked') && Boolean(linkEmail.value)),
)
const checkFailure = shallowRef<unknown>()
/** Why the link could not be checked (state `unchecked`): the server's or the connection's message. */
const checkError = computed(() => resolveApiError(checkFailure.value, t('recovery.checkFailed')))
const fullName = ref('')
const displayName = computed(() => normalizeDisplayName(fullName.value))
// The name is checked on blur and on submit; typing one clears the message.
const { error: nameError, validate: validateName } = useFieldCheck(displayName, (name) =>
  name ? null : 'common.nameRequired',
)
const challenge = ref(false),
  otp = ref('')
const password = ref('')
const confirmPassword = ref('')
// The form can be restored after rechecking a link whose first submission lost its reply.
let submittedSession: number | undefined
function clearForm(): void {
  fullName.value = ''
  password.value = confirmPassword.value = ''
  submittedSession = undefined
}

const submitting = ref(false)
const mutationCompleted = computed(() => state.value === 'completed')
/** The server has the new password, or may have it (its answer was lost): the page then leads to the sign-in page. */
const formSent = computed(() => mutationCompleted.value || showUnconfirmed.value)
const submitFailure = shallowRef<{ reason: unknown } | null>(null)
const retryButton = ref<HTMLButtonElement | null>(null)
const submitButton = ref<HTMLButtonElement | null>(null)
const fullNameInput = ref<HTMLInputElement | null>(null)
const passwordInput = ref<{ input: HTMLInputElement | null } | null>(null)
const invalidSection = ref<HTMLElement | null>(null)
const signInLink = ref<{ $el: HTMLElement } | null>(null)
const isUnmounted = useIsUnmounted()

const invalidTitle = computed(() => {
  if (!isInvite) return t(token ? 'recovery.expiredTitle' : 'recovery.resetTitle')
  return t(token ? 'recovery.inviteExpiredTitle' : 'recovery.inviteTitle')
})
/** Why the link no longer works (state `invalid`). */
const invalidMessage = computed(() => {
  if (!token) return t(isInvite ? 'recovery.inviteMissingLink' : 'recovery.missingLink')
  if (isInvite && hasServerMessage(checkFailure.value, SERVER_MESSAGE.EMAIL_ALREADY_REGISTERED)) {
    return t('recovery.inviteEmailTaken')
  }
  // The server's refusal of a used or old link names its token; say it in the learner's words.
  return isInvite ? t('recovery.inviteExpiredCopy') : t('recovery.expiredHint')
})
const encodingIssue = computed(() => passwordEncodingIssue(password.value))
const validLength = computed(() => meetsPasswordMinimum(password.value) && !encodingIssue.value)
const passwordsMatch = computed(() => Boolean(confirmPassword.value) && password.value === confirmPassword.value)
const checks = computed(() => [
  { id: 'length', label: t('recovery.ruleLength'), met: validLength.value },
  { id: 'match', label: t('recovery.ruleMatch'), met: passwordsMatch.value },
])
const passwordReady = computed(() => validLength.value && passwordsMatch.value)
const submitLabel = computed(() => {
  if (submitting.value) return t(isInvite ? 'recovery.inviteCreating' : 'recovery.resetting')
  return t(isInvite ? 'recovery.inviteSubmit' : 'recovery.resetSubmit')
})
const submitError = computed(() => {
  if (!submitFailure.value) return null
  const fallback = formSent.value
    ? t('common.errorTitle')
    : t(isInvite ? 'recovery.inviteFailed' : 'recovery.resetFailed')
  return resolveApiError(submitFailure.value.reason, fallback)
})
const submitDescribedBy = computed(() => {
  const ids = [
    auth.currentUser ? 'link-signout-notice' : null,
    nameError.value ? 'invite-name-error' : null,
    encodingIssue.value ? 'reset-password-error' : null,
    submitError.value ? 'reset-submit-error' : null,
  ]
  return ids.filter(Boolean).join(' ') || undefined
})

function focusTargetAfterCheck(): HTMLElement | null | undefined {
  if (showUnconfirmed.value) return submitButton.value
  if (state.value === 'unchecked') return retryButton.value
  if (state.value === 'ready') return isInvite ? fullNameInput.value : passwordInput.value?.input
  return invalidSection.value?.querySelector<HTMLElement>('a.btn') ?? signInLink.value?.$el
}

/**
 * Asks whether the link still works. Only the server's refusal (400) means it no longer does; a check that failed on
 * its way (offline, rate limit, server trouble) says so and can be tried again.
 */
async function checkLink(): Promise<void> {
  if (!token) {
    state.value = 'invalid'
    return
  }
  if (state.value === 'checking' || submitting.value) return
  const hadRetryFocus = Boolean(retryButton.value && document.activeElement === retryButton.value)
  state.value = 'checking'
  submitFailure.value = null
  try {
    const link = isInvite ? await authApi.checkAdminInvite(token) : await authApi.checkResetLink(token)
    if (isUnmounted()) return
    if (
      submittedSession !== undefined &&
      (submittedSession !== getAuthSessionVersion() || linkEmail.value !== link.email)
    ) {
      clearForm()
    }
    linkEmail.value = link.email
    state.value = 'ready'
  } catch (reason) {
    if (isUnmounted()) return
    checkFailure.value = reason
    if (apiErrorStatus(reason) === 400) {
      clearForm()
      state.value = 'invalid'
    } else {
      state.value = 'unchecked'
    }
  }
  if (hadRetryFocus) await restoreFocusIfDropped(focusTargetAfterCheck)
}

onMounted(checkLink)

// A link can expire or be replaced after the initial check. Other form errors are still editable.
function linkRefused(reason: unknown): boolean {
  if (apiErrorStatus(reason) !== 400) return false
  const messages = isInvite
    ? [SERVER_MESSAGE.INVITE_INVALID, SERVER_MESSAGE.EMAIL_ALREADY_REGISTERED]
    : [SERVER_MESSAGE.RESET_INVALID, SERVER_MESSAGE.RESET_USED, SERVER_MESSAGE.RESET_EXPIRED]
  return messages.some((message) => hasServerMessage(reason, message))
}

/** A missing receipt permits a read-only link check. Only a valid link can reopen the form. */
async function submitPassword(session: number): Promise<boolean> {
  submittedSession = session
  const request = { token, password: password.value, confirmPassword: confirmPassword.value }
  try {
    if (isInvite) {
      await authApi.acceptAdminInvite({
        ...request,
        fullName: displayName.value,
        preferredLanguage: appLocale.value,
      })
    } else {
      await authApi.resetPassword(challenge.value ? { ...request, otp: otp.value } : request)
    }
    clearForm()
    state.value = 'completed'
    return true
  } catch (reason) {
    if (isUnmounted()) return false
    if (session !== getAuthSessionVersion()) clearForm()
    otp.value = ''
    if (!isInvite && apiErrorStatus(reason) === 412) {
      challenge.value = true
      return false
    }
    if (linkRefused(reason)) {
      checkFailure.value = reason
      clearForm()
      linkEmail.value = ''
      state.value = 'invalid'
    } else if (isWriteOutcomeUnknown(reason)) {
      state.value = 'unconfirmed'
    } else {
      submitFailure.value = { reason }
    }
    return false
  }
}

async function submit(): Promise<void> {
  if (submitting.value || state.value === 'checking') return
  const writePassword = state.value === 'ready'
  if (writePassword && !passwordReady.value) return
  submitFailure.value = null
  if (writePassword && isInvite && !validateName()) {
    await nextTick()
    fullNameInput.value?.focus()
    return
  }
  submitting.value = true
  const sessionVersion = getAuthSessionVersion()
  try {
    if (writePassword && !(await submitPassword(sessionVersion))) return
    if (sessionVersion !== getAuthSessionVersion()) return
    if (writePassword && resetsCurrentAccount.value) {
      // The server revoked this account's sessions with the password reset.
      auth.clearSessionInAllTabs()
    } else if (isUnmounted()) {
      return
    } else if (auth.currentUser && !(await auth.logout())) {
      return
    }

    const target = mutationCompleted.value
      ? { name: 'auth', query: isInvite ? { invite: 'done' } : { reset: 'done' } }
      : { name: 'auth' }
    await finishSessionEndNavigation(router, target, !isUnmounted())
  } catch (reason) {
    if (!isUnmounted()) submitFailure.value = { reason }
  } finally {
    if (!isUnmounted()) {
      submitting.value = false
      await restoreFocusIfDropped(() => (state.value === 'invalid' ? focusTargetAfterCheck() : submitButton.value))
    }
  }
}
</script>
