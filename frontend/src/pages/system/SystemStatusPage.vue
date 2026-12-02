<template>
  <div class="system-page" :data-state="kind">
    <main id="main-content" class="system-card" tabindex="-1" aria-labelledby="system-title">
      <div class="system-top">
        <AppBrand :to="homeRoute" />
        <!-- FRLANG01: the language can be changed on every page, these included. -->
        <LanguageSwitcher />
      </div>

      <span class="system-state-mark" :class="'is-' + kind" aria-hidden="true">
        <IconGlyph :name="kind === 'maintenance' ? 'retry' : kind === 'unauthorized' ? 'lock' : 'mapPin'" :size="27" />
      </span>
      <h1 id="system-title" class="system-title">{{ t(texts.title) }}</h1>
      <p class="system-copy" data-testid="system-copy">{{ t(texts.copy) }}</p>

      <div ref="actionsRef" class="btn-group">
        <template v-if="kind === 'not-found'">
          <RouterLink class="btn btn-primary btn-lg" :to="homeRoute" data-testid="system-home">
            <IconGlyph name="home" :size="17" />{{ homeLabel }}
          </RouterLink>
          <RouterLink class="btn btn-secondary btn-lg" :to="classesRoute">
            <IconGlyph name="learn" :size="17" />{{ t('common.exploreClasses') }}
          </RouterLink>
        </template>
        <button
          v-else-if="kind === 'maintenance'"
          class="btn btn-primary btn-lg"
          type="button"
          :disabled="busy"
          :aria-busy="busy"
          data-testid="system-retry"
          @click="tryAgain"
        >
          <IconGlyph v-if="!busy" name="retry" :size="17" />
          {{ busy ? t('system.checking') : t('common.retry') }}
        </button>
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
            {{ busy ? t('system.joining') : t('system.joinClass') }}
          </button>
        </template>
        <!-- A page of the other role (a link opened where another account is signed in). -->
        <template v-else-if="auth.isAuthenticated">
          <RouterLink class="btn btn-primary btn-lg" :to="homeRoute" data-testid="system-home">
            <IconGlyph name="home" :size="17" />{{ t('system.myHome') }}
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
            <IconGlyph name="profile" :size="17" />{{ t('common.signIn') }}
          </RouterLink>
          <RouterLink class="btn btn-secondary btn-lg" :to="homeRoute" data-testid="system-home">
            <IconGlyph name="home" :size="17" />{{ t('system.returnHome') }}
          </RouterLink>
        </template>
      </div>

      <p v-if="actionError" class="system-note is-error" role="alert" data-testid="system-join-error">
        <IconGlyph name="alert" :size="16" />
        <span>{{ actionError }}</span>
      </p>

      <!-- Always in the page, so the answer to "Try again" is announced when its text arrives. -->
      <p v-if="kind === 'maintenance'" class="system-note" role="status" data-testid="system-still-down">
        <template v-if="stillDown">
          <IconGlyph name="info" :size="16" />
          <span>{{ t('system.stillUnavailable') }}</span>
        </template>
      </p>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import { getAuthSessionVersion } from '@/api/http'
import { systemApi } from '@/api/services'
import IconGlyph from '@/components/common/IconGlyph.vue'
import LanguageSwitcher from '@/components/common/LanguageSwitcher.vue'
import AppBrand from '@/components/layout/AppBrand.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { finishSessionEndNavigation } from '@/composables/usePageNavigation'
import { systemMessages } from '@/plugins/systemMessages'
import { useAuthStore } from '@/stores/auth'
import { CLASS_ACTIVITY_TYPES, type JoinLesson } from '@/types/classes'
import { resolveApiError } from '@/utils/apiError'
import { resolveAppRoute, signedInDestination } from '@/utils/appRoute'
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

/** The requested page retained during an access refusal or a temporary session check failure. */
const refused = computed(() => resolveAppRoute(firstQueryText(route.query.redirect)))
const refusedPath = computed(() => refused.value?.path ?? null)
/** The class of a refused lesson, for a signed-in learner: lessons open once the class is joined (joining is free). */
const lockedLesson = computed(() => {
  if (props.kind !== 'unauthorized' || route.query.reason !== 'membership' || !auth.roles.includes('STUDENT'))
    return null
  const match = refused.value?.resolved
  if (match?.name !== 'student-class-lesson' && match?.name !== 'student-class-activity') return null
  const { classId, lessonId, activityId, activityType } = match.params
  const target: JoinLesson = { lessonId: Number(lessonId) }
  if (match.name === 'student-class-activity') {
    target.activityType = CLASS_ACTIVITY_TYPES.find((type) => type.toLowerCase() === activityType)
    if (!target.activityType) return null
    target.activityId = Number(activityId)
  }
  return { classId: Number(classId), target }
})
const classRoute = computed<RouteLocationRaw | null>(() =>
  lockedLesson.value ? { name: 'student-class', params: { classId: lockedLesson.value.classId } } : null,
)
const joinedLessonHref = ref<string | null>(null)
const texts = computed(() => {
  if (joinedLessonHref.value) return { title: 'system.joinedTitle', copy: 'system.openLessonAgain' }
  if (props.kind === 'maintenance' && refusedPath.value && route.query.reason !== 'outage') {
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
const actionFailure = shallowRef<{ reason: unknown; fallbackKey: 'system.joinError' | 'common.errorTitle' } | null>(
  null,
)
const actionError = computed(() =>
  actionFailure.value ? resolveApiError(actionFailure.value.reason, t(actionFailure.value.fallbackKey)) : null,
)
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
watch([() => props.kind, refusedPath, () => route.query.reason], () => {
  joinedLessonHref.value = null
  visit++
  busy.value = false
  actionFailure.value = null
  stillDown.value = false
})
watch(
  () => auth.currentUser?.id,
  () => {
    joinedLessonHref.value = null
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
    if (started === visit) actionFailure.value = { reason, fallbackKey: 'common.errorTitle' }
  } finally {
    if (started === visit) busy.value = false
  }
  await restoreActionFocus(started)
}

/** "Join class": joins the refused lesson's class and opens the lesson; a refusal (an archived class) says why. */
async function joinClass(): Promise<void> {
  const lesson = lockedLesson.value
  const target = refusedPath.value
  if (!lesson || !target || busy.value || joinedLessonHref.value) return
  const started = visit
  const version = getAuthSessionVersion()
  const stillHere = () => started === visit && lockedLesson.value === lesson && version === getAuthSessionVersion()
  busy.value = true
  actionFailure.value = null
  try {
    await studentClassesApi.join(lesson.classId, lesson.target)
    if (!stillHere()) return
    // A full-page link can retry a failed page download without another enrolment request.
    await router.replace(target).catch(() => undefined)
    if (stillHere()) joinedLessonHref.value = router.resolve(target).href
  } catch (reason) {
    if (stillHere()) actionFailure.value = { reason, fallbackKey: 'system.joinError' }
  } finally {
    if (started === visit) busy.value = false
  }
  await restoreActionFocus(started)
}

/**
 * Retry the service and session check. A protected link keeps its destination through recovery or sign-in.
 */
async function tryAgain(): Promise<void> {
  if (busy.value) return
  const started = visit
  busy.value = true
  stillDown.value = false
  try {
    const health = await systemApi.health()
    if (started !== visit) return
    if (health?.status !== 'UP') {
      stillDown.value = true
    } else {
      // A page that was loaded during the outage could not restore its session then: it can now.
      if (!auth.isAuthenticated) {
        await auth.restoreSession()
        if (started !== visit) return
      }
      const destination =
        refusedPath.value && !auth.isAuthenticated
          ? signInRoute.value
          : signedInDestination(refusedPath.value, auth.roles)
      await router.replace(destination)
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
  min-height: 320px;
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

/* Maintenance: the sentence under the title, and the line that answers "Try again"; its room is kept, so the card does
   not grow when the answer arrives. */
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
  min-height: var(--space-5);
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

<style scoped>
.system-state-mark {
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  margin: var(--space-3) 0;
  border-radius: 18px;
  color: #61428e;
  background: #eee8f7;
}
.system-state-mark.is-maintenance {
  color: #84520b;
  background: #fff1d4;
}
.system-state-mark.is-unauthorized {
  color: #78473e;
  background: #f9e9e4;
}
</style>
