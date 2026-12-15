import { useI18n } from 'vue-i18n'

import { APP_LANGUAGES, type AppLanguage } from '@/types/api'

type MessageBundle = Record<AppLanguage, Record<string, unknown>>

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function extend(base: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
  const result = { ...base }
  for (const [key, value] of Object.entries(extra)) {
    const existing = base[key]
    result[key] = isPlainRecord(existing) && isPlainRecord(value) ? extend(existing, value) : value
  }
  return result
}

/** Build a feature's translations once when its module loads. Never mutate shared sections. */
export function extendMessages(base: MessageBundle, extra: MessageBundle): MessageBundle {
  return {
    en: extend(base.en, extra.en),
    ms: extend(base.ms, extra.ms),
    'zh-CN': extend(base['zh-CN'], extra['zh-CN']),
  }
}

export function useLocalMessages(bundles: Record<string, MessageBundle>, scope: 'local' | 'isolated' = 'local') {
  const messages: Record<AppLanguage, Record<string, object>> = { en: {}, ms: {}, 'zh-CN': {} }
  for (const [namespace, bundle] of Object.entries(bundles)) {
    for (const locale of APP_LANGUAGES) messages[locale][namespace] = bundle[locale]
  }
  const composer = useI18n({ messages, useScope: scope })
  // A global key (nav.*, chrome.*) is expected to miss here and resolve at the root, which still warns about a key
  // that is missing everywhere. (A local scope copies these flags from the root, so they are set after creation.)
  if (scope === 'local') {
    composer.missingWarn = false
    composer.fallbackWarn = false
  }
  return composer
}
