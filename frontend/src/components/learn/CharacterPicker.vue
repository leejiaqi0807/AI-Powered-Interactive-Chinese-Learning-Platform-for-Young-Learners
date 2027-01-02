<template>
  <div class="character-picker">
    <button
      type="button"
      class="btn btn-sm btn-secondary"
      :disabled="disabled"
      :aria-expanded="open"
      @click="open = !open"
    >
      {{ t('bridge.keyboard') }}
    </button>
    <div v-if="open" class="character-panel">
      <label class="type-caption"
        >{{ t('bridge.composing') }}
        <input
          v-model="syllable"
          class="input"
          placeholder="cha"
          autocomplete="off"
          maxlength="30"
          :disabled="disabled"
          @keydown.stop
          @keydown.enter.prevent
        />
      </label>
      <span v-if="syllable && !choices.length" role="status">{{ t('bridge.empty') }}</span>
      <div class="character-buttons">
        <button
          v-for="word in choices"
          :key="word"
          class="btn btn-secondary"
          lang="zh-CN"
          type="button"
          :disabled="disabled || text.length + word.length > limit"
          @click="choose(word)"
        >
          {{ word }}
        </button>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { bridgeMessages } from '@/plugins/bridgeMessages'
import syllables from '@/config/characterIndex.json'
const { t } = useLocalMessages({ bridge: bridgeMessages })
const text = defineModel<string>({ required: true })
defineProps<{ disabled: boolean; limit: number }>()
const open = ref(false)
const syllable = ref('')
const lookup: Readonly<Record<string, string[]>> = syllables
const choices = computed(() => {
  const code = syllable.value
    .toLowerCase()
    .replace(/ü/g, 'v')
    .normalize('NFD')
    .replace(/[^a-z]/g, '')
  return Object.hasOwn(lookup, code) ? lookup[code]! : ([] as string[])
})
function choose(word: string) {
  text.value += word
  syllable.value = ''
}
</script>
<style scoped>
.character-picker {
  display: grid;
  justify-items: start;
  gap: 6px;
}
.character-panel {
  display: grid;
  gap: 6px;
}
.character-panel input {
  margin-top: 6px;
  max-width: 22rem;
  display: block;
}
.character-buttons {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  max-height: 9rem;
  overflow: auto;
}
.character-buttons button {
  font-size: 19px;
  min-width: 40px;
  padding: 4px 9px;
}
</style>
