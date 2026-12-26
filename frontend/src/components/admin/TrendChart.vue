<template>
  <div class="admin-insights-plot">
    <svg class="mini-chart" :viewBox="viewBox" preserveAspectRatio="none" role="img" :aria-label="ariaLabel">
      <!-- The chart stretches to its card (preserveAspectRatio="none"); non-scaling strokes keep line widths even and
           the points round (each point is a zero-length round-capped segment, not a circle that would stretch). -->
      <!-- The baseline (zero) as a hairline, and a wash under the line, as the values are amounts. -->
      <polygon class="mini-chart-area" :points="areaPoints" fill="currentColor" />
      <line
        x1="0"
        :y1="Y_MIN"
        :x2="SVG_WIDTH"
        :y2="Y_MIN"
        stroke="currentColor"
        stroke-width="1"
        opacity="0.2"
        vector-effect="non-scaling-stroke"
      />
      <polyline
        :points="polylinePoints"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        vector-effect="non-scaling-stroke"
      />
      <path
        v-for="point in points"
        :key="point.key"
        :d="`M${point.x} ${point.y}h0`"
        stroke="currentColor"
        :stroke-width="POINT_DIAMETER"
        stroke-linecap="round"
        vector-effect="non-scaling-stroke"
      >
        <title>{{ point.axisLabel }}</title>
      </path>
    </svg>
    <ol class="admin-insights-axis" aria-hidden="true">
      <li
        v-for="point in points"
        :key="point.key"
        :class="{ 'is-quiet': point.quiet }"
        :style="{ left: `${point.ratio * 100}%` }"
      >
        {{ point.axisLabel }}
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

export interface TrendPoint {
  readonly key: string
  readonly value: number
  readonly axisLabel: string
  readonly quiet?: boolean
}

const props = defineProps<{
  values: readonly TrendPoint[]
  label: string
}>()

const POINT_DIAMETER = 7
const SVG_HEIGHT = 160
const SVG_WIDTH = 320
/** Where the series maximum and zero are drawn (SVG y grows downwards, so the maximum has the smaller y). */
const Y_MAX = 16
const Y_MIN = 152

const viewBox = `0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`

const points = computed(() => {
  const max = Math.max(...props.values.map((item) => item.value), 1)
  const last = props.values.length - 1

  return props.values.map((item, index) => {
    const ratio = index / last
    const y = Y_MIN - (item.value / max) * (Y_MIN - Y_MAX)
    return {
      ...item,
      ratio,
      x: ratio * SVG_WIDTH,
      y,
    }
  })
})

// Include every localized point, even if the visible axis omits a label for space.
const ariaLabel = computed(() => [props.label, ...props.values.map((point) => point.axisLabel)].join(', '))
const polylinePoints = computed<string>(() => points.value.map((p) => `${p.x},${p.y}`).join(' '))
const areaPoints = computed<string>(() => `0,${Y_MIN} ${polylinePoints.value} ${SVG_WIDTH},${Y_MIN}`)
</script>
