<template>
  <div class="system-page">
    <main id="main-content" class="system-card" tabindex="-1" aria-labelledby="system-title">
      <div class="system-top">
        <AppBrand :to="homeRoute" />
        <!-- FRLANG01: the language can be changed on every page, these included. -->
        <LanguageSwitcher />
      </div>

      <h1 id="system-title" class="system-title">{{ t(texts.title) }}</h1>
      <p class="system-copy" data-testid="system-copy">{{ t(texts.copy) }}</p>

      <div ref="actionsRef" class="btn-group">
        <template v-if="notFound">
          <RouterLink class="btn btn-primary btn-lg" :to="homeRoute" data-testid="system-home">
            {{ homeLabel }}
          </RouterLink>
          <RouterLink class="btn btn-secondary btn-lg" :to="classesRoute">
            {{ t('common.exploreClasses') }}
          </RouterLink>
        </template>
        <template v-else-if="kind === 'maintenance'">
          <button
            class="btn btn-primary btn-lg"
            type="button"
            :disabled="busy"
            :aria-busy="busy"
            data-testid="system-retry"
            @click="tryAgain"
          >
            {{ busy ? t('system.checking') : t('common.retry') }}
          </button>
          <!-- Always in the page, so the answer to "Try again" is announced when its text arrives. -->
          <p class="system-note" role="status" data-testid="system-still-down">
            <template v-if="stillDown">
              <IconGlyph name="info" :size="16" />
              <span>{{ t('common.stillUnavailable') }}</span>
            </template>
          </p>
        </template>
        <!-- A lesson of a class the learner has not joined (P3.02): back to the class, or join it here and go on to the
             lesson. -->
        <template v-else-if="classRoute">
          <RouterLink class="btn btn-secondary btn-lg" :to="classRoute" data-testid="system-class">
            {{ t('system.backToClass') }}
          </RouterLink>
          <a
            v-if="joinedLessonHref"
            class="btn btn-primary btn-lg"
            :href="joinedLessonHref"
            data-testid="system-open-lesson"
          >
            {{ t('common.openLesson') }}
          </a>
          <button
            v-else
            class="btn btn-primary btn-lg"
            type="button"
            :disabled="busy"
            :aria-busy="busy"
            data-testid="system-join"
            @click="joinClass"
          >
            {{ joinLabel }}
          </button>
        </template>
        <!-- A page of the other role (a link opened where another account is signed in). -->
        <template v-else-if="auth.isAuthenticated">
          <RouterLink class="btn btn-primary btn-lg" :to="homeRoute" data-testid="system-home">
            {{ t('system.myHome') }}
          </RouterLink>
          <button
            class="btn btn-secondary btn-lg"
            type="button"
            :disabled="busy"
            :aria-busy="busy"
            data-testid="system-switch-account"
            @click="useAnotherAccount"
          >
            {{ busy ? t('system.signingOut') : t('system.useAnotherAccount') }}
          </button>
        </template>
        <template v-else>
          <RouterLink class="btn btn-primary btn-lg" :to="signInRoute" data-testid="system-sign-in">
            {{ t('common.signIn') }}
          </RouterLink>
          <RouterLink class="btn btn-secondary btn-lg" :to="homeRoute" data-testid="system-home">
            {{ t('system.returnHome') }}
          </RouterLink>
        </template>
      </div>

      <p v-if="actionError" class="system-note is-error" role="alert" data-testid="system-join-error">
        <IconGlyph name="alert" :size="16" />
        <span>{{ actionError }}</span>
      </p>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import { getAuthSessionVersion } from '@/api/http'
import { systemApi } from '@/api/services'
import IconGlyph from '@/components/common/IconGlyph.vue'
import LanguageSwitcher from '@/components/common/LanguageSwitcher.vue'
import AppBrand from '@/components/layout/AppBrand.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { notifyDataChanged } from '@/composables/useProgressRefresh'
import { finishSessionEndNavigation } from '@/composables/usePageNavigation'
import { useRequestFailure } from '@/composables/useResource'
import { systemMessages } from '@/plugins/systemMessages'
import { useAuthStore } from '@/stores/auth'
import { needsAccount, normalizeAppRoute, signedInDestination } from '@/utils/appRoute'
import { apiErrorStatus, isWriteOutcomeUnknown } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { firstQueryText } from '@/utils/routeQuery'
import { defaultRouteForRole } from '@/utils/role'

type SystemPageKind = 'not-found' | 'unauthorized' | 'maintenance'

/**
 * These pages handle missing routes, access refusals and service or session-check failures outside the app layouts.
 * Signed-in users return to their role's home, and visitors return to the public site.
 */
const props = defineProps<{ kind: SystemPageKind }>()

/** The title and copy of each page; a refused lesson of a class not joined has its own. */
const TEXTS: Record<SystemPageKind | 'lesson-locked', { readonly title: string; readonly copy: string }> = {
  'not-found': { title: 'system.notFoundTitle', copy: 'system.notFoundCopy' },
  unauthorized: { title: 'system.noAccessTitle', copy: 'system.noAccessCopy' },
  maintenance: { title: 'system.maintenanceTitle', copy: 'system.maintenanceCopy' },
  'lesson-locked': { title: 'system.lessonLockedTitle', copy: 'system.lessonLockedCopy' },
}

/** A lesson of a learner's class (`/student/classes/7/lessons/12`): the refused page names the class to go back to. */
const CLASS_LESSON_PATH = /^\/student\/classes\/(\d+)\/lessons\//i

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const { t } = useLocalMessages({ system: systemMessages })

/** The role's home when signed in, else the landing page. */
const homeRoute = computed(() => defaultRouteForRole(auth.activeRole))
const homeLabel = computed(() => (auth.isAuthenticated ? t('system.myHome') : t('system.returnHome')))
/** A learner explores their own Find classes; everyone else the public catalogue. */
const classesRoute = computed<RouteLocationRaw>(() =>
  auth.roles.includes('STUDENT') ? { name: 'student-classes-find' } : { name: 'classes' },
)

/** The requested page retained during an access refusal, session check failure or outage. */
const refusedPath = computed(() => normalizeAppRoute(firstQueryText(route.query.redirect)))
/** The class of a refused lesson, for a signed-in learner: lessons open once the class is joined (joining is free). */
const lockedClassId = computed(() => {
  if (props.kind !== 'unauthorized' || !auth.roles.includes('STUDENT') || !refusedPath.value) return null
  return CLASS_LESSON_PATH.exec(refusedPath.value)?.[1] ?? null
})
const classRoute = computed<RouteLocationRaw | null>(() =>
  lockedClassId.value ? { name: 'student-class', params: { classId: lockedClassId.value } } : null,
)
const { failure: actionFailure, error: actionError, errorStatus } = useRequestFailure()
const notFound = computed(() => props.kind === 'not-found' || (classRoute.value !== null && errorStatus.value === 404))
const joinedLessonHref = ref<string | null>(null)
const texts = computed(() => {
  if (notFound.value) return TEXTS['not-found']
  if (joinedLessonHref.value) return { title: 'system.joinedTitle', copy: 'system.openLessonAgain' }
  if (props.kind === 'maintenance' && refusedPath.value && route.query.reason !== 'unavailable') {
    return { title: 'system.sessionCheckTitle', copy: 'system.sessionCheckCopy' }
  }
  if (classRoute.value) return TEXTS['lesson-locked']
  if (props.kind === 'unauthorized' && !auth.isAuthenticated) {
    return { title: 'system.noAccessTitle', copy: 'system.noAccessSignedOutCopy' }
  }
  return TEXTS[props.kind]
})

/**
 * Sign in, keeping the page the guard refused so another account can open it; the sign-in page checks the target
 * before going there.
 */
const signInRoute = computed<RouteLocationRaw>(() =>
  refusedPath.value ? { path: '/auth', query: { redirect: refusedPath.value } } : '/auth',
)

const busy = ref(false)
const actionsRef = ref<HTMLElement | null>(null)
const checkingMembership = ref(false)
const joinLabel = computed(() => {
  if (checkingMembership.value) return t(busy.value ? 'system.checking' : 'common.retry')
  return t(busy.value ? 'system.joining' : 'system.joinClass')
})
const stillDown = ref(false)
let visit = 0

function restoreActionFocus(started: number): Promise<void> {
  return restoreFocusIfDropped(
    () =>
      actionsRef.value?.querySelector<HTMLElement>('button:not(:disabled)') ??
      actionsRef.value?.querySelector<HTMLElement>('a.btn-primary[href]') ??
      actionsRef.value?.querySelector<HTMLElement>('a[href]'),
    () => started === visit,
  )
}

// Vue Router reuses this component between status pages and between different refused lessons.
watch([() => props.kind, refusedPath, lockedClassId], () => {
  joinedLessonHref.value = null
  checkingMembership.value = false
  visit++
  busy.value = false
  actionFailure.value = null
  stillDown.value = false
})
watch(
  () => auth.currentUser?.id,
  () => {
    joinedLessonHref.value = null
    checkingMembership.value = false
    actionFailure.value = null
  },
)
onBeforeUnmount(() => {
  visit++
})

/** Signs the current account out (on the server too) and opens the sign-in page for the other one. */
async function useAnotherAccount(): Promise<void> {
  if (busy.value) return
  const started = visit
  const target = signInRoute.value
  busy.value = true
  actionFailure.value = null
  try {
    const signedOut = await auth.logout()
    if (signedOut) await finishSessionEndNavigation(router, target, started === visit)
  } catch (reason) {
    if (started === visit) actionFailure.value = { reason, fallback: () => t('common.errorTitle') }
  } finally {
    if (started === visit) busy.value = false
  }
  await restoreActionFocus(started)
}

/** After a missing reply, Retry checks membership without issuing another enrolment request. */
async function ensureJoined(classId: number, session: number, stillHere: () => boolean): Promise<boolean> {
  if (!checkingMembership.value) {
    try {
      await studentClassesApi.join(classId)
    } catch (reason) {
      if (!isWriteOutcomeUnknown(reason)) throw reason
      if (stillHere()) checkingMembership.value = true
    }
    notifyDataChanged('study', session, { current: stillHere() })
  }

  if (!stillHere()) return false
  if (!checkingMembership.value) return true
  const membership = await studentClassesApi.classPage(classId)
  if (!stillHere()) return false
  checkingMembership.value = false
  if (!membership.joined) actionFailure.value = { reason: null, fallback: () => t('system.joinError') }
  return membership.joined
}

async function joinClass(): Promise<void> {
  const classId = lockedClassId.value
  const target = refusedPath.value
  if (!classId || !target || busy.value || joinedLessonHref.value) return
  const started = visit
  const version = getAuthSessionVersion()
  const stillHere = () => started === visit && lockedClassId.value === classId && version === getAuthSessionVersion()
  busy.value = true
  actionFailure.value = null
  try {
    if (!(await ensureJoined(Number(classId), version, stillHere)) || !stillHere()) return
    // A full-page link can retry a failed page download without another enrolment request.
    await router.replace(target).catch(() => undefined)
    if (stillHere()) joinedLessonHref.value = router.resolve(target).href
  } catch (reason) {
    if (!stillHere()) return
    if (apiErrorStatus(reason) === 404) {
      // Both Join and its readback can confirm that the class has left the catalogue.
      actionFailure.value = { reason }
    } else if (checkingMembership.value) {
      actionFailure.value = { reason: null, fallback: () => t('common.membershipUnconfirmed') }
    } else {
      actionFailure.value = { reason, fallback: () => t('system.joinError') }
    }
  } finally {
    if (started === visit) busy.value = false
    if (stillHere()) await restoreActionFocus(started)
  }
}

/**
 * Retry the service and session check. A protected link keeps its destination through recovery or sign-in.
 */
async function tryAgain(): Promise<void> {
  if (busy.value) return
  const started = visit
  const session = getAuthSessionVersion()
  busy.value = true
  stillDown.value = false
  try {
    const health = await systemApi.health()
    if (started !== visit || session !== getAuthSessionVersion()) return
    if (health?.status !== 'UP') {
      stillDown.value = true
    } else {
      // A page that was loaded during the outage could not restore its session then: it can now.
      if (!auth.isAuthenticated) {
        await auth.restoreSession()
        if (started !== visit) return
      }
      const destination =
        !auth.isAuthenticated && needsAccount(refusedPath.value)
          ? signInRoute.value
          : signedInDestination(refusedPath.value, auth.roles)
      const failure = await router.replace(destination)
      if (started === visit && failure) stillDown.value = true
    }
  } catch {
    // Health check, session restore, or lazy route chunk load failed; announce unavailability rather than rejecting.
    if (started === visit) stillDown.value = true
  } finally {
    if (started === visit) busy.value = false
  }
  await restoreActionFocus(started)
}
</script>

<style scoped>
/* 404, 403 and maintenance (outside the public layout): one small white card. */
.system-page {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: var(--space-12);
}

.system-card {
  display: grid;
  align-content: start;
  gap: var(--space-4);
  width: min(100%, 640px);
  padding: var(--space-12);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-2xl);
  background: var(--surface-card);
  box-shadow: var(--shadow-md);
}

.system-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}

.system-title {
  font-size: clamp(1.75rem, 6vw, var(--type-h1-public-size));
  line-height: 1.2;
  letter-spacing: var(--letter-spacing-display);
}

.system-card > .btn-group {
  margin-top: var(--space-2);
}

/* The sentence under the title, and the answer to an action: beside "Try again", so the card does not grow when it
   arrives, or an error under the buttons. */
.system-copy,
.system-note {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--type-body-size);
  line-height: var(--line-height-normal);
}

.system-note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}

.btn-group > .system-note {
  flex: 1 1 14rem;
}

.system-note > .icon-glyph {
  margin-top: var(--space-0-5);
}

.system-note.is-error {
  color: var(--color-danger-text);
}

@media (max-width: 48rem) {
  .system-page {
    padding: var(--page-gutter);
  }

  .system-card {
    padding: var(--card-padding);
  }
}
</style>
