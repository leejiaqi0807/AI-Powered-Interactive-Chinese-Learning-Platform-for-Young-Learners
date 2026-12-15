import { ref, toValue } from 'vue'

import type { DownloadResult } from '@/api/request'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useToast } from '@/composables/useToast'
import { saveBlobDownload } from '@/utils/download'
import { restoreFocusIfDropped } from '@/utils/focus'

/** Downloads one CSV at a time and reports the outcome in the language shown when it finishes. */
export function useCsvExport(options: {
  load: () => Promise<DownloadResult> | DownloadResult | null
  fileName: string | (() => string)
  successMessage: () => string
  failureMessage: () => string
}) {
  const exporting = ref(false)
  const { failure: exportFailure, error: exportError } = useRequestFailure()
  const { toast, showToast, hideToast } = useToast()
  const { isUnmounted, guardRequest } = useStaleGuard()

  async function exportCsv(): Promise<void> {
    if (exporting.value) return
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const isStale = guardRequest()
    hideToast()
    exporting.value = true
    exportFailure.value = null
    try {
      const download = await options.load()
      if (!download || isStale()) return
      saveBlobDownload(download, toValue(options.fileName))
      showToast(options.successMessage())
    } catch (failure) {
      if (isStale()) return
      exportFailure.value = { reason: failure, fallback: options.failureMessage }
    } finally {
      if (!isUnmounted()) {
        exporting.value = false
        void restoreFocusIfDropped(
          () => trigger,
          () => !isStale(),
        )
      }
    }
  }

  return { exporting, exportError, toast, exportCsv }
}
