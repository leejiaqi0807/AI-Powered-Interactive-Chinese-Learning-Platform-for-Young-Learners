<template>
  <a v-if="!route.meta.focus" href="#main-content" class="skip-to-main">{{ t('chrome.skipToMain') }}</a>
  <!-- Focus mode: a learning task fills the screen; the page draws its own top bar. -->
  <main v-if="route.meta.focus" id="main-content" class="focus-main" tabindex="-1">
    <!-- Players reset when their record changes. Correcting the URL alone must keep the current answer. -->
    <RouterView />
  </main>
  <div v-else class="dashboard-shell">
    <DashboardSidebar v-if="!navigationOpen" class="sidebar-docked" v-bind="sidebarProps" />
    <AppOverlay v-else :title="t('chrome.workspaceNavigation')" variant="drawer" @close="navigationOpen = false">
      <DashboardSidebar v-bind="sidebarProps" />
    </AppOverlay>
    <div class="content-shell">
      <DashboardTopbar
        :navigation-open="navigationOpen"
        :notification-count="unreadNotifications.data.value?.unreadCount ?? 0"
        @open-navigation="navigationOpen = true"
      />
      <main id="main-content" class="page-stack dashboard-main" tabindex="-1">
        <RouterView />
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isNavigationFailure, NavigationFailureType, RouterView, useRoute, useRouter } from 'vue-router'

import { xpApi } from '@/api/learn'
import { notificationsApi, shellApi, systemApi } from '@/api/services'
import AppOverlay from '@/components/common/AppOverlay.vue'
import DashboardSidebar from '@/components/layout/DashboardSidebar.vue'
import DashboardTopbar from '@/components/layout/DashboardTopbar.vue'
import { onDataChange, progressVersion, useDashboardResume } from '@/composables/dataChanges'
import { navigationCountsKey, unreadNotificationsKey } from '@/composables/navigationCounts'
import { usePlatformDay } from '@/composables/usePlatformDay'
import { useResource } from '@/composables/useResource'
import { useWorkspaceRole } from '@/composables/useWorkspaceRole'
import { useAuthStore } from '@/stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const { t } = useI18n()

const role = useWorkspaceRole()
const navigationOpen = ref(false)
const compactWindow = window.matchMedia('(max-width: 63.9375rem)')
async function dockNavigation(): Promise<void> {
  if (compactWindow.matches || !navigationOpen.value) return
  navigationOpen.value = false
  await nextTick()
  const target =
    document.querySelector<HTMLElement>('.sidebar-docked .is-active') ?? document.getElementById('main-content')
  target?.focus({ preventScroll: true })
}
onMounted(() => compactWindow.addEventListener('change', dockNavigation))
onBeforeUnmount(() => compactWindow.removeEventListener('change', dockNavigation))
onBeforeUnmount(
  router.afterEach((_to, _from, failure) => {
    if (!failure || isNavigationFailure(failure, NavigationFailureType.duplicated)) navigationOpen.value = false
  }),
)

// The sidebar's rank, XP and streak change after lessons, practice and reviews, and this layout stays mounted across
// pages, so a signed-in learner's reward summary is read on opening and again after each navigation and each progress
// report (the watcher below).
const rewards = useResource(xpApi.rewards, false)
const needsDay = () =>
  role.value === 'STUDENT' && auth.isAuthenticated && (!route.meta.focus || route.name === 'student-setup')
usePlatformDay(rewards, needsDay)
useDashboardResume(() => auth.isAuthenticated && !route.meta.focus)
// Sidebar badges (Revision items, open AI reports and support requests) follow the same rhythm.
const navCountsResource = useResource(shellApi.navCounts, false)
const latestNavCounts = computed(() =>
  navCountsResource.error.value || navCountsResource.loading.value ? null : navCountsResource.data.value,
)
provide(navigationCountsKey, latestNavCounts)
const unreadNotifications = useResource(notificationsApi.unreadCount, false)
provide(unreadNotificationsKey, unreadNotifications)
const onNotificationFeed = () => route.name === 'student-notifications' || route.name === 'admin-notifications'
onDataChange(['notifications'], () => {
  if (auth.isAuthenticated && !route.meta.focus && !onNotificationFeed()) void unreadNotifications.reload()
})

// The card shows no badge until the first check finishes. A completed check can carry a null (offline) result.
const { data: healthCheck, reload: reloadHealth } = useResource(
  async () => ({ health: await systemApi.health().catch(() => null) }),
  false,
)
const sidebarProps = computed(() => ({
  rewardSummary: rewards.data.value,
  navCounts: navCountsResource.data.value,
  health: healthCheck.value?.health,
}))

watch(
  [() => route.path, progressVersion],
  () => {
    if (needsDay()) void rewards.reload()
    if (route.meta.focus || !auth.isAuthenticated) return
    void navCountsResource.reload()
    // The feed already includes the account-wide unread count when it opens.
    if (!onNotificationFeed()) void unreadNotifications.reload()
    if (role.value === 'ADMIN') void reloadHealth()
  },
  { immediate: true },
)
</script>
