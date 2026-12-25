<template>
  <section class="panel ai-maker" :aria-labelledby="`${baseId}-title`">
    <h2 :id="`${baseId}-title`" class="card-title">{{ t(isQuiz ? 'aiHelper.quickQuiz' : 'aiHelper.story') }}</h2>

    <form class="ai-maker-form" :class="{ 'has-count': isQuiz }" @submit.prevent="make">
      <div class="field">
        <label class="field-label" :for="`${baseId}-topic`">{{
          t(isQuiz ? 'aiHelper.topic' : 'aiHelper.storyTopic')
        }}</label>
        <input
          :id="`${baseId}-topic`"
          ref="topicField"
          v-model="topic"
          class="input"
          autocomplete="off"
          maxlength="200"
          :disabled="locked"
          :placeholder="t(isQuiz ? 'aiHelper.quizTopicPlaceholder' : 'aiHelper.storyTopicPlaceholder')"
        />
      </div>
      <div v-if="isQuiz" class="field">
        <label class="field-label" :for="`${baseId}-count`">{{ t('aiHelper.questions') }}</label>
        <select :id="`${baseId}-count`" v-model.number="count" class="select" :disabled="locked">
          <option v-for="value in QUESTION_COUNTS" :key="value" :value="value">{{ value }}</option>
        </select>
      </div>
      <button class="btn btn-primary" type="submit" :disabled="locked || !cleanTopic" :aria-busy="making">
        {{ making ? t('aiHelper.making') : t(isQuiz ? 'aiHelper.makeQuiz' : 'aiHelper.makeStory') }}
        <IconGlyph name="chevronRight" :size="16" />
      </button>
    </form>

    <div class="ai-topics">
      <span class="ai-topics-label" aria-hidden="true">{{ t('aiHelper.tryATopic') }}</span>
      <FilterChips
        v-model="topic"
        :options="topicOptions"
        :label="t('aiHelper.tryATopic')"
        size="sm"
        :disabled="locked"
      />
    </div>

    <p v-if="error" class="callout is-compact is-danger" role="alert">
      <IconGlyph name="alert" :size="16" />
      <span>{{ error }}</span>
    </p>

    <div
      v-if="making || generation || !blocked"
      ref="resultEl"
      class="ai-panel"
      role="group"
      :aria-labelledby="`${baseId}-title`"
      tabindex="-1"
      :data-testid="generation && !making && isQuiz ? 'ai-quiz-result' : undefined"
    >
      <header v-if="making || generation" class="ai-panel-head">
        <div class="ai-panel-source">
          <span class="page-eyebrow">{{ t('aiHelper.madeBySparkbot') }}</span>
          <AiResultLabel />
        </div>
        <div class="ai-panel-aside">
          <AiNotice :text="aiNotice" />
          <template v-if="generation && !making">
            <button v-if="!reported" class="btn btn-ghost btn-sm ai-result-report" type="button" @click="report">
              <IconGlyph name="flag" :size="16" />
              {{ t('aiSafety.report') }}
            </button>
            <span v-else class="ai-reported ai-result-report"
              ><IconGlyph name="status" :size="14" />{{ t('aiSafety.reported') }}</span
            >
          </template>
        </div>
      </header>
      <p v-if="making" class="ai-result-title" role="status" aria-live="polite">
        {{
          isQuiz
            ? t('aiHelper.quizMakingHint', { count, topic: cleanTopic })
            : t('aiHelper.storyMakingHint', { topic: cleanTopic })
        }}
      </p>
      <!-- What is coming, in outline: the questions, or the lines of the story beside its words. -->
      <div v-if="making" class="ai-panel-making" aria-hidden="true">
        <div v-if="isQuiz" class="ai-questions">
          <div v-for="row in count" :key="row" class="ai-question">
            <span class="skeleton skeleton-line" />
            <div class="ai-options">
              <span v-for="option in 3" :key="option" class="skeleton ai-making-option" />
            </div>
          </div>
        </div>
        <div v-else class="ai-story-columns">
          <div v-for="column in 2" :key="column" class="ai-story-lines">
            <span v-for="row in 4" :key="row" class="skeleton ai-making-option" />
          </div>
        </div>
      </div>
      <div v-if="generation" v-show="!making" class="ai-panel-body">
        <AiStoryResult
          v-if="generation.story"
          ref="storyResultRef"
          :story="generation.story"
          :topic="generation.topic"
        />
        <AiChoiceQuestions v-else :questions="generation.questions" :paused="making" hints />
      </div>
      <template v-if="!making && !generation">
        <StatePanel
          tone="empty"
          :icon="isQuiz ? 'quiz' : 'story'"
          :title="t(isQuiz ? 'aiHelper.quizEmptyTitle' : 'aiHelper.storyEmptyTitle')"
          :message="t(isQuiz ? 'aiHelper.quizEmptyHint' : 'aiHelper.storyEmptyHint')"
        />
        <AiNotice :text="aiNotice" />
      </template>
    </div>
    <AiNotice v-else :text="aiNotice" />

    <AiReportDialog
      v-if="reportTarget"
      :payload="reportTarget.payload"
      :title="t(reportTarget.titleKey)"
      :attached="t(reportTarget.attachedKey)"
      @close="reportTarget = null"
      @sent="onReported"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId } from 'vue'

import { aiHelperApi } from '@/api/ai'
import FilterChips from '@/components/common/FilterChips.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { aiGeneratorBundle } from '@/plugins/aiGeneratorMessages'
import { appLocale } from '@/plugins/i18n'
import type { AiStoryGeneratorResponse, ChoiceQuestion } from '@/types/ai'
import { storyVocabularyRows } from '@/utils/aiPracticeQuiz'
import { restoreFocusIfDropped } from '@/utils/focus'
import { aiInputText } from '@/utils/personalDataRedactor'
import { serverMessageOr } from '@/utils/serverMessages'

import AiChoiceQuestions from './AiChoiceQuestions.vue'
import AiNotice from './AiNotice.vue'
import AiReportDialog from './AiReportDialog.vue'
import AiResultLabel from './AiResultLabel.vue'
import AiStoryResult from './AiStoryResult.vue'
import { notifyAiUsed, revealResult, type AiBlockedReason, type AiReportTarget } from './aiHelper'
import '@/styles/ai-generator.css'

/** A topic generates a quiz or a story for self-practice. Answers are checked in the browser. */
const props = defineProps<{
  kind: 'quiz' | 'story'
  blocked: AiBlockedReason
  aiNotice: string
}>()
const emit = defineEmits<{ used: []; reported: [] }>()

const QUESTION_COUNTS = [1, 2, 3, 4, 5] as const
const QUIZ_TOPICS = [
  'aiHelper.topicNumbers',
  'aiHelper.topicFood',
  'aiHelper.topicDirections',
  'aiHelper.topicTime',
  'aiHelper.topicFamily',
  'aiHelper.topicShopping',
  'aiHelper.topicWeather',
  'aiHelper.topicHobbies',
  'aiHelper.topicTransport',
  'aiHelper.topicCampus',
] as const
const STORY_TOPICS = [
  'aiHelper.topicLrt',
  'aiHelper.topicMyFamily',
  'aiHelper.topicRainyDay',
  'aiHelper.topicPasarMalam',
  'aiHelper.topicWeekend',
  'aiHelper.topicFirstDay',
  'aiHelper.topicLostPhone',
  'aiHelper.topicBirthday',
  'aiHelper.topicClinic',
  'aiHelper.topicHariRaya',
] as const

const { t } = useLocalMessages({ aiHelper: aiGeneratorBundle })
const baseId = useId()
const isQuiz = computed(() => props.kind === 'quiz')
const errorKey = computed(() => (isQuiz.value ? 'aiHelper.quizError' : 'aiHelper.storyError'))

const topic = ref('')
const cleanTopic = computed(() => aiInputText(topic.value))
const count = ref(3)
const making = ref(false)
const locked = computed(() => Boolean(props.blocked) || making.value)
const { error, failure } = useRequestFailure()
const generation = shallowRef<{
  topic: string
  title: string | null
  story: AiStoryGeneratorResponse | null
  questions: ChoiceQuestion[]
} | null>(null)
const reported = ref(false)
const reportTarget = shallowRef<AiReportTarget | null>(null)
const topicField = ref<HTMLInputElement | null>(null)
const resultEl = ref<HTMLElement | null>(null)
const storyResultRef = ref<InstanceType<typeof AiStoryResult> | null>(null)
const { isUnmounted, captureSession } = useStaleGuard()

const topicOptions = computed(() =>
  (isQuiz.value ? QUIZ_TOPICS : STORY_TOPICS).map((key) => {
    const label = t(key)
    return { value: label, label }
  }),
)
async function make(): Promise<void> {
  const submittedTopic = cleanTopic.value
  if (!submittedTopic || locked.value) return
  const { session, isStale } = captureSession()
  let made = false
  storyResultRef.value?.stopReading()
  failure.value = null
  making.value = true
  try {
    const request = { topic: submittedTopic, languagePreference: appLocale.value }
    const result = isQuiz.value
      ? await aiHelperApi.quiz({ ...request, numberOfQuestions: count.value })
      : await aiHelperApi.story(request)
    if (isStale()) return
    if (result.status !== 'SUCCESS' || !('questions' in result ? result.questions.length : result.lines.length)) {
      const { status, message } = result
      const key = status === 'UNAVAILABLE' ? 'aiHelper.sparkbotUnavailableShort' : errorKey.value
      failure.value = { reason: null, fallback: () => serverMessageOr(message, t(key)) }
      return
    }
    generation.value = {
      topic: submittedTopic,
      title: result.title,
      story: 'lines' in result ? result : null,
      questions:
        'questions' in result
          ? result.questions.map(({ questionText, options, correctAnswer, explanation }) => ({
              question: questionText,
              options,
              answer: correctAnswer,
              note: explanation,
            }))
          : result.comprehensionQuestions,
    }
    reported.value = false
    made = true
  } catch (reason) {
    if (!isStale()) failure.value = { reason, fallback: () => t(errorKey.value) }
    return
  } finally {
    if (!isUnmounted()) making.value = false
    notifyAiUsed(session, !isStale(), emit)
    // The form was disabled meanwhile, which dropped the focus: on to the result, or back to the topic.
    const target = made ? resultEl : topicField
    void restoreFocusIfDropped(
      () => target.value,
      () => !isStale(),
      { preventScroll: true },
    )
  }
  await nextTick()
  if (!isStale()) revealResult(resultEl.value)
}

function report(): void {
  if (!generation.value) return
  const { topic: resultTopic, title, story: storyResult, questions } = generation.value
  const titleLine = [title, storyResult?.titleTranslation].filter(Boolean).join(' · ')
  const storyLines =
    storyResult?.lines.map((line) => [line.chinese, line.pinyin, line.translation].filter(Boolean).join(' | ')) ?? []
  const vocabularyLines = storyResult
    ? storyVocabularyRows(storyResult, appLocale.value).map((word) =>
        [word.chineseWord, word.pinyin, word.meaning].filter(Boolean).join(' — '),
      )
    : []
  const questionLines = questions.map(({ question, options, answer, note }, index) => {
    const base = `${index + 1}. ${question} [${options.join(' / ')}] → ${answer}`
    return note ? `${base} (${note})` : base
  })
  reportTarget.value = {
    payload: {
      featureKey: isQuiz.value ? 'QUIZ_GENERATOR' : 'STORY_GENERATOR',
      promptSnapshot: resultTopic,
      aiResponseSnapshot: [titleLine, ...storyLines, ...vocabularyLines, ...questionLines].filter(Boolean).join('\n'),
    },
    titleKey: isQuiz.value ? 'aiHelper.reportQuizTitle' : 'aiHelper.reportStoryTitle',
    attachedKey: isQuiz.value ? 'aiHelper.reportQuizAttached' : 'aiHelper.reportStoryAttached',
  }
}

function onReported(): void {
  reportTarget.value = null
  reported.value = true
  emit('reported')
}
</script>
