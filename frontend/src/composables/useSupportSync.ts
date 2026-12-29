import { computed, nextTick, watch, type Ref } from 'vue'
import type { LearnerTicket } from '@/types/ops'
import { isNewerVersion } from '@/utils/versionedSave'

/** Either response can arrive first. Watch scalar values so repeated snapshots cannot trigger a reload loop. */
export function useSupportSync({
  listed,
  opened,
  writing,
  reloadList,
  refreshThread,
}: {
  listed: () => LearnerTicket | undefined
  opened: () => LearnerTicket | undefined
  writing: Readonly<Ref<boolean>>
  reloadList: () => void
  refreshThread: () => void
}) {
  const row = computed(listed)
  const ticket = computed(opened)
  watch(
    [
      () => row.value?.number,
      () => row.value?.updatedAt,
      () => ticket.value?.updatedAt,
      () => row.value?.status,
      () => ticket.value?.status,
    ],
    async (_, __, onCleanup) => {
      // A local write reloads the list itself. Allow simultaneous reads to settle together.
      if (writing.value) return
      let cancelled = false
      onCleanup(() => (cancelled = true))
      await nextTick()
      if (cancelled) return
      const queued = row.value
      const current = ticket.value
      if (!queued || !current || queued.number !== current.number) return
      // A learner read can observe the deadline before queue maintenance persists the closure.
      const expired =
        queued.updatedAt === current.updatedAt && queued.status === 'SOLVED' && current.status === 'ANSWERED'
      if (expired || isNewerVersion(queued.updatedAt, current.updatedAt)) refreshThread()
      else if (queued.status !== current.status) reloadList()
    },
    { flush: 'sync' },
  )
}
