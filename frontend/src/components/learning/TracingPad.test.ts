import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { StrokePoint } from '@/utils/tracing'

import TracingPad from './TracingPad.vue'

/** Dispatches at once: the pad does not render between two of these. */
function sendPointer(canvas: HTMLCanvasElement, type: string, options: PointerEventInit): void {
  canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, ...options }))
}

async function pointer(canvas: HTMLCanvasElement, type: string, options: PointerEventInit): Promise<void> {
  sendPointer(canvas, type, options)
  await nextTick()
}

interface PadOptions {
  characters?: string
  attachTo?: HTMLElement
  /** Whether the browser captures the pointer. Without that the pad listens on the window. */
  captured?: boolean
  /** The strokes come back as the prop, as from the v-model of a page. */
  bound?: boolean
}

function mountPad({ characters = '好', attachTo, captured = true, bound = false }: PadOptions = {}) {
  const wrapper = mount(TracingPad, {
    attachTo,
    props: {
      characters,
      showModel: true,
      label: `Trace ${characters}`,
      cellSize: 280,
      strokes: [],
      ...(bound && { 'onUpdate:strokes': (strokes: StrokePoint[][]) => void wrapper.setProps({ strokes }) }),
    },
  })
  const pad = wrapper.get('canvas')
  pad.element.setPointerCapture = vi.fn()
  pad.element.hasPointerCapture = vi.fn(() => captured)
  pad.element.releasePointerCapture = vi.fn()
  return { wrapper, pad }
}

describe('TracingPad input lifecycle', () => {
  beforeEach(() => {
    // These tests exercise input/model behavior, not Canvas rendering in jsdom.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  it('commits a completed pointer stroke and discards a cancelled one', async () => {
    const { wrapper, pad } = mountPad()
    await pointer(pad.element, 'pointerdown', { pointerId: 1, clientX: 10, clientY: 20 })
    await pointer(pad.element, 'pointermove', { pointerId: 1, clientX: 30, clientY: 40 })
    await pointer(pad.element, 'pointercancel', { pointerId: 1 })
    expect(wrapper.emitted('update:strokes')).toBeUndefined()
    await pointer(pad.element, 'pointerdown', { pointerId: 2, clientX: 50, clientY: 60 })
    // A second finger landing on the pad cannot interrupt the active stroke.
    await pointer(pad.element, 'pointerdown', { pointerId: 3, clientX: 80, clientY: 90 })
    await pointer(pad.element, 'pointerup', { pointerId: 3 })
    await pointer(pad.element, 'pointermove', { pointerId: 2, clientX: 70, clientY: 80 })
    await pointer(pad.element, 'pointerup', { pointerId: 2, clientX: 70, clientY: 80 })
    expect(wrapper.emitted('update:strokes')).toEqual([
      [
        [
          [
            { x: 50, y: 60 },
            { x: 70, y: 80 },
          ],
        ],
      ],
    ])
  })

  it('keeps a short stroke even if the browser only delivers the down and up positions', async () => {
    const { wrapper, pad } = mountPad()
    await pointer(pad.element, 'pointerdown', { pointerId: 1, clientX: 10, clientY: 20 })
    await pointer(pad.element, 'pointerup', { pointerId: 1, clientX: 18, clientY: 26 })
    expect(wrapper.emitted('update:strokes')).toEqual([
      [
        [
          [
            { x: 10, y: 20 },
            { x: 18, y: 26 },
          ],
        ],
      ],
    ])
  })

  it('ignores pressure changes without pen movement', async () => {
    const { wrapper, pad } = mountPad()
    const point = { pointerId: 2, clientX: 30, clientY: 50 }
    await pointer(pad.element, 'pointerdown', point)
    await pointer(pad.element, 'pointermove', { ...point, pressure: 0.9 })
    await pointer(pad.element, 'pointerup', point)
    expect(wrapper.emitted('update:strokes')).toBeUndefined()
  })

  it('does not count a keyboard stroke held against the edge', async () => {
    const { wrapper, pad } = mountPad()
    for (let i = 0; i < 4; i++) await pad.trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    await pad.trigger('keydown', { key: 'Enter' })
    await pad.trigger('keydown', { key: 'ArrowLeft' })
    await pad.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:strokes')).toBeUndefined()
  })

  it('cancels an unfinished pointer stroke and releases capture when disabled', async () => {
    const { wrapper, pad } = mountPad()
    const completed = [
      [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ],
    ]
    await wrapper.setProps({ strokes: completed })
    await pointer(pad.element, 'pointerdown', { pointerId: 3, clientX: 10, clientY: 20 })
    await pointer(pad.element, 'pointermove', { pointerId: 3, clientX: 30, clientY: 40 })
    await wrapper.setProps({ disabled: true })
    await pointer(pad.element, 'pointermove', { pointerId: 3, clientX: 90, clientY: 100 })
    await pointer(pad.element, 'pointerup', { pointerId: 3 })

    expect(wrapper.emitted('update:strokes')).toBeUndefined()
    expect(pad.element.releasePointerCapture).toHaveBeenCalledWith(3)
    expect(pad.attributes('tabindex')).toBe('-1')

    await wrapper.setProps({ disabled: false })
    await pointer(pad.element, 'pointerdown', { pointerId: 4, clientX: 50, clientY: 60 })
    await pointer(pad.element, 'pointermove', { pointerId: 4, clientX: 70, clientY: 80 })
    await pointer(pad.element, 'pointerup', { pointerId: 4, clientX: 70, clientY: 80 })
    expect(wrapper.emitted('update:strokes')).toEqual([
      [
        [
          ...completed,
          [
            { x: 50, y: 60 },
            { x: 70, y: 80 },
          ],
        ],
      ],
    ])
  })

  it('finishes a keyboard stroke on leaving the pad and moves the pen freely before the next one', async () => {
    const { wrapper, pad } = mountPad()
    await pad.trigger('keydown', { key: ' ' })
    await pad.trigger('keydown', { key: 'ArrowRight' })
    await pad.trigger('blur')
    await pad.trigger('keydown', { key: 'ArrowDown' })
    const firstStroke = [
      { x: 140, y: 140 },
      { x: 150, y: 140 },
    ]
    expect(wrapper.emitted('update:strokes')).toEqual([[[firstStroke]]])
    await pad.trigger('keydown', { key: 'Enter' })
    await pad.trigger('keydown', { key: 'ArrowRight' })
    await pad.trigger('keydown', { key: 'Enter' })
    const secondStroke = [
      { x: 150, y: 150 },
      { x: 160, y: 150 },
    ]
    expect(wrapper.emitted('update:strokes')?.at(-1)).toEqual([[firstStroke, secondStroke]])
  })

  it('does not resume an old keyboard stroke after being disabled and enabled', async () => {
    const { wrapper, pad } = mountPad()
    await pad.trigger('keydown', { key: ' ' })
    await pad.trigger('keydown', { key: 'ArrowRight' })
    await wrapper.setProps({ disabled: true })
    await wrapper.setProps({ disabled: false })
    await pad.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:strokes')).toBeUndefined()
    await pad.trigger('keydown', { key: 'Enter', repeat: true })
    await pad.trigger('keydown', { key: 'ArrowDown' })
    await pad.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:strokes')).toHaveLength(1)
  })

  it('starts a fresh stroke when the next character uses the same canvas width', async () => {
    const { wrapper, pad } = mountPad()
    await pad.trigger('keydown', { key: ' ' })
    await pad.trigger('keydown', { key: 'ArrowRight' })
    await wrapper.setProps({ characters: '你', strokes: [] })
    await pad.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:strokes')).toBeUndefined()
    await pad.trigger('keydown', { key: 'ArrowRight' })
    await pad.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:strokes')).toEqual([
      [
        [
          [
            { x: 140, y: 140 },
            { x: 150, y: 140 },
          ],
        ],
      ],
    ])
  })

  it('discards the unfinished keyboard stroke when the parent clears the pad', async () => {
    const { wrapper, pad } = mountPad()
    await pad.trigger('keydown', { key: ' ' })
    await pad.trigger('keydown', { key: 'ArrowRight' })
    await wrapper.setProps({ strokes: [] })
    await pad.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:strokes')).toBeUndefined()
    await pad.trigger('keydown', { key: 'ArrowDown' })
    await pad.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:strokes')).toHaveLength(1)
  })

  it.each([true, false])('keeps two rapid strokes with a render between them (%s)', async (renderBetween) => {
    const { wrapper, pad } = mountPad({ bound: true })

    // Commit stroke 1 and immediately start stroke 2 BEFORE nextTick flushes the strokes watcher.
    sendPointer(pad.element, 'pointerdown', { pointerId: 1, clientX: 10, clientY: 10 })
    sendPointer(pad.element, 'pointermove', { pointerId: 1, clientX: 30, clientY: 30 })
    sendPointer(pad.element, 'pointerup', { pointerId: 1, clientX: 30, clientY: 30 })
    sendPointer(pad.element, 'pointerdown', { pointerId: 2, clientX: 50, clientY: 50 })
    if (renderBetween) await nextTick()
    sendPointer(pad.element, 'pointermove', { pointerId: 2, clientX: 70, clientY: 70 })
    sendPointer(pad.element, 'pointerup', { pointerId: 2, clientX: 70, clientY: 70 })
    await nextTick()

    expect(wrapper.props('strokes')).toHaveLength(2)
  })

  it('redraws a committed v-model stroke onto the canvas and avoids duplicate fallback moves', async () => {
    const moveTo = vi.fn()
    const lineTo = vi.fn()
    const fakeContext = {
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      setLineDash: vi.fn(),
      beginPath: vi.fn(),
      moveTo,
      lineTo,
      stroke: vi.fn(),
      fillText: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
    } as unknown as CanvasRenderingContext2D
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeContext)

    // Force the window pointer fallback path to verify pointermove is not processed twice.
    const { wrapper, pad } = mountPad({ attachTo: document.body, captured: false, bound: true })
    // The pad draws itself once more when the fonts are ready.
    await nextTick()
    vi.mocked(fakeContext.clearRect).mockClear()

    sendPointer(pad.element, 'pointerdown', { pointerId: 1, clientX: 25, clientY: 35 })
    sendPointer(pad.element, 'pointermove', { pointerId: 1, clientX: 120, clientY: 135 })
    expect(lineTo).toHaveBeenCalledWith(120, 135)
    sendPointer(pad.element, 'pointermove', { pointerId: 1, clientX: 140, clientY: 145 })
    // During a drag only the new segment is drawn.
    expect(fakeContext.clearRect).not.toHaveBeenCalled()
    expect(moveTo).toHaveBeenLastCalledWith(120, 135)
    expect(lineTo).toHaveBeenLastCalledWith(140, 145)
    moveTo.mockClear()
    lineTo.mockClear()
    sendPointer(pad.element, 'pointerup', { pointerId: 1, clientX: 140, clientY: 145 })
    await nextTick()

    expect(wrapper.props('strokes')).toEqual([
      [
        { x: 25, y: 35 },
        { x: 120, y: 135 },
        { x: 140, y: 145 },
      ],
    ])
    // The post-commit redraw after v-model updates must paint the committed stroke onto the canvas.
    expect(fakeContext.clearRect).toHaveBeenCalledTimes(1)
    expect(moveTo).toHaveBeenCalledWith(25, 35)
    expect(lineTo).toHaveBeenCalledWith(120, 135)
  })

  it.each([true, false])('discards the active stroke on window blur (capture %s)', async (captured) => {
    const { wrapper, pad } = mountPad({ attachTo: document.body, captured })

    await pointer(pad.element, 'pointerdown', { pointerId: 1, clientX: 10, clientY: 20 })
    await pointer(pad.element, 'pointermove', { pointerId: 1, clientX: 30, clientY: 40 })
    window.dispatchEvent(new Event('blur'))
    await nextTick()
    expect(wrapper.emitted('update:strokes')).toBeUndefined()

    await pointer(pad.element, 'pointerdown', { pointerId: 2, clientX: 50, clientY: 60 })
    await pointer(pad.element, 'pointermove', { pointerId: 2, clientX: 70, clientY: 80 })
    await pointer(pad.element, 'pointerup', { pointerId: 2, clientX: 70, clientY: 80 })
    expect(wrapper.emitted('update:strokes')).toHaveLength(1)
  })

  it('supports Shift+Arrow coarse drawing, Escape to cancel an unfinished stroke, and PageDown cell jumps', async () => {
    const { wrapper, pad } = mountPad({ characters: '你好' })

    await pad.trigger('keydown', { key: ' ' })
    await pad.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    await pad.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('update:strokes')).toBeUndefined()

    await pad.trigger('keydown', { key: 'PageDown' })
    await pad.trigger('keydown', { key: 'Enter' })
    await pad.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    await pad.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('update:strokes')).toEqual([
      [
        [
          [
            { x: 420, y: 140 },
            { x: 460, y: 140 },
          ],
        ],
      ],
    ])
  })
})
