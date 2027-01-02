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
        :title="
          t(
            source === undefined
              ? 'learn.reviewError'
              : single
                ? 'learn.revisionItemUnavailable'
                : 'learn.nothingToReview',
          )
        "
        :message="t(single || source !== null ? 'learn.chooseRevisionItem' : 'learn.nothingToReviewHint')"
        spacious
      >
        <template #actions>
          <RouterLink class="btn btn-primary" :to="listRoute">{{ t('common.openRevision') }}</RouterLink>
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
        <p v-if="xpNote" class="type-caption" data-testid="review-xp-note">{{ xpNote }}</p>
        <p v-if="result.changed" role="status" class="type-caption">
          {{ t('learn.reviewChanged', result.changed) }}
        </p>
        <p class="practice-review-streak">
          <IconGlyph name="streak" :size="16" />
          {{ doneLine }}
        </p>
        <NewBadges :badges="result.xp.newBadges" />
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
      <div v-if="!result && reviewError" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ reviewError }}</span>
        <button
          v-if="reviewOutdated"
          ref="reloadButton"
          class="btn btn-secondary btn-sm"
          type="button"
          :disabled="checking"
          :data-testid="index === 0 ? 'review-reload' : 'review-omit'"
          @click="recoverReview"
        >
          {{ t(index === 0 ? 'learn.reloadRevision' : isLast ? 'learn.finishReview' : 'learn.skipUnavailable') }}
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
        <RouterLink v-else-if="returnTarget" class="btn btn-secondary btn-lg" :to="returnTarget">{{
          t(route.query.fromHome === '1' ? 'nav.home' : 'bridge.backLesson')
        }}</RouterLink>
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
          :report-context="
            [review.data.value?.context[index]?.sourceTitle, questionReportText(question)].filter(Boolean).join(' · ')
          "
          @reported="showToast(t('aiSafety.reportSent'))"
        />
      </template>
    </CheckBar>

    <ConfirmDialog
      v-bind="leaveDialog"
      :message="t(resultUnconfirmed ? 'learn.resultUnconfirmed' : 'learn.leaveReviewMessage')"
      :confirm-label="t('learn.leave')"
      :cancel-label="t('learn.keepGoing')"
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
import { computed, ref, useTemplateRef, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { revisionApi } from '@/api/learn'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import CheckBar from '@/components/learn/CheckBar.vue'
import NewBadges from '@/components/learn/NewBadges.vue'
import QuestionHint from '@/components/learn/QuestionHint.vue'
import { useRankUpLater } from '@/components/learn/practice/useRankUpLater'
import QuestionStage from '@/components/learn/QuestionStage.vue'
import RankUpDialog from '@/components/learn/RankUpDialog.vue'
import { questionReportText } from '@/components/learn/practice/useStuckHint'
import { useQuestionRun } from '@/components/learn/useQuestionRun'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageNavigation } from '@/composables/usePageNavigation'
import { useResource } from '@/composables/useResource'
import { revisionSessionInfo, revisionSource } from '@/config/practiceActivities'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import { learnBundle } from '@/plugins/learnMessages'
import type { RevisionAnswer, QuestionAnswer } from '@/types/learn'
import { focusStayedOrDropped, useStepHeading } from '@/utils/focus'
import { stepProgress } from '@/utils/format'
import { afterReview, reviewOrigin } from '@/utils/reviewOrigin'
import { bridgeMessages } from '@/plugins/bridgeMessages'
import { parseRecordId } from '@/utils/recordId'
import { pageFromQuery, pageQuery } from '@/utils/routeQuery'
import '@/styles/learn-shared.css'

/**
 * Revision in focus mode shows one item at a time with where it came from (the lesson or set and the
 * answer given, or a flashcard marked "Still learning"), the verdict after Check or Skip, SparkBot's hint once the
 * learner is stuck; leaving asks first once something is answered. The done screen leads with the XP, the items
 * cleared and those left for later; a review that passes a rank opens the rank-up dialog.
 */
const { t } = useLocalMessages({ learn: learnBundle, bridge: bridgeMessages, badges: learnBadgeMessages })
const { toast, showToast, openPage } = usePageNavigation()

const route = useRoute()
const returnTarget = computed(() => afterReview(route.query))
const source = computed(() => revisionSource(route.query.source))
const single = computed(() => route.query.revisionItemId !== undefined)
const revisionItemId = computed(() => parseRecordId(route.query.revisionItemId))
const listQuery = computed(() => ({
  ...reviewOrigin(route.query),
  source: source.value ?? undefined,
  page: pageQuery(pageFromQuery(route.query.page)),
}))
const listRoute = computed(() => ({
  name: 'student-practice',
  params: { type: 'revision' },
  query: listQuery.value,
}))
const review = useResource(async () => {
  if (source.value === undefined) return null
  if (!single.value) return revisionApi.review(source.value)
  return revisionItemId.value ? revisionApi.review(source.value, revisionItemId.value) : null
})
watch([source, single, revisionItemId], () => {
  if (route.name === 'student-practice-review') reloadBatch()
})
const reloadButton = ref<HTMLButtonElement | null>(null)

const questions = computed(() => review.data.value?.questions ?? [])
// An outdated item can be omitted mid-run. Keep each answer paired with its original version.
function withVersion(answer: QuestionAnswer): RevisionAnswer {
  const position = questions.value.findIndex((item) => item.id === answer.questionId)
  return { ...answer, expectedWrongCount: review.data.value?.context[position]?.wrongCount }
}
const finishingEarlierAnswers = ref(false)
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
  omitUnavailable,
  complete,
  reset,
} = useQuestionRun({
  questions,
  recordsMistakesOnCheck: false,
  grade: (answer) => revisionApi.check(withVersion(answer)),
  saveResult: (answers, key) => revisionApi.complete(answers.map(withVersion), key),
  t,
  keysBlocked: (): boolean => leaveDialog.value.open || reviewOutdated.value,
  loadHint: (id, position) => revisionApi.hint(id, review.data.value, review.data.value?.context[position]?.wrongCount),
})
const unsaved = computed(() => !result.value && hasProgress())
const { leaveDialog, askToLeave } = useEditorLeaveGuard(
  (target) =>
    target.name === 'student-practice-review' &&
    revisionSource(target.query.source) === source.value &&
    (target.query.revisionItemId !== undefined) === single.value &&
    parseRecordId(target.query.revisionItemId) === revisionItemId.value,
  unsaved,
  savingResult,
  () => t('learn.leaveReviewTitle'),
)
function itemUnavailable(status: number | null): boolean {
  return status === 404 || status === 409
}
// Either request can reveal a stale question. A failed completion can still be retried with its receipt.
const reviewOutdated = computed(
  () =>
    finishingEarlierAnswers.value ||
    (!check.value && (itemUnavailable(actionErrorStatus.value) || itemUnavailable(hint.errorStatus.value))),
)
// The button takes the place of Check, and drops the focus while it is disabled to finish the review.
watch(
  [reloadButton, checking],
  ([button, busy]) => {
    if (button && !busy && focusStayedOrDropped(null)) button.focus()
  },
  { flush: 'post' },
)
const reviewError = computed(() => {
  if (!reviewOutdated.value) return actionError.value
  if (finishingEarlierAnswers.value && actionError.value) return actionError.value
  if (index.value > 0) return t('learn.reviewUnavailable')
  return itemUnavailable(hint.errorStatus.value) ? hint.refusal.value : actionError.value
})

function recoverReview(): void {
  if (index.value === 0) return reloadBatch()
  if (!isLast.value) return omitUnavailable()
  // Keep Finish available with the same receipt if the final response is lost.
  finishingEarlierAnswers.value = true
  void complete()
}
const progress = computed(() => {
  if (result.value) return 100
  if (!questions.value.length) return null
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
  const sameSource = single.value ? { name: 'student-practice-review', query: listQuery.value } : null
  if (!source.value) return { label: t('learn.reviewMore'), to: sameSource }
  const left = { LEARN: done.learnLeft, PRACTICE: done.practiceLeft }
  const other = source.value === 'LEARN' ? 'PRACTICE' : 'LEARN'
  const next = left[source.value] > 0 ? source.value : other
  return {
    label: t(next === 'LEARN' ? 'learn.reviewLearn' : 'learn.reviewPractice', { count: left[next] }),
    to:
      next === source.value
        ? sameSource
        : { name: 'student-practice-review', query: { ...reviewOrigin(route.query), source: next } },
  }
})

/** "All fixed!" once the list is empty, otherwise "Review complete!". */
const doneTitle = computed(() => {
  const done = result.value
  return done && done.left === 0 && done.cleared > 0 ? t('learn.allFixed') : t('learn.reviewComplete')
})

/** The daily goal's part of the XP, or why the review earned none: paid once a day, for the first item cleared. */
const xpNote = computed(() => {
  const done = result.value
  if (!done) return ''
  if (done.xp.bonusXp > 0) return t('badges.goalBonusIncluded', { xp: done.xp.bonusXp })
  if (done.xp.xpEarned > 0) return ''
  return done.cleared > 0
    ? t('learn.revisionXpEarned')
    : t('common.revisionReward', { xp: revisionSessionInfo(done.left).xp })
})

/** Where the item came from: a flashcard still being learned, or the lesson or set and the answer given. */
const contextLine = computed(() => {
  const context = review.data.value?.context[index.value]
  if (!context) return ''
  if (context.stillLearning) return t('learn.markedStillLearning')
  const origin = t(context.fromLearn ? 'learn.fromLearn' : 'learn.fromPractice', { title: context.sourceTitle })
  // The server sends the last answer as the lesson and the Revision tab show it (Chinese tiles closed up).
  const lastTime = context.yourAnswer
    ? t('learn.youAnsweredLastTime', { answer: context.yourAnswer })
    : t('learn.youSkippedLastTime')
  return `${origin} · ${lastTime}`
})

/** "8-day streak · 30 / 30 XP today". */
const doneLine = computed(() => {
  const xp = result.value?.xp
  if (!xp) return ''
  const values = { xp: xp.todayXp, goal: xp.dailyGoalXp, days: xp.currentStreak }
  return t(xp.currentStreak > 0 ? 'learn.reviewDoneLine' : 'learn.reviewDoneLineNoStreak', values)
})

const doneAnnouncement = computed(() => {
  if (!result.value) return ''
  return `${doneTitle.value} ${doneLine.value}`.trim()
})

useStepHeading(useTemplateRef('doneHeading'), result)

// A review that passed a rank says so a moment after its result appears.
const { rankingUp, dismiss: dismissRankUp } = useRankUpLater(() => result.value?.xp ?? null)

function reloadBatch(): void {
  finishingEarlierAnswers.value = false
  reset()
  void review.clearAndReload()
}

function requestLeave(): void {
  if (unsaved.value) askToLeave(listRoute.value)
  else openPage(listRoute.value)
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
  animation: rise-in var(--duration-base) var(--ease-out);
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
