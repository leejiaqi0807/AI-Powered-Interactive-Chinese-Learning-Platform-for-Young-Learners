<template>
  <div class="callout is-warning" role="status">
    <IconGlyph name="mail" :size="16" />
    <span>
      <span>{{ message || t('common.emailLinksPaused') }}</span>
      <span v-if="asked && !checking" data-testid="email-still-paused">{{ t('common.stillUnavailable') }}</span>
    </span>
    <button
      ref="checkButton"
      type="button"
      class="btn btn-link"
      :disabled="checking"
      :aria-busy="checking"
      @click="check"
    >
      {{ t('common.checkDelivery') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { restoreFocusIfDropped } from '@/utils/focus'

const props = defineProps<{ checking: boolean; message?: string }>()
const emit = defineEmits<{ check: [] }>()
const { t } = useI18n()
const isUnmounted = useIsUnmounted()

/** Someone chose "Check status". This notice goes once e-mail works, so while it is here the answer is no. */
const asked = ref(false)
const checkButton = ref<HTMLButtonElement | null>(null)

function check(): void {
  asked.value = true
  emit('check')
}

watch(
  () => props.checking,
  (checking) => {
    if (!checking && asked.value) {
      void restoreFocusIfDropped(
        () => checkButton.value,
        () => !isUnmounted(),
      )
    }
  },
)
</script>
