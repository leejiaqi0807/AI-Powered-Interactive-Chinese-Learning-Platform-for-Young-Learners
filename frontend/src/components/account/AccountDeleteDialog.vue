<template>
  <AppOverlay
    theme="account"
    role="alertdialog"
    :title="t('account.deleteAccount')"
    :subtitle="unconfirmedVersion === null ? t('account.deleteDialogSubtitle') : undefined"
    :described-by-id="warningId"
    :busy="busy"
    test-id="account-delete-dialog"
    @close="emit('close')"
  >
    <p v-if="unconfirmedVersion !== null" :id="warningId" class="callout" role="alert">
      {{ t('account.deleteUnconfirmed') }}
    </p>
    <p v-else :id="warningId" class="callout is-danger">
      <IconGlyph name="alert" :size="18" />
      <span>{{ t('account.deleteCopy') }}</span>
    </p>
    <form v-if="unconfirmedVersion === null" id="account-delete-form" novalidate @submit.prevent="deleteAccount">
      <div class="field">
        <label for="account-delete-confirm">
          {{ t('account.typeToConfirm', { email: currentEmail })
          }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          id="account-delete-confirm"
          v-model="confirmText"
          data-autofocus
          :readonly="busy"
          class="input"
          type="email"
          autocomplete="off"
          spellcheck="false"
          required
        />
      </div>
    </form>
    <div v-if="error" class="callout is-danger" role="alert">
      <IconGlyph name="alert" :size="18" />
      <span>{{ error }}</span>
    </div>
    <template #footer>
      <button class="btn btn-secondary" type="button" :disabled="busy" @click="emit('close')">
        {{ t(unconfirmedVersion === null ? 'common.cancel' : 'common.close') }}
      </button>
      <button
        v-if="unconfirmedVersion !== null"
        ref="signOutButton"
        class="btn btn-primary"
        type="button"
        :disabled="busy"
        :aria-busy="busy"
        data-testid="account-delete-signin"
        @click="goToSignIn"
      >
        {{ t('account.signOut') }}
      </button>
      <button
        v-else
        class="btn btn-danger"
        type="submit"
        form="account-delete-form"
        :disabled="!confirmed || busy"
        :aria-busy="busy"
        data-testid="account-delete-confirm"
      >
        <IconGlyph name="trash" :size="16" />
        {{ busy ? t('account.deleting') : t('account.deleteForever') }}
      </button>
    </template>
  </AppOverlay>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { accountOpsApi } from '@/api/ops'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { finishSessionEndNavigation, openSessionDestination } from '@/composables/usePageNavigation'
import { accountMessages } from '@/plugins/accountMessages'
import { useAuthStore } from '@/stores/auth'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'

const props = defineProps<{
  currentEmail: string
}>()
const emit = defineEmits<{ close: [] }>()

const { t } = useLocalMessages({ account: accountMessages })
const auth = useAuthStore()
const router = useRouter()
const isUnmounted = useIsUnmounted()
const warningId = `${useId()}-warning`

const confirmText = ref('')
const error = ref<string | null>(null)
const busy = ref(false)
const unconfirmedVersion = ref<number | null>(null)
const signOutButton = ref<HTMLButtonElement | null>(null)
const confirmed = computed(() => confirmText.value.trim().toLowerCase() === props.currentEmail.toLowerCase())

watch(confirmText, () => {
  error.value = null
})

async function deleteAccount(): Promise<void> {
  if (!confirmed.value || busy.value || unconfirmedVersion.value !== null) return
  busy.value = true
  error.value = null
  const version = getAuthSessionVersion()
  try {
    await accountOpsApi.deleteAccount(confirmText.value.trim())
    if (version !== getAuthSessionVersion()) return
    emit('close')
    auth.clearSessionInAllTabs()
    await openSessionDestination(router, { name: 'landing', query: { notice: 'account-deleted' } }, true)
  } catch (reason) {
    if (!isUnmounted() && version === getAuthSessionVersion()) {
      if (isWriteOutcomeUnknown(reason)) unconfirmedVersion.value = version
      else error.value = resolveApiError(reason, t('account.deleteError'))
    }
  } finally {
    if (!isUnmounted()) {
      busy.value = false
      if (unconfirmedVersion.value !== null)
        void restoreFocusIfDropped(
          () => signOutButton.value,
          () => !isUnmounted(),
        )
    }
  }
}

async function goToSignIn(): Promise<void> {
  if (busy.value || unconfirmedVersion.value === null) return
  if (unconfirmedVersion.value !== getAuthSessionVersion()) {
    emit('close')
    return
  }
  busy.value = true
  error.value = null
  try {
    if (await auth.logout()) await finishSessionEndNavigation(router, { name: 'auth' }, !isUnmounted())
  } catch (reason) {
    if (!isUnmounted()) error.value = resolveApiError(reason)
  } finally {
    if (!isUnmounted()) busy.value = false
  }
}
</script>
