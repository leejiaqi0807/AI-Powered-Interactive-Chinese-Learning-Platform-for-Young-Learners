<template>
  <DataNotice :error="invites.error.value" :error-title="t('adminUsers.invitesLoadFailed')" @retry="retryInvites" />
  <div
    v-if="!invites.error.value && listed.length"
    ref="stripRef"
    class="callout admin-users-invites"
    data-testid="admin-users-invites"
  >
    <IconGlyph name="mail" :size="16" />
    <div class="admin-list-head">
      <strong>{{
        pendingCount
          ? t('adminUsers.invitesPending', { count: pendingCount }, pendingCount)
          : t('adminUsers.invitesExpired', listed.length)
      }}</strong>
      <span v-for="invite in listed" :key="invite.id" class="admin-users-invite">
        <span class="admin-meta">
          {{
            invite.expired
              ? t('adminUsers.inviteExpiredRow', { email: invite.email, expired: formatDateTime(invite.expiresAt) })
              : t('adminUsers.inviteRow', { email: invite.email, sent: formatDateTime(invite.sentAt) })
          }}
        </span>
        <span class="btn-group">
          <button
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="mailPaused || busy !== null"
            :aria-busy="busy?.id === invite.id && busy.action === 'resend'"
            :aria-label="t('adminUsers.resendInviteLabel', { email: invite.email })"
            data-testid="admin-users-resend-invite"
            @click="changeInvite(invite, 'resend')"
          >
            {{ t('adminUsers.resendInvite') }}
          </button>
          <button
            v-if="!invite.expired"
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="busy !== null"
            :aria-busy="busy?.id === invite.id && busy.action === 'cancel'"
            :aria-label="t('adminUsers.cancelInviteLabel', { email: invite.email })"
            data-testid="admin-users-cancel-invite"
            @click="changeInvite(invite, 'cancel')"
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

import { adminUsersApi } from '@/api/ops'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { adminUsersMessages } from '@/plugins/adminUsersMessages'
import type { AdminInvite } from '@/types/ops'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatDateTime, parseDate } from '@/utils/format'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

type InviteAction = 'resend' | 'cancel' | 'restore'
type ListedInvite = AdminInvite & { expired: boolean }
const props = defineProps<{ mailPaused: boolean }>()

const emit = defineEmits<{
  toast: [message: string, action?: { readonly label: string; readonly run: () => void }]
  hideToast: []
  /**
   * The invitee turned out to have an account (the invite was accepted, or the address is already registered), so the
   * parent can refresh the accounts list.
   */
  accepted: []
}>()

const { t } = useLocalMessages({ adminUsers: adminUsersMessages })

const { isUnmounted, guardRequest } = useStaleGuard()

const invites = useResource(adminUsersApi.invites)
const resend = retryableSubmission()
/** Also the invites nobody used in time: the mail may never have arrived. Their link is dead, so they can only go out again. */
const listed = computed(() =>
  (invites.data.value ?? []).map((invite) => ({
    ...invite,
    expired: (parseDate(invite.expiresAt)?.getTime() ?? Infinity) <= Date.now(),
  })),
)
const pendingCount = computed(() => listed.value.filter((invite) => !invite.expired).length)
const busy = ref<{ id: number; action: InviteAction } | null>(null)
const { failure: actionFailure, error: actionError } = useRequestFailure()
const stripRef = ref<HTMLElement | null>(null)
const errorRef = ref<HTMLElement | null>(null)

function retryInvites(): void {
  void invites.clearAndReload()
}

/**
 * Refresh the list after a new invitation or a conflict in the invite dialog, and once an admin is deactivated, which
 * cancels the invites they sent.
 */
function reloadAfterInvite(): void {
  actionFailure.value = null
  void invites.reload()
}

defineExpose({ reloadAfterInvite })

async function submitInviteChange(
  { id, email, sentAt, expired }: ListedInvite,
  action: InviteAction,
  stale: () => boolean,
): Promise<boolean> {
  try {
    // The server sends a link again only while it works. After that it is a new invitation.
    if (action === 'resend')
      await resend.send(sentAt, (key) => adminUsersApi.invite(email, key, expired ? undefined : sentAt), id)
    else if (action === 'cancel') await adminUsersApi.cancelInvite(id, sentAt)
    else await adminUsersApi.restoreInvite(id, sentAt)
  } catch (failure) {
    if (stale()) return false
    if (!isWriteOutcomeUnknown(failure)) {
      actionFailure.value = { reason: failure, fallback: () => t(`adminUsers.${action}InviteFailed`) }
      const status = apiErrorStatus(failure)
      if (action === 'resend' && status === 409) resend.reset(id)
      const registered = status === 400 && hasServerMessage(failure, SERVER_MESSAGE.EMAIL_ALREADY_REGISTERED)
      const accepted = status === 409 && hasServerMessage(failure, SERVER_MESSAGE.INVITE_ACCEPTED)
      if (status === 404 || status === 409 || registered) await invites.reload()
      if (!stale() && (accepted || registered)) emit('accepted')
      return false
    }

    // A cancellation or undo must affect the original link. A resend must issue a different one.
    const actual = await adminUsersApi.inviteStatus(id).catch(() => null)
    if (stale()) return false
    const expectedState = action === 'cancel' ? 'CANCELLED' : 'PENDING'
    const expectedLink = action === 'resend' ? actual?.sentAt !== sentAt : actual?.sentAt === sentAt
    if (actual?.state !== expectedState || !actual.sentAt || !expectedLink) {
      await invites.reload()
      if (stale()) return false
      actionFailure.value = { reason: null, fallback: () => t('adminUsers.inviteUnconfirmed') }
      if (actual?.state === 'REGISTERED') emit('accepted')
      return false
    }
  }
  return true
}

async function changeInvite(invite: ListedInvite, action: InviteAction): Promise<void> {
  if (busy.value !== null || (props.mailPaused && action === 'resend')) return
  const stale = guardRequest()
  emit('hideToast')
  busy.value = { id: invite.id, action }
  actionFailure.value = null
  try {
    if (!(await submitInviteChange(invite, action, stale)) || stale()) return
    await invites.reload()
    if (stale()) return
    if (action === 'cancel') {
      emit('toast', t('adminUsers.inviteCancelled'), {
        label: t('common.undo'),
        run: () => {
          if (!stale()) void changeInvite(invite, 'restore')
        },
      })
    } else if (action === 'resend') {
      resend.reset(invite.id)
      emit('toast', t('adminUsers.inviteResent'))
    } else {
      emit('toast', t('adminUsers.inviteRestored'))
    }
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
</script>
