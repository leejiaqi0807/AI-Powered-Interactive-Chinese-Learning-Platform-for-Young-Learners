import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'
import { stubSpeech } from '@/test/fakeSpeech'
import type { AiStoryGeneratorResponse } from '@/types/ai'
import { speakChinese } from '@/utils/speech'

import AiStoryResult from './AiStoryResult.vue'

/** A story as the server sends it: every sentence has its pinyin and translation. */
function storyWithLines(lines: string[]): AiStoryGeneratorResponse {
  return {
    title: '下雨天',
    titleTranslation: 'A rainy day',
    status: 'SUCCESS',
    message: null,
    lines: lines.map((chinese) => ({ chinese, pinyin: `pinyin of ${chinese}`, translation: `meaning of ${chinese}` })),
    vocabularyList: [
      { chineseWord: '下雨', pinyin: 'xià yǔ', englishMeaning: 'to rain', bahasaMelayuMeaning: 'hujan' },
    ],
    comprehensionQuestions: [
      { question: 'How is the weather?', options: ['Sunny', 'Rainy', 'Windy'], answer: 'Rainy' },
    ],
  }
}

function mountStoryResult(lines: string[]) {
  return mount(AiStoryResult, {
    props: { story: storyWithLines(lines) },
    global: { stubs: { IconGlyph: true } },
  })
}

function readingLines(wrapper: ReturnType<typeof mountStoryResult>) {
  return wrapper.findAll('.ai-story-lines li').map((line) => line.classes('is-reading'))
}

it.each([
  ['en', 'to rain'],
  ['ms', 'hujan'],
  ['zh-CN', 'to rain'],
] as const)('gives the key words of a story their meaning for %s', (language, meaning) => {
  i18n.global.locale.value = language
  expect(mountStoryResult(['今天下雨。']).get('.ai-key-word').text()).toContain(meaning)
})

describe('Reading a generated story aloud', () => {
  let synthesis: ReturnType<typeof stubSpeech>
  const spoken = () => synthesis.speak.mock.calls.map(([line]) => line.text)

  beforeEach(() => {
    synthesis = stubSpeech()
  })

  it('goes on with the story after a key word is heard, without skipping lines, and Stop reading stops', async () => {
    const wrapper = mountStoryResult(['今天下雨。', '我带了伞。', '我们回家。'])

    await wrapper.get('.ai-story-read').trigger('click')
    synthesis.utterance(0).onstart?.()
    await wrapper.get('.ai-key-word').trigger('click')
    synthesis.utterance(1).onstart?.()
    // The browser ends the line the key word cut off only after the word has started.
    synthesis.utterance(0).onend?.()
    await flushPromises()
    expect(spoken()).toEqual(['今天下雨。', '下雨'])
    expect(readingLines(wrapper)).toEqual([true, false, false])

    synthesis.utterance(1).onend?.()
    await flushPromises()
    expect(spoken()).toEqual(['今天下雨。', '下雨', '我带了伞。'])
    expect(readingLines(wrapper)).toEqual([false, true, false])

    await wrapper.get('.ai-story-read').trigger('click')
    synthesis.utterance(2).onerror?.()
    await flushPromises()
    expect(spoken()).toHaveLength(3)
    expect(readingLines(wrapper)).toEqual([false, false, false])
    expect(wrapper.get('.ai-story-read').text()).toBe('Read aloud')
  })

  it('releases the story when a different reader takes the speaker', async () => {
    const wrapper = mountStoryResult(['今天下雨。', '我们回家。'])
    await wrapper.get('.ai-story-read').trigger('click')
    speakChinese('你好')
    await flushPromises()

    expect(spoken()).toEqual(['今天下雨。', '你好'])
    expect(wrapper.get('.ai-story-read').text()).toBe('Read aloud')
  })

  it('advances even when a line ends before the browser returns from speak', async () => {
    synthesis.speak.mockImplementationOnce((line) => line.onend?.())
    const wrapper = mountStoryResult(['今天下雨。', '我们回家。'])
    await wrapper.get('.ai-story-read').trigger('click')

    expect(spoken()).toEqual(['今天下雨。', '我们回家。'])
    expect(wrapper.get('.is-reading').text()).toContain('我们回家。')
  })
})
