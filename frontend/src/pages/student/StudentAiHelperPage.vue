<template>
  <div ref="helperPage" class="page-stack ai-helper-page">
    <h1 class="sr-only">{{ t('nav.aiHelper') }}</h1>

    <RouteTabs :tabs="tabs" :label="t('aiHelper.tabsLabel')">
      <span class="route-tabs-note">{{ t('aiHelper.practiceNote') }}</span>
      <!-- Today's count matters only once it stops the AI: before that it would be a number to keep an eye on. -->
      <span v-if="status && limitReached" class="tag is-strong ai-helper-requests" data-testid="ai-requests-today">
        <IconGlyph name="ai" :size="14" />
        {{ t('aiHelper.requestsToday', { used: status.usedToday, limit: status.dailyLimit }) }}
      </span>
    </RouteTabs>

    <!-- The AI is off or today's requests are used up: one calm line, with the way that still works. Talk waits for
         the public settings too, so the line does not change once the live call is known. -->
    <div
      v-if="blocked && (tab !== 'talk' || publicSettingsAnswered)"
      class="callout is-warning"
      role="status"
      data-testid="ai-blocked"
    >
      <IconGlyph name="alert" :size="18" />
      <div>
        <template v-if="tab === 'talk' && tavusDeploymentId">
          <strong>{{ t(blocked === 'limit' ? 'aiHelper.talkReplyLimit' : 'aiHelper.talkReplyUnavailable') }}</strong>
          {{ ' ' }}{{ t('aiHelper.tryLiveVideo') }}
        </template>
        <template v-else-if="blocked === 'limit'">
          <strong>{{ t('aiHelper.limitTitle', { limit: status?.dailyLimit }) }}</strong>
          <template v-if="tavusDeploymentId">
            {{ ' ' }}{{ t('aiHelper.liveQuotaSeparate') }}
            <RouterLink data-testid="quota-live-call" :to="{ name: 'student-ai', params: { tab: 'talk' } }">
              {{ t('aiHelper.talk') }}
            </RouterLink>
          </template>
        </template>
        <template v-else>
          <strong>{{ unavailableTitle }}</strong>
          {{ ' ' }}{{ t('aiHelper.unavailableMessage') }}
        </template>
        <time v-if="blocked === 'limit' && quotaReset" :datetime="status?.dailyQuotaResetsAt">
          {{ ' ' }}{{ t('aiHelper.limitReset', { time: formatDateTime(quotaReset, locale) }) }}
        </time>
        <span v-if="checkedInVain" data-testid="ai-still-unavailable">
          {{ ' ' }}{{ t('aiHelper.stillUnavailable') }}
        </span>
      </div>
      <div class="callout-actions">
        <button
          ref="availabilityButton"
          type="button"
          class="btn btn-link"
          :disabled="checkingStatus"
          :aria-busy="checkingStatus"
          data-testid="ai-check-availability"
          @click="checkAvailability"
        >
          {{ t('aiHelper.checkAvailability') }}
        </button>
        <RouterLink class="btn btn-secondary btn-sm" to="/student/practice">
          <IconGlyph name="practice" :size="16" />
          {{ t('common.goToPractice') }}
        </RouterLink>
      </div>
    </div>
    <DataNotice :error="statusResource.error.value" :on-retry="blocked ? undefined : checkAvailability" />

    <KeepAlive>
      <component :is="TABS[tab].component" :key="tab" v-bind="tabProps" v-on="tabListeners">
        <template #rail>
          <AiMyReports :revision="reportRevision" />
        </template>
      </component>
    </KeepAlive>

    <ConfirmDialog
      v-bind="leaveDialog"
      :message="t('aiHelper.leaveChatMessage')"
      :confirm-label="t('aiHelper.leaveChatConfirm')"
      :cancel-label="t('aiHelper.keepTalking')"
    />
    <AppToast :message="toast" :action="toastAction" />
  </div>
</template>

<script setup lang="ts">
import '@/styles/ai.css'

import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { aiHelperApi } from '@/api/ai'
import AiAskTab from '@/components/ai/AiAskTab.vue'
import AiGeneratorTab from '@/components/ai/AiGeneratorTab.vue'
import AiMyReports from '@/components/ai/AiMyReports.vue'
import AiTalkTab from '@/components/ai/AiTalkTab.vue'
import AiVoiceTab from '@/components/ai/AiVoiceTab.vue'
import type { AiBlockedReason } from '@/components/ai/aiHelper'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import RouteTabs, { type RouteTab } from '@/components/common/RouteTabs.vue'
import { onDataChange } from '@/composables/dataChanges'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useQuerySync } from '@/composables/usePageNavigation'
import { usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { useResource } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { aiHelperMessages } from '@/plugins/aiHelperMessages'
import { shownAiNotice } from '@/plugins/aiSafetyMessages'
import { formatDateTime, parseDate } from '@/utils/format'
import { restoreFocusIfDropped } from '@/utils/focus'
import { firstQueryText } from '@/utils/routeQuery'

/**
 * The AI Helper: optional practice with Xiaomei and SparkBot. Each mode is its own route (/student/ai/talk, ask, quiz,
 * story, voice) and keeps its state while the learner switches. The tab row holds "Practice only · no XP", and today's
 * request count once the daily limit is reached; My reports is the rail of Ask SparkBot. When the mode's AI feature is
 * unavailable (each is configured on its own) or the limit is reached, one line says so (live calls use their own
 * service) and points to Practice, which works without AI. Leaving in the middle of a chat with Xiaomei asks first. The
 * page's toast confirms what a mode did, with its Undo.
 */
const { t, locale } = useLocalMessages({ aiHelper: aiHelperMessages })
const route = useRoute()
const syncQuery = useQuerySync()
const { toast, toastAction, showToast } = useToast()

/** The five modes in tab order. */
const TABS = {
  talk: { component: AiTalkTab, label: 'aiHelper.talk', icon: 'mic', features: ['XIAOMEI_CONVERSATION'] },
  ask: { component: AiAskTab, label: 'aiHelper.tabAsk', icon: 'chat', features: ['CHAT_TUTOR'] },
  quiz: { component: AiGeneratorTab, label: 'aiHelper.quickQuiz', icon: 'checklist', features: ['QUIZ_GENERATOR'] },
  story: { component: AiGeneratorTab, label: 'aiHelper.story', icon: 'learn', features: ['STORY_GENERATOR'] },
  voice: {
    component: AiVoiceTab,
    label: 'aiHelper.tabVoice',
    icon: 'audio',
    features: ['PRONUNCIATION_CHECK', 'HANDWRITING_CHECK'],
  },
} as const

const statusResource = useResource(aiHelperApi.status)
onDataChange(['ai', 'day', 'resume'], statusResource.reload)
const status = statusResource.data
const reportRevision = ref(0)
// The chat with Xiaomei lives on this page only, whichever tab is open: leaving AI Helper ends it without a summary.
const unsavedChat = ref(false)
const { leaveDialog } = useEditorLeaveGuard(
  (target) => target.name === 'student-ai',
  unsavedChat,
  undefined,
  () => t('aiHelper.leaveChatTitle'),
)
// The live call's Tavus deployment, as the server names it (null while live video is off).
const {
  liveVideoDeploymentId: tavusDeploymentId,
  answered: publicSettingsAnswered,
  reload: reloadPublicSettings,
} = usePublicPlatformSettings()

type AiTab = keyof typeof TABS
// The route only matches these five tabs; /student/ai redirects to Talk with Xiaomei.
const tab = computed<AiTab>(() => {
  const value = route.params.tab
  return typeof value === 'string' && Object.hasOwn(TABS, value) ? (value as AiTab) : 'talk'
})

const quotaReset = computed(() => parseDate(status.value?.dailyQuotaResetsAt))
const limitReached = computed(() => Boolean(status.value && status.value.usedToday >= status.value.dailyLimit))
/** Either check makes Voice available. Other tabs each use one text feature. */
const blocked = computed<AiBlockedReason>(() => {
  const current = status.value
  if (!current) return null
  if (!TABS[tab.value].features.some((feature) => current.features[feature])) return 'unavailable'
  return limitReached.value ? 'limit' : null
})

/**
 * What is unavailable: the checks, every text feature, or only this mode's own. The status says that a feature is
 * switched off or not set up, never that a provider is down, so the line gives no time to try again.
 */
const unavailableTitle = computed(() => {
  const features = status.value?.features
  if (tab.value === 'voice') return t('aiHelper.checksUnavailableTitle')
  const textAvailable = Object.entries(TABS).some(
    ([key, mode]) => key !== 'voice' && mode.features.some((feature) => features?.[feature]),
  )
  return textAvailable
    ? t('aiHelper.featureUnavailableTitle', { feature: t(TABS[tab.value].label) })
    : t('aiHelper.unavailableTitle')
})

const helperPage = ref<HTMLElement | null>(null)
const availabilityButton = ref<HTMLButtonElement | null>(null)
const checkingStatus = ref(false)
/** The last check found everything as it was, which the line above says for as long as that lasts. */
const checkedInVain = ref(false)
watch([tab, blocked, tavusDeploymentId], () => {
  checkedInVain.value = false
})
/** Asks the AI status and the public settings again (the live call may have come back too). */
async function checkAvailability(): Promise<void> {
  if (checkingStatus.value) return
  const mode = tab.value
  const wasBlocked = blocked.value
  const liveBefore = tavusDeploymentId.value
  checkingStatus.value = true
  checkedInVain.value = false
  await Promise.all([statusResource.reload(), reloadPublicSettings()])
  checkingStatus.value = false
  if (mode !== tab.value) return
  checkedInVain.value =
    !statusResource.error.value && blocked.value === wasBlocked && tavusDeploymentId.value === liveBefore
  await restoreFocusIfDropped(
    () => availabilityButton.value ?? helperPage.value?.querySelector<HTMLElement>('.route-tab[aria-current="page"]'),
  )
}

/**
 * Each mode gets the shared state it shows: what blocks AI requests, the AI notice (the admin's wording, or the
 * platform default in the student's language, as on every AI screen) and its own extras.
 */
const tabProps = computed(() => {
  const shared = { blocked: blocked.value, aiNotice: shownAiNotice(status.value?.aiNotice, t) }
  if (tab.value === 'talk') return { ...shared, tavusDeploymentId: tavusDeploymentId.value ?? '' }
  if (tab.value === 'ask') return { ...shared, initialQuestion: firstQueryText(route.query.q) || null }
  if (tab.value === 'voice') return { ...shared, status: status.value }
  return { ...shared, kind: tab.value }
})

/**
 * A request refreshes today's count; a report refreshes My reports and says where the answer will appear; a mode's own
 * confirmation ("Check deleted.") goes to the toast with its Undo. Talk also says while its chat would be lost.
 */
const sharedListeners = {
  used: statusResource.reload,
  reported: () => {
    reportRevision.value++
    showToast(tab.value === 'ask' ? t('aiHelper.reportSentHere') : t('aiSafety.reportSent'))
  },
  toast: showToast,
}
const talkListeners = {
  ...sharedListeners,
  chatting: (unfinished: boolean, hasDraft: boolean) => {
    unsavedChat.value = unfinished || hasDraft
  },
}
const askListeners = {
  ...sharedListeners,
  reported: () => {
    // A cached tab can finish reporting while the learner is reading another notification.
    if (tab.value === 'ask' && route.query.report) syncQuery({ query: { ...route.query, report: undefined } })
    sharedListeners.reported()
  },
}
const tabListeners = computed(() => {
  if (tab.value === 'talk') return talkListeners
  if (tab.value === 'ask') return askListeners
  return sharedListeners
})

const tabs = computed<RouteTab[]>(() =>
  Object.entries(TABS).map(([key, info]) => ({
    label: t(info.label),
    to: { name: 'student-ai', params: { tab: key } },
    icon: info.icon,
  })),
)
</script>
