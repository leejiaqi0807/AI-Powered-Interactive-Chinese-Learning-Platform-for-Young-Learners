<template>
  <AppOverlay
    theme="account"
    :title="t('account.changeEmail')"
    :busy="sending"
    test-id="account-email-dialog"
    @close="emit('close')"
  >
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
          maxlength="150"
          required
          :aria-invalid="Boolean(newEmailError) || errorTarget === 'email'"
          :aria-describedby="
            newEmailError ? 'account-new-email-error' : errorTarget === 'email' ? 'account-email-error' : undefined
          "
          @input="emailTouched = true"
          @blur="onEmailBlur"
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
import { computed, reactive, ref, watch } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { accountOpsApi } from '@/api/ops'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PasswordInput from '@/components/common/PasswordInput.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { accountMessages } from '@/plugins/accountMessages'
import { hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { isValidEmail } from '@/utils/email'
import { isBlankPassword, isWithinPasswordByteLimit } from '@/utils/password'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

const props = defineProps<{
  currentEmail: string
}>()
const emit = defineEmits<{ close: []; requested: [pendingEmail: string] }>()

const { t } = useLocalMessages({ account: accountMessages })

const isUnmounted = useIsUnmounted()

const sending = ref(false)
const error = ref<string | null>(null)
const errorTarget = ref<'email' | 'password' | null>(null)
const emailTouched = ref(false)
const form = reactive({ newEmail: '', password: '' })
const normalizedEmail = computed(() => form.newEmail.trim().toLowerCase())

function newEmailIssue(address: string): string | null {
  if (!isValidEmail(address)) return 'account.newEmailInvalid'
  return address === props.currentEmail.toLowerCase() ? 'account.newEmailSame' : null
}

const { error: newEmailError, validate: checkNewEmail } = useFieldCheck(normalizedEmail, newEmailIssue)
const canSend = computed(() => !newEmailIssue(normalizedEmail.value) && !isBlankPassword(form.password))

function onEmailBlur(): void {
  if (emailTouched.value || normalizedEmail.value) checkNewEmail()
}

watch(form, () => {
  error.value = null
  errorTarget.value = null
})

async function submit(): Promise<void> {
  if (sending.value || !canSend.value) return
  if (!isWithinPasswordByteLimit(form.password)) {
    error.value = t('account.currentPasswordWrong')
    errorTarget.value = 'password'
    return
  }
  const version = getAuthSessionVersion()
  const requestedEmail = normalizedEmail.value
  sending.value = true
  error.value = null
  errorTarget.value = null
  try {
    const result = await accountOpsApi.requestEmailChange({
      newEmail: requestedEmail,
      currentPassword: form.password,
    })
    if (isUnmounted() || version !== getAuthSessionVersion()) return
    emit('requested', result.pendingEmail)
  } catch (reason) {
    if (isUnmounted() || version !== getAuthSessionVersion()) return
    if (isWriteOutcomeUnknown(reason)) {
      const latest = await accountOpsApi.settings().catch(() => null)
      if (isUnmounted() || version !== getAuthSessionVersion()) return
      if (latest?.pendingEmail === requestedEmail) emit('requested', requestedEmail)
      else error.value = t('account.emailRequestUnconfirmed', { email: requestedEmail })
    } else {
      error.value = resolveApiError(reason, t('account.emailError'))
      if (hasServerMessage(reason, SERVER_MESSAGE.WRONG_CURRENT_PASSWORD)) errorTarget.value = 'password'
      else if (hasServerMessage(reason, SERVER_MESSAGE.EMAIL_ALREADY_REGISTERED)) errorTarget.value = 'email'
    }
  } finally {
    if (!isUnmounted()) sending.value = false
  }
}
</script>
