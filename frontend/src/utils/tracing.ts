/** Keep variation selectors and other marks with the base glyph counted by TextUtils.tracingCharacterCount. */
export function tracingGlyphs(text: string): string[] {
  return text.match(/[^\p{Z}\p{Cc}\p{Cf}\p{Cs}\p{M}\p{Default_Ignorable_Code_Point}]\p{M}*/gu) ?? []
}

/** A point in the tracing canvas's coordinate system. */
export interface StrokePoint {
  x: number
  y: number
}

/** Maps a pointer position (client coordinates) to the canvas' internal coordinate space. */
export function toCanvasPoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  canvasWidth: number,
  canvasHeight: number,
): StrokePoint {
  const scaleX = rect.width > 0 ? canvasWidth / rect.width : 1
  const scaleY = rect.height > 0 ? canvasHeight / rect.height : 1
  return {
    x: Math.round((clientX - rect.left) * scaleX * 10) / 10,
    y: Math.round((clientY - rect.top) * scaleY * 10) / 10,
  }
}

const ARROW_STEPS = new Map<string, StrokePoint>([
  ['ArrowUp', { x: 0, y: -1 }],
  ['ArrowDown', { x: 0, y: 1 }],
  ['ArrowLeft', { x: -1, y: 0 }],
  ['ArrowRight', { x: 1, y: 0 }],
])

/**
 * Keyboard drawing: moves the pen cursor for an arrow key (clamped to the pad), or returns null for other keys.
 */
export function moveCursor(
  point: StrokePoint,
  key: string,
  step: number,
  width: number,
  height: number,
): StrokePoint | null {
  const direction = ARROW_STEPS.get(key)
  if (!direction) return null
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max)
  return { x: clamp(point.x + direction.x * step, width), y: clamp(point.y + direction.y * step, height) }
}
