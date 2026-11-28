import { ref, toValue } from 'vue'

import { getAuthSessionVersion } from '@/api/http'
import type { DownloadResult } from '@/api/request'
import { useIsUnmounted } from '@/composables/useIsUnmounted'
import { useRequestFailure } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { saveBlobDownload } from '@/utils/download'
import { restoreFocusIfDropped } from '@/utils/focus'

/** Downloads one filtered log at a time and reports the outcome in the language shown when it finishes. */
export function useCsvExport(options: {
  load: () => Promise<DownloadResult>
  fileName: string | (() => string)
  successMessage: () => string
  failureMessage: () => string
}) {
  const exporting = ref(false)
  const { failure: exportFailure, error: exportError } = useRequestFailure()
  const { toast, showToast } = useToast()
  const isUnmounted = useIsUnmounted()

  async function exportCsv(): Promise<void> {
    if (exporting.value) return
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const sessionVersion = getAuthSessionVersion()
    exporting.value = true
    exportFailure.value = null
    try {
      const download = await options.load()
      if (isUnmounted() || sessionVersion !== getAuthSessionVersion()) return
      saveBlobDownload(download, toValue(options.fileName))
      showToast(options.successMessage())
    } catch (failure) {
      if (isUnmounted() || sessionVersion !== getAuthSessionVersion()) return
      exportFailure.value = { reason: failure, fallback: options.failureMessage }
    } finally {
      if (!isUnmounted()) {
        exporting.value = false
        void restoreFocusIfDropped(
          () => trigger,
          () => !isUnmounted(),
        )
      }
    }
  }

  return { exporting, exportError, toast, exportCsv }
}
