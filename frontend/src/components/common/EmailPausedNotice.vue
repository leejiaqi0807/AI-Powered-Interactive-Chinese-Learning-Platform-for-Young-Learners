<template>
  <div class="callout is-warning" role="status">
    <IconGlyph name="mail" :size="16" />
    <span>{{ message || t('common.emailLinksPaused') }}</span>
    <button type="button" class="btn btn-link" :disabled="checking" :aria-busy="checking" @click="emit('check')">
      {{ t('common.checkDelivery') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import IconGlyph from '@/components/common/IconGlyph.vue'

defineProps<{ checking: boolean; message?: string }>()
const emit = defineEmits<{ check: [] }>()
const { t } = useI18n()
</script>
