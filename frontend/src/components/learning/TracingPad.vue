<template>
  <canvas
    ref="canvas"
    v-bind="$attrs"
    class="tracing-pad-canvas"
    :tabindex="disabled ? -1 : 0"
    :aria-disabled="disabled || undefined"
    role="application"
    :aria-label="label"
    :aria-describedby="keysId"
    @focus="onFocus"
    @blur="onBlur"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="endStroke"
    @pointercancel="cancelStroke"
    @lostpointercapture="cancelStroke"
    @keydown="onKeydown"
  />
  <!-- Whoever uses the pad with the keys reads them beside it (.tracing-keys). -->
  <p :id="keysId" class="sr-only">{{ t('tracingPad.keyboard') }}</p>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRaw, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { isImeComposing } from '@/utils/questionShortcut'
import { tracingGlyphs, moveCursor, toCanvasPoint, type StrokePoint } from '@/utils/tracing'

/**
 * A 田字格 writing pad (purple guides, ink strokes), one square cell of `cellSize` per character, with an optional
 * faint model glyph under the strokes. The strokes are the v-model: the caller counts, undoes and clears them. Draw
 * with a mouse, trackpad or stylus; keyboard: Space (or Enter) starts or ends a stroke, the arrow keys draw. The pad
 * sets `touch-action: none` on its own canvas so stylus input draws instead of scrolling; callers style sizing and
 * borders through their class. `disabled` keeps the strokes on show and takes no more input.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<{
  characters: string
  showModel: boolean
  label: string
  cellSize: number
  disabled?: boolean
}>()
const strokes = defineModel<StrokePoint[][]>('strokes', { required: true })

const KEY_STEP = 10
const COARSE_KEY_STEP = 40
const MIN_POINTS = 2
/** Ink width, model glyph size and the glyph's drop below the middle, as parts of a cell. */
const INK = 1 / 26
const GLYPH = 0.72
const GLYPH_DROP = 0.023

const { t } = useI18n()
const keysId = `${useId()}-keys`

const canvas = ref<HTMLCanvasElement | null>(null)
const glyphs = computed(() => tracingGlyphs(props.characters))
const width = computed(() => glyphs.value.length * props.cellSize)
let current: StrokePoint[] | null = null
let capturedPointer: number | null = null
let fallback: AbortController | null = null
let lastCommittedStrokes: StrokePoint[][] | null = null
let cursor: StrokePoint = cellCentre(0)
let showCursor = false
let context: CanvasRenderingContext2D | null = null
let palette = { ink: '', guide: '', model: '', font: '', cursor: '', paper: '' }
const forcedColorsQuery = window.matchMedia('(forced-colors: active)')
let forcedColors = false

/** The middle of a cell: where the keyboard cursor starts, and lands on Page Up / Page Down. */
function cellCentre(cell: number): StrokePoint {
  return { x: cell * props.cellSize + props.cellSize / 2, y: props.cellSize / 2 }
}

function clampCell(cell: number): number {
  return Math.min(glyphs.value.length - 1, Math.max(0, cell))
}

function setup(): void {
  const element = canvas.value
  if (!element) return
  const ratio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3)
  element.width = width.value * ratio
  element.height = props.cellSize * ratio
  context = element.getContext('2d')
  context?.setTransform(ratio, 0, 0, ratio, 0, 0)
  // Canvas cannot read var(); the tokens are read once the pad is mounted.
  const style = window.getComputedStyle(element)
  const token = (name: string) => style.getPropertyValue(name).trim()
  forcedColors = forcedColorsQuery.matches
  palette = {
    ink: forcedColors ? 'CanvasText' : token('--color-ink-900'),
    guide: forcedColors ? 'GrayText' : token('--grid-line'),
    model: forcedColors ? 'GrayText' : token('--color-ink-a12'),
    font: token('--font-hanzi'),
    cursor: forcedColors ? 'Highlight' : token('--color-primary-700'),
    paper: forcedColors ? 'Canvas' : token('--surface-card'),
  }
  if (context) {
    context.strokeStyle = palette.ink
    context.lineWidth = Math.round(props.cellSize * INK)
    context.lineCap = context.lineJoin = 'round'
  }
  redraw()
}

function redraw(): void {
  const ctx = context
  if (!ctx) return
  const size = props.cellSize
  ctx.clearRect(0, 0, width.value, size)
  ctx.save()
  ctx.strokeStyle = palette.guide
  ctx.lineWidth = 1
  ctx.setLineDash([6, 6])
  if (props.showModel) {
    ctx.fillStyle = palette.model
    ctx.font = `700 ${Math.round(size * GLYPH)}px ${palette.font}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
  }
  for (const [cell, glyph] of glyphs.value.entries()) {
    const left = cell * size
    ctx.beginPath()
    ctx.moveTo(left + size / 2, 0)
    ctx.lineTo(left + size / 2, size)
    ctx.moveTo(left, size / 2)
    ctx.lineTo(left + size, size / 2)
    if (cell > 0) {
      ctx.moveTo(left, 0)
      ctx.lineTo(left, size)
    }
    ctx.stroke()
    if (props.showModel) {
      ctx.save()
      if (forcedColors) ctx.globalAlpha = 0.25
      ctx.fillText(glyph, left + size / 2, size / 2 + Math.round(size * GLYPH_DROP))
      ctx.restore()
    }
  }
  ctx.restore()

  for (const stroke of strokes.value) drawStroke(ctx, stroke)
  if (current) drawStroke(ctx, current)

  if (showCursor && !props.disabled) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(cursor.x, cursor.y, Math.max(6, size / 32), 0, 2 * Math.PI)
    ctx.strokeStyle = palette.paper
    ctx.lineWidth = 5
    ctx.stroke()
    ctx.strokeStyle = palette.cursor
    ctx.lineWidth = 2
    ctx.stroke()
    if (current) {
      ctx.fillStyle = palette.cursor
      ctx.fill()
    }
    ctx.restore()
  }
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: StrokePoint[], start = 0): void {
  const first = stroke[start]
  if (!first) return
  ctx.beginPath()
  ctx.moveTo(first.x, first.y)
  for (let i = start + 1; i < stroke.length; i++) {
    const { x, y } = stroke[i]!
    ctx.lineTo(x, y)
  }
  ctx.stroke()
}

function pointOf(event: PointerEvent): StrokePoint {
  const element = canvas.value!
  return toCanvasPoint(event.clientX, event.clientY, element.getBoundingClientRect(), width.value, props.cellSize)
}

function attachWindowPointerFallback(): void {
  fallback = new AbortController()
  const { signal } = fallback
  window.addEventListener('pointermove', onPointerMove, { signal })
  window.addEventListener('pointerup', endStroke, { signal })
  window.addEventListener('pointercancel', cancelStroke, { signal })
}

function capturePointer(pointerId: number): boolean {
  const element = canvas.value!
  try {
    element.setPointerCapture(pointerId)
    return element.hasPointerCapture(pointerId)
  } catch {
    return false
  }
}

function onPointerDown(event: PointerEvent): void {
  if (props.disabled || event.button !== 0 || capturedPointer !== null) return
  if (showCursor || current) {
    showCursor = false
    cancelStroke()
  }
  capturedPointer = event.pointerId
  window.addEventListener('blur', onWindowBlur)
  if (!capturePointer(event.pointerId)) attachWindowPointerFallback()
  current = [pointOf(event)]
}

/**
 * Pressure changes and keyboard moves against an edge can repeat a point without drawing. So does a move over the pad
 * that the window hears as well (attachWindowPointerFallback).
 */
function appendPoint(stroke: StrokePoint[], point: StrokePoint): boolean {
  const last = stroke.at(-1)
  if (last?.x === point.x && last.y === point.y) return false
  stroke.push(point)
  return true
}

function onPointerMove(event: PointerEvent): void {
  if (props.disabled || !current || event.pointerId !== capturedPointer) return
  if (!appendPoint(current, pointOf(event))) return
  // During a drag only the new segment changes. Commit or cancellation repaints the complete pad.
  if (context) drawStroke(context, current, current.length - 2)
}

function endStroke(event?: PointerEvent): void {
  if (event && event.pointerId !== capturedPointer) return
  // A quick stroke may end before the browser dispatches a move.
  if (event && current) appendPoint(current, pointOf(event))
  if (!props.disabled && current && current.length >= MIN_POINTS) {
    lastCommittedStrokes = [...(lastCommittedStrokes ?? strokes.value), current]
    strokes.value = lastCommittedStrokes
    // The model watcher repaints with the committed stroke and any new stroke already in progress.
    releaseStroke()
    return
  }
  cancelStroke()
}

function onWindowBlur(): void {
  cancelStroke()
}

function cancelStroke(event?: PointerEvent): void {
  if (event && event.pointerId !== capturedPointer) return
  releaseStroke()
  redraw()
}

function releaseStroke(): void {
  current = null
  const pointer = capturedPointer
  if (pointer === null) return
  capturedPointer = null
  window.removeEventListener('blur', onWindowBlur)
  fallback?.abort()
  fallback = null
  if (canvas.value?.hasPointerCapture(pointer)) {
    try {
      canvas.value.releasePointerCapture(pointer)
    } catch {
      // Capture may already have been released by the browser.
    }
  }
}

function scrollCursorIntoView(): void {
  const element = canvas.value
  const parent = element?.parentElement
  if (!element || !parent || parent.scrollWidth <= parent.clientWidth) return
  const rect = element.getBoundingClientRect()
  const scale = width.value > 0 && rect.width > 0 ? rect.width / width.value : 1
  const cursorX = cursor.x * scale
  const pad = Math.min(props.cellSize * scale * 0.25, parent.clientWidth * 0.25)
  if (cursorX - pad < parent.scrollLeft) {
    parent.scrollLeft = Math.max(0, cursorX - pad)
  } else if (cursorX + pad > parent.scrollLeft + parent.clientWidth) {
    parent.scrollLeft = Math.min(parent.scrollWidth - parent.clientWidth, cursorX + pad - parent.clientWidth)
  }
}

function onFocus(): void {
  showCursor = capturedPointer === null && (canvas.value?.matches(':focus-visible') ?? false)
  if (!showCursor) return
  redraw()
  scrollCursorIntoView()
}

function onBlur(): void {
  showCursor = false
  if (capturedPointer === null) endStroke()
}

function onKeydown(event: KeyboardEvent): void {
  if (
    props.disabled ||
    capturedPointer !== null ||
    isImeComposing(event) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return
  if (event.key === 'Escape' && current) {
    event.preventDefault()
    event.stopPropagation()
    cancelStroke()
    return
  }
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    if (event.repeat) return
    showCursor = true
    if (current) endStroke()
    else {
      current = [cursor]
      redraw()
    }
    return
  }
  if (!current && glyphs.value.length > 1 && (event.key === 'PageDown' || event.key === 'PageUp')) {
    event.preventDefault()
    const currentCell = clampCell(Math.floor(cursor.x / props.cellSize))
    showCursor = true
    cursor = cellCentre(clampCell(currentCell + (event.key === 'PageDown' ? 1 : -1)))
    redraw()
    scrollCursorIntoView()
    return
  }
  const step = event.shiftKey ? COARSE_KEY_STEP : KEY_STEP
  const moved = moveCursor(cursor, event.key, step, width.value, props.cellSize)
  if (!moved) return
  event.preventDefault()
  showCursor = true
  cursor = moved
  if (current) appendPoint(current, cursor)
  redraw()
  scrollCursorIntoView()
}

onMounted(() => {
  setup()
  forcedColorsQuery.addEventListener('change', setup)
  // Redraw once the Hanzi webfont finishes loading so the model glyph never stays in fallback font.
  void document.fonts.ready.then(redraw)
})
onBeforeUnmount(() => {
  context = null
  forcedColorsQuery.removeEventListener('change', setup)
  releaseStroke()
})
watch([() => props.characters, () => props.cellSize], () => {
  releaseStroke()
  cursor = cellCentre(0)
  setup()
})
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) cancelStroke()
  },
)
watch(strokes, (value) => {
  const isOwnCommit = lastCommittedStrokes !== null && toRaw(value) === toRaw(lastCommittedStrokes)
  lastCommittedStrokes = null
  if (isOwnCommit) redraw()
  else cancelStroke()
})
watch(() => props.showModel, redraw)
</script>

<style scoped>
.tracing-pad-canvas {
  display: block;
  cursor: crosshair;
  touch-action: none;
}

/* The frame around it shows the focus. */
.tracing-pad-canvas:focus-visible {
  outline: none;
}
</style>
