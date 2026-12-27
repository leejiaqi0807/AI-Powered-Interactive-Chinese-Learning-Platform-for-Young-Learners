import { computed, nextTick, watch, type Ref } from 'vue'
import type { LearnerTicket } from '@/types/ops'

/** Date.parse drops the sub-millisecond part of the server's ticket version. */
function isNewerVersion(candidate: string, loaded: string): boolean {
  const difference = Date.parse(candidate) - Date.parse(loaded)
  if (difference !== 0) return difference > 0
  const fraction = (time: string) => Number(time.match(/\.\d+/)?.[0] ?? 0)
  return fraction(candidate) > fraction(loaded)
}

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
