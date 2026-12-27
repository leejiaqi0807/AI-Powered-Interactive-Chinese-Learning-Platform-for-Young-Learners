import { computed, onBeforeUnmount, readonly, ref, watch } from 'vue'

import { publicApi } from '@/api/services'
import { onDataChange } from '@/composables/dataChanges'
import { useResource } from '@/composables/useResource'

/**
 * Xiaomei offers a typed exchange or a live call (when the server names a live video deployment: the composable's
 * `liveVideoDeploymentId`).
 */
export function canTalkWithXiaomei(textConversationAvailable: boolean, liveVideoDeploymentId: string | null): boolean {
  return textConversationAvailable || liveVideoDeploymentId !== null
}

/**
 * The public platform settings (`GET /public/platform-settings`), loaded once the page is mounted: the AI providers in
 * use, the provider of handwriting photos and the Tavus deployment of the live call (null until loaded, or while live
 * video is off). `answered` turns true once the first load has succeeded or failed; `reload` asks again (a failed
 * reload keeps what was loaded before).
 */
export function usePublicPlatformSettings() {
  const answered = ref(false)
  // useResource drops superseded results. Also suppress the retry itself once a read is obsolete.
  let generation = 0
  onBeforeUnmount(() => {
    generation++
  })
  const {
    data: settings,
    reload,
    pending,
  } = useResource(async () => {
    const request = ++generation
    try {
      return await publicApi.platformSettings()
    } catch (reason) {
      if (request !== generation) throw reason
      return publicApi.platformSettings()
    }
  })
  // A long dashboard absence may outlast an active video deployment or a mail outage.
  onDataChange(['resume'], reload)
  watch(
    pending,
    () => {
      answered.value = true
    },
    { once: true },
  )

  const liveVideoDeploymentId = computed(() => settings.value?.liveVideoDeploymentId ?? null)
  // An unknown status still allows the server to decide whether delivery is available.
  const mailPaused = computed(() => settings.value?.emailDeliveryAvailable === false)
  return {
    settings: readonly(settings),
    answered: readonly(answered),
    pending,
    reload,
    liveVideoDeploymentId,
    mailPaused,
  }
}
