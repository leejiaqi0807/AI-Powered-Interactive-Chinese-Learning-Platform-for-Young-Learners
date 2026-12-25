<template>
  <AppOverlay
    :title="t('studentClasses.report.title')"
    :subtitle="email ? t('studentClasses.report.lead', { email }) : ''"
    :busy="sending"
    test-id="report-problem"
    @close="emit('close')"
  >
    <form :id="`${baseId}-form`" class="form-grid" novalidate @submit.prevent="send">
      <div class="field">
        <label class="field-label" :for="`${baseId}-topic`">
          {{ t('studentClasses.report.topic') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <select :id="`${baseId}-topic`" v-model="topic" class="select" required :disabled="sending">
          <option v-for="option in SUPPORT_TOPICS" :key="option" :value="option">
            {{ t(SUPPORT_TOPIC_KEYS[option]) }}
          </option>
        </select>
      </div>

      <div class="field">
        <label class="field-label" :for="`${baseId}-message`">
          {{ t('studentClasses.report.message') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <textarea
          :id="`${baseId}-message`"
          ref="messageField"
          v-model="message"
          data-autofocus
          class="textarea"
          rows="4"
          required
          :maxlength="descriptionLimit"
          :disabled="sending"
          :aria-invalid="messageError ? 'true' : undefined"
          :aria-describedby="messageError ? `${baseId}-message-error` : undefined"
          data-testid="report-problem-message"
          @blur="checkMessage"
        />
        <p v-if="messageError" :id="`${baseId}-message-error`" class="field-error" role="alert">
          {{ messageError }}
        </p>
      </div>

      <p class="report-attached"><IconGlyph name="attach" :size="14" />{{ t('studentClasses.report.attached') }}</p>
    </form>

    <template #footer>
      <p v-if="sendError" class="field-error" role="alert" data-testid="report-problem-error">{{ sendError }}</p>
      <button class="btn btn-secondary" type="button" :disabled="sending" @mousedown.prevent @click="emit('close')">
        {{ t('common.cancel') }}
      </button>
      <button
        class="btn btn-primary"
        type="submit"
        :form="`${baseId}-form`"
        :disabled="sending || Boolean(messageError)"
        :aria-busy="sending"
        data-testid="report-problem-send"
        @mousedown.prevent
      >
        {{ t('studentClasses.report.send') }}
      </button>
    </template>
  </AppOverlay>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import { supportApi } from '@/api/ops'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { notifyDataChanged } from '@/composables/useProgressRefresh'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { opsLabelMessages } from '@/plugins/opsLabelMessages'
import { studentClassesMessages } from '@/plugins/studentClassesMessages'
import { useAuthStore } from '@/stores/auth'
import type { SupportTopic } from '@/types/ops'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { SUPPORT_TOPICS, SUPPORT_TOPIC_KEYS } from '@/utils/opsLabels'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { truncateText } from '@/utils/truncateText'

/**
 * Reports a lesson video problem to support. The learner can edit the topic and message, which stay in the dialog
 * if sending fails. Each report includes the lesson, page and browser so support can investigate.
 */
const props = defineProps<{ lessonTitle: string; classTitle: string; videoTitle: string }>()
const emit = defineEmits<{ close: []; sent: [] }>()

/** The server's limit for a support message (CreateSupportRequest). */
const MAX_MESSAGE = 4000
/** Each diagnostics line is cut to this length so a long address or user agent leaves room for the message. */
const MAX_DIAGNOSTIC_LINE = 512

const { t, locale } = useLocalMessages({ studentClasses: studentClassesMessages, opsLabels: opsLabelMessages })
const baseId = useId()
const auth = useAuthStore()
const { captureSession, isUnmounted } = useStaleGuard()
const { session, isStale } = captureSession()

const email = computed(() => auth.currentUser?.email ?? '')
const topic = ref<SupportTopic>('CLASSES')
// Keep ticket metadata in its original language so a language switch can replay the same submission.
const reportLanguage = locale.value
// Capture the lesson path when the dialog opens. Query parameters may contain personal data.
const diagnostics = [
  t('studentClasses.report.contextLesson', { lesson: props.lessonTitle, classTitle: props.classTitle }),
  t('studentClasses.report.contextPage', { page: window.location.pathname }),
  t('studentClasses.report.contextBrowser', { browser: navigator.userAgent }),
]
  .map((line) => truncateText(line, MAX_DIAGNOSTIC_LINE))
  .join('\n')
// Blank line (\n\n) before diagnostics; CreateSupportRequest normalises CRLF/CR to LF before @Size(max = 4000).
const descriptionLimit = MAX_MESSAGE - diagnostics.length - 2
const message = ref(t('studentClasses.report.videoProblem', { video: props.videoTitle, lesson: props.lessonTitle }))
const { error: messageError, validate: checkMessage } = useFieldCheck(message, (value) => {
  const trimmed = value.trim()
  if (!trimmed) return t('studentClasses.report.messageRequired')
  if (trimmed.length > descriptionLimit) return t('studentClasses.report.messageTooLong')
  return null
})
const messageField = ref<HTMLTextAreaElement | null>(null)
const submission = retryableSubmission()
const sending = ref(false)
const { failure, error: sendError } = useRequestFailure((reason) =>
  isWriteOutcomeUnknown(reason)
    ? t('studentClasses.report.sendUnconfirmed')
    : resolveApiError(reason, t('studentClasses.report.sendError')),
)

watch([topic, message], () => {
  failure.value = null
})

async function send(): Promise<void> {
  if (sending.value || isStale()) return
  if (!checkMessage()) {
    messageField.value?.focus()
    return
  }
  sending.value = true
  failure.value = null
  try {
    const payload = {
      topic: topic.value,
      subject: t(
        topic.value === 'CLASSES' ? 'studentClasses.report.subject' : SUPPORT_TOPIC_KEYS[topic.value],
        {},
        { locale: reportLanguage },
      ),
      message: `${message.value.trim()}\n\n${diagnostics}`,
    }
    await submission.send(payload, (id) => supportApi.create(payload, id))
    notifyDataChanged('support', session, { current: !isStale() })
    if (isStale()) return
    emit('sent')
  } catch (reason) {
    if (isWriteOutcomeUnknown(reason)) notifyDataChanged('support', session, { current: !isStale() })
    if (!isStale()) failure.value = { reason }
  } finally {
    if (!isUnmounted()) sending.value = false
  }
}
</script>
