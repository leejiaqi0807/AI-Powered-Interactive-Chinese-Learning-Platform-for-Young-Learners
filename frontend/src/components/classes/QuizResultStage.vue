<template>
  <div class="focus-stage class-quiz-result">
    <header class="class-focus-head" data-testid="quiz-result">
      <h1 ref="scoreHeading" class="focus-headline" tabindex="-1">
        {{
          t('classPlayer.result.scored', {
            correct: result.correctCount,
            total: result.questions.length,
            percent: result.percent,
          })
        }}
      </h1>
      <p class="class-focus-sub">{{ submittedLine }}</p>
      <p v-if="result.bestPercent < 80" class="callout is-info">{{ t('classPlayer.result.passRule') }}</p>
      <NewBadges :badges="result.newBadges" />
    </header>
    <DataNotice :error="actionError" />
    <DataNotice
      :error="lessonError"
      :error-title="t('classes.lessonLoadError')"
      @retry="emit('retryLesson', result.quiz.lessonId)"
    />
    <QuizReview :result="result" :title="t('classPlayer.result.toReview', result.wrongCount)" />

    <FocusFooter>
      <template v-if="playableLesson" #start>
        <button
          ref="retakeButton"
          type="button"
          class="btn btn-secondary btn-lg"
          :disabled="starting"
          :aria-busy="starting"
          @click="emit('retake')"
        >
          {{ t('classes.retakeQuiz') }}
        </button>
        <RouterLink
          v-if="result.wrongCount && playableLesson"
          class="btn btn-secondary btn-lg"
          :to="{
            name: 'student-practice',
            params: { type: 'revision' },
            query: { fromClass: String(playableLesson.classId), fromLesson: String(result.quiz.lessonId) },
          }"
          >{{ t('common.openRevision') }}</RouterLink
        >
      </template>
      <template v-if="resultNote" #default>{{ resultNote }}</template>
      <template #end>
        <RouterLink
          class="btn btn-primary btn-lg btn-wrap"
          :to="resultNext.to"
          data-testid="quiz-result-next"
          @click="finishLesson"
        >
          {{ resultNext.label }}
        </RouterLink>
      </template>
    </FocusFooter>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import QuizReview from '@/components/classes/QuizReview.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import FocusFooter from '@/components/layout/FocusFooter.vue'
import NewBadges from '@/components/learn/NewBadges.vue'
import { queueClassNoticeOnPlainClick } from '@/composables/useClassNotice'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { classPlayerMessages } from '@/plugins/classPlayerMessages'
import { classesMessages } from '@/plugins/classesMessages'
import type { QuizResult, StudentLesson } from '@/types/classes'
import { classActivityRoute } from '@/utils/classes'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatDateTime } from '@/utils/format'

const props = defineProps<{
  result: QuizResult
  justSubmitted: boolean
  playableLesson: StudentLesson | null
  lessonRoute: RouteLocationRaw
  starting: boolean
  actionError: string | null
  lessonError: string | null
}>()

const emit = defineEmits<{
  retake: []
  retryLesson: [lessonId: number]
}>()

const { t } = useLocalMessages({
  classPlayer: classPlayerMessages,
  classes: classesMessages,
})

const scoreHeading = ref<HTMLHeadingElement | null>(null)
const retakeButton = ref<HTMLButtonElement | null>(null)
onMounted(() => {
  if (props.justSubmitted) scoreHeading.value?.focus()
})

watch(
  () => props.starting,
  (starting) => {
    if (!starting) void restoreFocusIfDropped(() => retakeButton.value ?? scoreHeading.value)
  },
)

const submittedLine = computed(() =>
  t('classPlayer.result.submittedAt', {
    when: formatDateTime(props.result.submittedAt),
    best: props.result.bestCorrect,
    total: props.result.bestTotal,
    percent: props.result.bestPercent,
  }),
)

// The lesson can refresh after another tab finishes activities that were still open at submission.
const pendingActivities = computed(() => props.playableLesson?.activities.filter((item) => !item.done) ?? [])

const resultNext = computed(() => {
  const available = props.playableLesson
  const [activity] = pendingActivities.value
  if (props.result.activitiesLeft > 0 && activity) {
    const to = classActivityRoute(props.result.quiz.classId, props.result.quiz.lessonId, activity)
    return { to, label: t('classes.continueNamed', { title: activity.title }), finishesLesson: false }
  }
  const finishesLesson =
    props.justSubmitted &&
    props.result.lessonStatus === 'COMPLETED' &&
    available !== null &&
    available.status !== 'COMPLETED'
  const label = t(finishesLesson ? 'classPlayer.finishLesson' : 'common.openLesson')
  return { to: props.lessonRoute, label, finishesLesson }
})

const resultNote = computed(() => {
  if (!props.playableLesson) return ''
  if (props.playableLesson.status === 'COMPLETED' || props.result.lessonStatus === 'COMPLETED') {
    return t('classPlayer.result.lessonCompleted')
  }
  const left = Math.min(props.result.activitiesLeft, pendingActivities.value.length)
  return left ? t('classPlayer.result.activitiesLeft', left) : ''
})

function finishLesson(event: MouseEvent): void {
  if (resultNext.value.finishesLesson) {
    queueClassNoticeOnPlainClick(event, {
      message: t('classes.lessonCompletedNotice'),
      targetRoute: 'student-class-lesson',
    })
  }
}
</script>

<style scoped>
.class-focus-head .new-badges {
  justify-content: flex-start;
}
</style>
