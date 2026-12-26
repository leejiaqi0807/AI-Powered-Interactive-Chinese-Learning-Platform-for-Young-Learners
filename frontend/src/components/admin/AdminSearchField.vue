<template>
  <div class="field is-search">
    <label class="field-label" :for="id">{{ t('common.search') }}</label>
    <span class="input-with-icon">
      <IconGlyph class="input-icon" name="search" :size="16" />
      <input
        :id="id"
        ref="input"
        v-model="model"
        class="input"
        type="search"
        maxlength="200"
        autocomplete="off"
        v-bind="$attrs"
      />
    </span>
  </div>
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import IconGlyph from '@/components/common/IconGlyph.vue'

/** The search box above an admin list. Every other attribute (`placeholder`, a test id) goes to the input. */
defineOptions({ inheritAttrs: false })
defineProps<{ id: string }>()

const model = defineModel<string>({ required: true })
const input = useTemplateRef<HTMLInputElement>('input')
defineExpose({ focus: () => input.value?.focus() })

const { t } = useI18n()
</script>
