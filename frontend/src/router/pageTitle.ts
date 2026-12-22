import type { RouteLocationNormalizedLoaded } from 'vue-router'

import { appLocale, i18n } from '@/plugins/i18n'
import { pageTitleMessages } from '@/plugins/pageTitleMessages'

const BRAND = 'MandarinSpark'
type TitleRoute = Pick<RouteLocationNormalizedLoaded, 'name'> &
  Partial<Pick<RouteLocationNormalizedLoaded, 'query' | 'params'>>

/** The title of a route in the current i18n language (`pageTitleMessages`), or '' for a route without one. */
export function routeTitle(route: TitleRoute): string {
  if (route.name === 'auth' && route.query?.tab === 'register') return i18n.global.t('shell.createAccount')
  const titles: Readonly<Record<string, string>> = pageTitleMessages[appLocale.value]
  if (route.name === 'student-practice' && route.params?.type === 'revision') {
    return pageTitleMessages[appLocale.value]['student-practice-review']
  }
  return typeof route.name === 'string' && Object.hasOwn(titles, route.name) ? titles[route.name]! : ''
}

/**
 * Sets the browser tab title of a route in the current i18n language (FRLANG02): the localised route title, or the
 * brand name alone for a route without one.
 */
export function applyDocumentTitle(route: TitleRoute): void {
  const title = routeTitle(route)
  document.title = !title || title === BRAND ? BRAND : `${title} | ${BRAND}`
}
