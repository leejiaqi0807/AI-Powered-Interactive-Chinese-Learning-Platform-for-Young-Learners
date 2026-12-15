import { computed, readonly, ref } from 'vue'

import { publicApi } from '@/api/services'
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
  const { data: settings, reload } = useResource(async () => {
    try {
      return await publicApi.platformSettings()
    } catch {
      // Retry once if the server was restarting or briefly unreachable.
      return await publicApi.platformSettings()
    } finally {
      answered.value = true
    }
  })

  const liveVideoDeploymentId = computed(() => settings.value?.liveVideoDeploymentId ?? null)
  return { settings: readonly(settings), answered: readonly(answered), reload, liveVideoDeploymentId }
}
