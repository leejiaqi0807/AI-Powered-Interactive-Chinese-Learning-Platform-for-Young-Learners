import { describe, expect, it } from 'vitest'

import { APP_LANGUAGES } from '@/types/api'

import { aiDisclosureMessages } from './aiDisclosureMessages'
import { legalMessages } from './legalMessages'
import { responsibleAiMessages } from './responsibleAiMessages'
import { safetyMessages } from './safetyMessages'

/** What only the OpenAI Responses client does. */
const OPENAI_ONLY = /OpenAI|store=false/

// Key parity and non-empty translations are checked for every bundle in messageBundles.test.ts.
describe('responsible AI guidance translations', () => {
  it('says the safety checks are on by default in every locale (PlatformSettingsService seeds both switches on)', () => {
    expect(responsibleAiMessages.en.safetyCopy).toContain('on unless an admin turns them off')
    expect(responsibleAiMessages.en.safetyCopy).not.toMatch(/when an admin turns it on/i)
    expect(responsibleAiMessages.ms.safetyCopy).toContain('dihidupkan melainkan pentadbir mematikannya')
    expect(responsibleAiMessages['zh-CN'].safetyCopy).toContain('默认开启')
  })

  it('says the earlier messages of a chat are sent too, in every locale, as the Help and Privacy pages do', () => {
    const contextByLocale = {
      en: {
        ai: 'relevant context such as earlier messages in the same chat',
        privacy: 'plus earlier messages in the same chat',
      },
      ms: {
        ai: 'mesej terdahulu dalam sembang yang sama',
        privacy: 'mesej terdahulu dalam sembang yang sama',
      },
      'zh-CN': {
        ai: '同一对话中较早的消息',
        privacy: '同一对话中较早的消息',
      },
    } as const

    for (const locale of APP_LANGUAGES) {
      expect(responsibleAiMessages[locale].dataWhat, locale).toContain(contextByLocale[locale].ai)
      expect(responsibleAiMessages[locale].dataWhatText, locale).toContain(contextByLocale[locale].ai)
      const { aiSent, aiSentText, aiUnknown } = legalMessages[locale].privacy
      for (const copy of [aiSent, aiSentText, aiUnknown]) {
        expect(copy, locale).toContain(contextByLocale[locale].privacy)
      }
    }
  })

  it('names no teacher in any language across responsible AI, legal, and safety guidance', () => {
    for (const locale of APP_LANGUAGES) {
      for (const copy of [
        ...Object.values(responsibleAiMessages[locale]),
        ...Object.values(safetyMessages[locale]),
        ...Object.values(legalMessages[locale].terms),
        ...Object.values(legalMessages[locale].privacy),
      ]) {
        expect(copy, locale).not.toMatch(/\bteachers?\b|\bguru\b|老师/i)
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
