<template>
  <fieldset class="field-set" :disabled="disabled">
    <legend>{{ t('adminLearning.characters') }}</legend>
    <div class="form-grid two">
      <div class="field">
        <label class="field-label" :for="`${formId}-chars`">
          {{ t('adminLearning.charactersToWrite') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          :id="`${formId}-chars`"
          v-model="hanzi"
          class="input cjk-text"
          lang="zh-CN"
          maxlength="100"
          required
          :aria-invalid="tracing.charactersError ? 'true' : undefined"
          :aria-describedby="tracing.charactersError ? `${formId}-chars-error` : undefined"
        />
        <p v-if="tracing.charactersError" :id="`${formId}-chars-error`" class="field-error" role="alert">
          {{ tracing.charactersError }}
        </p>
      </div>
      <div class="field">
        <label class="field-label" :for="`${formId}-strokes`">
          {{ t('adminLearning.strokes') }}<span class="required-mark" aria-hidden="true">*</span>
        </label>
        <input
          :id="`${formId}-strokes`"
          :value="tracing.strokeCount"
          class="input"
          type="number"
          required
          :min="tracing.strokeLimits.min"
          :max="tracing.strokeLimits.max"
          :aria-invalid="tracing.totalStrokesError ? 'true' : undefined"
          :aria-describedby="tracing.totalStrokesError ? `${formId}-strokes-error` : undefined"
          @input="tracing.setStrokeCount(($event.target as HTMLInputElement).value)"
          @blur="tracing.checkStrokes()"
        />
        <p v-if="tracing.totalStrokesError" :id="`${formId}-strokes-error`" class="field-error" role="alert">
          {{ tracing.totalStrokesError }}
        </p>
      </div>
      <div class="field">
        <label class="field-label" :for="`${formId}-tpinyin`">{{ t('adminLearning.pinyin') }}</label>
        <input :id="`${formId}-tpinyin`" v-model="pinyin" class="input" maxlength="200" />
      </div>
      <div class="field">
        <label class="field-label" :for="`${formId}-tmeaning`">{{ t('adminLearning.meaning') }}</label>
        <input :id="`${formId}-tmeaning`" v-model="meaning" class="input" maxlength="200" />
      </div>
    </div>
    <!-- A word: the strokes of each of its characters, which add up to the total (optional). -->
    <div v-if="tracing.characters.length > 1 && !tracing.charactersError" class="field">
      <span :id="`${formId}-each`" class="field-label">{{ t('adminLearning.characterStrokes') }}</span>
      <div
        class="admin-learning-strokes"
        role="group"
        :aria-labelledby="`${formId}-each`"
        :aria-describedby="tracing.characterStrokesError ? `${formId}-each-error` : undefined"
      >
        <label v-for="(character, index) in tracing.characters" :key="index" class="admin-learning-stroke">
          <span class="cjk-text" lang="zh-CN" aria-hidden="true">{{ character }}</span>
          <input
            :value="tracing.characterStrokes[index] ?? ''"
            class="input"
            type="number"
            min="1"
            :max="MAX_STROKES_PER_CHARACTER"
            :aria-label="t('adminLearning.strokesOf', { character })"
            :aria-invalid="tracing.characterStrokesError ? 'true' : undefined"
            data-testid="editor-character-strokes"
            @input="tracing.setCharacterStroke(index, ($event.target as HTMLInputElement).value)"
            @blur="tracing.checkStrokes()"
          />
        </label>
      </div>
      <p v-if="tracing.characterStrokesError" :id="`${formId}-each-error`" class="field-error" role="alert">
        {{ tracing.characterStrokesError }}
      </p>
    </div>
    <div class="field">
      <label class="field-label" :for="`${formId}-faint`">{{ t('adminLearning.faintCharacter') }}</label>
      <select
        :id="`${formId}-faint`"
        v-model="faintAfterHint"
        class="select"
        :aria-describedby="`${formId}-faint-hint`"
        data-testid="editor-faint"
      >
        <option :value="false">{{ t('adminLearning.faintFromStart') }}</option>
        <option :value="true">{{ t('adminLearning.faintAfterHint') }}</option>
      </select>
      <p :id="`${formId}-faint-hint`" class="field-hint">{{ t('adminLearning.faintHint') }}</p>
    </div>
  </fieldset>
</template>

<script lang="ts">
import { computed, reactive, ref, watch } from 'vue'

import type { AdminPracticeSetDetail } from '@/types/learn'
import {
  CHARACTER_STROKES_RANGE_MESSAGE,
  CHARACTER_STROKES_TOTAL_MESSAGE,
  STROKES_RANGE_MESSAGE,
  STROKES_REQUIRED_MESSAGE,
  TOTAL_STROKES_RANGE_MESSAGE,
  TRACING_REQUIRED_MESSAGE,
  TRACING_TOO_LONG_MESSAGE,
} from '@/utils/serverMessageRows/learn'
import { tracingGlyphs } from '@/utils/tracing'

const MAX_CHARACTERS = 10
const MAX_STROKES_PER_CHARACTER = 60
const MAX_TOTAL_STROKES = MAX_CHARACTERS * MAX_STROKES_PER_CHARACTER

function validCharacterStrokes(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_STROKES_PER_CHARACTER
}

/**
 * The strokes and the faint character of the set being edited. The editor holds them, because it saves them and asks
 * before they are lost. `hanzi` answers null while another activity type is chosen, which clears them.
 */
export function useTracingSetFields(
  hanzi: () => string | null,
  existing: AdminPracticeSetDetail | null,
  serverRule: (message: string) => string,
) {
  const strokeCount = ref(existing?.strokeCount ?? null)
  const faintAfterHint = ref(existing?.stage === 'INDEPENDENT')
  const submitted = ref(false)
  const characters = computed(() => tracingGlyphs(hanzi() ?? ''))
  const charactersError = computed(() => {
    if (characters.value.length > MAX_CHARACTERS) return serverRule(TRACING_TOO_LONG_MESSAGE)
    if (submitted.value && characters.value.length === 0) return serverRule(TRACING_REQUIRED_MESSAGE)
    return null
  })
  const characterStrokes = ref<(number | null)[]>([...(existing?.characterStrokes ?? [])])
  const strokesChecked = ref(false)

  watch(
    characters,
    (next, previous) => {
      if (hanzi() === null) {
        strokeCount.value = null
        faintAfterHint.value = false
        submitted.value = false
      }
      const previousCharacters = previous ?? next
      characterStrokes.value =
        next.length > 1
          ? next.map((char, index) =>
              previousCharacters[index] === char ? (characterStrokes.value[index] ?? null) : null,
            )
          : []
      strokesChecked.value = false
    },
    { immediate: true },
  )

  const strokeValues = computed(() => characterStrokes.value.filter((strokes) => strokes !== null))
  const strokeLimits = computed(() => {
    const count = characters.value.length
    if (!count || count > MAX_CHARACTERS) return { min: 1, max: MAX_TOTAL_STROKES }
    return { min: count, max: count * MAX_STROKES_PER_CHARACTER }
  })

  const totalStrokesError = computed(() => {
    if (!submitted.value && !strokesChecked.value) return null
    const value = strokeCount.value
    if (value === null) return submitted.value ? serverRule(STROKES_REQUIRED_MESSAGE) : null
    if (characters.value.length === 1) {
      return validCharacterStrokes(value) ? null : serverRule(STROKES_RANGE_MESSAGE)
    }
    if (!Number.isInteger(value) || value < 1 || value > MAX_TOTAL_STROKES) {
      return serverRule(TOTAL_STROKES_RANGE_MESSAGE)
    }
    const { min, max } = strokeLimits.value
    return value < min || value > max ? serverRule(CHARACTER_STROKES_RANGE_MESSAGE) : null
  })

  const characterStrokesError = computed(() => {
    if (!strokesChecked.value || characters.value.length < 2) return null
    const given = strokeValues.value
    if (!given.length) return null
    if (!given.every(validCharacterStrokes)) return serverRule(CHARACTER_STROKES_RANGE_MESSAGE)
    if (strokeCount.value === null || !Number.isFinite(strokeCount.value)) return null
    const total = given.reduce((sum, strokes) => sum + strokes, 0)
    return given.length === characterStrokes.value.length && total === strokeCount.value
      ? null
      : serverRule(CHARACTER_STROKES_TOTAL_MESSAGE)
  })

  const blocked = computed(() =>
    [charactersError, totalStrokesError, characterStrokesError].some((error) => error.value !== null),
  )

  /** An independent set keeps the faint character back until a hint. Any other stage of a stored set stays as it is. */
  function stage(): AdminPracticeSetDetail['stage'] {
    if (faintAfterHint.value) return 'INDEPENDENT'
    return existing && existing.stage !== 'INDEPENDENT' ? existing.stage : 'GUIDED'
  }

  function setStrokeCount(value: string): void {
    strokeCount.value = value === '' ? null : Number(value)
  }

  function setCharacterStroke(index: number, raw: string): void {
    characterStrokes.value[index] = raw === '' ? null : Number(raw)
  }

  function validate() {
    if (hanzi() === null) return { strokeCount: null, characterStrokes: [] }
    submitted.value = true
    strokesChecked.value = true
    if (blocked.value) return null
    return { stage: stage(), strokeCount: strokeCount.value, characterStrokes: strokeValues.value }
  }

  return reactive({
    strokeCount,
    faintAfterHint,
    characters,
    characterStrokes,
    strokeLimits,
    charactersError,
    totalStrokesError,
    characterStrokesError,
    blocked,
    setStrokeCount,
    setFaintAfterHint(value: boolean) {
      faintAfterHint.value = value
    },
    setCharacterStroke,
    checkStrokes() {
      strokesChecked.value = true
    },
    validate,
  })
}

type TracingSetFieldsState = ReturnType<typeof useTracingSetFields>
</script>

<script setup lang="ts">
import { useLocalMessages } from '@/composables/useLocalMessages'
import { adminPracticeLibraryBundle } from '@/plugins/adminPracticeLibraryMessages'

const hanzi = defineModel<string | null>('hanzi', { required: true })
const pinyin = defineModel<string | null>('pinyin', { required: true })
const meaning = defineModel<string | null>('meaning', { required: true })

const props = defineProps<{
  formId: string
  disabled: boolean
  tracing: TracingSetFieldsState
}>()
const faintAfterHint = computed({
  get: () => props.tracing.faintAfterHint,
  set: (value) => props.tracing.setFaintAfterHint(value),
})

const { t } = useLocalMessages({ adminLearning: adminPracticeLibraryBundle })
</script>
