<template>
  <div class="learn-lesson-page">
    <AppToast :message="toast" />
    <FocusTopBar
      :label="topLabel"
      :close-label="t('learn.leaveLesson')"
      :close-disabled="savingResult"
      :progress="progress"
      :progress-label="t('learn.lessonProgress')"
      @close="requestLeave"
    />

    <h1 class="sr-only">{{ lesson.data.value?.title ?? t('learn.lesson') }}</h1>

    <div class="focus-stage" :class="{ 'learn-done-stage': result !== null }">
      <StatePanel
        v-if="lesson.loading.value"
        heading-tag="h2"
        tone="loading"
        :title="t('learn.lessonLoading')"
        :message="t('learn.lessonLoadingHint')"
        spacious
      />
      <StatePanel
        v-else-if="lesson.error.value"
        heading-tag="h2"
        tone="error"
        :icon="isLocked ? 'lock' : 'alert'"
        :title="t('learn.lessonUnavailable')"
        :message="lesson.error.value"
        spacious
      >
        <template #actions>
          <button v-if="canRetry" class="btn btn-secondary" type="button" @click="lesson.reload">
            {{ t('common.retry') }}
          </button>
          <RouterLink class="btn btn-primary" :to="{ name: 'student-learn' }">{{ t('learn.backToPath') }}</RouterLink>
        </template>
      </StatePanel>
      <section v-else-if="study" class="panel study-first" aria-labelledby="study-title">
        <span class="page-eyebrow">{{ t('bridge.teach') }}</span>
        <h2 id="study-title" class="card-title">{{ study.title }}</h2>
        <div class="study-example">
          <span class="type-caption">{{ t('bridge.cards') }}</span>
          <div class="study-sounds">
            <strong lang="zh-CN">{{ study.zh }}</strong>
            <ListenButtons :text="study.zh" prompt />
          </div>
          <p lang="zh-Latn">{{ study.pinyin }}</p>
          <p>{{ study.meaning }}</p>
        </div>
        <p class="study-explain">{{ study.note }}</p>
        <div v-if="study.number === 1" class="starter-syllables">
          <b>{{ t('bridge.first') }}</b>
          <div
            v-for="piece in [
              ['你', 'nǐ', 'you'],
              ['好', 'hǎo', 'good'],
            ]"
            :key="piece[0]"
          >
            <strong lang="zh-CN">{{ piece[0] }}</strong> · {{ piece[1] }} · {{ piece[2] }}
            <ListenButtons :text="piece[0]!" />
          </div>
          <span>{{ t('bridge.firstHint') }}</span>
        </div>
        <p v-if="study.number > 100" class="type-caption">{{ t('bridge.focus') }} · {{ study.task }}</p>
      </section>
      <LessonDone v-else-if="result" :result="result" :corrections="corrections" />
      <SayStep v-else-if="saying && sayPhrase" v-bind="sayPhrase" :paused="savingResult || leaving || runBlocked" />
      <QuestionStage
        v-else-if="question"
        :key="question.id + '-' + correcting"
        v-model="answer"
        v-model:audio-failed="audioFailed"
        :question="question"
        :locked="checking || check !== null || runBlocked"
        :check="check"
        :ruled-out="hint.ruledOut.value"
      />

      <div v-if="runBlocked" ref="recovery" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ restartMessage || closedMessage }}</span>
        <button
          v-if="restartMessage"
          class="btn btn-secondary btn-sm"
          type="button"
          data-testid="lesson-restart"
          @click="tryAgain"
        >
          {{ t('learn.tryAgain') }}
        </button>
        <RouterLink
          v-else
          class="btn btn-secondary btn-sm"
          :to="{ name: 'student-learn' }"
          data-testid="lesson-closed-back"
        >
          {{ t('learn.backToPath') }}
        </RouterLink>
      </div>
      <p v-else-if="actionError" class="callout is-danger" role="alert">
        <IconGlyph name="alert" :size="18" />
        <span>{{ actionError }}</span>
      </p>
    </div>

    <FocusFooter v-if="study">
      <template #start
        ><p class="type-caption">{{ t('bridge.pass') }} {{ guidedLesson ? t('bridge.guided') : '' }}</p></template
      >
      <template #end>
        <button type="button" class="btn btn-primary btn-lg" @click="previewed = true">{{ t('bridge.tryIt') }}</button>
      </template>
    </FocusFooter>
    <FocusFooter v-else-if="result">
      <template #start>
        <RouterLink
          v-if="result.accuracy < 100 || corrections"
          class="btn btn-secondary btn-lg"
          :to="REVISION"
          data-testid="lesson-revision"
          @click.capture="openRevision"
        >
          {{ t('common.openRevision') }}
        </RouterLink>
      </template>
      <template #end>
        <!-- The review XP this run missed can be earned at once. -->
        <button
          v-if="result.dailyReview?.outcome === 'OPEN'"
          class="btn btn-secondary btn-lg"
          type="button"
          data-testid="lesson-review-again"
          @click="tryAgain"
        >
          {{ t('learn.tryAgain') }}
        </button>
        <button
          class="btn btn-lg"
          :class="result.passed && !result.nextLesson?.id ? 'btn-primary' : 'btn-secondary'"
          type="button"
          data-testid="lesson-continue"
          @click="finish()"
        >
          {{ result.nextLesson?.id ? t('bridge.backPath') : t('learn.continue') }}
        </button>
        <button
          v-if="result.passed && result.nextLesson?.id"
          type="button"
          class="btn btn-primary btn-lg"
          @click="finish(true)"
        >
          {{ t('bridge.nextLesson') }}
        </button>
        <button v-if="!result.passed" class="btn btn-primary btn-lg" type="button" @click="tryAgain">
          {{ t('learn.tryAgain') }}
        </button>
      </template>
    </FocusFooter>
    <!-- Saying it is not graded: Continue moves on whether or not anything was recorded. -->
    <FocusFooter v-else-if="saying && !runBlocked">
      <template #end>
        <button
          ref="sayDoneButton"
          class="btn btn-primary btn-lg"
          type="button"
          :disabled="checking"
          :aria-busy="checking"
          data-testid="say-done"
          @click="finishSayStep"
        >
          {{ t('learn.continue') }}
        </button>
      </template>
    </FocusFooter>
    <CheckBar
      v-else-if="question && !runBlocked"
      :check="check"
      :can-check="answer !== null"
      :checking="checking"
      :skipped="check !== null && answer === null"
      :answer-line="question.answerKind === 'BUILD'"
      :note="uncounted ? t('learn.audioNotCounted') : ''"
      :hint="isCheckpoint ? t('learn.checkpointHint', { percent: lesson.data.value?.passPercent }) : ''"
      :continue-label="
        canCorrect ? t('bridge.correctOnce') : isLast && check && !sayPhrase ? t('common.seeResult') : ''
      "
      @check="submit(answer)"
      @skip="submit(null)"
      @continue="next"
    >
      <!-- The hint of a stuck learner sits in the footer, so the question above it never moves; until then the footer
           names the keys. Checkpoints have no hints. -->
      <template v-if="!isCheckpoint" #middle>
        <QuestionHint
          :question="question"
          :hint="hint"
          :report-context="
            [lesson.data.value?.title, questionReportText(question), `LEARN #${lessonId} / ${question.id}`].join(' · ')
          "
          @reported="showToast(t('aiSafety.reportSent'))"
        />
      </template>
    </CheckBar>

    <RankUpDialog
      v-if="rankingUp && result?.xp.rankUp"
      :rank-up="result.xp.rankUp"
      :streak="result.xp.currentStreak"
      source="lesson"
      @close="leaveResult"
    />

    <ConfirmDialog
      v-bind="leaveDialog"
      :message="t(resultUnconfirmed ? 'learn.resultUnconfirmed' : 'learn.leaveLessonMessage')"
      :confirm-label="t('learn.leave')"
      :cancel-label="t('learn.keepGoing')"
    />
  </div>
</template>

<script setup lang="ts">
import { modelByTitle } from '@/config/curriculum'
import { bridgeMessages } from '@/plugins/bridgeMessages'
import ListenButtons from '@/components/learn/ListenButtons.vue'
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { learnApi } from '@/api/learn'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import FocusTopBar from '@/components/layout/FocusTopBar.vue'
import CheckBar from '@/components/learn/CheckBar.vue'
import LessonDone from '@/components/learn/LessonDone.vue'
import QuestionHint from '@/components/learn/QuestionHint.vue'
import QuestionStage from '@/components/learn/QuestionStage.vue'
import RankUpDialog from '@/components/learn/RankUpDialog.vue'
import SayStep from '@/components/learn/SayStep.vue'
import { questionReportText } from '@/components/learn/practice/useStuckHint'
import { useQuestionRun } from '@/components/learn/useQuestionRun'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePageNavigation } from '@/composables/usePageNavigation'
import { useRecordById } from '@/composables/useResource'
import { learnBundle } from '@/plugins/learnMessages'
import type { AnswerCheck, QuestionView } from '@/types/learn'
import { hasServerMessage } from '@/utils/apiError'
import { hasHan } from '@/utils/cjkText'
import { restoreFocusIfDropped } from '@/utils/focus'
import { stepProgress } from '@/utils/format'
import { isPlainClick } from '@/utils/plainClick'
import { parseRecordId } from '@/utils/recordId'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import '@/styles/learn-shared.css'
import '@/styles/learn-lesson.css'
import { finishedLessonState } from './finishedLesson'

/**
 * A Learn lesson in focus mode: one question at a time (the footer names the keys, and offers SparkBot's hint once the
 * learner is stuck), the verdict straight after each answer (checked on the server), a last ungraded step to say a
 * phrase from the lesson aloud, and then the completion moment: the seal, the XP earned and accuracy, the streak, what
 * unlocked and any new badge. Continue goes back to the map and Open Revision to the missed questions, through the
 * rank-up dialog when the lesson passed a rank. Try again starts the lesson anew while its daily review can be earned.
 */
const route = useRoute()
const { t } = useLocalMessages({ learn: learnBundle, bridge: bridgeMessages })
const { toast, showToast, openPage } = usePageNavigation()

const lessonId = computed(() => parseRecordId(route.params.lessonId))
const lesson = useRecordById(lessonId, learnApi.lesson)

const sayDoneButton = ref<HTMLButtonElement | null>(null)

const previewed = ref(false)
const guidedLesson = computed(() => {
  const item = lesson.data.value
  return item?.kind === 'LESSON' && (modelByTitle.get(item.title)?.number ?? 1000) <= 5
})
const study = computed(() =>
  !previewed.value && lesson.data.value?.kind === 'LESSON' ? modelByTitle.get(lesson.data.value.title) : null,
)
const questions = computed(() => lesson.data.value?.questions ?? [])
const isCheckpoint = computed(() => lesson.data.value?.kind === 'CHECKPOINT')
const isLocked = computed(() => hasServerMessage(lesson.errorReason.value, SERVER_MESSAGE.LESSON_LOCKED))
const canRetry = computed(() => lesson.errorStatus.value !== 409 && lesson.errorStatus.value !== 404)

/** The top bar's fixed column names the lesson by the part of its title before " · ". */
const topLabel = computed(() => lesson.data.value?.title.split(' · ')[0] ?? t('learn.lesson'))

// Saying a phrase from the lesson: not graded; a checkpoint is a test and has no such step.

interface SayPhrase {
  hanzi: string
  pinyin: string | null
  meaning: string | null
}

const saying = ref(false)
const sayPhrase = ref<SayPhrase | null>(null)

/** The Chinese of an answered question: shown on the question, or else revealed by the answer. */
function phraseOf(asked: QuestionView, verdict: AnswerCheck): SayPhrase | null {
  const hanzi = asked.hanzi ?? (hasHan(verdict.correctAnswer) ? verdict.correctAnswer : null)
  if (!hanzi) return null
  return { hanzi, pinyin: asked.pinyin ?? verdict.pinyin, meaning: asked.meaning ?? verdict.meaning }
}

const corrections = ref(0)
const grading = retryableSubmission()
const {
  index,
  canCorrect,
  correcting,
  answer,
  audioFailed,
  uncounted,
  check,
  result,
  busy: checking,
  savingResult,
  resultUnconfirmed,
  actionError,
  actionErrorReason,
  isStale,
  hasProgress,
  question,
  isLast,
  hint,
  submit,
  next,
  complete,
  reset,
} = useQuestionRun({
  questions,
  recordsMistakesOnCheck: true,
  allowCorrection: () => guidedLesson.value,
  // Only a lesson that was read has questions, so its id is known in all of these requests.
  grade: (sent) => grading.send([lessonId.value, sent], (key) => learnApi.checkLesson(lessonId.value!, sent, key)),
  saveResult: (sent, key) => learnApi.completeLesson(lessonId.value!, sent, key),
  t,
  onChecked: (current, verdict) => {
    if (correcting.value && verdict.correct) corrections.value++
    if (!isCheckpoint.value) sayPhrase.value = phraseOf(current, verdict) ?? sayPhrase.value
  },
  onLastQuestion: async () => {
    if (sayPhrase.value) saying.value = true
    else await complete()
  },
  keysBlocked: (): boolean => !!study.value || leaving.value || saying.value || runBlocked.value,
  hintsAllowed: () => !isCheckpoint.value,
  loadHint: (id) => learnApi.hint(lessonId.value!, id, lesson.data.value),
})

// Both hints and grades check that the lesson is still on the path and unlocked.
function lessonClosed(reason: unknown): boolean {
  return (
    hasServerMessage(reason, SERVER_MESSAGE.LESSON_LOCKED) || hasServerMessage(reason, SERVER_MESSAGE.LESSON_OFF_PATH)
  )
}
const closedMessage = computed(() => {
  if (lessonClosed(hint.errorReason.value)) return hint.refusal.value
  return lessonClosed(actionErrorReason.value) ? actionError.value : null
})
const restartMessage = computed(() => {
  if (hasServerMessage(actionErrorReason.value, SERVER_MESSAGE.LESSON_INCOMPLETE)) return t('learn.checkpointChanged')
  if (isCheckpoint.value && hasServerMessage(actionErrorReason.value, SERVER_MESSAGE.QUESTION_NOT_IN_LESSON)) {
    return t('learn.checkpointQuestionRemoved')
  }
  return null
})
const recovery = ref<HTMLElement | null>(null)
watch(recovery, (panel) => {
  if (panel) void restoreFocusIfDropped(() => recovery.value?.querySelector<HTMLElement>('button, a'))
})
const runBlocked = computed(() => !!(closedMessage.value || restartMessage.value))
const unsaved = computed(() => !result.value && hasProgress() && !runBlocked.value)
const { leaveDialog, askToLeave } = useEditorLeaveGuard(
  (target) => target.name === 'student-learn-lesson' && parseRecordId(target.params.lessonId) === lessonId.value,
  unsaved,
  savingResult,
  () => t('learn.leaveLessonTitle'),
)
const leaving = computed(() => leaveDialog.value.open)

const progress = computed(() => {
  if (result.value) return 100
  if (!questions.value.length) return null
  const total = questions.value.length + (isCheckpoint.value ? 0 : 1)
  return stepProgress(index.value, total, check.value !== null)
})

async function finishSayStep(): Promise<void> {
  await complete()
  if (!result.value) {
    await restoreFocusIfDropped(
      () => sayDoneButton.value,
      () => !isStale() && saying.value,
    )
  }
}

// The result screen

/** The rank-up dialog is open: the lesson took the learner past a rank, and Keep going goes on where they were going. */
const rankingUp = ref(false)

function resetRun(): void {
  corrections.value = 0
  previewed.value = false
  grading.reset()
  reset()
  saying.value = false
  sayPhrase.value = null
  rankingUp.value = false
}

watch(lessonId, resetRun)

const REVISION = computed(() => ({
  name: 'student-practice',
  params: { type: 'revision' },
  query: { fromStudy: String(lessonId.value) },
}))
const advance = ref(false)
const toRevision = ref(false)

/** Continue: back to the map, which says what the lesson earned and unlocked; first the rank-up when there is one. */
function finish(nextLesson = false): void {
  advance.value = nextLesson
  toRevision.value = false
  if (result.value?.xp.rankUp) rankingUp.value = true
  else leaveResult()
}

/** Open Revision shows the rank-up first too. The link itself leads on when there is none, or in another tab. */
function openRevision(event: MouseEvent): void {
  if (!result.value?.xp.rankUp || !isPlainClick(event)) return
  event.preventDefault()
  advance.value = false
  toRevision.value = true
  rankingUp.value = true
}

function leaveResult(): void {
  if (isStale()) return
  rankingUp.value = false
  if (advance.value && result.value?.passed && result.value.nextLesson?.id) {
    openPage({ name: 'student-learn-lesson', params: { lessonId: result.value.nextLesson.id } })
    return
  }
  openPage(toRevision.value ? REVISION.value : { name: 'student-learn', state: finishedLessonState(result.value) })
}

/** The stop as it is now: a checkpoint's questions follow the units on the path. */
function tryAgain(): void {
  resetRun()
  void lesson.clearAndReload()
}

// Leaving

function requestLeave(): void {
  // A finished lesson is saved: closing is the same as Continue, so the map still says what unlocked.
  if (result.value) finish()
  else if (unsaved.value) askToLeave({ name: 'student-learn' })
  else openPage({ name: 'student-learn' })
}
</script>

<style scoped>
.starter-syllables {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  font-size: 15px;
}
.starter-syllables > b,
.starter-syllables > span {
  grid-column: 1/-1;
}
.starter-syllables > div {
  display: flex;
  align-items: center;
  gap: 6px;
}
.starter-syllables strong {
  font-size: 24px;
}
.study-first {
  width: min(100%, 42rem);
  margin: auto;
  display: grid;
  gap: 14px;
  padding: 26px 32px;
}
.study-first p,
.study-first h2 {
  margin: 0;
}
.study-example {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 22px;
  border-radius: 14px;
  background: var(--color-primary-50);
  color: var(--color-primary-900);
  text-align: center;
}
.study-sounds {
  display: flex;
  gap: 14px;
  align-items: center;
}
.study-sounds strong {
  font-size: clamp(1.75rem, 3vw, 2.8rem);
  font-weight: 600;
  line-height: 1.4;
}
.study-example p[lang] {
  font-size: 1.25rem;
  color: var(--color-primary-700);
}
.study-explain {
  line-height: 1.7;
  font-size: 1.05rem;
}
</style>
