<template>
  <PracticeFeedback :id="id" :correct="check.correct" :title="title" :note="note">
    {{ lead }}<span :lang="hasHan(check.correctAnswer) ? 'zh-CN' : undefined">{{ check.correctAnswer }}</span>
    <span v-if="check.pinyin && check.pinyin !== check.correctAnswer" lang="zh-Latn"> · {{ check.pinyin }}</span>
    <template v-if="check.meaning && check.meaning !== check.correctAnswer"> · {{ check.meaning }}</template>
  </PracticeFeedback>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnSharedMessages } from '@/plugins/learnSharedMessages'
import { practiceAnswerMessages } from '@/plugins/practiceAnswerMessages'
import type { AnswerCheck } from '@/types/learn'
import { hasHan } from '@/utils/cjkText'

import PracticeFeedback from './PracticeFeedback.vue'

/**
 * The verdict on one answer, by how sure the student was: right and sure; right but guessed (it comes back once more
 * in this run); wrong though sure (it leads the Revision list); wrong while guessing; skipped; skipped because the audio
 * did not play (not counted). The answer follows the title ("It was …" when it was not given); the note says what
 * happens next, then the explanation.
 */
const props = defineProps<{
  id?: string
  check: AnswerCheck
  skipped: boolean
  audioFailed: boolean
  /** The item is queued once more (a right guess asked for the first time). */
  comesBack?: boolean
}>()

const { t } = useLocalMessages({ answer: practiceAnswerMessages, learn: learnSharedMessages })

const title = computed(() => {
  const confidence = props.check.effectiveConfidence
  if (props.skipped) return t('answer.skipped')
  if (props.check.correct) return confidence === 'GUESS' ? t('answer.correctGuessed') : t('answer.correctSure')
  return confidence === 'SURE' ? t('answer.wrongSure') : t('answer.wrongGuess')
})

/** "It was" before the right answer, when the learner's answer was not it. */
const lead = computed(() => (props.check.correct ? '' : `${t('answer.itWas')} `))

const note = computed(() => {
  const parts: string[] = []
  if (props.check.correct) {
    if (props.comesBack) parts.push(t('answer.comesBack'))
  } else if (props.audioFailed) {
    parts.push(t('learn.audioNotCounted'))
  } else {
    parts.push(props.check.effectiveConfidence === 'SURE' ? t('answer.topOfRevisionList') : t('answer.onRevisionList'))
  }
  if (props.check.explanation) parts.push(props.check.explanation)
  return parts.join(' ')
})
</script>
