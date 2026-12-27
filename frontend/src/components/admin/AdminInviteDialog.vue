<template>
  <AppOverlay
    :title="t('adminUsers.inviteAdmin')"
    :subtitle="t('adminUsers.inviteIntro')"
    :busy="inviting"
    test-id="admin-users-invite-dialog"
    @close="emit('close')"
  >
    <EmailPausedNotice
      v-if="mailPaused && !inviting"
      :checking="checkingMail"
      :message="t('adminUsers.invitesPaused')"
      @check="emit('checkMail')"
    />
    <form id="admin-users-invite-form" class="form-grid" novalidate @submit.prevent="sendInvite">
      <div class="field">
        <label class="field-label" for="admin-users-invite-email">
          {{ t('adminUsers.inviteEmail') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          id="admin-users-invite-email"
          ref="inviteField"
          v-model="inviteEmail"
          class="input"
          type="email"
          autocomplete="off"
          :maxlength="EMAIL_MAX_LENGTH"
          required
          data-autofocus
          :disabled="inviting"
          :placeholder="EMAIL_EXAMPLE"
          :aria-invalid="Boolean(inviteError)"
          :aria-describedby="
            inviteProblem ? 'admin-users-invite-error admin-users-invite-hint' : 'admin-users-invite-hint'
          "
          data-testid="admin-users-invite-email"
          @blur="validateInvite"
        />
        <p id="admin-users-invite-hint" class="field-hint">{{ t('adminUsers.inviteEmailHint') }}</p>
        <p v-if="inviteProblem" id="admin-users-invite-error" class="field-error" role="alert">
          {{ inviteProblem }}
        </p>
      </div>
    </form>
    <template #footer>
      <!-- A press on a footer button leaves focus in the field: its check on blur would move the footer mid-click. -->
      <button class="btn btn-secondary" type="button" :disabled="inviting" @mousedown.prevent @click="emit('close')">
        {{ t('common.cancel') }}
      </button>
      <button
        class="btn btn-primary"
        type="submit"
        form="admin-users-invite-form"
        :disabled="inviting || mailPaused || Boolean(inviteError)"
        :aria-busy="inviting"
        data-testid="admin-users-send-invite"
        @mousedown.prevent
      >
        <IconGlyph name="send" :size="16" />
        <span>{{ t('adminUsers.sendInvite') }}</span>
      </button>
    </template>
  </AppOverlay>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { adminUsersApi } from '@/api/ops'
import AppOverlay from '@/components/common/AppOverlay.vue'
import EmailPausedNotice from '@/components/common/EmailPausedNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { adminUsersMessages } from '@/plugins/adminUsersMessages'
import { apiErrorStatus, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { EMAIL_MAX_LENGTH, isValidEmail, normalizeEmail } from '@/utils/email'
import { restoreFocusIfDropped } from '@/utils/focus'
import { retryableSubmission } from '@/utils/retryableSubmission'

/**
 * Invite admin (A2.07): the e-mail address to invite, checked when the field is left and when the invite is sent;
 * `sent` names the address the invite went to. The page mounts it for one opening, so each opening starts empty.
 */
const props = defineProps<{ mailPaused: boolean; checkingMail: boolean }>()
const emit = defineEmits<{ close: []; sent: [email: string]; conflict: []; checkMail: [] }>()

/** The field's placeholder, and the shape its error asks for ("@" cannot be written in a message). */
const EMAIL_EXAMPLE = 'name@example.com'

const { t } = useLocalMessages({ adminUsers: adminUsersMessages })

const inviteEmail = ref('')
const inviteField = ref<HTMLInputElement | null>(null)
const normalizedEmail = computed(() => normalizeEmail(inviteEmail.value))
/** What is wrong with the address as typed: shown under the field, and Send invite waits until it is fixed. */
const { error: inviteError, validate: validateInvite } = useFieldCheck(normalizedEmail, (email) => {
  if (!email) return t('adminUsers.inviteEmailMissing')
  return isValidEmail(email) ? null : t('adminUsers.inviteEmailInvalid', { example: EMAIL_EXAMPLE })
})
/** The outcome of sending the invite, announced separately from address validation. */
const { failure: inviteFailure, error: sendError } = useRequestFailure((reason) =>
  isWriteOutcomeUnknown(reason)
    ? t('adminUsers.inviteSendUnconfirmed')
    : resolveApiError(reason, t('adminUsers.inviteFailed')),
)
const inviteProblem = computed(() => inviteError.value ?? sendError.value)
const submission = retryableSubmission()
const inviting = ref(false)
const { isUnmounted, guardRequest } = useStaleGuard()

watch(inviteEmail, () => {
  inviteFailure.value = null
})
watch(
  () => props.mailPaused,
  (paused) => {
    if (!paused) void restoreFocusIfDropped(() => inviteField.value)
  },
)

async function sendInvite(): Promise<void> {
  if (inviting.value || props.mailPaused) return
  inviteFailure.value = null
  if (!validateInvite()) {
    inviteField.value?.focus()
    return
  }
  const email = normalizedEmail.value
  const isStale = guardRequest()
  inviting.value = true
  try {
    await submission.send(email, (id) => adminUsersApi.invite(email, id))
    if (isStale()) return
    emit('sent', email)
  } catch (failure) {
    if (isStale()) return
    if (apiErrorStatus(failure) === 409) {
      submission.reset()
      emit('conflict')
    }
    inviteFailure.value = { reason: failure }
  } finally {
    if (!isUnmounted()) inviting.value = false
  }
}
</script>
