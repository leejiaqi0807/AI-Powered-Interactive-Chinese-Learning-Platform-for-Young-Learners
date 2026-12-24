<template>
  <section class="quiz-review" :aria-labelledby="`${baseId}-title`">
    <h2 :id="`${baseId}-title`" class="card-title">
      {{ title }}<template v-if="correctSummary"> · {{ correctSummary }}</template>
    </h2>
    <ol v-if="wrong.length" class="row-list">
      <li v-for="question in wrong" :key="question.questionId" class="quiz-review-item">
        <div class="quiz-review-item-head">
          <strong :id="`${baseId}-q-${question.questionId}`" class="row-list-title">
            {{ question.number }}. <CjkText :text="question.text" />
          </strong>
          <StatusPill :label="t('classPlayer.result.incorrect')" tone="danger" icon="close" />
        </div>
        <template v-if="question.imageUrl">
          <p v-if="failedPictures.has(question.questionId)" class="field-error">
            {{ t('classPlayer.quiz.imageError') }}
          </p>
          <img
            v-else
            class="class-quiz-image"
            :src="question.imageUrl"
            :alt="t('classPlayer.quiz.imageAlt')"
            @error="failedPictures.add(question.questionId)"
          />
        </template>
        <template v-if="question.audioUrl">
          <button
            type="button"
            class="btn btn-secondary btn-sm quiz-review-play"
            :aria-describedby="`${baseId}-q-${question.questionId}`"
            @click="playAudio(question.audioUrl)"
          >
            <IconGlyph name="audio" :size="16" />{{ t('classPlayer.quiz.playAudio') }}
          </button>
          <p v-if="failedUrl === question.audioUrl" class="field-error" role="alert">
            {{ t('classPlayer.quiz.audioError') }}
          </p>
        </template>
        <p class="quiz-review-line">
          {{ t('classPlayer.result.yourAnswer') }}
          <strong><CjkText :text="question.yourAnswer" /></strong>
          <template v-if="question.correctAnswer">
            · {{ t('classPlayer.result.correctAnswer') }}
            <strong><CjkText :text="question.correctAnswer" /></strong>
          </template>
        </p>
        <!-- Why the pick was wrong (the admin's feedback on that answer), then why the right one is right. -->
        <p v-if="question.optionFeedback" class="quiz-review-line" data-testid="quiz-review-feedback">
          <CjkText :text="question.optionFeedback" />
        </p>
        <p v-if="question.explanation" class="quiz-review-line is-muted"><CjkText :text="question.explanation" /></p>
        <RouterLink
          v-if="canAsk"
          class="btn btn-link quiz-review-ask"
          :aria-describedby="`${baseId}-q-${question.questionId}`"
          :to="{
            name: 'student-ai',
            params: { tab: 'ask' },
            query: { q: question.prompt },
          }"
        >
          <IconGlyph name="ai" :size="16" />{{ t('classPlayer.result.askSparkBot') }}
        </RouterLink>
      </li>
    </ol>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, useId } from 'vue'
import { RouterLink } from 'vue-router'

import { aiHelperApi } from '@/api/ai'
import { useQuizAudio } from '@/components/classes/useQuizAudio'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import CjkText from '@/components/learning/CjkText.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { onDataChange } from '@/composables/useProgressRefresh'
import { useResource } from '@/composables/useResource'
import { classPlayerMessages } from '@/plugins/classPlayerMessages'
import { AI_QUESTION_LIMIT } from '@/types/ai'
import type { QuizResult } from '@/types/classes'
import { formatList } from '@/utils/format'
import { redactAndTruncate } from '@/utils/personalDataRedactor'

/**
 * The review of a lesson quiz attempt, under its result in focus mode and on an earlier attempt's page. Every wrong
 * answer is shown with the question's picture or recording, what was right, the feedback on the answer picked (when the
 * admin wrote one), the explanation and, while SparkBot can answer, a question for it; the right ones are named in the
 * heading ("Questions 1–3 were correct.").
 */
const props = defineProps<{ result: QuizResult; title: string }>()

const { t, locale } = useLocalMessages({ classPlayer: classPlayerMessages })
const baseId = useId()

const wrong = computed(() =>
  props.result.questions
    .filter((item) => !item.correct)
    .map((item) => {
      const answer = oneLine(item.yourAnswer) || t('classPlayer.result.noAnswer')
      const correct = oneLine(item.correctAnswer)
      const prompt = correct
        ? t('classPlayer.result.askQuestion', { question: item.text, answer, correct })
        : t('classPlayer.result.askQuestionNoCorrect', { question: item.text, answer })
      return {
        ...item,
        yourAnswer: answer,
        correctAnswer: correct,
        prompt: redactAndTruncate(prompt, AI_QUESTION_LIMIT),
      }
    }),
)

const failedPictures = reactive(new Set<number>())
const { failedUrl, play: playAudio } = useQuizAudio()

const sparkBot = useResource(aiHelperApi.status, wrong.value.length > 0)
onDataChange(['ai', 'day', 'resume'], () => {
  if (wrong.value.length) void sparkBot.reload()
})
/** Asking leads to a closed box while SparkBot is off or today's requests are used up. Not known yet, it stays offered. */
const canAsk = computed(() => {
  const status = sparkBot.data.value
  return !status || (status.features.CHAT_TUTOR && status.usedToday < status.dailyLimit)
})

/** "Questions 1–3 and 5 were correct.": runs of numbers in a row read as a range. */
const correctSummary = computed(() => {
  const numbers = props.result.questions
    .filter((question) => question.correct)
    .map((question) => question.number)
    .sort((a, b) => a - b)
  let start = numbers[0]
  if (start === undefined) return ''
  const runs: string[] = []
  numbers.forEach((number, position) => {
    const next = numbers[position + 1]
    if (next === number + 1) return
    runs.push(start === number ? String(number) : `${start}–${number}`)
    if (next !== undefined) start = next
  })
  return t('classPlayer.result.correctSummary', { numbers: formatList(runs, locale.value) }, numbers.length)
})

/** An answer can hold its pinyin on a second line; here it runs on. */
function oneLine(answer: string | null): string {
  return (answer ?? '').replace(/\s*\n\s*/g, ' ').trim()
}
</script>
