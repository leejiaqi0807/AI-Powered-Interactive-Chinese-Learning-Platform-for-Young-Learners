<template>
  <AiTalkSummary
    v-if="ended"
    ref="summaryView"
    :scenario-label="t(currentScenario.labelKey)"
    :minutes="minutes"
    :entries="entries"
    :summary="summary"
    :loading="summaryLoading"
    :error="summaryError"
    :ai-notice="aiNotice"
    :live-video="hasLiveVideo"
    :reported="summaryReported"
    :memory="memory"
    :memory-error="memoryError"
    @talk-again="restart(scenario)"
    @retry="loadSummary"
    @report="reportSummary"
    @forget="forgetNote"
  />

  <section v-else class="ai-talk" :class="{ 'is-live': liveCall }" :aria-labelledby="`${baseId}-stage`">
    <h2 :id="`${baseId}-stage`" class="sr-only">{{ t('aiHelper.talk') }}</h2>

    <!-- The avatar and video share the floor above the dialogue. -->
    <div class="ai-talk-stage">
      <div v-if="liveCall" class="ai-talk-live">
        <div class="ai-talk-live-video">
          <XiaomeiLiveVideo
            :deployment-id="liveCall.deploymentId"
            :context="liveCall.context"
            :greeting="liveCall.greeting"
            @connected="liveCall.connected = true"
            @ended="closeLiveVideo"
            @failed="liveFailed"
            @utterance="addLiveTurn"
          />
        </div>
        <div class="ai-talk-live-controls">
          <span role="status">
            <StatusPill
              :label="t(liveCall.connected ? 'aiHelper.liveVideoConnected' : 'aiHelper.liveVideoLoading')"
              :tone="liveCall.connected ? 'success' : 'outline'"
            />
          </span>
          <button ref="hangupButton" class="btn btn-secondary btn-sm" type="button" @click="closeLiveVideo">
            {{ t('aiHelper.liveVideoEnd') }}
          </button>
        </div>
      </div>
      <div v-else class="ai-talk-floor">
        <span class="ai-talk-state" :class="{ 'sr-only': avatarState === 'idle' }" role="status" aria-live="polite">
          <StatusPill :label="stageStateLabel" :tone="avatarState === 'away' ? 'outline' : 'strong'" />
        </span>
        <div
          v-if="speech.canSpeak.value"
          class="filter-chips ai-talk-voice"
          role="group"
          :aria-label="t('aiHelper.voiceOptions')"
        >
          <button class="filter-chip" type="button" :aria-pressed="voiceOn" @click="toggleVoice">
            <IconGlyph name="audio" :size="17" />
            {{ voiceOn ? t('aiHelper.voiceOn') : t('aiHelper.voiceOff') }}
          </button>
          <button class="filter-chip" type="button" :aria-pressed="slow" @click="slow = !slow">
            {{ t('aiHelper.slow') }}
          </button>
        </div>
        <p class="ai-talk-name">
          <span class="ai-talk-name-text"><span lang="zh-CN">小美</span> Xiaomei</span>
          <AiResultLabel v-if="latest.xiaomei.ai" class="is-sm" />
        </p>
      </div>

      <div class="ai-talk-middle">
        <div v-if="listening" class="ai-talk-script" data-testid="ai-talk-listening">
          <p class="ai-talk-line hanzi is-faded" lang="zh-CN">{{ latest.xiaomei.chinese }}</p>
          <p class="page-eyebrow">{{ t('aiHelper.youTimer', { time: formatClock(listenSeconds) }) }}</p>
          <p class="ai-talk-heard hanzi" :lang="speech.heard.value ? 'zh-CN' : undefined">
            {{ speech.heard.value || t('aiHelper.speakNow') }}
          </p>
          <span class="ai-talk-wave" aria-hidden="true"><span v-for="bar in 32" :key="bar" /></span>
        </div>
        <div v-else class="ai-talk-script">
          <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ liveReplyAnnouncement }}</div>
          <p v-if="latest.student?.natural && !liveCall" class="ai-talk-tip" data-testid="ai-talk-tip">
            <span class="page-eyebrow">{{ t('aiHelper.tip') }}</span>
            <span>
              {{ t('aiHelper.moreNatural') }} <strong lang="zh-CN">{{ latest.student.natural }}</strong>
              <template v-if="latest.student.tip"> {{ latest.student.tip }}</template>
            </span>
          </p>
          <p v-if="thinking" class="ai-dots ai-talk-typing" aria-hidden="true"><span /><span /><span /></p>
          <template v-else>
            <p class="ai-talk-line hanzi" lang="zh-CN" data-testid="ai-talk-line">{{ latest.xiaomei.chinese }}</p>
            <div
              v-if="(showPinyin && latest.xiaomei.pinyin) || (showTranslation && currentTranslation)"
              class="ai-talk-gloss"
            >
              <p v-if="showPinyin && latest.xiaomei.pinyin" :id="`${baseId}-pinyin`" lang="zh-Latn">
                {{ latest.xiaomei.pinyin }}
              </p>
              <p v-if="showTranslation && currentTranslation" :id="`${baseId}-translation`">
                {{ currentTranslation }}
              </p>
            </div>
          </template>
        </div>

        <p v-if="error" class="callout is-compact is-danger" role="alert">{{ error }}</p>
      </div>

      <div v-if="!liveCall" class="ai-talk-actionbar">
        <div v-if="!listening" class="ai-talk-tools" role="group" :aria-label="t('aiHelper.lineOptions')">
          <button
            v-if="speech.canSpeak.value"
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="thinking"
            @click="speech.speak(latest.xiaomei.chinese, slow)"
          >
            <IconGlyph name="audio" :size="16" />{{ t('aiHelper.listen') }}
          </button>
          <button
            v-if="latest.xiaomei.pinyin"
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="thinking"
            :aria-expanded="showPinyin"
            :aria-controls="showPinyin && !thinking ? `${baseId}-pinyin` : undefined"
            @click="showPinyin = !showPinyin"
          >
            <span class="ai-pinyin-symbol" aria-hidden="true"></span>{{ t('aiHelper.pinyin') }}
          </button>
          <button
            v-if="currentTranslation"
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="thinking"
            :aria-expanded="showTranslation"
            :aria-controls="showTranslation && !thinking ? `${baseId}-translation` : undefined"
            @click="showTranslation = !showTranslation"
          >
            <IconGlyph name="language" :size="16" />{{ t('aiHelper.translationLabel') }}
          </button>
          <button
            v-if="latest.xiaomei.ai && !latest.xiaomei.reported"
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="thinking"
            @click="reportLine"
          >
            <IconGlyph name="flag" :size="16" />
            {{ t('aiSafety.report') }}
          </button>
          <span v-else-if="latest.xiaomei.reported" class="ai-reported">
            <IconGlyph name="status" :size="14" />
            {{ t('aiSafety.reported') }}
          </span>
        </div>
        <div ref="replyDock" class="ai-talk-reply">
          <form v-if="typing" class="ai-talk-dock ai-talk-type" @submit.prevent="send(draft, 'typed')">
            <label class="sr-only" :for="`${baseId}-draft`">{{ t('aiHelper.typeReplyLabel') }}</label>
            <input
              :id="`${baseId}-draft`"
              ref="draftInput"
              v-model="draft"
              class="input cjk-text"
              lang="zh-CN"
              autocomplete="off"
              :maxlength="MAX_REPLY"
              :disabled="!canSend"
              :placeholder="blocked ? t('aiHelper.talkBlockedPlaceholder') : t('aiHelper.typeReplyPlaceholder')"
            />
            <button class="btn btn-primary" type="submit" :disabled="!canSend || !draft.trim()" :aria-busy="thinking">
              {{ t('aiHelper.send') }}
            </button>
          </form>
          <div v-else class="ai-talk-dock ai-talk-voice-dock" :class="{ 'is-listening': listening }">
            <button v-if="listening" class="btn btn-secondary" type="button" @click="cancelVoiceReply">
              {{ t('common.cancel') }}
            </button>
            <button
              ref="micButton"
              class="ai-talk-mic"
              :class="{ 'is-listening': listening }"
              type="button"
              :disabled="!listening && !canStartMic"
              :aria-label="micLabel"
              :aria-describedby="`${baseId}-mic-status`"
              data-testid="ai-talk-mic"
              @click="useMicrophone"
            >
              <IconGlyph :name="listening ? 'stop' : 'mic'" :size="24" />
              {{ micLabel }}
            </button>
            <button
              v-if="listening"
              class="btn btn-primary"
              type="button"
              :disabled="!speech.heard.value"
              @click="sendHeard"
            >
              {{ t('aiHelper.send') }}
            </button>
          </div>
          <button
            v-if="typing && hasMicMode"
            class="ai-talk-hint-action"
            type="button"
            :disabled="!canStartMic"
            @click="retryMicrophone"
          >
            {{ t('aiHelper.retryMicrophone') }}
          </button>
          <p
            v-else
            :id="`${baseId}-mic-status`"
            class="ai-talk-hint"
            :class="{ 'sr-only': !listening && !notHeard && !typing }"
            role="status"
            data-testid="ai-talk-status"
          >
            <template v-if="listening">{{ t('aiHelper.hintListening') }}</template>
            <template v-else-if="notHeard">{{ t('aiHelper.micNoSpeech') }}</template>
            <template v-else-if="typing && !blocked">{{ t('aiHelper.hintTyping') }}</template>
            <template v-else-if="hasLiveVideo || !blocked">{{ t('aiHelper.hintMic') }}</template>
          </p>
        </div>
      </div>
    </div>

    <aside class="ai-talk-rail">
      <div class="ai-talk-scenarios">
        <h3 class="ai-talk-rail-title">{{ t('aiHelper.scenario') }}</h3>
        <p v-if="liveCall" class="ai-talk-current-scenario">{{ t(currentScenario.labelKey) }}</p>
        <div v-else class="filter-chips" role="group" :aria-label="t('aiHelper.scenario')">
          <button
            v-for="option in XIAOMEI_SCENARIOS"
            :key="option.key"
            class="filter-chip"
            type="button"
            :aria-pressed="option.key === scenario"
            :disabled="thinking || listening"
            @click="chooseScenario(option.key)"
          >
            <IconGlyph :name="option.icon" :size="20" />{{ t(option.labelKey) }}
          </button>
        </div>
      </div>

      <div class="ai-talk-history">
        <h3 :id="`${baseId}-conversation`" class="ai-talk-rail-title">{{ t('aiHelper.conversation') }}</h3>
        <p v-if="!previousTurns.length" class="ai-talk-empty">{{ t('aiHelper.transcriptEmpty') }}</p>
        <ol v-else ref="transcript" class="ai-transcript" tabindex="0" :aria-labelledby="`${baseId}-conversation`">
          <li v-for="entry in previousTurns" :key="entry.id" :class="{ 'is-student': entry.speaker === 'STUDENT' }">
            <XiaomeiAvatar v-if="entry.speaker === 'XIAOMEI'" />
            <span v-if="entry.speaker === 'XIAOMEI'" class="ai-transcript-who">{{ t('aiHelper.xiaomeiName') }}</span>
            <span v-else class="ai-transcript-who is-you">{{ t('aiHelper.you') }}</span>
            <span class="ai-transcript-line" lang="zh-CN">{{ entry.chinese }}</span>
            <I18nT v-if="entry.natural" keypath="aiHelper.transcriptTip" tag="span" class="ai-transcript-tip">
              <template #text>
                <span lang="zh-CN">{{ entry.natural }}</span>
              </template>
            </I18nT>
          </li>
        </ol>
      </div>

      <div class="ai-talk-end">
        <button
          v-if="!liveCall"
          class="btn btn-secondary btn-block"
          type="button"
          :disabled="!canEnd || thinking || listening"
          :aria-describedby="`${baseId}-end`"
          data-testid="ai-talk-end"
          @click="endConversation"
        >
          {{ t('aiHelper.endConversation') }}
        </button>
        <p v-if="!liveCall" :id="`${baseId}-end`" class="field-hint" data-testid="ai-talk-end-hint">
          {{
            canEnd
              ? t('aiHelper.repliesDoneHint')
              : latest.replies
                ? t('aiHelper.oneMoreReply')
                : t('aiHelper.replyTwiceHint')
          }}
        </p>
        <AiNotice :text="aiNotice" :live-video="hasLiveVideo" />
      </div>
    </aside>
  </section>

  <ConfirmDialog
    v-if="mic.asking.value"
    theme="ai"
    :title="t('aiHelper.micAskTitle')"
    :message="t('aiHelper.micAskTalk')"
    :confirm-label="t('common.allowMicrophone')"
    @confirm="mic.confirm"
    @cancel="chooseTyping"
  />
  <AiReportDialog
    v-if="reportTarget"
    :payload="reportTarget.payload"
    :title="t(reportTarget.titleKey)"
    :attached="t(reportTarget.attachedKey)"
    @close="reportTarget = null"
    @sent="onReported"
  />
  <ConfirmDialog
    v-if="pendingScenario"
    theme="ai"
    :title="t('aiHelper.switchScenarioTitle')"
    :message="t('aiHelper.switchScenarioMessage')"
    :confirm-label="t('aiHelper.switchScenarioConfirm')"
    :cancel-label="t('aiHelper.keepTalking')"
    @confirm="restart(pendingScenario)"
    @cancel="pendingScenario = null"
  />
</template>

<script setup lang="ts">
import '@/styles/ai-talk.css'

import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, ref, useId } from 'vue'
import { I18nT } from 'vue-i18n'

import { aiHelperApi } from '@/api/ai'
import { getAuthSessionVersion } from '@/api/http'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useMandarinSpeech } from '@/composables/useMandarinSpeech'
import type { ToastActionOptions, ToastMessage } from '@/composables/useToast'
import { aiHelperMessages } from '@/plugins/aiHelperMessages'
import { aiTalkMessages } from '@/plugins/aiTalkMessages'
import { appLocale } from '@/plugins/i18n'
import type { XiaomeiScenario, XiaomeiTurn } from '@/types/ai'
import { resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatClock } from '@/utils/format'
import { redactPersonalData } from '@/utils/personalDataRedactor'
import { serverMessageOr } from '@/utils/serverMessages'
import { truncateText } from '@/utils/truncateText'

import AiNotice from './AiNotice.vue'
import AiReportDialog from './AiReportDialog.vue'
import AiResultLabel from './AiResultLabel.vue'
import AiTalkSummary from './AiTalkSummary.vue'
import XiaomeiAvatar from './XiaomeiAvatar.vue'
import XiaomeiLiveVideo from './XiaomeiLiveVideo.vue'
import { type AiBlockedReason } from './aiHelper'
import { useXiaomeiSummaryMemory } from './useXiaomeiSummaryMemory'
import { useXiaomeiVoiceReply } from './useXiaomeiVoiceReply'
import {
  XIAOMEI_SCENARIOS,
  buildLineReportTarget,
  buildSummaryReportTarget,
  xiaomeiTurns,
  type TalkEntry,
  type TalkReportTarget,
} from './xiaomeiTalk'

const props = defineProps<{
  blocked: AiBlockedReason
  aiNotice: string
  tavusDeploymentId?: string
}>()
const emit = defineEmits<{
  used: []
  reported: []
  toast: [message: ToastMessage, action?: ToastActionOptions]
}>()

const MAX_REPLY = 200
const REPLIES_FOR_SUMMARY = 2

const { t } = useLocalMessages({ aiHelper: [aiHelperMessages, aiTalkMessages] })
const speech = useMandarinSpeech()
const baseId = useId()
const isUnmounted = useIsUnmounted()

const scenario = ref<XiaomeiScenario>('MEET_XIAOMEI')
const entries = ref<TalkEntry[]>([])
const ended = ref(false)
const minutes = ref(1)
const thinking = ref(false)
const draft = ref('')
const draftInput = ref<HTMLInputElement | null>(null)
const micButton = ref<HTMLButtonElement | null>(null)
const hangupButton = ref<HTMLButtonElement | null>(null)
const transcript = ref<HTMLOListElement | null>(null)
const summaryView = ref<InstanceType<typeof AiTalkSummary> | null>(null)
const replyDock = ref<HTMLDivElement | null>(null)
const liveCall = ref<{ deploymentId: string; context: string; greeting: string; connected: boolean } | null>(null)
const typedMode = ref(false)
const showPinyin = ref(true)
const showTranslation = ref(true)
const voiceOn = ref(true)
const slow = ref(false)
const error = ref<string | null>(null)
const reportTarget = ref<TalkReportTarget | null>(null)
const pendingScenario = ref<XiaomeiScenario | null>(null)
let elapsedMs = 0
let activeSince: number | null = null
let nextId = 1
let conversation = 0
let onScreen = true

function startActiveClock(): void {
  if (activeSince === null && onScreen && !ended.value) activeSince = Date.now()
}

function pauseActiveClock(): void {
  if (activeSince !== null) {
    elapsedMs += Math.max(0, Date.now() - activeSince)
    activeSince = null
  }
}

const {
  summary,
  summaryLoading,
  summaryError,
  summaryReported,
  memory,
  memoryError,
  reset: resetSummaryMemory,
  loadSummary,
  forgetNote,
} = useXiaomeiSummaryMemory({
  getConversation: () => conversation,
  getScenario: () => scenario.value,
  getTurns: () => xiaomeiTurns(entries.value),
  isEndedOnScreen: () => ended.value && onScreen,
  hasSummaryView: () => Boolean(summaryView.value),
  t,
  onUsed: () => {
    if (!isUnmounted()) emit('used')
  },
  onToast: (message, action) => {
    if (!isUnmounted()) emit('toast', message, action)
  },
})

const hasLiveVideo = computed(() => Boolean(props.tavusDeploymentId))
const hasMicMode = computed(() => hasLiveVideo.value || speech.canListen)
const typing = computed(() => typedMode.value || !hasMicMode.value)

const currentScenario = computed(() => XIAOMEI_SCENARIOS.find((option) => option.key === scenario.value)!)
const latest = computed(() => {
  let xiaomei = entries.value[0]! // Every scenario starts with Xiaomei's greeting.
  let student: TalkEntry | undefined
  let replies = 0
  for (const entry of entries.value) {
    if (entry.speaker === 'XIAOMEI') xiaomei = entry
    else {
      student = entry
      replies++
    }
  }
  return { xiaomei, student, replies }
})
const canEnd = computed(() => latest.value.replies >= REPLIES_FOR_SUMMARY)
const currentTranslation = computed(() =>
  latest.value.xiaomei.ai ? latest.value.xiaomei.translation : t(currentScenario.value.opener.translationKey),
)
const liveReplyAnnouncement = computed(() => {
  if (thinking.value || liveCall.value || !latest.value.xiaomei.ai) return ''
  const parts = [latest.value.xiaomei.chinese]
  if (latest.value.student?.natural) {
    parts.push(`${t('aiHelper.moreNatural')} ${latest.value.student.natural}`)
    if (latest.value.student.tip) parts.push(latest.value.student.tip)
  }
  return parts.join(' ')
})
// The latest prompt already occupies the stage. A live call keeps its entire caption history.
const previousTurns = computed(() =>
  !liveCall.value && entries.value.at(-1)?.speaker === 'XIAOMEI' ? entries.value.slice(0, -1) : entries.value,
)

function stopAudio(): void {
  speech.cancelListening()
  speech.stopSpeaking()
}

async function showLatest(): Promise<void> {
  await nextTick()
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
}

async function openLiveVideo(): Promise<void> {
  const deploymentId = props.tavusDeploymentId
  if (!deploymentId) return
  stopAudio()
  error.value = null
  const earlier = latest.value.replies ? xiaomeiTurns(entries.value) : []
  const situation = t(currentScenario.value.labelKey)
  const context = `The learner is practising beginner Mandarin in this scenario: ${situation}. Keep the role-play going in short, simple Mandarin.`
  liveCall.value = {
    deploymentId,
    context: earlier.length ? `${context} Continue from these previous turns: ${JSON.stringify(earlier)}` : context,
    greeting: earlier.length ? '我们接着聊吧。' : currentScenario.value.opener.chinese,
    connected: false,
  }
  await nextTick()
  hangupButton.value?.focus({ preventScroll: true })
}

async function closeLiveVideo(): Promise<void> {
  if (!liveCall.value) return
  liveCall.value = null
  await nextTick()
  const replyControl = typing.value ? draftInput.value : micButton.value
  replyControl?.focus({ preventScroll: true })
}

function liveFailed(code?: string): void {
  if (!liveCall.value) return
  error.value = t(
    code === 'MICROPHONE_BLOCKED_BY_PAGE' ? 'aiHelper.liveVideoMicBlocked' : 'aiHelper.liveVideoLoadError',
  )
  if (!props.blocked) typedMode.value = true
  void closeLiveVideo()
}

function addLiveTurn(speaker: XiaomeiTurn['speaker'], chinese: string): void {
  if (!liveCall.value) return
  const isXiaomei = speaker === 'XIAOMEI'
  if (isXiaomei && entries.value.length === 1 && chinese === entries.value[0]?.chinese) return
  entries.value.push({
    id: nextId++,
    speaker,
    chinese,
    ai: isXiaomei,
  })
  void showLatest()
}

const listening = speech.listening
const canSend = computed(() => !props.blocked && !thinking.value && !listening.value && !liveCall.value)
const canStartMic = computed(() => (hasLiveVideo.value ? !thinking.value : canSend.value))

const { mic, listenSeconds, notHeard, chooseTyping, sendHeard } = useXiaomeiVoiceReply({
  speech,
  canStartMic,
  typedMode,
  isActiveOnScreen: () => onScreen && !ended.value,
  onError: (message) => {
    error.value = message
  },
  onSendVoice: (heard) => void send(heard, 'voice'),
  focusDraft: () => draftInput.value?.focus(),
  t,
})

function useMicrophone(): void {
  if (listening.value) return sendHeard()
  if (!canStartMic.value) return
  startActiveClock()
  if (hasLiveVideo.value) void openLiveVideo()
  else void mic.request()
}

function cancelVoiceReply(): void {
  speech.cancelListening()
  void nextTick(() => {
    if (!typing.value && !ended.value) micButton.value?.focus({ preventScroll: true })
  })
}

async function retryMicrophone(): Promise<void> {
  if (!canStartMic.value) return
  typedMode.value = false
  error.value = null
  useMicrophone()
  if (!hasLiveVideo.value && !mic.asking.value && !typing.value) {
    await nextTick()
    if (!mic.asking.value && !typing.value) micButton.value?.focus()
  }
}

const micLabel = computed(() => {
  if (listening.value) return t('aiHelper.stopListening')
  return t(hasLiveVideo.value ? 'aiHelper.liveVideoStart' : 'aiHelper.speakReply')
})
const avatarState = computed(() => {
  if (thinking.value) return 'thinking'
  if (listening.value) return 'listening'
  if (speech.speaking.value) return 'speaking'
  return props.blocked && !hasLiveVideo.value ? 'away' : 'idle'
})
const stageStateLabel = computed(() => {
  switch (avatarState.value) {
    case 'thinking':
      return t('aiHelper.stateThinking')
    case 'listening':
      return t('aiHelper.stateListening')
    case 'speaking':
      return t('aiHelper.stateSpeaking')
    case 'away':
      return props.blocked === 'limit' ? t('aiHelper.stateDailyLimit') : t('aiHelper.stateAway')
    default:
      return t('aiHelper.stateYourTurn')
  }
})

function restart(key: XiaomeiScenario): void {
  mic.cancel()
  conversation += 1
  thinking.value = false
  liveCall.value = null
  stopAudio()
  notHeard.value = false
  scenario.value = key
  const { opener } = currentScenario.value
  entries.value = [{ id: nextId++, speaker: 'XIAOMEI', ai: false, chinese: opener.chinese, pinyin: opener.pinyin }]
  elapsedMs = 0
  activeSince = null
  ended.value = false
  resetSummaryMemory()
  pendingScenario.value = null
  reportTarget.value = null
  error.value = null
  draft.value = ''
}

restart(scenario.value)

function chooseScenario(key: XiaomeiScenario): void {
  if (key === scenario.value) return
  speech.cancelListening()
  if (latest.value.replies) pendingScenario.value = key
  else restart(key)
}

async function send(text: string, via: 'voice' | 'typed'): Promise<void> {
  const heardOrTyped = text.trim()
  // Recognition can exceed the input limit. Mask contacts while they are still complete.
  const message =
    heardOrTyped.length > MAX_REPLY ? truncateText(redactPersonalData(heardOrTyped), MAX_REPLY) : heardOrTyped
  if (!message || !canSend.value) return
  const hadReplyFocus = via === 'voice' || Boolean(replyDock.value?.contains(document.activeElement))
  startActiveClock()
  const mine = conversation
  const sessionVersion = getAuthSessionVersion()
  const sameSession = () => sessionVersion === getAuthSessionVersion()
  const stillCurrent = () => mine === conversation && sameSession()
  error.value = null
  notHeard.value = false
  const earlier = xiaomeiTurns(entries.value)
  entries.value.push({ id: nextId++, speaker: 'STUDENT', ai: false, chinese: message })
  const student = entries.value.at(-1)!
  let replied = false
  const failSend = (problem: string): void => {
    draft.value = message
    if (via === 'voice') typedMode.value = true
    error.value = problem
  }
  draft.value = ''
  thinking.value = true
  void showLatest()
  try {
    const result = await aiHelperApi.xiaomeiReply({
      scenario: scenario.value,
      turns: earlier,
      message,
      languagePreference: appLocale.value,
    })
    if (!stillCurrent()) return
    if (result.status !== 'SUCCESS' || !result.reply) {
      failSend(serverMessageOr(result.message, t('aiHelper.xiaomeiError')))
      return
    }
    student.natural = result.naturalVersion ?? null
    student.tip = result.tip ?? null
    entries.value.push({ id: nextId++, speaker: 'XIAOMEI', ai: true, ...result.reply })
    replied = true
    if (voiceOn.value && onScreen) speech.speak(result.reply.chinese, slow.value)
  } catch (reason) {
    if (stillCurrent()) failSend(resolveApiError(reason, t('aiHelper.xiaomeiError')))
  } finally {
    if (!isUnmounted() && sameSession()) emit('used')
    if (mine === conversation) {
      if (!replied) entries.value = entries.value.filter((entry) => entry.id !== student.id)
      thinking.value = false
      if (sameSession()) {
        const restoreFocus = hadReplyFocus
          ? restoreFocusIfDropped(
              () => (typing.value ? draftInput.value : micButton.value),
              () => stillCurrent() && onScreen && !ended.value && !props.blocked,
              { preventScroll: true },
            )
          : null
        await showLatest()
        await restoreFocus
      }
    }
  }
}

function toggleVoice(): void {
  voiceOn.value = !voiceOn.value
  if (!voiceOn.value) speech.stopSpeaking()
}

function reportLine(): void {
  reportTarget.value = buildLineReportTarget(entries.value, latest.value.xiaomei, t('aiHelper.you'))
}

function reportSummary(): void {
  if (!summary.value) return
  reportTarget.value = buildSummaryReportTarget(entries.value, summary.value, t('aiHelper.you'))
}

function onReported(): void {
  const target = reportTarget.value
  if (target?.targetId === 'summary') {
    summaryReported.value = true
  } else if (target) {
    const entry = entries.value.find((item) => item.id === target.targetId)
    if (entry) entry.reported = true
  }
  reportTarget.value = null
  emit('reported')
}

async function endConversation(): Promise<void> {
  mic.cancel()
  speech.stopSpeaking()
  pauseActiveClock()
  minutes.value = Math.max(1, Math.round(elapsedMs / 60_000))
  ended.value = true
  void loadSummary()
  await nextTick()
  if (!isUnmounted()) summaryView.value?.reveal()
}

onBeforeUnmount(() => {
  onScreen = false
  conversation += 1
})
onActivated(() => {
  onScreen = true
  if (elapsedMs > 0 && !ended.value) activeSince = Date.now()
  if (!ended.value && entries.value.length > 1) void showLatest()
})
onDeactivated(() => {
  pauseActiveClock()
  onScreen = false
  liveCall.value = null
})
</script>
