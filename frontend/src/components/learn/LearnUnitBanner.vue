<template>
  <div class="learn-banner" :class="`is-${here ? 'here' : unit.state.toLowerCase()}`">
    <span v-if="!here" class="learn-banner-tile" aria-hidden="true">
      <IconGlyph :name="tileIcon" :size="22" />
    </span>
    <div class="learn-banner-copy">
      <p class="learn-banner-overline">{{ overline }}</p>
      <component :is="here ? 'h2' : 'h3'" :id="titleId" class="learn-banner-title">
        {{ unit.title }}<span v-if="unit.titleZh" class="sr-only"> · </span
        ><span v-if="unit.titleZh" class="hanzi" lang="zh-CN">{{ unit.titleZh }}</span>
      </component>
      <div v-if="here" class="learn-completion">
        <span v-if="unit.lessonCount" class="learn-segments" aria-hidden="true">
          <i v-for="n in unit.lessonCount" :key="n" :class="{ 'is-done': n <= unit.completedCount }" />
        </span>
        {{ t('learn.lessonsComplete', { done: unit.completedCount, total: unit.lessonCount }) }}
      </div>
    </div>
    <p v-if="unit.state === 'LOCKED'" class="learn-banner-note">
      {{
        unit.unlockAfterUnit !== null
          ? t('learn.finishUnitToUnlock', { number: unit.unlockAfterUnit })
          : t('learn.stateLocked')
      }}
    </p>
    <button
      v-else-if="showGuidebook"
      class="btn btn-secondary btn-sm"
      type="button"
      :aria-label="t('learn.guidebookTitle', { number: unit.number })"
      :data-testid="`guidebook-${unit.number}`"
      @click="emit('guidebook', unit)"
    >
      <IconGlyph name="content" :size="15" />{{ t('learn.guidebook') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { learnMessages } from '@/plugins/learnMessages'
import type { PathUnit } from '@/types/learn'

interface Props {
  unit: PathUnit
  here?: boolean
  titleId?: string
  showGuidebook?: boolean
}

const props = withDefaults(defineProps<Props>(), { titleId: undefined, showGuidebook: true })

const emit = defineEmits<{
  guidebook: [unit: PathUnit]
}>()

const { t } = useLocalMessages({ learn: learnMessages })

const tileIcon = computed(() => {
  if (props.here || props.unit.state === 'ACTIVE') return props.unit.iconKey
  return props.unit.state === 'LOCKED' ? 'lock' : 'check'
})

const overline = computed(() => {
  const number = props.unit.number
  const label = t('learn.unitNumber', { number })
  return !props.here && props.unit.state === 'DONE' ? `${label} · ${t('learn.unitDone')}` : label
})
</script>
