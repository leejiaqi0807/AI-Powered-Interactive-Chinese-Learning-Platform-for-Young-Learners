import { describe, expect, it } from 'vitest'

import { APP_LANGUAGES } from '@/types/api'

import { aiDisclosureMessages } from './aiDisclosureMessages'
import { helpMessages } from './helpMessages'
import { legalMessages } from './legalMessages'
import { responsibleAiMessages } from './responsibleAiMessages'

/** What only the OpenAI Responses client does. */
const OPENAI_ONLY = /OpenAI|store=false/

// Key parity and non-empty translations are checked for every bundle in messageBundles.test.ts.
describe('responsible AI guidance translations', () => {
  it('says the safety checks are on by default in every locale (PlatformSettingsService seeds both switches on)', () => {
    expect(responsibleAiMessages.en.safetyCopy).toContain('on unless an admin turns them off')
    expect(responsibleAiMessages.ms.safetyCopy).toContain('dihidupkan melainkan pentadbir mematikannya')
    expect(responsibleAiMessages['zh-CN'].safetyCopy).toContain('默认开启')
  })

  it('says the earlier messages of a chat are sent too, in every locale, as the Help and Privacy pages do', () => {
    const earlierMessages = {
      en: 'earlier messages in the same chat',
      ms: 'mesej terdahulu dalam sembang yang sama',
      'zh-CN': '同一对话中较早的消息',
    } as const

    for (const locale of APP_LANGUAGES) {
      const ai = responsibleAiMessages[locale]
      const help = helpMessages[locale]
      const privacy = legalMessages[locale].privacy
      for (const copy of [
        ai.dataWhat,
        ai.dataWhatText,
        help.aiDataAnswer,
        help.aiDataText,
        privacy.aiSent,
        privacy.aiSentText,
        privacy.aiSentByFeature,
        privacy.aiUnknown,
      ]) {
        expect(copy, locale).toContain(earlierMessages[locale])
      }
    }
  })

  it('names each provider by where its requests go, without a model, so the pages can list several providers', () => {
    for (const locale of APP_LANGUAGES) {
      const disclosure = aiDisclosureMessages[locale]
      expect(disclosure.targetOther, locale).toContain('{provider}')
      for (const copy of [
        disclosure.targetOpenAi,
        disclosure.targetAnthropic,
        disclosure.targetOther,
        disclosure.targetCompatible,
      ]) {
        expect(copy, locale).not.toContain('{model}')
      }
      const ai = responsibleAiMessages[locale]
      const privacy = legalMessages[locale].privacy
      for (const copy of [
        ai.dataTarget,
        ai.dataTargetByFeature,
        ai.dataPhotoTarget,
        privacy.aiSent,
        privacy.aiSentText,
        privacy.aiSentByFeature,
        privacy.aiSentPhoto,
      ]) {
        expect(copy, locale).toContain('{target}')
      }
      for (const copy of Object.values(responsibleAiMessages[locale])) expect(copy).not.toMatch(/GPT|Luna/i)
    }
  })

  it('keeps the OpenAI-specific handling out of the wording for other providers, AI off and an unknown provider', () => {
    for (const locale of APP_LANGUAGES) {
      const ai = responsibleAiMessages[locale]
      const disclosure = aiDisclosureMessages[locale]
      const privacy = legalMessages[locale].privacy
      expect(disclosure.openAi, locale).toContain('store=false')
      for (const copy of [
        ai.dataWhat,
        ai.dataWhatText,
        disclosure.other,
        disclosure.off,
        ai.dataUnknown,
        ai.dataMinimise,
        disclosure.targetOther,
        disclosure.targetAnthropic,
        ai.dataTargetByFeature,
        ai.dataPhotoTarget,
        privacy.aiSent,
        privacy.aiSentText,
        privacy.aiSentByFeature,
        privacy.aiSentPhoto,
        privacy.aiUnknown,
      ]) {
        expect(copy, locale).not.toMatch(OPENAI_ONLY)
      }
    }
  })
})
