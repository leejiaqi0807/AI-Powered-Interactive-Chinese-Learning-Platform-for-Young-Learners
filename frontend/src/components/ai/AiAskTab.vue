<template>
  <div class="ai-ask">
    <section class="panel ai-ask-chat" :aria-labelledby="`${baseId}-title`">
      <header class="section-header">
        <h2 :id="`${baseId}-title`" class="card-title">{{ t('aiHelper.tabAsk') }}</h2>
        <div class="btn-group is-sm">
          <button v-if="exchanges.length && !following" class="btn btn-link btn-sm" type="button" @click="showLatest">
            <IconGlyph name="chevronDown" :size="16" />
            {{ t('aiHelper.latestMessage') }}
          </button>
          <button
            v-if="exchanges.length"
            class="btn btn-secondary btn-sm"
            type="button"
            :disabled="asking"
            @click="newChat"
          >
            {{ t('aiHelper.newChat') }}
          </button>
          <button
            class="btn btn-secondary btn-sm"
            type="button"
            :disabled="asking"
            aria-haspopup="dialog"
            data-testid="open-chat-history"
            @click="historyOpen = true"
          >
            <IconGlyph name="history" :size="16" />
            {{ t('aiHelper.history') }}
          </button>
        </div>
      </header>

      <div
        ref="thread"
        class="ai-thread"
        role="log"
        :aria-labelledby="`${baseId}-title`"
        :tabindex="exchanges.length ? 0 : undefined"
        aria-live="polite"
        @scroll.passive="onThreadScroll"
        @wheel.passive="cancelReturn"
        @pointerdown="cancelReturn"
        @keydown="cancelReturn"
      >
        <StatePanel
          v-if="!exchanges.length"
          class="ai-thread-empty"
          tone="empty"
          icon="chat"
          :title="t('aiHelper.askEmptyTitle')"
          :message="t('aiHelper.askEmpty')"
        >
          <template #actions>
            <button
              v-for="key in SAMPLE_KEYS"
              :key="key"
              class="btn btn-secondary btn-sm"
              type="button"
              :disabled="Boolean(blocked)"
              @click="ask(t(key))"
            >
              {{ t(key) }}
            </button>
          </template>
        </StatePanel>
        <template v-for="(exchange, index) in exchanges" :key="index">
          <div class="ai-message is-you">
            <p class="ai-message-who">{{ t('aiHelper.you') }}</p>
            <p class="ai-bubble">{{ exchange.question }}</p>
          </div>
          <div class="ai-message is-bot" :aria-busy="exchange.status === 'pending'">
            <p class="ai-message-who">
              SparkBot
              <AiResultLabel v-if="exchange.status === 'answered' || exchange.status === 'stopped'" />
            </p>
            <p v-if="exchange.status === 'pending' && !exchange.answer" class="ai-answer is-thinking">
              <IconGlyph name="clock" :size="16" />
              {{ t('aiHelper.sparkbotThinking') }}
              <span class="ai-dots" aria-hidden="true"><span /><span /><span /></span>
            </p>
            <p v-else class="ai-answer" :class="{ 'is-problem': exchange.status === 'problem' }">
              {{
                exchange.status === 'problem'
                  ? serverMessageOr(exchange.answer, t('aiHelper.askError'))
                  : exchange.answer
              }}
            </p>
            <div v-if="exchange.status === 'answered' && exchange.messageId" class="ai-message-actions">
              <button
                v-if="!reported.has(exchange.messageId)"
                class="btn btn-ghost btn-sm"
                type="button"
                @click="reportingId = exchange.messageId"
              >
                <IconGlyph name="flag" :size="16" />
                {{ t('aiSafety.report') }}
              </button>
              <span v-else class="ai-reported"><IconGlyph name="status" :size="14" />{{ t('aiSafety.reported') }}</span>
            </div>
          </div>
        </template>
      </div>

      <div ref="composer" class="ai-ask-composer">
        <p v-if="error" class="callout is-compact is-danger" role="alert">
          <IconGlyph name="alert" :size="16" />
          <span>{{ error }}</span>
        </p>
        <div class="ai-topics">
          <span :id="`${baseId}-quick-start`" class="ai-topics-label">{{ t('aiHelper.quickStart') }}</span>
          <div class="btn-group is-sm" role="group" :aria-labelledby="`${baseId}-quick-start`">
            <button
              v-for="starter in STARTERS"
              :key="starter.labelKey"
              class="btn btn-secondary btn-sm"
              type="button"
              :disabled="Boolean(blocked) || asking"
              @click="startWith(t(starter.startKey))"
            >
              <IconGlyph :name="starter.icon" :size="16" />
              {{ t(starter.labelKey) }}
            </button>
          </div>
        </div>
        <form class="ai-ask-bar" @submit.prevent="ask(question)">
          <label class="sr-only" :for="`${baseId}-question`">{{ t('aiHelper.askLabel') }}</label>
          <textarea
            :id="`${baseId}-question`"
            ref="input"
            v-model="question"
            class="textarea"
            rows="1"
            :maxlength="AI_QUESTION_LIMIT"
            :disabled="Boolean(blocked) || asking"
            :placeholder="placeholder"
            @keydown.enter.exact="sendOnEnter"
          />
          <button v-if="asking" class="btn btn-secondary" type="button" data-testid="ai-ask-stop" @click="stopAsking">
            <IconGlyph name="stop" :size="16" />
            {{ t('aiHelper.stop') }}
          </button>
          <button v-else class="btn btn-primary" type="submit" :disabled="Boolean(blocked) || !formText(question)">
            {{ t('aiHelper.send') }}
            <IconGlyph name="send" :size="16" />
          </button>
        </form>
      </div>
    </section>

    <div class="ai-ask-rail">
      <slot name="rail" />
      <AiNotice :text="aiNotice" />
    </div>

    <AiChatHistory
      v-if="historyOpen"
      :reported="reported"
      @report="reportingId = $event"
      @close="historyOpen = false"
      @cleared="onCleared"
    />
    <AiReportDialog
      v-if="reportingId"
      :payload="{ featureKey: 'CHAT_TUTOR', chatMessageId: reportingId }"
      :title="t('aiHelper.reportAnswerTitle')"
      :subtitle="t('aiHelper.reportLeadHere')"
      :attached="t('aiHelper.reportAnswerAttached')"
      @close="reportingId = null"
      @sent="onReported"
    />
  </div>
</template>

<script setup lang="ts">
import { permit } from '@/api/privacy'
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  reactive,
  ref,
  useId,
  watch,
} from 'vue'

import { aiHelperApi } from '@/api/ai'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { ToastEvent } from '@/composables/useToast'
import { aiAskBundle } from '@/plugins/aiAskMessages'
import { appLocale } from '@/plugins/i18n'
import { AI_QUESTION_LIMIT } from '@/types/ai'
import { hasServerMessage, resolveApiError } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formText } from '@/utils/formText'
import { redactAndTruncate } from '@/utils/personalDataRedactor'
import { isImeComposing } from '@/utils/questionShortcut'
import { SERVER_MESSAGE, serverMessageOr } from '@/utils/serverMessages'

import AiChatHistory from './AiChatHistory.vue'
import AiNotice from './AiNotice.vue'
import AiReportDialog from './AiReportDialog.vue'
import AiResultLabel from './AiResultLabel.vue'
import { notifyAiUsed, type AiBlockedReason } from './aiHelper'
import '@/styles/ai-ask.css'

/**
 * Ask SparkBot: short explanations and examples for beginners, streamed as they are written. A visit keeps one chat
 * session so follow-up questions have context; the Quick start buttons (explain a word, check a sentence, give examples,
 * explain grammar) start a question for the learner to finish, and `?q=` (from the review of a class quiz) fills the
 * box. The page puts My reports in the `rail` slot.
 */
const props = defineProps<{
  blocked: AiBlockedReason
  initialQuestion?: string | null
  aiNotice: string
}>()
const emit = defineEmits<{ used: []; reported: []; toast: ToastEvent }>()

type ExchangeStatus = 'pending' | 'answered' | 'stopped' | 'problem'

interface Exchange {
  question: string
  answer: string
  status: ExchangeStatus
  messageId: number | null
}

const SAMPLE_KEYS = ['aiHelper.sampleHello', 'aiHelper.sampleThanks', 'aiHelper.sampleNumbers'] as const
/** Quick start: the start of a question for the student to finish. */
const STARTERS = [
  { icon: 'language', labelKey: 'aiHelper.explainWord', startKey: 'aiHelper.explainWordStart' },
  { icon: 'checklist', labelKey: 'aiHelper.checkSentence', startKey: 'aiHelper.checkSentenceStart' },
  { icon: 'layers', labelKey: 'aiHelper.giveExamples', startKey: 'aiHelper.giveExamplesStart' },
  { icon: 'learn', labelKey: 'aiHelper.explainGrammar', startKey: 'aiHelper.explainGrammarStart' },
] as const
const { t } = useLocalMessages({ aiHelper: aiAskBundle })
const baseId = useId()
const { captureSession } = useStaleGuard()

const question = ref(redactAndTruncate(props.initialQuestion ?? '', AI_QUESTION_LIMIT))
const input = ref<HTMLTextAreaElement | null>(null)
const composer = ref<HTMLDivElement | null>(null)
const thread = ref<HTMLDivElement | null>(null)
const exchanges = ref<Exchange[]>([])
const following = ref(true)
let sessionId: number | undefined
const asking = computed(() => exchanges.value.at(-1)?.status === 'pending')
const { failure, error } = useRequestFailure((reason) =>
  sessionEnded(reason) ? t('aiHelper.sessionEnded') : resolveApiError(reason, t('aiHelper.askError')),
)
const historyOpen = ref(false)
const reportingId = ref<number | null>(null)
const reported = reactive(new Set<number>())
let stream: AbortController | null = null
const stopAsking = () => stream?.abort()
let activeOnScreen = true
const threadResize = new ResizeObserver(scrollToEnd)
let followedTop = 0
let returnFrame: number | undefined

const placeholder = computed(() => {
  if (props.blocked === 'limit') return t('aiHelper.limitPlaceholder')
  return t(props.blocked ? 'aiHelper.blockedPlaceholder' : 'aiHelper.askPlaceholder')
})

onMounted(() => {
  if (question.value) input.value?.focus()
  if (thread.value) threadResize.observe(thread.value)
})

onActivated(() => {
  activeOnScreen = true
  if (exchanges.value.length) void nextTick(scrollToEnd)
})

onDeactivated(() => {
  cancelReturn()
  activeOnScreen = false
})

watch(
  () => props.initialQuestion,
  (next) => {
    if (!next) return
    question.value = redactAndTruncate(next, AI_QUESTION_LIMIT)
    void nextTick(() => input.value?.focus())
  },
)

/** Puts the start of a question before what is typed already, in place of a starter chosen before it. */
async function startWith(prefix: string): Promise<void> {
  const earlier = STARTERS.map(({ startKey }) => t(startKey)).find((start) => question.value.startsWith(start.trim()))
  const typed = earlier ? question.value.slice(earlier.trim().length) : question.value
  const next = prefix + typed.trimStart()
  if (next.length <= AI_QUESTION_LIMIT) question.value = next
  await nextTick()
  input.value?.focus()
  input.value?.setSelectionRange(question.value.length, question.value.length)
}

/** Enter sends, unless it belongs to an input method. */
function sendOnEnter(event: KeyboardEvent): void {
  if (isImeComposing(event)) return
  event.preventDefault()
  void ask(question.value)
}

// A learner reading an earlier explanation can pause following the stream by scrolling up.
function onThreadScroll(): void {
  const log = thread.value
  if (activeOnScreen && log && exchanges.value.length) {
    // An automatic scroll can arrive after a resize, before the observer catches up.
    if (following.value && log.scrollTop === followedTop) return
    if (returnFrame !== undefined) {
      returnToEnd()
      return
    }
    following.value = log.scrollHeight - log.clientHeight - log.scrollTop <= 4
  }
}

function scrollToEnd(): void {
  if (following.value && activeOnScreen && thread.value) {
    thread.value.scrollTop = exchanges.value.length ? thread.value.scrollHeight : 0
    followedTop = thread.value.scrollTop
  }
}

function cancelReturn(): void {
  if (returnFrame !== undefined) cancelAnimationFrame(returnFrame)
  returnFrame = undefined
}

// A preceding keyboard scroll can still deliver compositor updates after the click.
// Keep the end anchored for two quiet frames unless the reader scrolls again.
function returnToEnd(): void {
  cancelReturn()
  scrollToEnd()
  returnFrame = requestAnimationFrame(() => {
    returnFrame = requestAnimationFrame(() => {
      returnFrame = undefined
      scrollToEnd()
    })
  })
}

function showLatest(): void {
  following.value = true
  thread.value?.focus({ preventScroll: true })
  returnToEnd()
}

// Vue batches deltas into one scroll after each render.
watch(() => [exchanges.value.length, exchanges.value.at(-1)?.answer, asking.value], scrollToEnd, { flush: 'post' })

async function ask(text: string): Promise<void> {
  const message = formText(text)
  if (!message || asking.value || props.blocked) return
  const { session, isStale } = captureSession()
  if (!(await permit('TEXT')) || isStale() || !activeOnScreen || asking.value || props.blocked) return
  const hadPromptFocus = Boolean(
    composer.value?.contains(document.activeElement) || thread.value?.contains(document.activeElement),
  )
  following.value = true
  failure.value = null
  // A sample sends its own question. Keep any different draft in the composer.
  if (text === question.value) question.value = ''
  const current = reactive<Exchange>({
    question: message,
    answer: '',
    status: 'pending',
    messageId: null,
  })
  exchanges.value.push(current)
  const controller = new AbortController()
  stream = controller
  const isCurrentRequest = () => !controller.signal.aborted && !isStale()
  let requestStarted = false
  try {
    await nextTick()
    if (!isCurrentRequest()) return
    requestStarted = true
    const reply = await aiHelperApi.chatStream(
      { message, languagePreference: appLocale.value, sessionId },
      {
        onDelta: (chunk) => {
          if (!isCurrentRequest()) return
          current.answer += chunk
        },
        signal: controller.signal,
      },
    )
    if (!isCurrentRequest()) return
    current.status = reply.status === 'SUCCESS' ? 'answered' : 'problem'
    current.answer = reply.aiResponse
    current.messageId = reply.chatMessageId
    if (reply.sessionId) sessionId = reply.sessionId
  } catch (reason) {
    if (!isCurrentRequest()) return
    // Another tab cleared this conversation. Retry without its stale context.
    if (sessionEnded(reason)) {
      sessionId = undefined
      exchanges.value = []
    }
    failure.value = { reason }
  } finally {
    stream = null
    const active = !isStale()
    // Keep a deliberately stopped partial answer. Drop an unfinished exchange on any other failure.
    if (current.status === 'pending') {
      if (active && controller.signal.aborted && current.answer.trim()) current.status = 'stopped'
      else if (exchanges.value.at(-1) === current) exchanges.value.pop()
    }
    // Restore an unanswered question unless a newer draft or linked question took its place.
    if (active && !question.value && (current.status === 'pending' || current.status === 'problem')) {
      question.value = message
    }
    if (requestStarted) notifyAiUsed(session, active, emit)
    if (hadPromptFocus) {
      void restoreFocusIfDropped(
        () => input.value,
        () => !isStale() && activeOnScreen,
        { preventScroll: true },
      )
    }
  }
}

function newChat(): void {
  cancelReturn()
  following.value = true
  exchanges.value = []
  sessionId = undefined
  failure.value = null
  void nextTick(() => input.value?.focus({ preventScroll: true }))
}

function sessionEnded(reason: unknown): boolean {
  // The stream may already be open: its error event carries the message without a status.
  return hasServerMessage(reason, SERVER_MESSAGE.CHAT_GONE)
}

function onCleared(): void {
  historyOpen.value = false
  reported.clear()
  newChat()
  emit('toast', t('aiHelper.historyCleared'))
}

function onReported(): void {
  if (reportingId.value) reported.add(reportingId.value)
  reportingId.value = null
  emit('reported')
}

onBeforeUnmount(() => {
  cancelReturn()
  threadResize.disconnect()
  stopAsking()
})
</script>
