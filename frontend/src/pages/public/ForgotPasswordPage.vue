<template>
  <AuthShell class="auth-recovery">
    <template #heading>
      <RouterLink
        class="btn btn-link auth-text-link"
        :to="accountPath ?? { path: '/auth', query: { redirect: route.query.redirect } }"
      >
        <IconGlyph name="chevronLeft" :size="16" />
        {{ t(accountPath ? 'recovery.openAccount' : 'recovery.backToSignIn') }}
      </RouterLink>
    </template>

    <form class="auth-form" novalidate @submit.prevent="submit">
      <RecoveryHeading :title="t('recovery.forgotTitle')">
        <p v-if="!sent && !mailPaused">{{ t('recovery.forgotIntro') }}</p>
      </RecoveryHeading>

      <EmailPausedNotice v-if="mailPaused" id="forgot-paused" :checking="checking" @check="reload" />
      <div class="field">
        <label class="field-label" for="forgot-email">
          {{ t('recovery.email') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          id="forgot-email"
          v-model="email"
          :disabled="mailPaused"
          class="input"
          type="email"
          autocomplete="email"
          required
          :maxlength="EMAIL_MAX_LENGTH"
          :placeholder="t('recovery.emailPlaceholder')"
          :aria-invalid="Boolean(emailError)"
          :aria-describedby="emailError ? 'forgot-email-error' : undefined"
          @blur="validateEmail"
        />
        <p v-if="emailError" id="forgot-email-error" class="field-error" role="alert">
          <IconGlyph name="alert" :size="14" />{{ t(emailError) }}
        </p>
      </div>
      <p v-if="sendError" id="forgot-send-error" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ sendError }}</span>
      </p>

      <!-- What the product says after sending: the link is in the inbox of this address, if it has an account. -->
      <div
        v-else-if="sent"
        id="forgot-sent"
        class="callout recovery-confirmation"
        role="status"
        data-testid="forgot-sent"
      >
        <IconGlyph name="inbox" :size="20" />
        <span>
          <strong>{{ t('recovery.sentTitle') }}</strong>
          <span>{{ t('recovery.sentCopy') }}</span>
          <span>{{ t('recovery.sentNewest') }}</span>
        </span>
      </div>

      <!-- One button: after sending it sends the link again, so focus returns to it once re-enabled. -->
      <button
        ref="submitButton"
        class="btn btn-lg btn-block"
        :class="sent ? 'btn-secondary' : 'btn-primary'"
        type="submit"
        :disabled="mailPaused || submitting || Boolean(emailError)"
        :aria-busy="submitting"
        :aria-describedby="
          mailPaused
            ? 'forgot-paused'
            : emailError
              ? 'forgot-email-error'
              : sendFailure
                ? 'forgot-send-error'
                : sent
                  ? 'forgot-sent'
                  : undefined
        "
        data-testid="forgot-submit"
        @mousedown.prevent
      >
        <IconGlyph v-if="!submitting" :name="sent ? 'refresh' : 'mail'" :size="18" />
        <span>{{ submitLabel }}</span>
      </button>
      <!-- An address without an active account gets no mail, which must not show here: everyone is offered this. -->
      <I18nT v-if="sent" keypath="recovery.noEmail" tag="p" class="field-hint" data-testid="forgot-contact">
        <template #link>
          <RouterLink class="auth-notice-link" to="/help#contact">{{ t('shell.footerContact') }}</RouterLink>
        </template>
      </I18nT>
    </form>
    <AppToast :message="toast" />
  </AuthShell>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { I18nT } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'

import { authApi } from '@/api/services'
import EmailPausedNotice from '@/components/common/EmailPausedNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import AppToast from '@/components/common/AppToast.vue'
import AuthShell from '@/components/public/AuthShell.vue'
import RecoveryHeading from '@/components/public/RecoveryHeading.vue'
import { setRecoveryEmail, takeRecoveryEmail } from '@/components/public/recoveryEmail'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { useRequestFailure } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { recoveryMessages } from '@/plugins/recoveryMessages'
import { useAuthStore } from '@/stores/auth'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { EMAIL_MAX_LENGTH, isPlausibleAccountEmail, normalizeEmail } from '@/utils/email'
import { restoreFocusIfDropped } from '@/utils/focus'
import { workspacePathForRole } from '@/utils/role'

const { t } = useLocalMessages({ recovery: recoveryMessages })
const auth = useAuthStore()
const route = useRoute()
const { mailPaused, pending: checking, reload } = usePublicPlatformSettings()
const { toast, showToast, hideToast } = useToast()

// Someone signed in who has forgotten the password comes here from Account, for the account in use.
const accountPath = computed(() => (auth.activeRole ? workspacePathForRole(auth.activeRole, 'account') : null))
const email = ref(takeRecoveryEmail() || (auth.currentUser?.email ?? ''))
const submitButton = ref<HTMLButtonElement | null>(null)
const normalizedEmail = computed(() => normalizeEmail(email.value))
/** The link went to the address in the field (the confirmation speaks of "this email"). */
const sent = ref(false)
const submitting = ref(false)
const { failure: sendFailure, error: sendError } = useRequestFailure((reason) =>
  isWriteOutcomeUnknown(reason) ? t('common.emailLinkUnconfirmed') : resolveApiError(reason, t('recovery.sendFailed')),
)

const { error: emailError, validate: validateEmail } = useFieldCheck(normalizedEmail, (value) =>
  isPlausibleAccountEmail(value) ? null : 'common.emailInvalid',
)

// The sign-in form gets the address back, as it handed it over.
watch(
  () => route.name,
  (name) => {
    if (name === 'auth' && isPlausibleAccountEmail(normalizedEmail.value)) setRecoveryEmail(normalizedEmail.value)
  },
  { flush: 'sync' },
)

const submitLabel = computed(() => {
  if (submitting.value) return t('common.sending')
  return sent.value ? t('recovery.sendAgain') : t('recovery.sendLink')
})

// Another address is a new request: the confirmation belonged to the address it was sent for.
watch(normalizedEmail, () => {
  hideToast()
  sent.value = false
  sendFailure.value = null
})

async function submit(): Promise<void> {
  if (submitting.value || mailPaused.value) return
  if (!validateEmail()) {
    void nextTick(() => document.getElementById('forgot-email')?.focus())
    return
  }
  const hadButtonFocus = document.activeElement === submitButton.value
  hideToast()
  submitting.value = true
  sendFailure.value = null
  const address = normalizedEmail.value
  try {
    await authApi.forgotPassword(address)
    // The confirmation speaks of the address in the field: not when it was changed while the link went out.
    if (normalizedEmail.value !== address) return
    if (sent.value) showToast(t('recovery.sentAgain'))
    sent.value = true
  } catch (reason) {
    if (normalizedEmail.value === address) sendFailure.value = { reason }
  } finally {
    submitting.value = false
    if (hadButtonFocus) await restoreFocusIfDropped(() => submitButton.value)
  }
}
</script>
