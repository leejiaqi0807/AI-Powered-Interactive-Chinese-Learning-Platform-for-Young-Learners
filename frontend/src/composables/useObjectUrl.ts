import { readonly, ref, watch } from 'vue'

/** Keep one preview URL until the file changes or its scope ends. */
export function useObjectUrl(source: () => Blob | null) {
  const url = ref<string | null>(null)
  watch(
    source,
    (blob, _, cleanup) => {
      const next = blob && URL.createObjectURL(blob)
      if (next) cleanup(() => URL.revokeObjectURL(next))
      url.value = next
    },
    { flush: 'sync', immediate: true },
  )
  return readonly(url)
}
