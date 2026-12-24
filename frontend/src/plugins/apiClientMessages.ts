import { documentLanguage } from '@/utils/locale'

/**
 * Client-side fallback messages of the API layer, used when the server does not send a readable message: status and
 * transport errors (`utils/apiError.ts`, SDD Table 6.3), malformed envelopes (`api/request.ts`, `api/http.ts`) and AI
 * chat stream failures (`api/chatStream.ts`). Server messages always take precedence.
 */
export const apiClientMessages = {
  en: {
    fallback: 'We could not complete that request. Please try again.',
    unauthorized: 'Please sign in again to continue.',
    forbidden: 'You do not have permission to do that.',
    notFound: 'This item is not available any more. Please go back and choose another one.',
    rateLimited: 'You are doing that too often. Please wait a moment and try again.',
    rateLimitedFor: 'You are doing that too often. Try again in {minutes} min.',
    passwordPaused: 'Too many wrong passwords. Try again in {minutes} min.',
    server: 'The learning service is having trouble right now. Please try again shortly.',
    timeout: 'The learning service took too long to respond. Please try again.',
    network: 'We cannot reach the learning service right now. Check your connection and try again.',
    unexpectedFormat: 'The server returned an unexpected response format.',
    streamFallback: 'Unable to get an AI chat response.',
    streamIncomplete: 'The AI helper could not finish this answer. Please try again.',
    streamMissingBody: 'The AI helper could not start an answer. Please try again.',
    streamStopped: 'The AI answer stopped unexpectedly. Please try again.',
    streamTimeout: 'The AI helper took too long to answer. Please try again.',
  },
  ms: {
    fallback: 'Permintaan itu tidak dapat diselesaikan. Sila cuba lagi.',
    unauthorized: 'Sila log masuk semula untuk meneruskan.',
    forbidden: 'Anda tiada kebenaran untuk melakukan tindakan itu.',
    notFound: 'Item ini tidak lagi tersedia. Sila kembali dan pilih yang lain.',
    rateLimited: 'Anda melakukannya terlalu kerap. Sila tunggu sebentar dan cuba lagi.',
    rateLimitedFor: 'Anda melakukannya terlalu kerap. Cuba lagi dalam {minutes} minit.',
    passwordPaused: 'Terlalu banyak kata laluan yang salah. Cuba lagi dalam {minutes} minit.',
    server: 'Perkhidmatan pembelajaran sedang menghadapi masalah. Sila cuba sebentar lagi.',
    timeout: 'Perkhidmatan pembelajaran mengambil masa terlalu lama untuk bertindak balas. Sila cuba lagi.',
    network: 'Perkhidmatan pembelajaran tidak dapat dicapai. Semak sambungan anda dan cuba lagi.',
    unexpectedFormat: 'Pelayan memulangkan format respons yang tidak dijangka.',
    streamFallback: 'Respons sembang AI tidak dapat diperoleh.',
    streamIncomplete: 'Pembantu AI tidak dapat menyiapkan jawapan ini. Sila cuba lagi.',
    streamMissingBody: 'Pembantu AI tidak dapat mula menjawab. Sila cuba lagi.',
    streamStopped: 'Jawapan AI berhenti tanpa diduga. Sila cuba lagi.',
    streamTimeout: 'Pembantu AI mengambil masa terlalu lama untuk menjawab. Sila cuba lagi.',
  },
  'zh-CN': {
    fallback: '无法完成该请求，请重试。',
    unauthorized: '请重新登录后继续。',
    forbidden: '你无权执行此操作。',
    notFound: '该内容已不可用，请返回并选择其他内容。',
    rateLimited: '操作过于频繁，请稍等片刻再试。',
    rateLimitedFor: '操作过于频繁，请在 {minutes} 分钟后再试。',
    passwordPaused: '密码错误次数过多，请在 {minutes} 分钟后再试。',
    server: '学习服务目前出现问题，请稍后重试。',
    timeout: '学习服务响应超时，请重试。',
    network: '目前无法连接学习服务，请检查网络连接后重试。',
    unexpectedFormat: '服务器返回了无法识别的响应格式。',
    streamFallback: '无法获取 AI 对话回复。',
    streamIncomplete: 'AI 助手未能完成这次回答，请重试。',
    streamMissingBody: 'AI 助手未能开始回答，请重试。',
    streamStopped: 'AI 回答意外中断，请重试。',
    streamTimeout: 'AI 助手回答超时，请重试。',
  },
} as const

type ApiClientMessageKey = keyof (typeof apiClientMessages)['en']

/** Picks the bundle for the document language (`<html lang>`, which i18n.ts keeps in sync with the UI locale). */
export function apiClientMessage(key: ApiClientMessageKey): string {
  return apiClientMessages[documentLanguage()][key]
}
