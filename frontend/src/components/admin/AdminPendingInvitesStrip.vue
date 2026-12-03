<template>
  <DataNotice :error="invites.error.value" :error-title="t('adminUsers.invitesLoadFailed')" @retry="retryInvites" />
  <div
    v-if="!invites.error.value && pendingInvites.length"
    ref="stripRef"
    class="callout admin-users-invites"
    data-testid="admin-users-invites"
  >
    <IconGlyph name="mail" :size="16" />
    <div class="admin-list-head">
      <strong>{{ t('adminUsers.invitesPending', { count: pendingInvites.length }, pendingInvites.length) }}</strong>
      <span v-for="invite in pendingInvites" :key="invite.id" class="admin-users-invite">
        <span class="admin-meta">
          {{ t('adminUsers.inviteRow', { email: invite.email, sent: formatDateTime(invite.sentAt) }) }}
        </span>
        <span class="btn-group">
          <button
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="busy !== null"
            :aria-busy="busy?.invite.id === invite.id && busy.action === 'resend'"
            :aria-label="t('adminUsers.resendInviteLabel', { email: invite.email })"
            data-testid="admin-users-resend-invite"
            @click="resendInvite(invite)"
          >
            {{ t('adminUsers.resendInvite') }}
          </button>
          <button
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="busy !== null"
            :aria-busy="busy?.invite.id === invite.id && busy.action === 'cancel'"
            :aria-label="t('adminUsers.cancelInviteLabel', { email: invite.email })"
            data-testid="admin-users-cancel-invite"
            @click="cancelInvite(invite)"
          >
            {{ t('adminUsers.cancelInvite') }}
          </button>
        </span>
      </span>
    </div>
  </div>
  <!-- Under the strip, not in it: an invite accepted meanwhile leaves the strip, and the reason stays. -->
  <p
    v-if="actionError"
    ref="errorRef"
    class="field-error"
    role="alert"
    tabindex="-1"
    data-testid="admin-users-invite-error"
  >
    {{ actionError }}
  </p>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import { adminUsersApi } from '@/api/ops'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import type { ToastActionOptions } from '@/composables/useToast'
import { adminUsersMessages } from '@/plugins/adminUsersMessages'
import type { AdminInvite } from '@/types/ops'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatDateTime } from '@/utils/format'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

interface InviteChange {
  invite: AdminInvite
  action: 'resend' | 'cancel' | 'restore'
}

const emit = defineEmits<{
  toast: [message: string, action?: ToastActionOptions]
  hideToast: []
  /** Emitted when a 409 (already accepted) or 400 (already registered) shows the invitee already has an account so the parent can refresh the accounts list. */
  accepted: []
}>()

const { t } = useLocalMessages({ adminUsers: adminUsersMessages })

const isUnmounted = useIsUnmounted()

const invites = useResource(adminUsersApi.invites)
const resend = retryableSubmission()
const pendingInvites = computed(() => invites.data.value ?? [])
const busy = ref<InviteChange | null>(null)
const { failure: actionFailure, error: actionError } = useRequestFailure()
const stripRef = ref<HTMLElement | null>(null)
const errorRef = ref<HTMLElement | null>(null)

function retryInvites(): void {
  invites.data.value = null
  void invites.reload()
}

/** Called by the parent after Invite admin sends a fresh invitation. */
function reloadAfterInvite(): void {
  actionFailure.value = null
  void invites.reload()
}

defineExpose({ reloadAfterInvite })

/** An uncertain write is checked against the specific invitation and the link's original send time. */
async function verifyChange(pending: InviteChange, done: () => void, stale: () => boolean): Promise<void> {
  const actual = await adminUsersApi.inviteStatus(pending.invite.id).catch(() => null)
  if (stale()) return
  await invites.reload()
  if (stale()) return

  const sameLink = actual?.sentAt === pending.invite.sentAt
  const confirmed =
    pending.action === 'cancel'
      ? actual?.state === 'CANCELLED' && sameLink
      : actual?.state === 'PENDING' && (pending.action === 'restore' ? sameLink : !sameLink)
  if (confirmed) {
    done()
  } else {
    actionFailure.value = { reason: null, fallback: () => t('adminUsers.inviteUnconfirmed') }
    if (actual?.state === 'REGISTERED') emit('accepted')
  }
}

async function changeInvite(
  pending: InviteChange,
  change: () => Promise<unknown>,
  done: () => void,
  errorKey: string,
): Promise<void> {
  if (busy.value !== null) return
  const sessionVersion = getAuthSessionVersion()
  const stale = () => isUnmounted() || sessionVersion !== getAuthSessionVersion()
  emit('hideToast')
  busy.value = pending
  actionFailure.value = null
  try {
    await change()
    if (stale()) return
    await invites.reload()
    if (stale()) return
    done()
  } catch (failure) {
    if (stale()) return
    if (isWriteOutcomeUnknown(failure)) {
      await verifyChange(pending, done, stale)
      return
    }
    actionFailure.value = { reason: failure, fallback: () => t(errorKey) }
    // Gone (404), conflict (409: accepted or expired), or already registered (400): refresh the strip.
    const status = apiErrorStatus(failure)
    const alreadyRegistered = status === 400 && hasServerMessage(failure, SERVER_MESSAGE.EMAIL_ALREADY_REGISTERED)
    const alreadyAccepted = status === 409 && hasServerMessage(failure, SERVER_MESSAGE.INVITE_ACCEPTED)
    if (status === 404 || status === 409 || alreadyRegistered) await invites.reload()
    if (stale()) return
    // Only an accepted/registered invite adds an account to the users table; an expired invite does not.
    if (alreadyAccepted || alreadyRegistered) emit('accepted')
  } finally {
    if (!isUnmounted()) {
      busy.value = null
      void restoreFocusIfDropped(
        () =>
          stripRef.value?.querySelector<HTMLButtonElement>('button:not(:disabled)') ??
          errorRef.value ??
          document.getElementById('main-content'),
        () => !isUnmounted(),
        { preventScroll: true },
      )
    }
  }
}

function resendInvite(invite: AdminInvite): Promise<void> {
  return changeInvite(
    { invite, action: 'resend' },
    () => resend.send(invite.id, (key) => adminUsersApi.invite(invite.email, key)),
    () => {
      resend.reset()
      emit('toast', t('adminUsers.inviteResent'))
    },
    'adminUsers.resendInviteFailed',
  )
}

/** Cancelling runs at once: its link stops working, and Undo in the toast brings the same link back (X1.19). */
function cancelInvite(invite: AdminInvite): Promise<void> {
  return changeInvite(
    { invite, action: 'cancel' },
    () => adminUsersApi.cancelInvite(invite.id),
    () =>
      emit('toast', t('adminUsers.inviteCancelled'), {
        label: t('common.undo'),
        run: () => void restoreInvite(invite),
      }),
    'adminUsers.cancelInviteFailed',
  )
}

function restoreInvite(invite: AdminInvite): Promise<void> {
  return changeInvite(
    { invite, action: 'restore' },
    () => adminUsersApi.restoreInvite(invite.id),
    () => emit('toast', t('adminUsers.inviteRestored')),
    'adminUsers.restoreInviteFailed',
  )
}
</script>
