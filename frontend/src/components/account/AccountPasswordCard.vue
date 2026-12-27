<template>
  <section class="panel account-card" aria-labelledby="account-password-title">
    <h2 id="account-password-title" class="card-title">{{ t('account.passwordTitle') }}</h2>
    <form id="account-password-form" class="form-grid" novalidate @submit.prevent="changePassword">
      <div v-for="field in PASSWORD_FIELDS" :key="field.key" class="field">
        <label :for="`account-${field.key}`">
          {{ t(field.label) }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          :id="`account-${field.key}`"
          v-model="password[field.key]"
          class="input"
          :type="showPasswords ? 'text' : 'password'"
          :readonly="changingPassword"
          :autocomplete="field.autocomplete"
          spellcheck="false"
          autocapitalize="off"
          autocorrect="off"
          required
          :aria-invalid="Boolean(passwordErrors[field.key])"
          :aria-describedby="describedBy(field.key)"
        />
        <p v-if="field.key === 'newPassword'" id="account-newPassword-hint" class="field-hint">
          {{ t('common.passwordHint') }}
        </p>
        <p v-if="passwordErrors[field.key]" :id="`account-${field.key}-error`" class="field-error" role="alert">
          {{ t(passwordErrors[field.key]!) }}
        </p>
        <RouterLink v-if="field.key === 'currentPassword'" class="btn btn-link account-forgot" to="/forgot-password">
          {{ t('account.forgotPassword') }}
        </RouterLink>
      </div>
      <p class="callout">
        <IconGlyph name="info" :size="18" />
        <span>{{ t('account.passwordSignOutNote') }}</span>
      </p>
      <div v-if="passwordError" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ passwordError }}</span>
        <button
          v-if="outcomeUnknown"
          ref="signInButton"
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="signingOut"
          data-testid="account-password-signin"
          @click="emit('signIn')"
        >
          {{ t('account.signOut') }}
        </button>
      </div>
      <div class="account-password-actions">
        <label class="choice is-centered">
          <input v-model="showPasswords" type="checkbox" />
          <span>{{ t('account.showPasswords') }}</span>
        </label>
        <button
          ref="submitButton"
          class="btn btn-primary"
          type="submit"
          :disabled="changingPassword || !canChangePassword"
          :aria-busy="changingPassword"
          data-testid="account-change-password"
        >
          {{ changingPassword ? t('account.changingPassword') : t('account.changePassword') }}
        </button>
      </div>
    </form>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { accountOpsApi } from '@/api/ops'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { reloadHintSettings } from '@/composables/useHintSettings'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { accountMessages } from '@/plugins/accountMessages'
import { useAuthStore } from '@/stores/auth'
import { hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import {
  isBlankPassword,
  validatePasswordChange,
  type PasswordChangeErrors,
  type PasswordChangeForm,
} from '@/utils/password'

const PASSWORD_FIELDS = [
  { key: 'currentPassword', label: 'account.currentPassword', autocomplete: 'current-password' },
  { key: 'newPassword', label: 'account.newPassword', autocomplete: 'new-password' },
  { key: 'confirmPassword', label: 'account.confirmPassword', autocomplete: 'new-password' },
] as const satisfies readonly { key: keyof PasswordChangeForm; label: string; autocomplete: string }[]

const props = defineProps<{ signingOut: boolean; disabled: boolean }>()
const emit = defineEmits<{ saving: [result: Promise<boolean>]; changed: []; signIn: [] }>()

const { t } = useLocalMessages({ account: accountMessages })
const auth = useAuthStore()

const { isUnmounted, captureSession } = useStaleGuard()

const emptyPassword: PasswordChangeForm = { currentPassword: '', newPassword: '', confirmPassword: '' }
const password = reactive({ ...emptyPassword })
const passwordErrors = ref<PasswordChangeErrors>({})
const { failure: passwordFailure, error: passwordError } = useRequestFailure((reason) =>
  isWriteOutcomeUnknown(reason)
    ? t('account.passwordUnconfirmed')
    : resolveApiError(reason, t('account.passwordError')),
)
const outcomeUnknown = computed(
  () => passwordFailure.value !== null && isWriteOutcomeUnknown(passwordFailure.value.reason),
)
const showPasswords = ref(false)
const changingPassword = ref(false)
defineExpose({ changingPassword })
const signInButton = ref<HTMLButtonElement | null>(null)
const submitButton = ref<HTMLButtonElement | null>(null)

/** Change password waits for all three fields, and for another current password after a wrong one. */
const canChangePassword = computed(
  () =>
    !props.disabled &&
    !props.signingOut &&
    !outcomeUnknown.value &&
    passwordErrors.value.currentPassword !== 'account.currentPasswordWrong' &&
    PASSWORD_FIELDS.every((field) => !isBlankPassword(password[field.key])),
)

watch(
  () => ({ ...password }),
  (next, previous) => {
    passwordFailure.value = null
    const errors = passwordErrors.value
    for (const { key } of PASSWORD_FIELDS) {
      if (next[key] !== previous[key]) delete errors[key]
    }
    if (errors.newPassword === 'account.sameAsCurrent' && next.newPassword !== next.currentPassword) {
      delete errors.newPassword
    }
    if (next.confirmPassword === next.newPassword) delete errors.confirmPassword
  },
)

function describedBy(key: keyof PasswordChangeForm): string | undefined {
  const ids = [
    key === 'newPassword' ? 'account-newPassword-hint' : '',
    passwordErrors.value[key] ? `account-${key}-error` : '',
  ]
  return ids.filter(Boolean).join(' ') || undefined
}

async function changePassword(): Promise<void> {
  if (changingPassword.value || !canChangePassword.value) return
  passwordErrors.value = validatePasswordChange(password)
  passwordFailure.value = null
  const invalidField = PASSWORD_FIELDS.find(({ key }) => passwordErrors.value[key])
  if (invalidField) {
    await nextTick()
    document.getElementById(`account-${invalidField.key}`)?.focus()
    return
  }

  // The next page must capture the replacement session, even if navigation starts during the write.
  emit('saving', savePassword())
}

async function savePassword(): Promise<boolean> {
  changingPassword.value = true
  const { session, sessionEnded, isStale } = captureSession()
  try {
    const response = await accountOpsApi.changePassword({ ...password })
    if (sessionEnded() || !auth.replaceAccessToken(response.token, session)) return true
    if (auth.roles.includes('STUDENT')) void reloadHintSettings()
    if (isUnmounted()) {
      // Account cannot handle the changed event, but the server still retired the old link.
      auth.setEmailChangePending(false)
      return true
    }
    Object.assign(password, emptyPassword)
    showPasswords.value = false
    emit('changed')
  } catch (reason) {
    if (isStale()) return true
    if (hasServerMessage(reason, SERVER_MESSAGE.WRONG_CURRENT_PASSWORD)) {
      passwordErrors.value.currentPassword = 'account.currentPasswordWrong'
    } else {
      passwordFailure.value = { reason }
    }
  } finally {
    if (!isUnmounted()) changingPassword.value = false
  }

  if (passwordErrors.value.currentPassword) {
    await nextTick()
    if (!isUnmounted()) document.getElementById('account-currentPassword')?.focus()
  } else {
    await restoreFocusIfDropped(
      () =>
        passwordFailure.value
          ? (signInButton.value ?? submitButton.value)
          : document.getElementById('account-currentPassword'),
      () => !isUnmounted(),
    )
  }
  return !passwordErrors.value.currentPassword && !passwordFailure.value
}
</script>
