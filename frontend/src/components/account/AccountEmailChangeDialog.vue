<template>
  <AppOverlay :title="t('account.changeEmail')" :busy="sending" test-id="account-email-dialog" @close="emit('close')">
    <form id="account-email-form" class="form-grid" novalidate @submit.prevent="submit">
      <div class="field">
        <label for="account-new-email">
          {{ t('account.newEmail') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          id="account-new-email"
          v-model="form.newEmail"
          data-autofocus
          :readonly="sending"
          class="input"
          type="email"
          autocomplete="email"
          :maxlength="EMAIL_MAX_LENGTH"
          required
          :aria-invalid="Boolean(newEmailError) || errorTarget === 'email'"
          :aria-describedby="
            newEmailError ? 'account-new-email-error' : errorTarget === 'email' ? 'account-email-error' : undefined
          "
          @input="emailTouched = true"
          @blur="emailTouched && checkNewEmail()"
        />
        <p v-if="newEmailError" id="account-new-email-error" class="field-error" role="alert">
          {{ t(newEmailError) }}
        </p>
      </div>
      <div class="field">
        <label for="account-email-password">
          {{ t('account.passwordToConfirm') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <PasswordInput
          id="account-email-password"
          v-model="form.password"
          :readonly="sending"
          autocomplete="current-password"
          required
          :placeholder="t('account.passwordPlaceholder')"
          :aria-invalid="errorTarget === 'password'"
          :aria-describedby="errorTarget === 'password' ? 'account-email-error' : undefined"
        />
        <RouterLink class="btn btn-link account-forgot" to="/forgot-password">
          {{ t('account.forgotPassword') }}
        </RouterLink>
      </div>
      <div v-if="error" id="account-email-error" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ error }}</span>
      </div>
    </form>
    <template #footer>
      <button class="btn btn-secondary" type="button" :disabled="sending" @mousedown.prevent @click="emit('close')">
        {{ t('common.cancel') }}
      </button>
      <button
        class="btn btn-primary"
        type="submit"
        form="account-email-form"
        :disabled="sending || !canSend"
        :aria-busy="sending"
        data-testid="account-email-send"
      >
        {{ sending ? t('common.sending') : t('account.sendLink') }}
      </button>
    </template>
  </AppOverlay>
</template>

<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { accountOpsApi } from '@/api/ops'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PasswordInput from '@/components/common/PasswordInput.vue'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { accountMessages } from '@/plugins/accountMessages'
import { useAuthStore } from '@/stores/auth'
import type { AccountSettingsResponse, EmailChangeResponse } from '@/types/ops'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { EMAIL_MAX_LENGTH, isValidEmail, normalizeEmail } from '@/utils/email'
import { isBlankPassword, passwordEncodingIssue } from '@/utils/password'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

const props = defineProps<{
  currentEmail: string
  pendingChangeId: number | null
}>()
const emit = defineEmits<{
  close: []
  requested: [change: EmailChangeResponse]
  refreshed: [change: AccountSettingsResponse]
}>()

const { t } = useLocalMessages({ account: accountMessages })

const auth = useAuthStore()
const { isUnmounted, captureSession } = useStaleGuard()

const sending = ref(false)
const failure = shallowRef<{ message: () => string; target?: 'email' | 'password' } | null>(null)
const error = computed(() => failure.value?.message())
const errorTarget = computed(() => failure.value?.target)
const emailTouched = ref(false)
const form = reactive({ newEmail: '', password: '' })
const normalizedEmail = computed(() => normalizeEmail(form.newEmail))

function newEmailIssue(address: string): string | null {
  if (!isValidEmail(address)) return 'common.emailInvalid'
  return address === props.currentEmail.toLowerCase() ? 'account.newEmailSame' : null
}

const { error: newEmailError, validate: checkNewEmail } = useFieldCheck(normalizedEmail, newEmailIssue)
const canSend = computed(() => !newEmailIssue(normalizedEmail.value) && !isBlankPassword(form.password))

watch(form, () => {
  failure.value = null
})

/** A request with no response is confirmed only by a new link for the submitted address. */
async function reconcileRequest(requestedEmail: string, sessionEnded: () => boolean): Promise<void> {
  const latest = await accountOpsApi.settings().catch(() => null)
  if (sessionEnded()) return
  if (isUnmounted()) {
    if (latest?.pendingEmail) auth.setEmailChangePending(true)
    return
  }
  const id = latest?.pendingChangeId
  if (id && id !== props.pendingChangeId && latest.pendingEmail === requestedEmail) {
    emit('requested', { pendingEmail: requestedEmail, pendingChangeId: id })
  } else {
    failure.value = { message: () => t('account.emailRequestUnconfirmed', { email: requestedEmail }) }
  }
}

function rejectedField(reason: unknown): 'email' | 'password' | undefined {
  if (hasServerMessage(reason, SERVER_MESSAGE.WRONG_CURRENT_PASSWORD)) return 'password'
  if (hasServerMessage(reason, SERVER_MESSAGE.EMAIL_ALREADY_REGISTERED)) return 'email'
  return undefined
}

async function submit(): Promise<void> {
  if (sending.value || !canSend.value) return
  if (passwordEncodingIssue(form.password)) {
    failure.value = { message: () => t('account.currentPasswordWrong'), target: 'password' }
    return
  }
  const { sessionEnded } = captureSession()
  const requestedEmail = normalizedEmail.value
  sending.value = true
  failure.value = null
  try {
    const result = await accountOpsApi.requestEmailChange(
      { newEmail: requestedEmail, currentPassword: form.password },
      props.pendingChangeId,
    )
    if (sessionEnded()) return
    // A link can still be confirmed after the owner has left Account.
    if (isUnmounted()) auth.setEmailChangePending(true)
    else emit('requested', result)
  } catch (reason) {
    if (sessionEnded()) return
    if (apiErrorStatus(reason) === 409) {
      const latest = await accountOpsApi.settings().catch(() => null)
      if (sessionEnded() || isUnmounted()) return
      if (latest) emit('refreshed', latest)
      failure.value = {
        message: () => {
          const conflict = resolveApiError(reason, t('account.emailError'))
          if (!latest) return conflict
          const current = latest.pendingEmail
            ? t('account.emailPending', { email: latest.pendingEmail })
            : t('account.noPendingEmailChange')
          return conflict + ' ' + current
        },
      }
    } else if (isWriteOutcomeUnknown(reason)) {
      await reconcileRequest(requestedEmail, sessionEnded)
    } else if (!isUnmounted()) {
      failure.value = { message: () => resolveApiError(reason, t('account.emailError')), target: rejectedField(reason) }
    }
  } finally {
    if (!isUnmounted()) sending.value = false
  }
}
</script>
