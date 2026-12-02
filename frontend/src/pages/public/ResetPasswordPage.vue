<template>
  <AuthShell class="auth-access auth-access--recovery auth-link-state">
    <div v-if="state === 'checking'" class="auth-checking" role="status">
      <h1 class="sr-only">{{ isInvite ? t('recovery.inviteTitle') : t('recovery.resetTitle') }}</h1>
      <span class="spinner" aria-hidden="true" />
      <p>{{ t('recovery.checkingLink') }}</p>
    </div>

    <div v-else-if="showUnconfirmed" class="auth-form">
      <h1 class="auth-title">{{ isInvite ? t('recovery.inviteTitle') : t('recovery.resetTitle') }}</h1>
      <p class="callout is-warning" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{
          t(isInvite ? 'recovery.inviteUnconfirmed' : 'recovery.resetUnconfirmed', { email: linkEmail })
        }}</span>
      </p>
      <p v-if="state === 'unchecked'" class="field-error" role="alert">
        {{ resolveApiError(checkFailure, t('recovery.checkFailed')) }}
      </p>
      <p v-if="submitError" class="field-error" role="alert">{{ submitError }}</p>
      <button
        ref="submitButton"
        class="btn btn-primary btn-lg btn-block"
        type="button"
        :disabled="submitting"
        data-testid="link-unconfirmed-signin"
        @click="submit"
      >
        {{ t(auth.currentUser ? 'recovery.signOutToSignIn' : 'recovery.continueToSignIn') }}
      </button>
      <button
        v-if="state !== 'invalid'"
        ref="retryButton"
        class="btn btn-secondary btn-lg btn-block"
        type="button"
        :disabled="submitting"
        data-testid="link-recheck"
        @click="checkLink"
      >
        {{ t('recovery.checkLinkAgain') }}
      </button>
      <template v-else>
        <p class="field-hint">{{ invalidMessage }}</p>
        <RouterLink v-if="!isInvite" class="btn btn-link" to="/forgot-password">{{
          t('recovery.requestNewLink')
        }}</RouterLink>
      </template>
    </div>

    <div v-else-if="state === 'invalid'" ref="invalidSection" class="auth-form">
      <span class="state-icon confirm-email-icon is-invalid" aria-hidden="true"
        ><IconGlyph name="lock" :size="24"
      /></span>
      <h1 class="auth-title">{{ isInvite ? t('recovery.inviteExpiredTitle') : t('recovery.expiredTitle') }}</h1>
      <p class="callout is-warning" role="alert" data-testid="link-invalid">
        <IconGlyph name="alert" :size="18" />
        <span>{{ invalidMessage }}</span>
      </p>
      <RouterLink v-if="!isInvite" class="btn btn-primary btn-lg btn-block" to="/forgot-password">
        {{ t('recovery.requestNewLink') }}
        <IconGlyph name="chevronRight" :size="18" />
      </RouterLink>
    </div>

    <!-- The check itself failed (offline, busy server): the link may well still work. -->
    <div v-else-if="state === 'unchecked'" class="auth-form">
      <h1 class="auth-title">{{ t('recovery.checkFailedTitle') }}</h1>
      <p class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ resolveApiError(checkFailure, t('recovery.checkFailed')) }}</span>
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
      <h1 class="auth-title">{{ isInvite ? t('recovery.inviteTitle') : t('recovery.resetTitle') }}</h1>
      <p class="field-hint auth-hint" data-testid="link-email">
        <IconGlyph name="mail" :size="14" />
        {{ isInvite ? t('recovery.inviteFor', { email: linkEmail }) : t('recovery.resetFor', { email: linkEmail }) }}
      </p>

      <p v-if="submitError" id="reset-submit-error" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ submitError }}</span>
      </p>

      <div v-if="isInvite" class="field">
        <label class="field-label" for="invite-full-name">
          {{ t('recovery.fullName') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          id="invite-full-name"
          ref="fullNameInput"
          v-model="fullName"
          class="input"
          autocomplete="name"
          required
          maxlength="120"
          :readonly="submitting || mutationCompleted"
          :placeholder="t('recovery.fullNamePlaceholder')"
          :aria-invalid="Boolean(nameError)"
          :aria-describedby="nameError ? 'invite-name-error' : undefined"
          @blur="validateName"
        />
        <p v-if="nameError" id="invite-name-error" class="field-error" role="alert">
          <IconGlyph name="alert" :size="14" />{{ t(nameError) }}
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
          :readonly="submitting || mutationCompleted"
          :placeholder="t('recovery.newPasswordPlaceholder')"
          :aria-invalid="tooLong"
          :aria-describedby="tooLong ? 'reset-too-long reset-readiness' : 'reset-readiness'"
        />
        <p v-if="tooLong" id="reset-too-long" class="field-error" role="alert">
          <IconGlyph name="alert" :size="14" />{{ t('recovery.passwordTooLong') }}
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
          :readonly="submitting || mutationCompleted"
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
        :disabled="submitting || (!mutationCompleted && (!passwordReady || (isInvite && Boolean(nameError))))"
        :aria-busy="submitting"
        :aria-describedby="submitDescribedBy"
        @mousedown.prevent
      >
        <span>{{ submitLabel }}</span>
        <IconGlyph name="chevronRight" :size="18" />
      </button>
    </form>

    <p v-if="state !== 'checking' && !showUnconfirmed" ref="switchSection" class="auth-switch">
      <span v-if="!isInvite">{{ t('recovery.rememberPassword') }}</span>
      <RouterLink class="btn btn-link auth-text-link" to="/auth">{{ t('recovery.backToSignIn') }}</RouterLink>
    </p>
  </AuthShell>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { authApi } from '@/api/services'
import IconGlyph from '@/components/common/IconGlyph.vue'
import AuthShell from '@/components/public/AuthShell.vue'
import PasswordInput from '@/components/common/PasswordInput.vue'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { finishSessionEndNavigation } from '@/composables/usePageNavigation'
import { recoveryMessages } from '@/plugins/recoveryMessages'
import { useAuthStore } from '@/stores/auth'
import { appLocale } from '@/plugins/i18n'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { isWithinPasswordByteLimit, meetsPasswordMinimum } from '@/utils/password'
import { firstQueryText, withoutQueryKeys } from '@/utils/routeQuery'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const { t } = useLocalMessages({ recovery: recoveryMessages })

// An admin invite opens this page with ?invite=…, a password reset with ?token=…
const inviteToken = firstQueryText(route.query.invite)
const token = inviteToken || firstQueryText(route.query.token)
const isInvite = Boolean(inviteToken)

// The link token leaves the address bar and history once it has been read.
if (route.query.invite || route.query.token) {
  void router.replace({ name: 'reset-password', query: withoutQueryKeys(route.query, 'invite', 'token') })
}

const state = ref<'checking' | 'ready' | 'invalid' | 'unchecked' | 'unconfirmed'>('checking')
const linkEmail = ref('')
// Once a write is unconfirmed, a failed status check cannot establish whether it was applied.
const showUnconfirmed = computed(
  () =>
    state.value === 'unconfirmed' ||
    ((state.value === 'invalid' || state.value === 'unchecked') && Boolean(linkEmail.value)),
)
/** Why the link could not be checked (state `unchecked`): the server's or the connection's message. */
const checkFailure = shallowRef<unknown>()
const fullName = ref('')
// The name is checked on blur and on submit; typing one clears the message.
const { error: nameError, validate: validateName } = useFieldCheck(fullName, (name) =>
  name.trim() ? null : 'recovery.nameRequired',
)
const password = ref('')
const confirmPassword = ref('')
const submitting = ref(false)
const mutationCompleted = ref(false)
const submitFailure = shallowRef<{ reason: unknown } | null>(null)
const retryButton = ref<HTMLButtonElement | null>(null)
const submitButton = ref<HTMLButtonElement | null>(null)
const fullNameInput = ref<HTMLInputElement | null>(null)
const passwordInput = ref<{ input: HTMLInputElement | null } | null>(null)
const invalidSection = ref<HTMLElement | null>(null)
const switchSection = ref<HTMLElement | null>(null)
const isUnmounted = useIsUnmounted()
let checking = false

/** Why the link no longer works (state `invalid`). */
const invalidMessage = computed(() => {
  if (!token) return t('recovery.missingLink')
  // The server's refusal of a used or old link names its token; say it in the learner's words.
  return isInvite ? t('recovery.inviteExpiredCopy') : t('recovery.expiredHint')
})
const tooLong = computed(() => !isWithinPasswordByteLimit(password.value))
const validLength = computed(() => meetsPasswordMinimum(password.value) && !tooLong.value)
const passwordsMatch = computed(() => Boolean(confirmPassword.value) && password.value === confirmPassword.value)
const checks = computed(() => [
  { id: 'length', label: t('recovery.ruleLength'), met: validLength.value },
  { id: 'match', label: t('recovery.ruleMatch'), met: passwordsMatch.value },
])
const passwordReady = computed(() => validLength.value && passwordsMatch.value)
const submitLabel = computed(() => {
  if (submitting.value) return t(isInvite ? 'recovery.inviteCreating' : 'recovery.resetting')
  if (mutationCompleted.value) return t('recovery.continueToSignIn')
  return t(isInvite ? 'recovery.inviteSubmit' : 'recovery.resetSubmit')
})
const submitError = computed(() => {
  if (!submitFailure.value) return null
  const fallback =
    mutationCompleted.value || showUnconfirmed.value
      ? t('common.errorTitle')
      : t(isInvite ? 'recovery.inviteFailed' : 'recovery.resetFailed')
  return resolveApiError(submitFailure.value.reason, fallback)
})
const submitDescribedBy = computed(() => {
  const ids = [
    isInvite && nameError.value ? 'invite-name-error' : null,
    tooLong.value ? 'reset-too-long' : null,
    submitError.value ? 'reset-submit-error' : null,
  ].filter(Boolean)
  return ids.length ? ids.join(' ') : undefined
})

function focusTargetAfterCheck(): HTMLElement | null | undefined {
  if (showUnconfirmed.value) return submitButton.value
  if (state.value === 'unchecked') return retryButton.value
  if (state.value === 'ready') return isInvite ? fullNameInput.value : passwordInput.value?.input
  return (
    invalidSection.value?.querySelector<HTMLElement>('a.btn') ?? switchSection.value?.querySelector<HTMLElement>('a')
  )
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
  if (checking) return
  checking = true
  const hadRetryFocus = Boolean(retryButton.value && document.activeElement === retryButton.value)
  state.value = 'checking'
  submitFailure.value = null
  try {
    const link = isInvite ? await authApi.checkAdminInvite(token) : await authApi.checkResetLink(token)
    if (isUnmounted()) return
    linkEmail.value = link.email
    state.value = 'ready'
  } catch (reason) {
    if (isUnmounted()) return
    if (apiErrorStatus(reason) === 400) {
      state.value = 'invalid'
    } else {
      state.value = 'unchecked'
      checkFailure.value = reason
    }
  } finally {
    checking = false
  }
  if (!isUnmounted() && hadRetryFocus) {
    await restoreFocusIfDropped(focusTargetAfterCheck, () => !isUnmounted())
  }
}

onMounted(checkLink)

async function submit(): Promise<void> {
  const writePassword = state.value === 'ready' && !mutationCompleted.value
  if (submitting.value || (writePassword && !passwordReady.value)) return
  submitFailure.value = null
  if (writePassword && isInvite && !validateName()) {
    await nextTick()
    fullNameInput.value?.focus()
    return
  }
  submitting.value = true
  const sessionVersion = getAuthSessionVersion()
  const request = { token, password: password.value, confirmPassword: confirmPassword.value }
  const target = showUnconfirmed.value
    ? { name: 'auth' }
    : { name: 'auth', query: isInvite ? { invite: 'done' } : { reset: 'done' } }
  try {
    let justReset = false
    if (writePassword) {
      if (isInvite) {
        // The new admin account takes the language of this page, as a sign-up does: its sign-in and e-mails use it.
        await authApi.acceptAdminInvite({
          ...request,
          fullName: fullName.value.trim(),
          preferredLanguage: appLocale.value,
        })
      } else {
        await authApi.resetPassword(request)
        justReset = true
      }
      mutationCompleted.value = true
    }
    if (sessionVersion !== getAuthSessionVersion()) return
    if (justReset && auth.currentUser?.email.toLowerCase() === linkEmail.value.toLowerCase()) {
      // The server revoked this account's sessions with the password reset.
      auth.clearSessionInAllTabs()
    } else if (isUnmounted()) {
      return
    } else if (auth.currentUser && !(await auth.logout())) {
      return
    }

    await finishSessionEndNavigation(router, target, !isUnmounted())
  } catch (reason) {
    if (isUnmounted()) return
    const awaitingConfirmation = writePassword && !mutationCompleted.value
    if (awaitingConfirmation && sessionVersion !== getAuthSessionVersion()) return
    if (awaitingConfirmation && isWriteOutcomeUnknown(reason)) {
      state.value = 'unconfirmed'
    } else {
      submitFailure.value = { reason }
    }
  } finally {
    if (!isUnmounted()) {
      submitting.value = false
      await restoreFocusIfDropped(
        () => submitButton.value,
        () => !isUnmounted(),
      )
    }
  }
}
</script>
