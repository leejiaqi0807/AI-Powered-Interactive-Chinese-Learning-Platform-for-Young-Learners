<template>
  <ul class="admin-shares">
    <li v-for="row in shares" :key="row.key" :data-testid="rowTestId">
      <span class="admin-share-head">
        <span>{{ row.label }}</span>
        <span>{{ formatNumber(row.count, appLocale) }} · {{ formatPercent(row.percent, precision, appLocale) }}</span>
      </span>
      <span class="progress-bar is-sm" aria-hidden="true"><span :style="{ width: `${row.percent}%` }" /></span>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { appLocale } from '@/plugins/i18n'
import { formatNumber, formatPercent, ratioPercent } from '@/utils/format'

const props = defineProps<{
  rows: readonly { key: string; label: string; count: number }[]
  total: number
  rowTestId?: string
}>()

const precision = { digits: 1 }
const shares = computed(() =>
  props.rows.map((row) => ({ ...row, percent: ratioPercent(row.count, props.total, precision) })),
)
</script>
