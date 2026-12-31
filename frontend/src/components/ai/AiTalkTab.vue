<template>
  <AiTalkSummary
    v-if="ended"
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
    @talk-again="talkAgain"
    @retry="loadSummary(blocked !== null)"
    @report="reportSummary"
    @report-line="reportLine"
    @forget="forgetNote"
  />

  <section v-else class="ai-talk" :class="{ 'is-live': liveCall }" :aria-labelledby="`${baseId}-stage`">
    <h2 :id="`${baseId}-stage`" class="sr-only">{{ t('aiHelper.talk') }}</h2>

    <!-- The avatar and video share the floor above the dialogue. -->
    <div class="panel ai-talk-stage">
      <div v-if="liveCall" class="ai-talk-live">
        <div class="ai-talk-live-video">
          <XiaomeiLiveVideo
            :deployment-id="liveCall.deploymentId"
            :context="liveCall.context"
            :greeting="liveCall.greeting"
            @waiting="liveCall.waiting = $event"
            @connected="liveConnected"
            @ended="liveEnded"
            @failed="liveFailed"
            @utterance="addLiveTurn"
          />
        </div>
        <div class="ai-talk-live-controls">
          <span role="status">
            <StatusPill :label="liveCallLabel" :tone="liveCall.connected ? 'success' : 'outline'" />
          </span>
          <button ref="hangupButton" class="btn btn-secondary btn-sm" type="button" @click="closeLiveVideo">
            {{ t('aiHelper.liveVideoEnd') }}
          </button>
        </div>
      </div>
      <div v-else class="ai-talk-floor">
        <span class="ai-talk-state" role="status" aria-live="polite">
          <StatusPill :label="stageStateLabel" :tone="avatarState === 'away' ? 'outline' : 'strong'" />
        </span>
        <div
          v-if="speech.canSpeak.value"
          class="filter-chips ai-talk-voice"
          role="group"
          :aria-label="t('aiHelper.voiceOptions')"
        >
          <button class="filter-chip" type="button" :aria-pressed="voiceOn" @click="toggleVoice">
            {{ voiceOn ? t('aiHelper.voiceOn') : t('aiHelper.voiceOff') }}
          </button>
          <button class="filter-chip" type="button" :aria-pressed="slow" @click="slow = !slow">
            {{ t('aiHelper.slow') }}
          </button>
        </div>
        <XiaomeiAvatar class="ai-talk-face" :state="avatarState === 'thinking' ? 'idle' : avatarState" />
        <p class="ai-talk-name">
          <span class="ai-talk-seal" aria-hidden="true"><IconGlyph name="sparkles" :size="12" /></span>
          <span class="ai-talk-name-text"><span lang="zh-CN">小美</span> Xiaomei</span>
          <AiResultLabel v-if="currentEntry.ai" class="is-sm" />
        </p>
      </div>

      <div class="ai-talk-middle">
        <div v-if="listening" class="ai-talk-script" data-testid="ai-talk-listening">
          <p class="ai-talk-line hanzi is-faded" lang="zh-CN">{{ currentEntry.chinese }}</p>
          <p class="page-eyebrow">{{ t('aiHelper.youTimer', { time: formatClock(listenSeconds) }) }}</p>
          <p class="ai-talk-heard hanzi" :lang="speech.heard.value ? 'zh-CN' : undefined">
            {{ speech.heard.value || t('aiHelper.speakNow') }}
          </p>
          <span class="ai-talk-wave" aria-hidden="true"><span v-for="bar in 32" :key="bar" /></span>
        </div>
        <div v-else class="ai-talk-script">
          <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ liveReplyAnnouncement }}</div>
          <p v-if="lastReply && !liveCall" class="ai-talk-said">
            <span class="page-eyebrow">{{
              t(lastReply.via === 'voice' ? 'aiHelper.youVoice' : 'aiHelper.youTyped')
            }}</span>
            <span lang="zh-CN">{{ lastReply.chinese }}</span>
          </p>
          <p v-if="lastReply?.natural && !liveCall" class="ai-talk-tip" data-testid="ai-talk-tip">
            <span class="page-eyebrow">{{ t('aiHelper.tip') }}</span>
            <span>
              {{ t('aiHelper.moreNatural') }} <strong lang="zh-CN">{{ lastReply.natural }}</strong>
              <template v-if="lastReply.tip"> {{ lastReply.tip }}</template>
            </span>
          </p>
          <!-- While she thinks, her last line keeps its room under the dots, so nothing around it moves. Keyed: a reply
               rises in. -->
          <div :key="currentEntry.id" class="ai-talk-now" :class="{ 'is-thinking': thinking }">
            <p v-if="thinking" class="ai-dots" aria-hidden="true"><span /><span /><span /></p>
            <p class="ai-talk-line hanzi" lang="zh-CN" data-testid="ai-talk-line">{{ currentEntry.chinese }}</p>
            <div
              v-if="(showPinyin && currentEntry.pinyin) || (showTranslation && currentTranslation)"
              class="ai-talk-gloss"
            >
              <p v-if="showPinyin && currentEntry.pinyin" :id="`${baseId}-pinyin`" lang="zh-Latn">
                {{ currentEntry.pinyin }}
              </p>
              <p v-if="showTranslation && currentTranslation" :id="`${baseId}-translation`">
                {{ currentTranslation }}
              </p>
            </div>
          </div>
          <div v-if="!liveCall" class="ai-talk-tools" role="group" :aria-label="t('aiHelper.lineOptions')">
            <button
              v-if="speech.canSpeak.value"
              class="btn btn-ghost btn-sm"
              type="button"
              :disabled="thinking"
              @click="speech.speak(currentEntry.chinese, slow)"
            >
              {{ t('aiHelper.listen') }}
            </button>
            <button
              v-if="currentEntry.pinyin"
              class="btn btn-ghost btn-sm"
              type="button"
              :disabled="thinking"
              :aria-expanded="showPinyin"
              :aria-controls="showPinyin && !thinking ? `${baseId}-pinyin` : undefined"
              @click="showPinyin = !showPinyin"
            >
              {{ t(showPinyin ? 'aiHelper.hidePinyin' : 'aiHelper.pinyin') }}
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
              {{ showTranslation ? t('aiHelper.hideTranslation') : t('aiHelper.showTranslation') }}
            </button>
            <button
              v-if="currentEntry.ai && !currentEntry.reported"
              class="btn btn-ghost btn-sm"
              type="button"
              :disabled="thinking"
              @click="reportLine(currentEntry.id)"
            >
              <IconGlyph name="flag" :size="16" />
              {{ t('aiSafety.report') }}
            </button>
            <span v-else-if="currentEntry.reported" class="ai-reported">
              <IconGlyph name="status" :size="14" />
              {{ t('aiSafety.reported') }}
            </span>
          </div>
        </div>

        <p v-if="error" class="callout is-compact is-danger" role="alert">
          <IconGlyph name="alert" :size="16" />
          <span>{{ error }}</span>
        </p>
      </div>

      <div v-if="!liveCall" ref="replyDock" class="ai-talk-reply">
        <form v-if="typing" class="ai-talk-dock ai-talk-type" @submit.prevent="send(cleanDraft, 'typed')">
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
          <button class="btn btn-primary" type="submit" :disabled="!canSend || !cleanDraft" :aria-busy="thinking">
            {{ t('aiHelper.send') }}
          </button>
        </form>
        <div v-else class="ai-talk-dock ai-talk-voice-dock" :class="{ 'is-listening': listening }">
          <button v-if="listening" class="btn btn-secondary is-start" type="button" @click="cancelVoiceReply">
            {{ t('common.cancel') }}
          </button>
          <button
            ref="micButton"
            class="ai-talk-mic"
            :class="{ 'is-listening': listening }"
            type="button"
            :disabled="!listening && !canStartMic"
            :aria-label="micLabel"
            :title="micLabel"
            :aria-describedby="`${baseId}-mic-status`"
            data-testid="ai-talk-mic"
            @click="toggleMicrophone"
          >
            <IconGlyph :name="listening ? 'stop' : 'mic'" :size="24" />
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
        <p v-if="typing && hasMicMode && notHeard" class="ai-talk-hint" role="status" data-testid="ai-talk-not-heard">
          {{ t('aiHelper.micNoSpeech') }}
        </p>
        <button
          v-if="typing && hasMicMode"
          class="ai-talk-hint-action"
          type="button"
          :disabled="!canStartMic"
          @click="retryMicrophone"
        >
          {{ t(error ? 'aiHelper.retryMicrophone' : 'aiHelper.useMicrophone') }}
        </button>
        <p v-else :id="`${baseId}-mic-status`" class="ai-talk-hint" role="status" data-testid="ai-talk-status">
          <template v-if="listening">{{ t('aiHelper.hintListening') }}</template>
          <template v-else-if="notHeard">{{ t('aiHelper.micNoSpeech') }}</template>
          <template v-else-if="typing && !blocked">{{ t('aiHelper.hintTyping') }}</template>
          <template v-else-if="hasLiveVideo || !blocked">{{ t('aiHelper.hintMic') }}</template>
        </p>
        <button
          v-if="!typing && !listening && !blocked"
          class="ai-talk-hint-action"
          type="button"
          :disabled="!canSend"
          data-testid="ai-talk-type-instead"
          @click="chooseTyping"
        >
          {{ t('aiHelper.typeInstead') }}
        </button>
      </div>
    </div>

    <aside class="panel ai-talk-rail">
      <div class="ai-talk-scenarios">
        <h3 class="ai-talk-rail-title">{{ t('aiHelper.scenario') }}</h3>
        <p v-if="liveCall" class="ai-talk-current-scenario">{{ t(currentScenario.labelKey) }}</p>
        <FilterChips
          v-else
          :model-value="scenario"
          :options="scenarioOptions"
          :label="t('aiHelper.scenario')"
          :disabled="thinking || listening"
          @update:model-value="chooseScenario"
        />
      </div>

      <div class="ai-talk-history">
        <h3 :id="`${baseId}-conversation`" class="ai-talk-rail-title">{{ t('aiHelper.conversation') }}</h3>
        <ol ref="transcript" class="ai-transcript" tabindex="0" :aria-labelledby="`${baseId}-conversation`">
          <AiTranscriptLine
            v-for="entry in entries"
            :key="entry.id"
            :entry="entry"
            :on-stage="entry.id === currentEntry.id"
            :disabled="thinking || listening || Boolean(liveCall)"
            show-tip
            @report="reportLine"
          />
        </ol>
      </div>

      <div class="ai-talk-end">
        <template v-if="!liveCall">
          <button
            class="btn btn-secondary btn-block"
            type="button"
            :disabled="!canEnd || thinking || listening"
            :aria-describedby="`${baseId}-end`"
            data-testid="ai-talk-end"
            @click="endConversation"
          >
            {{ t('aiHelper.endConversation') }}
          </button>
          <p :id="`${baseId}-end`" class="field-hint" data-testid="ai-talk-end-hint">{{ endHint }}</p>
          <!-- Reached at any time, also while no reply can be sent: the notes are the learner's own. -->
          <button
            ref="notesButton"
            class="btn btn-link btn-sm ai-talk-memory-open"
            type="button"
            :aria-expanded="notesOpen"
            :aria-controls="notesOpen ? `${baseId}-notes` : undefined"
            data-testid="ai-talk-notes"
            @click="toggleNotes"
          >
            {{ t(notesOpen ? 'aiHelper.memoryClose' : 'aiHelper.memoryOpen') }}
          </button>
          <div v-if="notesOpen" :id="`${baseId}-notes`" class="ai-talk-memory" data-testid="ai-talk-memory">
            <AiMemoryNotes v-if="memory" :memory="memory" :error="memoryError" @forget="forgetNote" />
            <p v-else-if="memoryError" class="field-error" role="alert">
              {{ memoryError }}
              <button class="btn btn-link btn-sm" type="button" @click="retryNotes">{{ t('common.retry') }}</button>
            </p>
            <p v-else class="field-hint" role="status">{{ t('common.loadingTitle') }}</p>
          </div>
        </template>
        <AiNotice :text="aiNotice" :live-video="hasLiveVideo" />
      </div>
    </aside>
  </section>

  <p v-if="hadLiveCall && !liveCall" class="field-hint">
    <a class="btn btn-link btn-sm" href="/student/support" target="_blank" rel="noopener noreferrer">
      {{ t('aiHelper.liveReportMissing') }}
    </a>
  </p>
  <ConfirmDialog
    v-if="mic.asking.value"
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
    :title="t('aiHelper.switchScenarioTitle')"
    :message="t('aiHelper.switchScenarioMessage')"
    :confirm-label="t('aiHelper.switchScenarioConfirm')"
    :cancel-label="t('aiHelper.keepTalking')"
    @confirm="restart(pendingScenario)"
    @cancel="pendingScenario = null"
  />
</template>

<script setup lang="ts">
import { permit } from '@/api/privacy'
import '@/styles/ai-talk.css'

import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, ref, useId, watch } from 'vue'

import { aiHelperApi } from '@/api/ai'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useMandarinSpeech } from '@/composables/useMandarinSpeech'
import { useMicPermission } from '@/composables/useMicPermission'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { ToastEvent } from '@/composables/useToast'
import { aiTalkBundle } from '@/plugins/aiTalkMessages'
import { appLocale } from '@/plugins/i18n'
import type { XiaomeiScenario, XiaomeiTurn } from '@/types/ai'
import { recordFault } from '@/utils/diagnostics'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formText } from '@/utils/formText'
import { formatClock } from '@/utils/format'
import { redactAndTruncate } from '@/utils/personalDataRedactor'
import { serverMessageOr } from '@/utils/serverMessages'

import AiMemoryNotes from './AiMemoryNotes.vue'
import AiNotice from './AiNotice.vue'
import AiReportDialog from './AiReportDialog.vue'
import AiResultLabel from './AiResultLabel.vue'
import AiTalkSummary from './AiTalkSummary.vue'
import AiTranscriptLine from './AiTranscriptLine.vue'
import XiaomeiAvatar, { type XiaomeiState } from './XiaomeiAvatar.vue'
import XiaomeiLiveVideo from './XiaomeiLiveVideo.vue'
import { notifyAiUsed, type AiBlockedReason } from './aiHelper'
import { useTalkClock } from './useTalkClock'
import { useXiaomeiSummaryMemory } from './useXiaomeiSummaryMemory'
import {
  MICROPHONE_MISSING,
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
  /** Leaving AI Helper discards both the unfinished conversation and an unsent first reply. */
  chatting: [unsaved: boolean]
  reported: []
  toast: ToastEvent
}>()

const MAX_REPLY = 200
const REPLIES_FOR_SUMMARY = 2

const { t } = useLocalMessages({ aiHelper: aiTalkBundle })
const speech = useMandarinSpeech()
const baseId = useId()
// The transcript and its pending recognition belong to the account that opened this tab.
const { session, isStale } = useStaleGuard().captureSession()
const onUsed = () => notifyAiUsed(session, !isStale(), emit)

const scenario = ref<XiaomeiScenario>('MEET_XIAOMEI')
const entries = ref<TalkEntry[]>([])
const ended = ref(false)
const minutes = ref(1)
const clock = useTalkClock()
const thinking = ref(false)
const draft = ref('')
const cleanDraft = computed(() => formText(draft.value))
const draftInput = ref<HTMLInputElement | null>(null)
const micButton = ref<HTMLButtonElement | null>(null)
const hangupButton = ref<HTMLButtonElement | null>(null)
const hadLiveCall = ref(false)
const transcript = ref<HTMLOListElement | null>(null)
const replyDock = ref<HTMLDivElement | null>(null)
const liveCall = ref<{
  deploymentId: string
  context: string
  greeting: string
  waiting: boolean
  connected: boolean
  recorded: boolean
} | null>(null)
const typedMode = ref(false)
const showPinyin = ref(true)
const showTranslation = ref(true)
const voiceOn = ref(true)
const slow = ref(false)
const { failure, error } = useRequestFailure()
const reportTarget = ref<TalkReportTarget | null>(null)
const pendingScenario = ref<XiaomeiScenario | null>(null)
const notesOpen = ref(false)
const notesButton = ref<HTMLButtonElement | null>(null)
let nextId = 1
let conversation = 0
let onScreen = true

const {
  summary,
  summaryLoading,
  summaryError,
  summaryReported,
  memory,
  memoryError,
  reset: resetSummaryMemory,
  loadSummary,
  openNotes,
  forgetNote,
} = useXiaomeiSummaryMemory({
  getConversation: () => conversation,
  getContext: () => ({ scenario: scenario.value, turns: xiaomeiTurns(entries.value) }),
  showsNotes: () => (ended.value || notesOpen.value) && onScreen,
  hasNotesView: () => (ended.value || notesOpen.value) && !isStale(),
  t,
  onUsed,
  onToast: (message, action) => {
    if (!isStale()) emit('toast', message, action)
  },
})

function toggleNotes(): void {
  notesOpen.value = !notesOpen.value
  if (notesOpen.value) void openNotes()
}

/** Trying again takes the button away with its error. */
function retryNotes(): void {
  void openNotes()
  void restoreFocusIfDropped(() => notesButton.value)
}

const hasLiveVideo = computed(() => Boolean(props.tavusDeploymentId))
const hasMicMode = computed(() => hasLiveVideo.value || speech.canListen)
const typing = computed(() => !speech.listening.value && (typedMode.value || !hasMicMode.value))
/** Where the learner's next reply starts. */
const replyControl = () => (typing.value ? draftInput.value : micButton.value)
watch(
  () => props.tavusDeploymentId,
  (deploymentId) => {
    if (liveCall.value && liveCall.value.deploymentId !== deploymentId) void closeLiveVideo()
    // Public settings can arrive after the learner has already started a typed reply.
    if (deploymentId && (draft.value || draftInput.value === document.activeElement)) typedMode.value = true
  },
)

const currentScenario = computed(() => XIAOMEI_SCENARIOS.find((option) => option.key === scenario.value)!)
const replies = computed(() => entries.value.filter((entry) => entry.speaker === 'STUDENT'))
const lastReply = computed(() => replies.value.at(-1))
/** Xiaomei's latest line. Every chat starts with one. */
const currentEntry = computed(() => entries.value.findLast((entry) => entry.speaker === 'XIAOMEI')!)
const unsaved = computed(() => !ended.value && (replies.value.length > 0 || Boolean(cleanDraft.value)))
watch(unsaved, (value) => emit('chatting', value))
const canEnd = computed(() => replies.value.length >= REPLIES_FOR_SUMMARY)
// The summary is a text reply: once those are blocked, ending the chat only leads to what Xiaomei remembers.
const endHint = computed(() => {
  if (props.blocked) return t(canEnd.value ? 'aiHelper.summaryBlockedEndHint' : 'aiHelper.summaryBlockedHint')
  return canEnd.value ? t('aiHelper.repliesDoneHint') : t('aiHelper.replyTwiceHint')
})
const currentTranslation = computed(() =>
  currentEntry.value.ai ? currentEntry.value.translation : t(currentScenario.value.opener.translationKey),
)
const liveReplyAnnouncement = computed(() => {
  if (thinking.value || liveCall.value || !currentEntry.value.ai) return ''
  const parts = [currentEntry.value.chinese]
  if (lastReply.value?.natural) {
    parts.push(`${t('aiHelper.moreNatural')} ${lastReply.value.natural}`)
    if (lastReply.value.tip) parts.push(lastReply.value.tip)
  }
  return parts.join(' ')
})
const scenarioOptions = computed(() =>
  XIAOMEI_SCENARIOS.map((option) => ({ value: option.key, label: t(option.labelKey) })),
)

function stopAudio(): void {
  speech.cancelListening()
  speech.stopSpeaking()
}

function showLatest(): void {
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
}

watch(() => entries.value.length, showLatest, { flush: 'post' })

async function openLiveVideo(): Promise<void> {
  const deploymentId = props.tavusDeploymentId
  if (!deploymentId || isStale()) return
  mic.cancel()
  stopAudio()
  failure.value = null
  const earlier = replies.value.length ? xiaomeiTurns(entries.value) : []
  const situation = t(currentScenario.value.labelKey)
  const context = `The learner is practising beginner Mandarin in this scenario: ${situation}. Keep the role-play going in short, simple Mandarin.`
  liveCall.value = {
    deploymentId,
    context: earlier.length ? `${context} Continue from these previous turns: ${JSON.stringify(earlier)}` : context,
    greeting: earlier.length ? '我们接着聊吧。' : currentScenario.value.opener.chinese,
    waiting: false,
    connected: false,
    recorded: false,
  }
  await nextTick()
  hangupButton.value?.focus({ preventScroll: true })
}

function liveConnected(): void {
  if (!liveCall.value) return
  liveCall.value.connected = true
  hadLiveCall.value = true
}

async function closeLiveVideo(): Promise<void> {
  if (!liveCall.value) return
  liveCall.value = null
  await nextTick()
  replyControl()?.focus({ preventScroll: true })
}

/** Hung up at the other end, for example at the longest call the service allows. */
function liveEnded(): void {
  if (!liveCall.value) return
  emit('toast', t('aiHelper.liveVideoEnded'))
  void closeLiveVideo()
}

const LIVE_FAILURES = new Map([
  ['MICROPHONE_BLOCKED_BY_PAGE', 'aiHelper.liveVideoMicBlocked'],
  [MICROPHONE_MISSING, 'aiHelper.micDenied'],
])

function liveFailed(code = ''): void {
  if (!liveCall.value) return
  recordFault(liveCall.value.connected ? 'video-disconnected' : 'video-unavailable')
  const key =
    LIVE_FAILURES.get(code) ?? (liveCall.value.connected ? 'aiHelper.liveVideoDropped' : 'aiHelper.liveVideoLoadError')
  failure.value = { reason: null, fallback: () => t(key) }
  if (!props.blocked) typedMode.value = true
  void closeLiveVideo()
}

function addLiveTurn(speaker: XiaomeiTurn['speaker'], chinese: string): void {
  if (!liveCall.value) return
  hadLiveCall.value = true
  const isXiaomei = speaker === 'XIAOMEI'
  if (isXiaomei && entries.value.length === 1 && chinese === entries.value[0]?.chinese) return
  entries.value.push({
    id: nextId++,
    speaker,
    chinese,
    ai: isXiaomei,
    via: isXiaomei ? undefined : 'voice',
  })
  if (isXiaomei) return
  clock.start()
  void recordLiveCall()
}

/** The learner has spoken: this week's talk with Xiaomei is done. A failed request is sent again with the next line. */
async function recordLiveCall(): Promise<void> {
  const call = liveCall.value
  if (!call || call.recorded || isStale()) return
  call.recorded = true
  try {
    await aiHelperApi.xiaomeiLiveCall()
    onUsed()
  } catch {
    call.recorded = false
  }
}

const listening = speech.listening
const canSend = computed(() => !props.blocked && !thinking.value && !listening.value && !liveCall.value)
const canStartMic = computed(() => (hasLiveVideo.value ? !thinking.value : canSend.value))

const notHeard = ref(false)
const listenSeconds = ref(0)
watch(listening, (active, _, cleanup) => {
  if (!active) return
  listenSeconds.value = 0
  const started = performance.now()
  const timer = setInterval(() => {
    listenSeconds.value = Math.floor((performance.now() - started) / 1000)
  }, 1000)
  cleanup(() => clearInterval(timer))
})

const mic = useMicPermission(async () => {
  if (!(await permit('SPEECH')) || isStale()) return
  // Text replies can be blocked while the browser is asked about the microphone.
  if (!canSend.value) return
  failure.value = null
  notHeard.value = false
  speech.listen((problem) => {
    if (isStale()) return
    if (!problem || problem === 'noSpeech') return sendHeard()
    const key = problem === 'denied' ? 'aiHelper.micDenied' : 'aiHelper.micUnavailable'
    failure.value = { reason: null, fallback: () => t(key) }
    // What was heard before that need not be typed again.
    const heard = formText(speech.heard.value)
    speech.cancelListening()
    if (heard) keepDraft(withinLimit(heard))
    chooseTyping()
  })
})

function chooseTyping(): void {
  mic.cancel()
  typedMode.value = true
  notHeard.value = false
  void nextTick(() => draftInput.value?.focus())
}

function sendHeard(): void {
  const text = formText(speech.heard.value)
  speech.cancelListening()
  if (text) void send(text, 'voice')
  else notHeard.value = true
}

function toggleMicrophone(): void {
  if (listening.value) return sendHeard()
  if (!canStartMic.value) return
  if (hasLiveVideo.value) void openLiveVideo()
  else void mic.request()
}

function cancelVoiceReply(): void {
  speech.cancelListening()
  void nextTick(() => replyControl()?.focus({ preventScroll: true }))
}

async function retryMicrophone(): Promise<void> {
  if (!canStartMic.value) return
  // Return to the draft after this voice turn, even if recognition is cancelled.
  typedMode.value = Boolean(cleanDraft.value)
  failure.value = null
  toggleMicrophone()
  await nextTick()
  // Our own question keeps the focus while it is open.
  if (!mic.asking.value) micButton.value?.focus()
}

const liveCallLabel = computed(() => {
  if (liveCall.value?.connected) return t('aiHelper.liveVideoConnected')
  return t(liveCall.value?.waiting ? 'aiHelper.liveVideoWaiting' : 'aiHelper.liveVideoLoading')
})
const micLabel = computed(() => {
  if (listening.value) return t('aiHelper.stopListening')
  return t(hasLiveVideo.value ? 'aiHelper.liveVideoStart' : 'aiHelper.speakReply')
})
const avatarState = computed<XiaomeiState | 'thinking'>(() => {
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
  hadLiveCall.value = false
  conversation += 1
  thinking.value = false
  liveCall.value = null
  stopAudio()
  notHeard.value = false
  scenario.value = key
  const { opener } = currentScenario.value
  entries.value = [{ id: nextId++, speaker: 'XIAOMEI', ai: false, chinese: opener.chinese, pinyin: opener.pinyin }]
  clock.reset()
  ended.value = false
  notesOpen.value = false
  resetSummaryMemory()
  pendingScenario.value = null
  reportTarget.value = null
  failure.value = null
  draft.value = ''
}

restart(scenario.value)

/** The summary takes its button along: on to where the next reply starts. */
function talkAgain(): void {
  restart(scenario.value)
  void restoreFocusIfDropped(replyControl, undefined, { preventScroll: true })
}

function chooseScenario(key: XiaomeiScenario): void {
  if (key === scenario.value) return
  if (!unsaved.value) return restart(key)
  mic.cancel()
  pendingScenario.value = key
}

/** Recognition can exceed the input limit. Mask contacts while they are still complete. */
function withinLimit(text: string): string {
  return text.length > MAX_REPLY ? redactAndTruncate(text, MAX_REPLY) : text
}

function keepDraft(message: string): void {
  // A microphone retry may have an earlier, unsent draft of its own.
  if (!cleanDraft.value) draft.value = message
  typedMode.value = true
}

async function send(text: string, via: NonNullable<TalkEntry['via']>): Promise<void> {
  const message = withinLimit(text)
  if (!message || isStale()) return
  if (!canSend.value) {
    if (via === 'voice' && props.blocked) keepDraft(message)
    return
  }
  const beforePermission = conversation
  if (!(await permit('TEXT')) || isStale() || beforePermission !== conversation || !canSend.value) return
  const hadReplyFocus = via === 'voice' || Boolean(replyDock.value?.contains(document.activeElement))
  clock.start()
  const mine = conversation
  const stillCurrent = () => mine === conversation && !isStale()
  failure.value = null
  notHeard.value = false
  const earlier = xiaomeiTurns(entries.value)
  entries.value.push({ id: nextId++, speaker: 'STUDENT', ai: false, chinese: message, via })
  const student = entries.value.at(-1)!
  const failSend = (reason: unknown, serverMessage?: string | null): void => {
    keepDraft(message)
    failure.value = { reason, fallback: () => serverMessageOr(serverMessage, t('aiHelper.xiaomeiError')) }
  }
  if (via === 'typed') {
    mic.cancel()
    draft.value = ''
  }
  thinking.value = true
  try {
    const result = await aiHelperApi.xiaomeiReply({
      scenario: scenario.value,
      turns: earlier,
      message,
      languagePreference: appLocale.value,
    })
    if (!stillCurrent()) return
    if (result.status !== 'SUCCESS' || !result.reply) {
      failSend(null, result.message)
      return
    }
    student.natural = result.naturalVersion
    student.tip = result.tip
    entries.value.push({ id: nextId++, speaker: 'XIAOMEI', ai: true, ...result.reply })
    if (voiceOn.value && onScreen) speech.speak(result.reply.chinese, slow.value)
  } catch (reason) {
    if (stillCurrent()) failSend(reason)
  } finally {
    onUsed()
    if (mine === conversation) {
      // No other turn can start while waiting. Remove the optimistic line if it has no reply.
      if (entries.value.at(-1) === student) {
        entries.value.pop()
        if (!replies.value.length) clock.reset()
      }
      thinking.value = false
      if (hadReplyFocus) {
        void restoreFocusIfDropped(replyControl, () => stillCurrent() && onScreen && !props.blocked, {
          preventScroll: true,
        })
      }
    }
  }
}

function toggleVoice(): void {
  voiceOn.value = !voiceOn.value
  if (!voiceOn.value) speech.stopSpeaking()
}

function reportLine(id: number): void {
  const entry = entries.value.find((line) => line.id === id)
  if (
    !entry?.ai ||
    entry.speaker !== 'XIAOMEI' ||
    entry.reported ||
    liveCall.value ||
    listening.value ||
    thinking.value
  )
    return
  mic.cancel()
  reportTarget.value = buildLineReportTarget(entries.value, entry, t('aiHelper.you'))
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

function endConversation(): void {
  mic.cancel()
  speech.stopSpeaking()
  minutes.value = clock.stop()
  ended.value = true
  void loadSummary(props.blocked !== null)
}

onBeforeUnmount(() => {
  conversation += 1
})
onActivated(() => {
  onScreen = true
  if (!ended.value && entries.value.length > 1) void nextTick(showLatest)
})
onDeactivated(() => {
  onScreen = false
  liveCall.value = null
})
</script>
