import type { DeepReadonly } from 'vue'

import { AI_PROVIDER_BRANDS } from '@/types/ai'
import type { PublicPlatformSettingsResponse } from '@/types/api'
import { formatList } from '@/utils/format'

/** Shared AI-provider and data-handling disclosures reused by Privacy Notice and Responsible AI guidance. */
export const aiDisclosureMessages = {
  en: {
    openAi:
      'Responses API requests use store=false to disable storage for later response retrieval. This does not guarantee zero retention: provider safety logs may still retain content. OpenAI does not use API data for training by default; an account can opt in.',
    other: 'How long {provider} keeps requests, and whether it uses them for training, is set by its own terms.',
    off: 'The AI text and photo service is currently unavailable.',
    learningPlan:
      'When your learning plan is built or changed, our server also sends your goal, including your own words, with your goal date, daily time, the skills you want to improve, level result and the classes you joined.',
    textConversation:
      'For text replies and chat summaries, our server also sends any plan goal and notes Xiaomei remembers. You can see and forget them in Talk with Xiaomei at any time.',
    speech:
      'When you speak a reply to Xiaomei, your browser turns your speech into text. Some browsers, such as Chrome, send the recording to their own speech service for this. MandarinSpark receives only the text.',
    pronunciation:
      'When you submit a pronunciation check, our server sends the recording and the target text to Tencent Cloud for assessment. MandarinSpark saves the result.',
    liveVideo:
      'When you start a live call with Xiaomei, your browser connects directly to Tavus, and Tavus receives the call audio and any recent messages from the current conversation. Your camera starts off.',
    otherCompatible:
      'How long an OpenAI-compatible AI service keeps requests, and whether it uses them for training, is set by its own terms.',
    // Where a provider's requests go; with several providers the pages say "depending on the feature, … or …".
    targetOpenAi: 'the OpenAI Responses API',
    targetAnthropic: 'the Claude API of Anthropic',
    targetOther: 'the Chat Completions API of {provider}',
    targetCompatible: 'the Chat Completions API of an OpenAI-compatible AI service',
    piiFilter:
      'A filter removes recognizable email addresses, phone numbers and IC-like numbers from text, but may miss personal details.',
  },
  ms: {
    openAi:
      'Permintaan Responses API menggunakan store=false untuk mematikan penyimpanan bagi mendapatkan semula respons. Ini tidak menjamin tiada penyimpanan: log keselamatan penyedia masih boleh menyimpan kandungan. Secara lalai, OpenAI tidak menggunakan data API untuk latihan; pemilik akaun boleh memilih untuk berkongsi data.',
    other:
      'Tempoh {provider} menyimpan permintaan, dan sama ada ia menggunakannya untuk latihan, ditentukan oleh termanya sendiri.',
    off: 'Perkhidmatan AI untuk teks dan foto tidak tersedia buat masa ini.',
    learningPlan:
      'Apabila pelan pembelajaran anda dibina atau diubah, pelayan kami turut menghantar matlamat anda, termasuk kata-kata anda sendiri, bersama tarikh matlamat, masa harian, kemahiran yang anda mahu tingkatkan, keputusan tahap dan kelas yang anda sertai.',
    textConversation:
      'Untuk balasan teks dan ringkasan perbualan, pelayan kami turut menghantar matlamat pelan dan nota yang masih diingati oleh Xiaomei. Anda boleh melihat dan memadamkannya dalam Berbual dengan Xiaomei pada bila-bila masa.',
    speech:
      'Apabila anda menyebut balasan kepada Xiaomei, pelayar anda menukar pertuturan kepada teks. Sesetengah pelayar, seperti Chrome, menghantar rakaman kepada perkhidmatan pertuturannya sendiri untuk tujuan ini. MandarinSpark hanya menerima teks itu.',
    pronunciation:
      'Apabila anda menghantar semakan sebutan, pelayan kami menghantar rakaman dan teks sasaran kepada Tencent Cloud untuk dinilai. MandarinSpark menyimpan hasil penilaian.',
    liveVideo:
      'Apabila anda memulakan panggilan langsung dengan Xiaomei, pelayar anda bersambung terus ke Tavus, dan Tavus menerima audio panggilan serta mesej terkini daripada perbualan semasa. Kamera anda dimatikan apabila panggilan bermula.',
    otherCompatible:
      'Tempoh perkhidmatan AI yang serasi dengan OpenAI menyimpan permintaan, dan sama ada ia menggunakannya untuk latihan, ditentukan oleh termanya sendiri.',
    targetOpenAi: 'OpenAI Responses API',
    targetAnthropic: 'API Claude oleh Anthropic',
    targetOther: 'API Chat Completions {provider}',
    targetCompatible: 'API Chat Completions perkhidmatan AI yang serasi dengan OpenAI',
    piiFilter:
      'Penapis membuang alamat e-mel, nombor telefon dan nombor seperti IC yang dapat dikenal pasti dalam teks, tetapi mungkin terlepas maklumat peribadi.',
  },
  'zh-CN': {
    openAi:
      'Responses API 请求带有 store=false，以关闭供后续获取的响应存储。这不保证零保留：提供方的安全日志仍可能保留内容。OpenAI 默认不将 API 数据用于训练；账号持有人可以选择加入数据共享。',
    other: '{provider} 保存请求的时长以及是否将其用于训练，由其自身条款决定。',
    off: 'AI 文字和照片服务暂不可用。',
    learningPlan:
      '生成或修改学习计划时，服务器还会发送你的目标（包括你自己写的内容）、目标日期、每日时间、想加强的技能、水平结果和已加入的课堂。',
    textConversation:
      '生成文字回复和聊天总结时，服务器还会发送小美仍记得的计划目标和聊天笔记。你可以随时在“和小美聊天”中查看这些内容，并让她忘记。',
    speech:
      '你用语音回复小美时，由浏览器把语音转成文字。有些浏览器（如 Chrome）会把录音发送到自己的语音服务来完成转换。MandarinSpark 只会收到文字。',
    pronunciation: '提交发音评测时，我们的服务器会将录音和目标文字发送给腾讯云进行评测。MandarinSpark 会保存评测结果。',
    liveVideo:
      '开始和小美实时通话时，你的浏览器会直接连接 Tavus，Tavus 会收到通话语音和当前聊天的近期消息。通话开始时，你的摄像头默认关闭。',
    otherCompatible: '兼容 OpenAI 的 AI 服务保存请求的时长以及是否将其用于训练，由其自身条款决定。',
    targetOpenAi: 'OpenAI Responses API',
    targetAnthropic: 'Anthropic 的 Claude API',
    targetOther: '{provider} 的 Chat Completions API',
    targetCompatible: '兼容 OpenAI 的 AI 服务的 Chat Completions API',
    piiFilter: '过滤器会移除文字中能够识别的邮箱地址、电话号码和类似身份证号码的数字，但可能遗漏个人信息。',
  },
} as const

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Where a provider's requests go ("the OpenAI Responses API"), with the `aiDisclosure` messages. */
function aiProviderTarget(provider: string, t: Translate): string {
  if (provider === 'openai') return t('aiDisclosure.targetOpenAi')
  if (provider === 'anthropic') return t('aiDisclosure.targetAnthropic')
  if (provider === 'openai-compatible') return t('aiDisclosure.targetCompatible')
  return t('aiDisclosure.targetOther', { provider: AI_PROVIDER_BRANDS.get(provider) ?? provider })
}

/** What a provider does with the requests (OpenAI's store=false, or its own terms). */
function aiProviderPolicy(provider: string, t: Translate): string {
  if (provider === 'openai') return t('aiDisclosure.openAi')
  if (provider === 'openai-compatible') return t('aiDisclosure.otherCompatible')
  return t('aiDisclosure.other', { provider: AI_PROVIDER_BRANDS.get(provider) ?? provider })
}

/** These pages use different sentences but must agree on destinations, photo support and provider policies. */
export function aiDisclosureParagraphs(
  page: 'privacy' | 'guidance',
  settings: DeepReadonly<PublicPlatformSettingsResponse> | null,
  t: Translate,
  locale: string,
  liveVideo = Boolean(settings?.liveVideoDeploymentId),
): string[] {
  const providers = settings?.aiProviders
  const lines: string[] = []
  if (!providers) {
    // Until settings arrive we cannot name a provider or promise any provider-specific handling.
    if (page === 'privacy') lines.push(t('legal.privacy.aiUnknown'))
    else lines.push(t('responsibleAi.dataWhat'), t('responsibleAi.dataUnknown'), t('responsibleAi.dataMinimise'))
  } else if (!providers.length) {
    lines.push(t('aiDisclosure.off'))
  } else {
    const photo = settings.handwritingProvider
    const byFeature = providers.length > 1
    const target = formatList(
      providers.map((provider) => aiProviderTarget(provider, t)),
      locale,
      'disjunction',
    )
    const separatePhoto = photo && (byFeature || photo !== providers[0]) ? aiProviderTarget(photo, t) : null

    if (page === 'privacy') {
      const key = byFeature
        ? 'legal.privacy.aiSentByFeature'
        : photo && !separatePhoto
          ? 'legal.privacy.aiSent'
          : 'legal.privacy.aiSentText'
      lines.push(t(key, { target }))
      if (separatePhoto) lines.push(t('legal.privacy.aiSentPhoto', { target: separatePhoto }))
    } else {
      lines.push(
        t(photo ? 'responsibleAi.dataWhat' : 'responsibleAi.dataWhatText'),
        t(byFeature ? 'responsibleAi.dataTargetByFeature' : 'responsibleAi.dataTarget', { target }),
      )
      if (separatePhoto) lines.push(t('responsibleAi.dataPhotoTarget', { target: separatePhoto }))
      lines.push(t('responsibleAi.dataMinimise'))
    }
    for (const provider of providers) lines.push(aiProviderPolicy(provider, t))
  }
  return lines.concat(aiFeatureDisclosures(settings, t, liveVideo))
}

/** Also used by Help. Older servers report only the combined list of text and photo providers. */
export function aiFeatureDisclosures(
  settings: DeepReadonly<PublicPlatformSettingsResponse> | null,
  t: Translate,
  liveVideo: boolean,
): string[] {
  const lines: string[] = []
  const providersMayBeAvailable = settings?.aiProviders?.length !== 0
  if (settings?.learningPlanAvailable ?? providersMayBeAvailable) {
    lines.push(t('aiDisclosure.learningPlan'))
  }
  if (settings?.textConversationAvailable ?? providersMayBeAvailable) {
    lines.push(t('aiDisclosure.textConversation'))
    // With a live call set up, the microphone starts the call instead.
    if (!liveVideo) lines.push(t('aiDisclosure.speech'))
  }
  if (settings?.pronunciationAvailable !== false) lines.push(t('aiDisclosure.pronunciation'))
  if (liveVideo) lines.push(t('aiDisclosure.liveVideo'))
  return lines
}
