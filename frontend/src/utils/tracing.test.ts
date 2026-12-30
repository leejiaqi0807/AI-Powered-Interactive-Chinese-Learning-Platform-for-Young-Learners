import { describe, expect, it } from 'vitest'

import { moveCursor, toCanvasPoint, tracingGlyphs } from './tracing'

describe('tracing pad geometry', () => {
  it('maps client coordinates to the canvas resolution', () => {
    const rect = { left: 100, top: 50, width: 150, height: 150 }
    expect(toCanvasPoint(175, 125, rect, 300, 300)).toEqual({ x: 150, y: 150 })
    expect(toCanvasPoint(100.3, 50.6, { left: 100, top: 50, width: 100, height: 100 }, 100, 100)).toEqual({
      x: 0.3,
      y: 0.6,
    })
    expect(toCanvasPoint(112, 65, { ...rect, width: 0, height: 0 }, 300, 300)).toEqual({ x: 12, y: 15 })
  })

  it('moves the keyboard pen cursor with arrow keys inside the pad', () => {
    expect(moveCursor({ x: 10, y: 10 }, 'ArrowRight', 12, 640, 320)).toEqual({ x: 22, y: 10 })
    expect(moveCursor({ x: 20, y: 10 }, 'ArrowLeft', 12, 640, 320)).toEqual({ x: 8, y: 10 })
    expect(moveCursor({ x: 5, y: 10 }, 'ArrowLeft', 12, 640, 320)).toEqual({ x: 0, y: 10 })
    expect(moveCursor({ x: 5, y: 5 }, 'ArrowUp', 12, 640, 320)).toEqual({ x: 5, y: 0 })
    expect(moveCursor({ x: 635, y: 5 }, 'ArrowRight', 12, 640, 320)).toEqual({ x: 640, y: 5 })
    expect(moveCursor({ x: 5, y: 315 }, 'ArrowDown', 12, 640, 320)).toEqual({ x: 5, y: 320 })
    expect(moveCursor({ x: 5, y: 5 }, 'Enter', 12, 640, 320)).toBeNull()
    expect(moveCursor({ x: 5, y: 5 }, 'constructor', 12, 640, 320)).toBeNull()
  })

  it('splits tracing text into non-whitespace Unicode glyphs without splitting surrogate pairs', () => {
    expect(tracingGlyphs(' 你 好\u3000𠀀\t文 ')).toEqual(['你', '好', '𠀀', '文'])
    expect(tracingGlyphs('   \n\t  ')).toEqual([])
    expect(tracingGlyphs('')).toEqual([])
    expect(tracingGlyphs('\u200B\u202E\uFE0F\u009F\uDFFF')).toEqual([])
    expect(tracingGlyphs('\u3164好\uFFA0')).toEqual(['好'])
    expect(tracingGlyphs('中\uFE0F\u200B𠀀\u{E0100} 文')).toEqual(['中\uFE0F', '𠀀\u{E0100}', '文'])
  })
})
