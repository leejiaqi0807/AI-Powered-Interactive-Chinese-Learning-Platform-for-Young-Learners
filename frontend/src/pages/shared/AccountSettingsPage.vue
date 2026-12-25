<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('account.pageTitle') }}</h1>
    <AppToast :message="toast" :action="toastAction" />

    <StatePanel
      v-if="loading"
      heading-tag="h2"
      tone="loading"
      spacious
      :title="t('account.loadingTitle')"
      :message="t('account.loadingHint')"
    />
    <StatePanel
      v-else-if="!settings"
      heading-tag="h2"
      tone="error"
      spacious
      :title="t('account.loadErrorTitle')"
      :message="error"
    >
      <!-- No other page of the workspace offers this, and it needs no settings: the session ends here in any case. -->
      <template #actions>
        <button class="btn btn-primary" type="button" @click="reloadAll">{{ t('common.retry') }}</button>
        <button
          class="btn btn-secondary"
          type="button"
          :disabled="signingOut"
          :aria-busy="signingOut"
          data-testid="account-sign-out"
          @click="signOut('/')"
        >
          <IconGlyph name="logout" :size="16" />
          {{ t('account.signOut') }}
        </button>
      </template>
    </StatePanel>

    <template v-else>
      <div class="account-layout">
        <div class="account-column">
          <section class="panel account-card" aria-labelledby="account-profile-title">
            <h2 id="account-profile-title" class="card-title">
              {{ isLearner ? t('account.profileLearner') : t('account.profileOther') }}
            </h2>

            <form id="account-profile-form" class="form-grid" novalidate @submit.prevent="saveProfile">
              <div class="field">
                <label for="account-name">
                  {{ t('account.name') }}<span class="required-mark" aria-hidden="true">*</span>
                </label>
                <input
                  id="account-name"
                  v-model="profile.name"
                  class="input"
                  autocomplete="name"
                  required
                  maxlength="120"
                  :aria-invalid="Boolean(nameError)"
                  :aria-describedby="nameError ? 'account-name-error' : undefined"
                  @blur="checkName"
                />
                <p v-if="nameError" id="account-name-error" class="field-error" role="alert">
                  {{ t(nameError) }}
                </p>
              </div>

              <div class="field">
                <label for="account-email">{{ t('account.email') }}</label>
                <div class="account-email-row">
                  <input
                    id="account-email"
                    class="input"
                    type="email"
                    :value="settings.email"
                    readonly
                    :aria-describedby="settings.pendingEmail ? 'account-email-pending' : undefined"
                  />
                  <button
                    ref="changeEmailButton"
                    class="btn btn-secondary"
                    type="button"
                    data-testid="account-change-email"
                    :disabled="emailBusy || settings.emailDeliveryAvailable === false"
                    :aria-describedby="settings.emailDeliveryAvailable === false ? 'account-email-paused' : undefined"
                    @click="emailDialogOpen = true"
                  >
                    {{ t('account.changeEmail') }}
                  </button>
                </div>
                <p v-if="settings.emailDeliveryAvailable === false" id="account-email-paused" class="field-hint">
                  {{ t('common.emailLinksPaused') }}
                </p>
                <!-- A change waits for its link: send it again, or cancel the change (its link stops working). -->
                <p v-if="settings.pendingEmail" class="field-hint" data-testid="account-email-pending">
                  <span id="account-email-pending">{{
                    t('account.emailPending', { email: settings.pendingEmail })
                  }}</span>
                  <span aria-hidden="true"> · </span>
                  <button
                    ref="resendEmailButton"
                    class="btn btn-link"
                    type="button"
                    :disabled="emailBusy || !settings.pendingChangeId || settings.emailDeliveryAvailable === false"
                    data-testid="account-email-resend"
                    @click="changePendingEmail('resend')"
                  >
                    {{ t('account.resendLink') }}
                  </button>
                  <span aria-hidden="true"> · </span>
                  <button
                    ref="cancelEmailButton"
                    class="btn btn-link"
                    type="button"
                    :disabled="emailBusy || !settings.pendingChangeId"
                    data-testid="account-email-cancel"
                    @click="changePendingEmail('cancel')"
                  >
                    {{ t('account.cancelChange') }}
                  </button>
                </p>
                <p v-if="pendingError" class="field-error" role="alert" data-testid="account-email-pending-error">
                  {{ pendingError }}
                </p>
              </div>

              <fieldset
                v-if="isLearner"
                class="field-set"
                :aria-describedby="dailyGoalResource.error.value ? 'account-goal-hint' : undefined"
              >
                <legend class="field-label">{{ t('common.dailyGoal') }}</legend>
                <FilterChips
                  ref="dailyGoalChips"
                  v-model="profile.dailyGoal"
                  :options="dailyGoalOptions"
                  :disabled="!dailyGoalResource.data.value"
                />
                <p v-if="dailyGoalResource.error.value" id="account-goal-hint" class="field-hint">
                  {{ t('account.dailyGoalUnavailable') }}
                  <span aria-hidden="true"> · </span>
                  <button
                    ref="dailyGoalRetryButton"
                    class="btn btn-link"
                    type="button"
                    :disabled="dailyGoalResource.loading.value"
                    data-testid="account-goal-retry"
                    @click="retryDailyGoal"
                  >
                    {{ t('common.retry') }}
                  </button>
                </p>
              </fieldset>

              <div
                v-if="profileFeedback.length"
                class="callout is-danger"
                role="alert"
                data-testid="account-save-error"
              >
                <IconGlyph name="alert" :size="18" />
                <div>
                  <p v-for="message in profileFeedback" :key="message">{{ message }}</p>
                </div>
              </div>
              <div class="form-actions">
                <button
                  ref="saveProfileButton"
                  class="btn btn-primary"
                  type="submit"
                  :disabled="changingPassword || savingProfile || !profile.name.trim() || !profileChanged"
                  :aria-busy="savingProfile"
                  data-testid="account-save"
                  @mousedown.prevent
                >
                  {{ savingProfile ? t('account.saving') : t('account.save') }}
                </button>
              </div>
            </form>
          </section>

          <HintSettingsCard v-if="isLearner" ref="hintCard" :disabled="changingPassword" @saved="showToast" />

          <section class="panel account-card" aria-labelledby="account-notifications-title">
            <h2 id="account-notifications-title" class="card-title">{{ t('account.notificationsTitle') }}</h2>
            <ul class="row-list is-flush account-preferences">
              <li v-if="isAdmin">
                <label class="row-list-copy account-preference-label" for="account-pref-daily-summary">
                  <span class="row-list-title">{{ t('account.dailySummaryTitle') }}</span>
                  <span class="row-list-meta">{{
                    t(settings.emailDeliveryAvailable ? 'account.dailySummaryHint' : 'account.dailySummaryPaused')
                  }}</span>
                </label>
                <span class="row-list-actions">
                  <span class="type-caption" aria-hidden="true">
                    {{ dailySummary ? t('account.on') : t('account.off') }}
                  </span>
                  <input
                    id="account-pref-daily-summary"
                    ref="dailySummarySwitch"
                    class="switch"
                    type="checkbox"
                    role="switch"
                    :checked="dailySummary"
                    :disabled="changingPassword || savingSummary"
                    data-testid="account-pref-daily-summary"
                    @change="toggleDailySummary(($event.target as HTMLInputElement).checked)"
                  />
                </span>
              </li>
              <li>
                <span class="row-list-copy">
                  <span class="row-list-title">{{ t('account.securityTitle') }}</span>
                  <span class="row-list-meta">{{
                    t(isLearner ? 'account.securityHintLearner' : 'account.securityHint')
                  }}</span>
                </span>
                <span class="tag">{{
                  t(settings.emailDeliveryAvailable ? 'account.alwaysOn' : 'account.deliveryPaused')
                }}</span>
              </li>
            </ul>
            <p v-if="preferencesError" class="field-error" role="alert">{{ preferencesError }}</p>
          </section>
        </div>

        <div class="account-column">
          <AccountPasswordCard
            ref="passwordCard"
            :signing-out="signingOut"
            :disabled="savingProfile || savingSummary || pendingBusy || !!hintCard?.saving"
            @changed="onPasswordChanged"
            @sign-in="signOut('/auth')"
          />

          <section class="panel account-card" aria-labelledby="account-device-title">
            <div class="account-device-copy">
              <h2 id="account-device-title" class="card-title">{{ t('account.deviceTitle') }}</h2>
              <p class="type-caption" data-testid="account-device">{{ deviceLine }}</p>
            </div>
            <!-- POST /auth/logout ends this browser's session only; a password change signs out the others. -->
            <p class="field-hint">{{ t('account.signOutHint') }}</p>
            <div class="form-actions">
              <RouterLink
                v-if="isAdmin && isLearner && !signingOut && !changingPassword"
                class="btn btn-secondary"
                data-testid="account-switch-workspace"
                :to="defaultRouteForRole(otherWorkspace)"
              >
                {{ t(otherWorkspace === 'ADMIN' ? 'account.openAdmin' : 'account.openLearner') }}
              </RouterLink>
              <button
                class="btn btn-secondary"
                type="button"
                :disabled="signingOut"
                :aria-busy="signingOut"
                data-testid="account-sign-out"
                @click="profileChanged ? askToLeave(() => void signOut('/')) : signOut('/')"
              >
                <IconGlyph name="logout" :size="16" />
                {{ t('account.signOut') }}
              </button>
            </div>
          </section>
        </div>
      </div>

      <section v-if="isLearner && !isAdmin" class="panel account-danger" aria-labelledby="account-danger-title">
        <div class="row-list-copy">
          <h2 id="account-danger-title" class="row-list-title">{{ t('account.dangerZone') }}</h2>
          <p class="row-list-meta">{{ t('account.dangerHint') }}</p>
        </div>
        <button
          class="btn btn-danger-soft"
          type="button"
          data-testid="account-delete"
          :disabled="changingPassword || signingOut"
          @click="deleteDialogOpen = true"
        >
          <IconGlyph name="trash" :size="16" />
          {{ t('account.deleteAccount') }}
        </button>
      </section>
      <!-- Admins cannot delete their own account; how an admin account ends is said here, not in a red zone. -->
      <p v-else-if="isAdmin" class="callout">
        <IconGlyph name="shield" :size="18" />
        <span>{{ t('account.adminDeleteNote') }}</span>
      </p>
      <!-- The site footer, which has these links too, belongs to the landing page. -->
      <nav :aria-label="t('account.aboutLabel')">
        <ul class="account-links">
          <li v-for="name in INFO_PAGES" :key="name">
            <RouterLink class="btn btn-link" :to="{ name }">{{ routeTitle({ name }) }}</RouterLink>
          </li>
        </ul>
      </nav>
    </template>

    <AccountEmailChangeDialog
      v-if="emailDialogOpen && settings"
      :current-email="settings.email"
      :pending-change-id="settings.pendingChangeId"
      @close="emailDialogOpen = false"
      @requested="onEmailChangeRequested"
    />

    <AccountDeleteDialog
      v-if="deleteDialogOpen && settings"
      :current-email="settings.email"
      @close="deleteDialogOpen = false"
    />
    <ConfirmDialog v-bind="leaveDialog" :message="t('account.leaveMessage')" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, toRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { getAuthSessionVersion } from '@/api/http'
import { xpApi } from '@/api/learn'
import { accountOpsApi } from '@/api/ops'
import AccountDeleteDialog from '@/components/account/AccountDeleteDialog.vue'
import AccountEmailChangeDialog from '@/components/account/AccountEmailChangeDialog.vue'
import AccountPasswordCard from '@/components/account/AccountPasswordCard.vue'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import FilterChips, { type FilterChipsHandle } from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import HintSettingsCard from '@/components/learn/HintSettingsCard.vue'
import { updateDailyGoal } from '@/composables/useDailyGoalPicker'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useGoalRewardText } from '@/composables/useGoalRewardText'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { finishSessionEndNavigation } from '@/composables/usePageNavigation'
import { onDataChange } from '@/composables/useProgressRefresh'
import { useDeferredReload, useRequestFailure, useResource } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { useWorkspaceRole } from '@/composables/useWorkspaceRole'
import { accountMessages } from '@/plugins/accountMessages'
import { appLocale } from '@/plugins/i18n'
import { routeTitle } from '@/router/pageTitle'
import { useAuthStore } from '@/stores/auth'
import type { UserRole } from '@/types/api'
import type { DailyGoalChange } from '@/types/learn'
import type { AccountSettingsResponse, EmailChangeResponse } from '@/types/ops'
import { apiErrorStatus, hasServerMessage, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatShortDate } from '@/utils/format'
import { defaultRouteForRole } from '@/utils/role'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import { safeGetItem, storageKeys } from '@/utils/storage'
import { dailyGoalChoices } from '@/utils/xpLevel'
import '@/styles/ops-account.css'

const BROWSERS = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
] as const

// iOS also says "like Mac OS X", and Android also says "Linux".
const SYSTEMS = [
  [/Windows/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
] as const

/** Help and what learners agreed to, for someone who is signed in. */
const INFO_PAGES = ['help', 'safety', 'privacy', 'terms', 'responsible-ai'] as const

const { t } = useLocalMessages({ account: accountMessages })
const withRewards = useGoalRewardText()
const auth = useAuthStore()
const router = useRouter()
const { toast, toastAction, showToast, hideToast } = useToast()

const isUnmounted = useIsUnmounted()

function canUpdatePage(version: number): boolean {
  return !isUnmounted() && version === getAuthSessionVersion()
}

// Keep the last roles during sign-out so controls don't change while the page is leaving.
const grantedRoles = computed<readonly UserRole[]>((previous) => (auth.roles.length ? auth.roles : (previous ?? [])))
const isLearner = computed(() => grantedRoles.value.includes('STUDENT'))
const isAdmin = computed(() => grantedRoles.value.includes('ADMIN'))
const workspace = useWorkspaceRole()
const otherWorkspace = computed(() => (workspace.value === 'ADMIN' ? 'STUDENT' : 'ADMIN'))

const {
  data: settings,
  loading,
  error,
  reload,
} = useResource(async () => {
  const version = getAuthSessionVersion()
  const marker = safeGetItem(storageKeys.emailChange)
  const account = await accountOpsApi.settings()
  if (!canUpdatePage(version)) return null
  // Another tab requested or cancelled a link during this read. Keep its marker and fetch the current row once.
  if (safeGetItem(storageKeys.emailChange) !== marker) return accountOpsApi.settings()
  auth.setEmailChangePending(Boolean(account.pendingEmail))
  return account
})
// The learn module serves the daily goal (learners only). Its control waits, disabled, for the goal; when the goal
// cannot be loaded it says so and the rest of the page works.
const dailyGoalResource = useResource(xpApi.dailyGoal, isLearner.value)
const sessionResource = useResource(accountOpsApi.session)
const dailyGoalChips = ref<FilterChipsHandle | null>(null)
const dailyGoalRetryButton = ref<HTMLButtonElement | null>(null)

watch(isLearner, (learner) => {
  if (learner && !dailyGoalResource.data.value && !dailyGoalResource.loading.value) {
    void dailyGoalResource.reload()
  }
})

async function retryDailyGoal(): Promise<void> {
  await dailyGoalResource.reload()
  await restoreFocusIfDropped(
    () => (dailyGoalResource.data.value ? () => dailyGoalChips.value?.focusSelected() : dailyGoalRetryButton.value),
    () => !isUnmounted(),
  )
}

const profile = reactive<{ name: string; dailyGoal: number | null }>({ name: '', dailyGoal: null })
const dailySummary = ref(false)

const dailyGoalOptions = computed(() => dailyGoalChoices(t, 'account-goal'))

watch(
  settings,
  (value) => {
    if (!value) return
    profile.name = value.fullName
    dailySummary.value = Boolean(value.notifications.reviewQueues)
  },
  { once: true },
)

function reloadAll(): void {
  void reload()
  if (isLearner.value && dailyGoalResource.error.value) void dailyGoalResource.reload()
  if (sessionResource.error.value) void sessionResource.reload()
}

/** "Chrome on Windows · signed in since 12 May": read from the user agent and the current session. */
const deviceLine = computed(() => {
  const agent = navigator.userAgent
  const browser = BROWSERS.find(([pattern]) => pattern.test(agent))?.[1]
  const os = SYSTEMS.find(([pattern]) => pattern.test(agent))?.[1]
  const device = browser && os ? t('account.deviceLine', { browser, os }) : (browser ?? t('account.deviceUnknown'))
  const signedInAt = sessionResource.data.value?.signedInAt
  return signedInAt ? t('account.deviceSince', { device, date: formatShortDate(signedInAt, appLocale.value) }) : device
})

// Profile

const savingProfile = ref(false)
const saveProfileButton = ref<HTMLButtonElement | null>(null)
type ProfileFieldResult =
  | { status: 'saved'; change?: DailyGoalChange }
  | { status: 'refused' | 'unconfirmed'; reason: unknown }
const profileResult = shallowRef<{ name?: ProfileFieldResult; goal?: ProfileFieldResult }>({})

function fieldResult(
  result: PromiseSettledResult<unknown>,
  previous?: ProfileFieldResult,
  change?: DailyGoalChange,
): ProfileFieldResult {
  if (result.status === 'fulfilled') return { status: 'saved', change }
  // A later refusal establishes nothing about an earlier write that may already have committed.
  const unconfirmed = previous?.status === 'unconfirmed' || isWriteOutcomeUnknown(result.reason)
  return { status: unconfirmed ? 'unconfirmed' : 'refused', reason: result.reason }
}

const nameToSave = computed(() => {
  const name = profile.name.trim()
  return settings.value && (name !== settings.value.fullName || profileResult.value.name?.status === 'unconfirmed')
    ? name
    : null
})
const goalToSave = computed(() => {
  const saved = dailyGoalResource.data.value
  return saved && (profile.dailyGoal !== saved.dailyGoalXp || profileResult.value.goal?.status === 'unconfirmed')
    ? profile.dailyGoal
    : null
})
const profileChanged = computed(() => nameToSave.value !== null || goalToSave.value !== null)

// Only committed reads update the selection. A save has its own check for a newer choice.
watch(
  dailyGoalResource.data,
  (goal, previous) => {
    if (!goal) return
    if (profile.dailyGoal === null || (!savingProfile.value && profile.dailyGoal === previous?.dailyGoalXp)) {
      profile.dailyGoal = goal.dailyGoalXp
    }
  },
  { flush: 'sync' },
)
const refreshDailyGoal = useDeferredReload(
  dailyGoalResource,
  computed(() => savingProfile.value || goalToSave.value !== null),
)
onDataChange(['progress', 'resume'], () => {
  if (isLearner.value) refreshDailyGoal()
})

// The switches and hint settings below save at once, so a chosen goal looks saved too. Without a session there is
// nothing left to save.
const pageName = useRoute().name
const { leaveDialog, askToLeave, trackSave } = useEditorLeaveGuard(
  (target) => target.name === pageName,
  computed(() => profileChanged.value && auth.isAuthenticated),
)
const profileFeedback = computed(() => {
  const { name, goal } = profileResult.value
  if ((!name || name.status === 'saved') && (!goal || goal.status === 'saved')) return []
  const fields = [
    [t('account.name'), name],
    [t('common.dailyGoal'), goal],
  ] as const
  return fields.flatMap(([field, result]) => {
    if (!result) return []
    return result.status === 'saved'
      ? withRewards(t('account.fieldSaved', { field }), result.change)
      : t(result.status === 'refused' ? 'account.fieldRefused' : 'account.fieldUnconfirmed', {
          field,
          detail: resolveApiError(result.reason),
        })
  })
})
const { error: nameError, validate: checkName } = useFieldCheck(toRef(profile, 'name'), (name) =>
  name.trim() ? null : 'account.nameRequired',
)

async function saveDisplayName(version: number, name: string): Promise<void> {
  const user = await accountOpsApi.updateProfile({ displayName: name })
  if (version !== getAuthSessionVersion()) return
  // The header still needs the saved name if the user has left this page.
  auth.applySavedName(user, version)
  if (isUnmounted() || !settings.value) return
  settings.value = { ...settings.value, fullName: user.fullName }
  if (profile.name.trim() === name) profile.name = user.fullName
}

async function saveProfileGoal(version: number, requested: number): Promise<DailyGoalChange | undefined> {
  const goal = await updateDailyGoal(requested, version, isUnmounted)
  if (!canUpdatePage(version)) return undefined
  dailyGoalResource.replace(goal)
  if (profile.dailyGoal === requested) profile.dailyGoal = goal.dailyGoalXp
  return goal
}

/** Whoever opens another page meanwhile waits for the save, and stays when it failed. */
async function saveProfile(): Promise<void> {
  if (changingPassword.value || savingProfile.value) return
  if (!checkName()) {
    await nextTick()
    document.getElementById('account-name')?.focus()
    return
  }
  if (profileChanged.value) await trackSave(writeProfile())
}

/** False when something is still to save. The end of the session, or of the page, leaves nothing to wait for. */
async function writeProfile(): Promise<boolean> {
  const name = nameToSave.value
  const goal = goalToSave.value
  if (!toastAction.value) hideToast()
  savingProfile.value = true
  const version = getAuthSessionVersion()
  // A failed write must not unlock Save while the other write is still running.
  const [nameResult, goalResult] = await Promise.allSettled([
    name === null ? undefined : saveDisplayName(version, name),
    goal === null ? undefined : saveProfileGoal(version, goal),
  ])
  if (!isUnmounted()) savingProfile.value = false
  if (!canUpdatePage(version)) return true
  const change = goalResult.status === 'fulfilled' ? goalResult.value : undefined
  profileResult.value = {
    name: name === null ? undefined : fieldResult(nameResult, profileResult.value.name),
    goal: goal === null ? undefined : fieldResult(goalResult, profileResult.value.goal, change),
  }
  const saved = !profileFeedback.value.length && !profileChanged.value
  if (saved) showToast(withRewards(t('account.changesSaved'), change))
  void restoreFocusIfDropped(
    () => (saveProfileButton.value?.disabled ? document.getElementById('account-name') : saveProfileButton.value),
    () => canUpdatePage(version),
  )
  return saved
}

// The admin's daily summary

const savingSummary = ref(false)
const dailySummarySwitch = ref<HTMLInputElement | null>(null)
const { failure: preferencesFailure, error: preferencesError } = useRequestFailure((reason) =>
  resolveApiError(reason, t('account.preferencesError')),
)

async function toggleDailySummary(enabled: boolean): Promise<void> {
  if (changingPassword.value || savingSummary.value) return
  const version = getAuthSessionVersion()
  const previous = dailySummary.value
  dailySummary.value = enabled
  savingSummary.value = true
  if (!toastAction.value) hideToast()
  preferencesFailure.value = null
  try {
    const saved = await accountOpsApi.updatePreferences({ reviewQueues: enabled })
    if (canUpdatePage(version)) {
      dailySummary.value = Boolean(saved.reviewQueues)
      showToast(t('account.changesSaved'))
    }
  } catch (reason) {
    if (!isUnmounted()) dailySummary.value = previous
    if (!canUpdatePage(version)) return
    const fresh = isWriteOutcomeUnknown(reason) ? await accountOpsApi.settings().catch(() => null) : null
    if (!canUpdatePage(version)) return
    if (fresh) dailySummary.value = Boolean(fresh.notifications.reviewQueues)
    if (!fresh || dailySummary.value !== enabled) preferencesFailure.value = { reason }
  } finally {
    if (!isUnmounted()) savingSummary.value = false
  }
  await restoreFocusIfDropped(
    () => dailySummarySwitch.value,
    () => !isUnmounted(),
  )
}

// Pending e-mail change & password update hooks
// A successful password change rotates the session and invalidates other in-flight account writes.
const passwordCard = ref<InstanceType<typeof AccountPasswordCard> | null>(null)
const changingPassword = computed(() => passwordCard.value?.changingPassword ?? false)
const hintCard = ref<InstanceType<typeof HintSettingsCard> | null>(null)

const emailDialogOpen = ref(false)
const changeEmailButton = ref<HTMLButtonElement | null>(null)
const resendEmailButton = ref<HTMLButtonElement | null>(null)
const cancelEmailButton = ref<HTMLButtonElement | null>(null)
const pendingBusy = ref(false)
const emailBusy = computed(() => changingPassword.value || pendingBusy.value)
const pendingFailure = shallowRef<{ reason: unknown; action: 'resend' | 'cancel' } | null>(null)
const pendingError = computed(() => {
  if (settings.value?.pendingEmail && !settings.value.pendingChangeId) return t('account.emailChangeUnavailable')
  const failure = pendingFailure.value
  if (!failure) return null
  if (isWriteOutcomeUnknown(failure.reason)) {
    return t(failure.action === 'resend' ? 'account.emailResendUnconfirmed' : 'account.emailCancelUnconfirmed')
  }
  return resolveApiError(
    failure.reason,
    t(failure.action === 'resend' ? 'account.emailResendError' : 'account.emailCancelError'),
  )
})

function setPendingChange(change: Pick<AccountSettingsResponse, 'pendingEmail' | 'pendingChangeId'> | null): void {
  auth.setEmailChangePending(Boolean(change?.pendingEmail))
  if (isUnmounted() || !settings.value) return
  settings.value = {
    ...settings.value,
    pendingEmail: change?.pendingEmail ?? null,
    pendingChangeId: change?.pendingChangeId ?? null,
  }
}

function onEmailChangeRequested(change: EmailChangeResponse): void {
  setPendingChange(change)
  pendingFailure.value = null
  emailDialogOpen.value = false
  showToast(t('account.emailLinkSent', { email: change.pendingEmail }))
}

function onPasswordChanged(): void {
  // The replacement session has its own start time. A failed refresh must not show the previous date.
  void sessionResource.clearAndReload()
  // Changing the password retires any open email-change confirmation on the server (AuthService.changePassword).
  const email = settings.value?.pendingEmail
  setPendingChange(null)
  pendingFailure.value = null
  showToast(email ? t('account.passwordChangedEmailCancelled', { email }) : t('account.passwordChanged'))
}

/** A pending change can get a new link or be cancelled; restoring focus when the pending row unmounts or re-enables. */
async function changePendingEmail(action: 'resend' | 'cancel'): Promise<void> {
  const changeId = settings.value?.pendingChangeId
  if (emailBusy.value || !changeId || (action === 'resend' && settings.value?.emailDeliveryAvailable === false)) return
  const version = getAuthSessionVersion()
  pendingBusy.value = true
  if (!toastAction.value) hideToast()
  pendingFailure.value = null
  try {
    const change =
      action === 'resend'
        ? await accountOpsApi.resendEmailChange(changeId)
        : await accountOpsApi.cancelEmailChange(changeId)
    if (version !== getAuthSessionVersion()) return
    setPendingChange(change)
    if (!isUnmounted())
      showToast(t(action === 'resend' ? 'account.emailLinkSentAgain' : 'account.emailChangeCancelled'))
  } catch (reason) {
    if (version !== getAuthSessionVersion()) return
    const latest =
      apiErrorStatus(reason) === 409 || isWriteOutcomeUnknown(reason)
        ? await accountOpsApi.settings().catch(() => null)
        : null
    if (version !== getAuthSessionVersion()) return
    if (latest) setPendingChange(latest)
    else if (action === 'resend' && hasServerMessage(reason, SERVER_MESSAGE.NO_PENDING_EMAIL_CHANGE)) {
      setPendingChange(null)
    }

    if (isUnmounted()) return
    if (latest && !latest.pendingEmail) showToast({ text: t('account.noPendingEmailChange'), tone: 'info' })
    else pendingFailure.value = { reason, action }
  } finally {
    if (!isUnmounted()) pendingBusy.value = false
  }
  await restoreFocusIfDropped(
    () =>
      (action === 'resend' ? resendEmailButton.value : cancelEmailButton.value) ??
      (changeEmailButton.value?.disabled ? document.getElementById('account-email') : changeEmailButton.value),
    () => canUpdatePage(version),
  )
}

// Sign out and deletion

const signingOut = ref(false)
async function signOut(destination: '/' | '/auth'): Promise<void> {
  if (signingOut.value) return
  signingOut.value = true
  try {
    const signedOut = await auth.logout()
    if (signedOut) await finishSessionEndNavigation(router, destination, !isUnmounted())
  } finally {
    if (!isUnmounted()) signingOut.value = false
  }
}

const deleteDialogOpen = ref(false)
</script>
