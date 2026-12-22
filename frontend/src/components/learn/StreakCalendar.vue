<template>
  <div class="progress-calendar">
    <div class="progress-calendar-head">
      <slot />
      <div class="progress-calendar-month">
        <h3 class="card-title" aria-live="polite" aria-atomic="true">{{ monthLabel }}</h3>
        <div class="btn-group is-sm">
          <button
            class="btn btn-ghost btn-icon btn-sm"
            type="button"
            :aria-disabled="!calendar.previousMonth || undefined"
            :aria-label="t('progress.previousMonth')"
            :title="t('progress.previousMonth')"
            @click="switchMonth(calendar.previousMonth)"
          >
            <IconGlyph name="chevronLeft" :size="16" />
          </button>
          <button
            class="btn btn-ghost btn-icon btn-sm"
            type="button"
            :aria-disabled="!calendar.nextMonth || undefined"
            :aria-label="t('progress.nextMonth')"
            :title="t('progress.nextMonth')"
            @click="switchMonth(calendar.nextMonth)"
          >
            <IconGlyph name="chevronRight" :size="16" />
          </button>
        </div>
      </div>
    </div>
    <table class="progress-calendar-grid" :aria-label="monthLabel">
      <thead>
        <tr>
          <th v-for="day in weekdays" :key="day.long" scope="col" :abbr="day.long">{{ day.short }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(week, index) in weeks" :key="index">
          <td v-for="(cell, dayIndex) in week" :key="dayIndex">
            <button
              v-if="cell?.awards"
              type="button"
              class="progress-day"
              :class="`is-${cell.state}`"
              aria-haspopup="dialog"
              :aria-current="cell.today ? 'date' : undefined"
              :title="cell.label"
              :aria-label="cell.label"
              @click="selectedDay = cell.key"
            >
              {{ cell.day }}
            </button>
            <span
              v-else-if="cell"
              class="progress-day"
              :class="`is-${cell.state}`"
              role="img"
              :aria-current="cell.today ? 'date' : undefined"
              :aria-label="cell.label"
            >
              <span aria-hidden="true">{{ cell.day }}</span>
            </span>
          </td>
        </tr>
      </tbody>
    </table>
    <div class="progress-calendar-foot">
      <ul class="progress-calendar-legend">
        <li><span class="progress-legend-dot is-learned" aria-hidden="true" />{{ t('progress.legendLearned') }}</li>
        <li v-if="hasPartial">
          <span class="progress-legend-dot is-partial" aria-hidden="true" />{{ t('progress.legendPartial') }}
        </li>
        <li><span class="progress-legend-dot is-today" aria-hidden="true" />{{ t('progress.legendToday') }}</li>
        <li><span class="progress-legend-dot" aria-hidden="true" />{{ t('progress.legendMissed') }}</li>
      </ul>
      <p v-if="hasXp" class="type-caption">{{ t('progress.xpHint') }}</p>
    </div>
    <AppOverlay
      v-if="selected"
      :title="selected.title"
      :subtitle="selected.goalLabel"
      test-id="xp-day"
      @close="selectedDay = null"
    >
      <dl class="progress-xp-sources">
        <div v-for="(xp, source) in selected.awards" :key="source">
          <dt>{{ t(`progress.xpSources.${source}`) }}</dt>
          <dd>{{ xp }} XP</dd>
        </div>
      </dl>
    </AppOverlay>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import AppOverlay from '@/components/common/AppOverlay.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { progressMessages } from '@/plugins/progressMessages'
import type { ProgressOverview } from '@/types/learn'
import { calendarWeekdays, calendarWeeks, createDateFormatter, formatDate, parseDate } from '@/utils/format'

/**
 * The ring marks today independently of XP earned and the daily goal. The default slot holds the streak figure.
 */
const props = defineProps<{ calendar: ProgressOverview['calendar'] }>()
const emit = defineEmits<{ month: [month: string] }>()

const { t, locale } = useLocalMessages({ progress: progressMessages })

type DayState = 'learned' | 'today' | 'partial' | 'missed' | 'future' | 'before'

const LABEL_KEYS: Partial<Record<DayState, string>> = {
  learned: 'progress.dayLearned',
  missed: 'progress.dayMissed',
  partial: 'progress.dayPartial',
}

const monthStart = computed(() => parseDate(`${props.calendar.month}-01`))

const monthLabel = computed(() =>
  monthStart.value
    ? formatDate(monthStart.value, { month: 'long', year: 'numeric' }, locale.value)
    : props.calendar.month,
)
function switchMonth(month: string | null): void {
  if (!month) return
  emit('month', month)
}

const weekdays = computed(() => calendarWeekdays(locale.value))
const selectedDay = ref<string | null>(null)
watch(
  () => props.calendar.month,
  () => {
    selectedDay.value = null
  },
)

const weeks = computed(() => {
  const start = monthStart.value
  if (!start) return []
  const goalDays = new Set(props.calendar.goalDays)
  const formatDay = createDateFormatter({ month: 'long', day: 'numeric' }, locale.value)
  return calendarWeeks(start, (date, day) => {
    const key = `${props.calendar.month}-${String(day).padStart(2, '0')}`
    const learned = goalDays.has(key)
    const today = key === props.calendar.today
    const awards = props.calendar.xpByDay?.[key]
    let state: DayState
    if (learned) state = 'learned'
    else if (key > props.calendar.today) state = 'future'
    else if (key < props.calendar.joinedOn) state = 'before'
    else if (awards) state = 'partial'
    else state = today ? 'today' : 'missed'
    const dateLabel = formatDay(date)
    const dayLabel = today ? t('progress.dayToday', { date: dateLabel }) : dateLabel
    const labelKey = LABEL_KEYS[state]
    const status = labelKey ? t(labelKey, { date: dayLabel }) : dayLabel
    const xp = awards ? Object.values(awards).reduce((sum, value) => sum + value, 0) : 0
    const title = t('progress.dayXp', { date: dateLabel, xp })
    return {
      key,
      day,
      today,
      state,
      goalLabel: t(learned ? 'progress.legendLearned' : 'progress.legendPartial'),
      awards,
      title,
      label: awards ? t('progress.dayXp', { date: status, xp }) : status,
    }
  })
})
const days = computed(() => weeks.value.flat())
const hasXp = computed(() => days.value.some((cell) => cell?.awards))
const hasPartial = computed(() => days.value.some((cell) => cell?.state === 'partial'))
const selected = computed(() => days.value.find((cell) => cell?.awards && cell.key === selectedDay.value))
</script>
