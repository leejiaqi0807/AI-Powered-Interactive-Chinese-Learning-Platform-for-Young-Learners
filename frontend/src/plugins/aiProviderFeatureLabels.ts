import type { AiProviderFeature } from '@/types/ai'

import { opsLabelMessages } from './opsLabelMessages'

type Labels = Record<AiProviderFeature, string>
type OwnLabels = Pick<Labels, 'QUIZ_DRAFT' | 'HANDWRITING_CHECK' | 'PRONUNCIATION_CHECK' | 'LIVE_VIDEO'>

// Providers split the practice checks, add live video and give lesson drafts a longer label.
function withShared(locale: keyof typeof opsLabelMessages, own: OwnLabels): Labels {
  const { CHAT_TUTOR, XIAOMEI_CONVERSATION, QUIZ_GENERATOR, STORY_GENERATOR, LEARNING_PLAN } =
    opsLabelMessages[locale].aiFeatures
  return { CHAT_TUTOR, XIAOMEI_CONVERSATION, QUIZ_GENERATOR, STORY_GENERATOR, LEARNING_PLAN, ...own }
}

/** The features of Admin › AI › Providers, also named by the audit entries about their settings. */
export const aiProviderFeatureLabels = {
  en: withShared('en', {
    QUIZ_DRAFT: 'Lesson quiz drafts',
    HANDWRITING_CHECK: 'Handwriting check',
    PRONUNCIATION_CHECK: 'Pronunciation check',
    LIVE_VIDEO: 'Live call with Xiaomei',
  }),
  ms: withShared('ms', {
    QUIZ_DRAFT: 'Draf kuiz pelajaran',
    HANDWRITING_CHECK: 'Semakan tulisan tangan',
    PRONUNCIATION_CHECK: 'Semakan sebutan',
    LIVE_VIDEO: 'Panggilan langsung dengan Xiaomei',
  }),
  'zh-CN': withShared('zh-CN', {
    QUIZ_DRAFT: '课时测验草稿',
    HANDWRITING_CHECK: '书写评测',
    PRONUNCIATION_CHECK: '发音评测',
    LIVE_VIDEO: '和小美实时通话',
  }),
}
