<template>
  <AppOverlay
    :title="title"
    :subtitle="subtitle ?? t('aiSafety.reportLead')"
    :busy="sending"
    :test-id="`${testIdPrefix}-dialog`"
    @close="emit('close')"
  >
    <form
      :id="`${baseId}-form`"
      class="form-grid"
      novalidate
      :data-testid="`${testIdPrefix}-form`"
      @submit.prevent="send"
    >
      <div class="field">
        <label class="field-label" :for="`${baseId}-reason`">
          {{ t('aiSafety.reportReason') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <select :id="`${baseId}-reason`" v-model="reason" class="select" required data-autofocus :disabled="sending">
          <option v-for="option in reasons" :key="option" :value="option">{{ reasonLabel(option) }}</option>
        </select>
      </div>
      <div class="field">
        <label class="field-label" :for="`${baseId}-note`">{{ t('aiSafety.reportNote') }}</label>
        <textarea
          :id="`${baseId}-note`"
          v-model="note"
          class="textarea"
          rows="3"
          :disabled="sending"
          maxlength="1000"
          :placeholder="t('aiSafety.reportNotePlaceholder')"
        />
      </div>
      <p class="report-attached">
        <IconGlyph name="status" :size="14" />
        {{ attached }}
      </p>
      <div v-if="error" class="callout is-danger" role="alert" :data-testid="`${testIdPrefix}-error`">
        <IconGlyph name="alert" :size="18" />
        <span>{{ error }}</span>
      </div>
    </form>
    <template #footer>
      <button class="btn btn-secondary" type="button" :disabled="sending" @click="emit('close')">
        {{ t('common.cancel') }}
      </button>
      <button
        class="btn btn-primary"
        type="submit"
        :form="`${baseId}-form`"
        :disabled="sending"
        :aria-busy="sending"
        :data-testid="`${testIdPrefix}-send`"
      >
        <IconGlyph name="flag" :size="16" />
        {{ t('aiSafety.sendReport') }}
      </button>
    </template>
  </AppOverlay>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { aiHelperApi } from '@/api/ai'
import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { notifyDataChanged } from '@/composables/dataChanges'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { AI_REPORT_REASON_KEYS } from '@/plugins/aiSafetyMessages'
import type { AiReportAttachment } from '@/types/ai'
import type { AiResponseReportReason } from '@/types/api'
import { isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { formText } from '@/utils/formText'
import { retryableSubmission } from '@/utils/retryableSubmission'

/** "Report this answer": the learner picks a reason and may add a note; what was reported is attached for the admin. */
const props = defineProps<{
  payload: AiReportAttachment
  title: string
  attached: string
  subtitle?: string
}>()
const emit = defineEmits<{ close: []; sent: [] }>()

const { t } = useI18n()
/** The reasons to choose from for each kind of answer. The likeliest comes first: it is chosen already. */
function reasonsFor(
  feature: AiReportAttachment['featureKey'],
): readonly [AiResponseReportReason, ...AiResponseReportReason[]] {
  switch (feature) {
    case 'PRACTICE_CHECK':
      return ['SCORE_SEEMS_WRONG', 'INCORRECT_CONTENT', 'INAPPROPRIATE_CONTENT', 'OTHER']
    case 'LEARNING_PLAN':
      return ['DOES_NOT_MATCH_INPUT', 'INCORRECT_CONTENT', 'UNCLEAR_EXPLANATION', 'INAPPROPRIATE_CONTENT', 'OTHER']
    default:
      return ['INCORRECT_CONTENT', 'UNCLEAR_EXPLANATION', 'INAPPROPRIATE_CONTENT', 'OTHER']
  }
}

/** The dialog opens anew for each target. */
const reasons = reasonsFor(props.payload.featureKey)
const baseId = useId()
const isHint = props.payload.featureKey === 'HINT'
const testIdPrefix = isHint ? 'hint-report' : 'ai-report'
const reason = ref<AiResponseReportReason>(reasons[0])

function reasonLabel(option: AiResponseReportReason): string {
  if (isHint && option === 'INCORRECT_CONTENT') return t('aiSafety.hintReasonWrong')
  if (isHint && option === 'UNCLEAR_EXPLANATION') return t('aiSafety.hintReasonUnclear')
  return t(AI_REPORT_REASON_KEYS[option])
}

const note = ref('')
const sending = ref(false)
const { failure, error } = useRequestFailure((cause) =>
  isWriteOutcomeUnknown(cause) ? t('aiSafety.reportError') : resolveApiError(cause),
)
const { isUnmounted, captureSession } = useStaleGuard()
const submission = retryableSubmission()

async function send(): Promise<void> {
  if (sending.value) return
  const { session, isStale } = captureSession()
  sending.value = true
  failure.value = null
  try {
    const payload = { ...props.payload, reasonCategory: reason.value, description: formText(note.value) || undefined }
    await submission.send(payload, (operationId) => aiHelperApi.report(payload, operationId))
    notifyDataChanged('reports', session, { current: !isStale() })
    if (!isStale()) emit('sent')
  } catch (cause) {
    if (isWriteOutcomeUnknown(cause)) notifyDataChanged('reports', session, { current: !isStale() })
    if (!isStale()) failure.value = { reason: cause }
  } finally {
    if (!isUnmounted()) sending.value = false
  }
}
</script>
