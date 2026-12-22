<template>
  <label class="file-field" :class="{ 'is-invalid': invalid }">
    <input
      :id="id"
      ref="inputRef"
      class="sr-only"
      type="file"
      :aria-labelledby="labelledBy"
      :aria-invalid="invalid || undefined"
      v-bind="$attrs"
    />
    <span class="btn btn-sm" aria-hidden="true">
      <IconGlyph name="upload" :size="16" />
      {{ t('common.chooseFile') }}
    </span>
    <span class="file-field-name">{{ fileLabel || t('common.noFileChosen') }}</span>
  </label>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import IconGlyph from '@/components/common/IconGlyph.vue'

/**
 * A file input with our own button and file name, so both follow the app's language (the native control follows the
 * browser's). `labelledBy` is the id of the field's label; `fileLabel` names the chosen file. Every other attribute
 * (`accept`, `disabled`, `aria-*`, listeners such as `change`) goes to the input, which `input` exposes.
 */
defineOptions({ inheritAttrs: false })
defineProps<{ id: string; labelledBy: string; fileLabel?: string | null; invalid?: boolean }>()

const inputRef = ref<HTMLInputElement | null>(null)
defineExpose({ input: inputRef })

const { t } = useI18n({ useScope: 'global' })
</script>
