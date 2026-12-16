<template>
  <div class="auth-password">
    <input
      :id="id"
      ref="inputRef"
      v-model="model"
      class="input"
      :type="visible ? 'text' : 'password'"
      spellcheck="false"
      autocapitalize="off"
      autocorrect="off"
      v-bind="$attrs"
    />
    <!-- One name, and the pressed state says whether the password shows (a name that flips would say it twice). -->
    <button
      class="btn btn-ghost btn-icon btn-sm auth-password-toggle"
      type="button"
      :aria-label="toggleLabel || t('common.showPassword')"
      :aria-pressed="visible"
      :aria-controls="id"
      @mousedown.prevent
      @click="visible = !visible"
    >
      <IconGlyph :name="visible ? 'eyeOff' : 'eye'" :size="16" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { onDeactivated, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import IconGlyph from '@/components/common/IconGlyph.vue'

/**
 * A password field with its show / hide button (sign-in, create account, reset, admin invite and account settings),
 * also used for API keys (`toggleLabel` then names what the button shows, "Show key").
 * Every other attribute (`autocomplete`, `placeholder`, `aria-*`, `required`, listeners such as `blur`) goes to the input.
 */
defineOptions({ inheritAttrs: false })
defineProps<{ id: string; toggleLabel?: string }>()

const model = defineModel<string>({ required: true })
const inputRef = ref<HTMLInputElement | null>(null)
const visible = ref(false)
// A form may clear the secret after saving or changing providers without remounting the field.
watch(model, (value) => {
  if (!value) visible.value = false
})
onDeactivated(() => {
  visible.value = false
})

defineExpose({ input: inputRef })

const { t } = useI18n()
</script>

<style scoped>
.auth-password {
  position: relative;
}

.auth-password .input {
  padding-right: var(--space-10);
}

.auth-password-toggle {
  position: absolute;
  top: 50%;
  right: var(--space-1);
  translate: 0 -50%;
}

.input::-ms-reveal,
.input::-ms-clear {
  display: none;
}
</style>
