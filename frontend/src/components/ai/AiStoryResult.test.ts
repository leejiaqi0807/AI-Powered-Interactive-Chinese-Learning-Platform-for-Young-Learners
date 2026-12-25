import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import { stubSpeech } from '@/test/fakeSpeech'
import type { AiStoryGeneratorResponse } from '@/types/ai'
import { speakChinese } from '@/utils/speech'

import AiStoryResult from './AiStoryResult.vue'

function storyWithLines(lines: string[]): AiStoryGeneratorResponse {
  return {
    title: '下雨天',
    titleTranslation: 'A rainy day',
    status: 'SUCCESS',
    lines: lines.map((chinese) => ({ chinese, pinyin: null, translation: null })),
    vocabularyList: [
      { chineseWord: '下雨', pinyin: 'xià yǔ', englishMeaning: 'to rain', bahasaMelayuMeaning: 'hujan' },
    ],
    comprehensionQuestions: [],
  }
}

function mountStoryResult(lines: string[]) {
  return mount(AiStoryResult, {
    props: { story: storyWithLines(lines), topic: 'A rainy day' },
    global: { stubs: { IconGlyph: true } },
  })
}

function readingLines(wrapper: ReturnType<typeof mountStoryResult>) {
  return wrapper.findAll('.ai-story-lines li').map((line) => line.classes('is-reading'))
}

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

  it('passes over a line with nothing to read aloud instead of stalling on it', async () => {
    // The server drops lines of only spaces; should one still come, the browser has nothing to read in it.
    const wrapper = mountStoryResult(['\u00a0', '今天下雨。', '\u202f', '我们回家。'])

    await wrapper.get('.ai-story-read').trigger('click')
    expect(spoken()).toEqual(['今天下雨。'])
    expect(readingLines(wrapper)).toEqual([false, true, false, false])

    synthesis.utterance(0).onend?.()
    await flushPromises()
    expect(spoken()).toEqual(['今天下雨。', '我们回家。'])
    expect(readingLines(wrapper)).toEqual([false, false, false, true])

    synthesis.utterance(1).onend?.()
    await flushPromises()
    expect(readingLines(wrapper)).toEqual([false, false, false, false])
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
