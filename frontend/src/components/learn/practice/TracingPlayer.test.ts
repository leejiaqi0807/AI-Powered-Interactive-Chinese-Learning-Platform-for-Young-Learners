import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken } from '@/api/http'
import type { hintApi as learnHintApi, practiceApi } from '@/api/learn'
import { onDataChange } from '@/composables/useProgressRefresh'
import { setLocale } from '@/plugins/i18n'
import { buttonNamed, deferred, mountPlayer, withSetup } from '@/test/helpers'
import { flashcardSet, hintSettings, hintStep, practiceItem, practiceResult } from '@/test/learnFixtures'
import type { PracticeResult, PracticeSet } from '@/types/learn'

const tracingSet: PracticeSet = {
  ...flashcardSet(),
  id: 13,
  type: 'TRACING',
  stage: 'GUIDED',
  items: [practiceItem('0', { hanzi: '学', pinyin: 'xué', meaning: 'to learn' })],
  strokeCount: 2,
}

const api = vi.hoisted(() => ({
  complete: vi.fn<typeof practiceApi.complete>(),
  hint: vi.fn<typeof practiceApi.hint>(),
}))
const hintApi = vi.hoisted(() => ({ settings: vi.fn<typeof learnHintApi.settings>() }))

vi.mock('@/api/learn', () => ({ practiceApi: api, hintApi }))

import TracingPlayer from './TracingPlayer.vue'

describe('TracingPlayer', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    Object.values(api).forEach((fn) => fn.mockReset())
    Object.values(hintApi).forEach((fn) => fn.mockReset())
    setAccessToken(null)
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'OFF' }))
    api.complete.mockResolvedValue(practiceResult({ type: 'TRACING' }))
  })

  it('asks for every stroke, with Undo and Clear, and sends the strokes with the finished set', async () => {
    const saved = deferred<PracticeResult>()
    api.complete.mockReturnValue(saved.promise)
    const wrapper = await mountPlayer(TracingPlayer, tracingSet)
    const done = () => wrapper.get('[data-testid="tracing-done"]')
    const pad = wrapper.getComponent({ name: 'TracingPad' })

    expect(done().attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="stroke-count"]').text()).toBe('0 of 2 strokes')
    // A guided set shows the model; there is no hint switch to leave on all the time.
    expect(pad.props('showModel')).toBe(true)
    expect(wrapper.find('button[aria-pressed]').exists()).toBe(false)

    const stroke = [
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ]
    pad.vm.$emit('update:strokes', [stroke, stroke])
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="stroke-count"]').text()).toBe('2 of 2 strokes')

    // Undo takes back a stroke and Clear the rest; with nothing left both are off but keep the focus.
    await buttonNamed(wrapper, 'Undo').trigger('click')
    expect(wrapper.get('[data-testid="stroke-count"]').text()).toBe('1 of 2 strokes')
    buttonNamed(wrapper, 'Clear').element.focus()
    await buttonNamed(wrapper, 'Clear').trigger('click')
    expect(wrapper.get('[data-testid="stroke-count"]').text()).toBe('0 of 2 strokes')
    expect(buttonNamed(wrapper, 'Clear').attributes('aria-disabled')).toBe('true')
    expect(buttonNamed(wrapper, 'Undo').attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(buttonNamed(wrapper, 'Clear').element)
    await buttonNamed(wrapper, 'Undo').trigger('click')
    expect(wrapper.get('[data-testid="stroke-count"]').text()).toBe('0 of 2 strokes')

    pad.vm.$emit('update:strokes', [stroke, stroke])
    await wrapper.vm.$nextTick()
    await done().trigger('click')
    expect(pad.props('disabled')).toBe(true)
    await buttonNamed(wrapper, 'Clear').trigger('click')
    expect(wrapper.get('[data-testid="stroke-count"]').text()).toBe('2 of 2 strokes')
    saved.resolve(practiceResult({ type: 'TRACING' }))
    await flushPromises()

    expect(api.complete).toHaveBeenCalledWith('TRACING', 13, [], 2, expect.any(String), 'set-v1')
    expect(wrapper.emitted('finished')![0]![0]).toMatchObject({ recap: 'xué · to learn' })
  })

  it('counts a word’s strokes per character when the set gives each character’s strokes', async () => {
    const word: PracticeSet = {
      ...tracingSet,
      items: [practiceItem('0', { hanzi: '中　文', pinyin: 'Zhōngwén', meaning: 'Chinese' })],
      strokeCount: 8,
      characterStrokes: [4, 4],
    }
    const wrapper = await mountPlayer(TracingPlayer, word)
    const count = () => wrapper.get('[data-testid="stroke-count"]').text()
    const pad = wrapper.getComponent({ name: 'TracingPad' })
    expect(pad.props('characters')).toBe('中文')
    expect(wrapper.findAll('.hanzi-tile').map((tile) => tile.text())).toEqual(['中', '文'])
    // A stroke belongs to the square it starts in: 中 is the first 300px square, 文 the second.
    const inFirst = [
      { x: 40, y: 40 },
      { x: 90, y: 90 },
    ]
    const inSecond = [
      { x: 340, y: 40 },
      { x: 390, y: 90 },
    ]
    expect(count()).toBe('Character 1 of 2 · 0 of 4 strokes')

    pad.vm.$emit('update:strokes', [inFirst, inFirst, inFirst])
    await wrapper.vm.$nextTick()
    expect(count()).toBe('Character 1 of 2 · 3 of 4 strokes')

    pad.vm.$emit('update:strokes', [inFirst, inFirst, inFirst, inFirst, inSecond])
    await wrapper.vm.$nextTick()
    expect(count()).toBe('Character 2 of 2 · 1 of 4 strokes')
    expect(wrapper.get('[data-testid="tracing-done"]').attributes('disabled')).toBeDefined()

    // Eight strokes entirely in the first square leave the second character untouched.
    pad.vm.$emit(
      'update:strokes',
      Array.from({ length: 8 }, () => inFirst),
    )
    await wrapper.vm.$nextTick()
    expect(count()).toBe('Character 2 of 2 · 0 of 4 strokes')
    expect(wrapper.get('[data-testid="tracing-done"]').attributes('disabled')).toBeDefined()
    pad.vm.$emit('update:strokes', [...Array(4).fill(inFirst), ...Array(4).fill(inSecond)])
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="tracing-done"]').attributes('disabled')).toBeUndefined()

    // Without each character's strokes, the line counts the whole word.
    wrapper.unmount()
    const whole = await mountPlayer(TracingPlayer, { ...word, characterStrokes: null })
    expect(whole.get('[data-testid="stroke-count"]').text()).toBe('0 of 8 strokes')
  })

  it.each(['confirmed', 'lost', 'refused'])(
    'refreshes answer insights after leaving during a hint request (%s)',
    async (reply) => {
      hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
      const pending = deferred<ReturnType<typeof hintStep>>()
      api.hint.mockReturnValue(pending.promise)
      const wrapper = await mountPlayer(TracingPlayer, tracingSet)
      await wrapper.get('[data-testid="hint-show"]').trigger('click')
      wrapper.unmount()
      const reload = vi.fn()
      withSetup(() => onDataChange(['answers'], reload))
      if (reply === 'confirmed') pending.resolve(hintStep())
      else pending.reject(reply === 'lost' ? { request: {} } : { response: { status: 403 } })
      await flushPromises()
      expect(reload).toHaveBeenCalledTimes(reply === 'refused' ? 0 : 1)
    },
  )

  it('hides the model on INDEPENDENT sets until a hint is opened, and recovers from complete failure', async () => {
    hintApi.settings.mockResolvedValue(hintSettings({ mode: 'ON_REQUEST' }))
    api.hint.mockResolvedValue(
      hintStep({ kind: 'STROKE_ORDER', words: ['学'], pinyin: ['xué'], count: 2, ruledOut: [] }),
    )

    const independentSet: PracticeSet = { ...tracingSet, stage: 'INDEPENDENT' }
    const wrapper = await mountPlayer(TracingPlayer, independentSet)
    const pad = wrapper.getComponent({ name: 'TracingPad' })

    expect(pad.props('showModel')).toBe(false)
    await wrapper.get('[data-testid="hint-show"]').trigger('click')
    await flushPromises()
    expect(api.hint).toHaveBeenCalledWith('TRACING', independentSet.id, independentSet.items[0]!.key, independentSet)
    expect(pad.props('showModel')).toBe(true)

    const stroke = [
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ]
    pad.vm.$emit('update:strokes', [stroke, stroke])
    await wrapper.vm.$nextTick()

    api.complete.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce(practiceResult({ type: 'TRACING' }))
    await wrapper.get('[data-testid="tracing-done"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'We couldn’t confirm your practice was saved. Try the same action again.',
    )
    setLocale('zh-CN')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[role="alert"]').text()).toBe('暂时无法确认练习是否已保存。请重试刚才的操作。')
    expect(wrapper.emitted('finished')).toBeUndefined()
    expect(pad.props('disabled')).toBe(true)
    expect(buttonNamed(wrapper, '撤销').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="tracing-done"]').trigger('click')
    await flushPromises()
    expect(api.complete.mock.calls[1]).toEqual(api.complete.mock.calls[0])
    expect(wrapper.emitted('finished')).toHaveLength(1)
  })
})
