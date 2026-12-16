<template>
  <div class="practice-review">
    <AppToast :message="toast" />
    <FocusTopBar
      :label="topLabel"
      :close-label="t('learn.leaveReview')"
      :close-disabled="savingResult"
      :progress="progress"
      :progress-label="t('learn.reviewProgress')"
      @close="requestLeave"
    />
    <h1 class="sr-only">{{ t('learn.reviewTitle') }}</h1>
    <p class="sr-only" role="status">{{ doneAnnouncement }}</p>

    <div class="focus-stage">
      <ResourcePanel
        v-if="review.loading.value || review.error.value"
        heading-tag="h2"
        spacious
        :resource="review"
        :loading-title="t('learn.reviewLoading')"
        :loading-message="t('learn.reviewLoadingHint')"
        :error-title="t('learn.reviewError')"
      />
      <StatePanel
        v-else-if="!questions.length"
        heading-tag="h2"
        tone="empty"
        icon="correct"
        :title="t('learn.nothingToReview')"
        :message="t('learn.nothingToReviewHint')"
        spacious
      >
        <template #actions>
          <RouterLink class="btn btn-primary" :to="listRoute">{{ t('common.goToPractice') }}</RouterLink>
        </template>
      </StatePanel>

      <section v-else-if="result" class="practice-review-done" data-testid="review-complete">
        <h2 ref="doneHeading" class="focus-headline" tabindex="-1">{{ doneTitle }}</h2>
        <dl class="learn-done-stats">
          <div class="is-xp">
            <dt>{{ t('learn.xpEarned') }}</dt>
            <dd>+{{ result.xp.xpEarned + result.xp.bonusXp }}</dd>
          </div>
          <div>
            <dt>{{ t('learn.cleared') }}</dt>
            <dd>{{ result.cleared }}</dd>
          </div>
          <div>
            <dt>{{ t('learn.leftForLater') }}</dt>
            <dd>{{ result.left }}</dd>
          </div>
        </dl>
        <p v-if="result.changed" role="status" class="type-caption">
          {{ t('learn.reviewChanged', { count: result.changed }, result.changed) }}
        </p>
        <p class="practice-review-streak">
          <IconGlyph name="streak" :size="16" />
          {{ doneLine }}
        </p>
      </section>

      <QuestionStage
        v-else-if="question"
        v-model="answer"
        :question="question"
        :locked="checking || check !== null || reviewOutdated"
        :check="check"
        :context="contextLine"
        :ruled-out="hint.ruledOut.value"
      />
      <div v-if="reviewError" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ reviewError }}</span>
        <button
          v-if="reviewOutdated"
          ref="reloadButton"
          class="btn btn-secondary btn-sm"
          type="button"
          data-testid="review-reload"
          @click="reloadBatch"
        >
          {{ t('learn.reloadMistakes') }}
        </button>
      </div>
    </div>

    <FocusFooter v-if="result">
      <template #start>
        <RouterLink
          v-if="nextReview?.to"
          class="btn btn-secondary btn-lg"
          :to="nextReview.to"
          data-testid="review-more"
        >
          {{ nextReview.label }}
        </RouterLink>
        <button
          v-else-if="nextReview"
          class="btn btn-secondary btn-lg"
          type="button"
          data-testid="review-more"
          @click="reloadBatch"
        >
          {{ nextReview.label }}
        </button>
        <RouterLink v-else class="btn btn-secondary btn-lg" :to="{ name: 'student-learn' }">{{
          t('learn.continueLearning')
        }}</RouterLink>
      </template>
      <template #end>
        <RouterLink class="btn btn-primary btn-lg" :to="listRoute" data-testid="review-done">
          {{ t('learn.done') }}
        </RouterLink>
      </template>
    </FocusFooter>
    <CheckBar
      v-else-if="question && !reviewOutdated"
      :check="check"
      :can-check="answer !== null"
      :checking="checking"
      :skipped="check !== null && answer === null"
      :answer-line="question.answerKind === 'BUILD'"
      :correct-title="t('learn.reviewCorrect')"
      :note="check && !check.correct ? t('learn.reviewStaysNote') : ''"
      :continue-label="isLast && check ? t('learn.finishReview') : ''"
      @check="submit(answer)"
      @skip="submit(null)"
      @continue="next"
    >
      <!-- As in a lesson: SparkBot's hint takes the footer's middle once the learner is stuck; until then, the keys. -->
      <template #middle>
        <QuestionHint
          :question="question"
          :hint="hint"
          :report-context="`MISTAKE #${question.id}`"
          @reported="showToast(t('aiSafety.reportSent'))"
        />
      </template>
    </CheckBar>

    <ConfirmDialog
      :open="leaving"
      :title="t('learn.leaveReviewTitle')"
      :message="t(resultUnconfirmed ? 'learn.resultUnconfirmed' : 'learn.leaveReviewMessage')"
      :confirm-label="t('learn.leave')"
      :cancel-label="t('learn.keepGoing')"
      @confirm="leave"
      @cancel="leaving = false"
    />
    <RankUpDialog
      v-if="rankingUp && result?.xp.rankUp"
      :rank-up="result.xp.rankUp"
      :streak="result.xp.currentStreak"
      source="practice"
      @close="dismissRankUp"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { mistakesApi } from '@/api/learn'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import CheckBar from '@/components/learn/CheckBar.vue'
import QuestionHint from '@/components/learn/QuestionHint.vue'
import { useRankUpLater } from '@/components/learn/practice/useRankUpLater'
import QuestionStage from '@/components/learn/QuestionStage.vue'
import RankUpDialog from '@/components/learn/RankUpDialog.vue'
import { useQuestionRun } from '@/components/learn/useQuestionRun'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageNavigation } from '@/composables/usePageNavigation'
import { useResource } from '@/composables/useResource'
import { mistakeSource } from '@/config/practiceActivities'
import { learnBundle } from '@/plugins/learnMessages'
import type { MistakeAnswer, QuestionAnswer } from '@/types/learn'
import { focusStayedOrDropped } from '@/utils/focus'
import { stepProgress } from '@/utils/format'
import '@/styles/learn-shared.css'

/**
 * The mistakes review in focus mode: one waiting mistake at a time with where it came from (the lesson or set and the
 * answer given, or a flashcard marked "Still learning"), the verdict after Check or Skip, SparkBot's hint once the
 * learner is stuck; leaving asks first once something is answered. The done screen leads with the XP, the mistakes
 * cleared and those left for later; a review that passes a rank opens the rank-up dialog.
 */
const { t } = useLocalMessages({ learn: learnBundle })
const { toast, showToast, openPage } = usePageNavigation()

const route = useRoute()
const source = computed(() => mistakeSource(route.query.source))
const listRoute = computed(() => ({
  name: 'student-practice',
  params: { type: 'mistakes' },
  query: { source: source.value ?? undefined },
}))
const review = useResource(() => mistakesApi.review(source.value))
watch(source, () => {
  if (route.name === 'student-practice-review') reloadBatch()
})
const leaving = ref(false)
const reloadButton = ref<HTMLButtonElement | null>(null)
const doneHeading = ref<HTMLElement | null>(null)

const questions = computed(() => review.data.value?.questions ?? [])
// The review's context, questions and submitted answers share the same order, including skips.
function withVersion(answer: QuestionAnswer, position: number): MistakeAnswer {
  return { ...answer, expectedWrongCount: review.data.value?.context[position]?.wrongCount }
}
const {
  index,
  answer,
  check,
  result,
  busy: checking,
  savingResult,
  resultUnconfirmed,
  actionError,
  actionErrorStatus,
  hasProgress,
  question,
  isLast,
  hint,
  submit,
  next,
  reset,
} = useQuestionRun({
  questions,
  grade: (answer, position) => mistakesApi.check(withVersion(answer, position)),
  saveResult: (answers, key) => mistakesApi.complete(answers.map(withVersion), key),
  t,
  keysBlocked: (): boolean => leaving.value || reviewOutdated.value,
  loadHint: (id, position) => mistakesApi.hint(id, review.data.value, review.data.value?.context[position]?.wrongCount),
})
const reviewOutdated = computed(() => {
  // A failed completion can still be retried with its receipt. Only lock a stale question.
  if (check.value) return false
  const status = actionErrorStatus.value ?? hint.errorStatus.value
  return status === 404 || status === 409
})
watch(reloadButton, (button) => {
  if (button && focusStayedOrDropped(null)) button.focus()
})
const reviewError = computed(() => actionError.value || (reviewOutdated.value && hint.refusal.value))
const progress = computed(() => {
  if (result.value) return 100
  if (review.loading.value || review.error.value || !questions.value.length) return null
  return stepProgress(index.value, questions.value.length, check.value !== null)
})

const topLabel = computed(() =>
  questions.value.length && !result.value
    ? t('learn.reviewCounter', { current: index.value + 1, total: questions.value.length })
    : t('learn.reviewTitle'),
)

/** Stay in the chosen group until it is clear, then explicitly offer the other group. */
const nextReview = computed(() => {
  const done = result.value
  if (!done?.left) return null
  if (!source.value) return { label: t('learn.reviewMore'), to: null }
  if (done.learnLeft == null || done.practiceLeft == null) return null
  const sameGroup = source.value === 'LEARN' ? done.learnLeft : done.practiceLeft
  const next = sameGroup > 0 ? source.value : source.value === 'LEARN' ? 'PRACTICE' : 'LEARN'
  return {
    label:
      next === 'LEARN'
        ? t('learn.reviewLearn', { count: done.learnLeft })
        : t('learn.reviewPractice', { count: done.practiceLeft }),
    to: next === source.value ? null : { name: 'student-practice-review', query: { source: next } },
  }
})

/** "All fixed!" once the list is empty, otherwise "Review complete!". */
const doneTitle = computed(() => {
  const done = result.value
  return done && done.left === 0 && done.cleared > 0 ? t('learn.allFixed') : t('learn.reviewComplete')
})

/** Where the mistake came from: a flashcard still being learned, or the lesson or set and the answer given. */
const contextLine = computed(() => {
  const context = review.data.value?.context[index.value]
  if (!context) return ''
  if (context.stillLearning) return t('learn.markedStillLearning')
  const source = t(context.fromLearn ? 'learn.fromLearn' : 'learn.fromPractice', { title: context.sourceTitle })
  // The server sends the last answer as the lesson and the Mistakes tab show it (Chinese tiles closed up).
  return context.yourAnswer
    ? `${source} · ${t('learn.youAnsweredLastTime', { answer: context.yourAnswer })}`
    : `${source} · ${t('learn.youSkippedLastTime')}`
})

/** "8-day streak · 30 / 30 XP today". */
const doneLine = computed(() => {
  const xp = result.value?.xp
  if (!xp) return ''
  const values = { xp: xp.todayXp, goal: xp.dailyGoalXp, days: xp.currentStreak }
  return xp.currentStreak > 0
    ? t('learn.reviewDoneLine', values, xp.currentStreak)
    : t('learn.reviewDoneLineNoStreak', values)
})

const doneAnnouncement = computed(() => {
  if (!result.value) return ''
  return `${doneTitle.value} ${doneLine.value}`.trim()
})

watch(
  result,
  (nextResult) => {
    if (nextResult && focusStayedOrDropped(null)) doneHeading.value?.focus()
  },
  { flush: 'post' },
)

// A review that passed a rank says so a moment after its result appears.
const { rankingUp, dismiss: dismissRankUp } = useRankUpLater(() => result.value?.xp ?? null)

function reloadBatch(): void {
  leaving.value = false
  reset()
  void review.clearAndReload()
}

function requestLeave(): void {
  if (savingResult.value) return
  if (result.value || !hasProgress()) leave()
  else leaving.value = true
}

function leave(): void {
  leaving.value = false
  openPage(listRoute.value)
}
</script>

<style scoped>
/* The review question keeps its place between steps and leaves room for feedback in a short desktop window. */
.practice-review {
  --focus-label-width: 14rem;
  --focus-stage-top: clamp(var(--space-6), calc(45vh - 16rem), 152px);
}

.practice-review-done {
  display: grid;
  justify-items: center;
  gap: var(--space-4);
  text-align: center;
}

.practice-review-streak {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--space-8);
  margin: 0;
  padding: var(--space-1) var(--space-4) var(--space-1) var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--surface-sunken);
  font-size: var(--type-label-size);
  font-weight: var(--font-weight-strong);
}
</style>
