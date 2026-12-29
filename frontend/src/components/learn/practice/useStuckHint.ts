import { computed, reactive, ref, watch, type Ref } from 'vue'

import { notifyDataChanged } from '@/composables/dataChanges'
import { useHintOffer } from '@/composables/useHintOffer'
import { usePlayerHintSettings } from '@/composables/useHintSettings'
import { useRequestFailure } from '@/composables/useResource'
import { useStaleGuard } from '@/composables/useStaleGuard'
import type { HintStep, PracticeItem, PracticeSet, QuestionContent } from '@/types/learn'
import { isWriteOutcomeUnknown } from '@/utils/apiError'

import { watchPracticeError } from './usePracticeRun'

interface StuckHintOptions {
  /** The item on screen; a new item starts over. */
  readonly itemKey: Readonly<Ref<string | null>>
  /**
   * The item as the set's hint limit counts it, where `itemKey` tells its appearances apart: one that comes back counts
   * once. Without it, `itemKey` counts.
   */
  readonly budgetKey?: Readonly<Ref<string>>
  /** True while the item waits for an answer (not checked, not saving). */
  readonly open: Readonly<Ref<boolean>>
  /** Set to false on single-hint boards/sets (Matching, Tracing) so a multi-hint per-set counter is not shown. */
  readonly perSetBudget?: boolean
  /** Loads the current item's hint. */
  readonly load: () => Promise<HintStep>
}

/**
 * Loads one hint per item when the learner accepts the offer from `useHintOffer`. The server chooses a hint for
 * the learner's level and enforces the allowance for the signed run. A successful request counts even if the learner
 * has moved to the next item. A refusal ends the offer for that item, while a failed request can be retried.
 */
export function useStuckHint(options: StuckHintOptions) {
  /** The student's setting and level rule, shared by every player; null while it loads (no hints yet). */
  const settings = usePlayerHintSettings()
  const { session, isStale } = useStaleGuard().captureSession()
  const hint = ref<HintStep | null>(null)
  const loading = ref(false)
  const { failure, error, errorStatus, errorReason } = useRequestFailure()
  watchPracticeError(errorReason)
  // A refusal ends the offer. A transient failure leaves it available for retry.
  const refused = computed(() => [400, 403, 404, 409].includes(errorStatus.value ?? 0))
  /** Distinct items of this run that opened a hint. */
  const usedItems = reactive(new Set<string>())
  /** Bumped on reset() so a new run restarts offer timers and ignores late responses from the previous run. */
  const runVersion = ref(0)
  /** Counts hint requests within a run: moving to the next item stops the previous item's hint from displaying. */
  let itemRequest = 0

  const mode = computed(() => settings.value?.mode ?? 'OFF')
  // Turning hints off hides their effects too. A served hint still counts for confidence and the run's budget.
  const visibleStep = computed(() => (settings.value ? hint.value : null))
  const budgetId = computed(() => options.budgetKey?.value ?? options.itemKey.value)
  const budgetLeft = computed(() => {
    if (options.perSetBudget === false) return null
    const perSet = settings.value?.perSet ?? 0
    return perSet > 0 ? Math.max(perSet - usedItems.size, 0) : null
  })
  /**
   * The item's hint can still be offered: hints are on, it has not opened yet, and the set has budget (or already
   * served this item).
   */
  const available = computed(
    () =>
      options.itemKey.value !== null &&
      mode.value !== 'OFF' &&
      !refused.value &&
      hint.value === null &&
      (budgetLeft.value !== 0 || (budgetId.value !== null && usedItems.has(budgetId.value))),
  )

  function clearItem(): void {
    itemRequest += 1
    loading.value = false
    hint.value = null
    failure.value = null
  }
  watch(options.itemKey, clearItem)
  // The offer goes once the item's hint opens or is refused, or once the set has no hints left (a late hint for the item
  // left behind counts too). Prefixing with runVersion ensures reset() clears any stale offer even on the same itemKey.
  const offer = useHintOffer({
    settings,
    itemKey: computed(() => (options.itemKey.value === null ? null : `${runVersion.value}:${options.itemKey.value}`)),
    open: computed(() => options.open.value && available.value),
  })

  async function show(): Promise<void> {
    const itemId = budgetId.value
    if (isStale() || itemId === null || loading.value || !available.value || !options.open.value) return
    const myRun = runVersion.value
    const mine = ++itemRequest
    loading.value = true
    failure.value = null
    try {
      const loaded = await options.load()
      // Weekly insights include served hints, even without a subsequent answer.
      notifyDataChanged('answers', session, { current: !isStale() })
      if (isStale() || myRun !== runVersion.value) return
      // Given by the server, so it counts against the set's hints even when the student has moved on to another item.
      usedItems.add(itemId)
      // The item may have been answered, completed, or left while the hint was on its way.
      if (mine !== itemRequest || !options.open.value) return
      hint.value = loaded
    } catch (reason) {
      if (isWriteOutcomeUnknown(reason)) notifyDataChanged('answers', session, { current: !isStale() })
      if (isStale() || mine !== itemRequest || !options.open.value) return
      failure.value = { reason }
    } finally {
      if (mine === itemRequest) loading.value = false
    }
  }

  function reset(): void {
    runVersion.value += 1
    usedItems.clear()
    clearItem()
  }

  return {
    mode,
    visibleStep,
    offered: offer.offered,
    loading,
    failed: computed(() => failure.value !== null),
    errorStatus,
    errorReason,
    refusal: computed(() => (refused.value ? error.value : null)),
    budgetLeft,
    /** The item's hint has opened: the answer then counts as a guess (the server knows the hints it gave). */
    used: computed(() => hint.value !== null),
    ruledOut: computed(() => visibleStep.value?.ruledOut ?? []),
    show,
    poke: offer.poke,
    reset,
  }
}

export type StuckHint = ReturnType<typeof useStuckHint>

/** The question as the learner sees it, for a report: its wording, characters, meaning and what is spoken. */
export function questionReportText(
  question: Pick<QuestionContent, 'prompt' | 'hanzi' | 'meaning' | 'audioText'>,
): string {
  const parts = [question.prompt, question.hanzi, question.meaning, question.audioText]
  return [...new Set(parts.map((part) => part?.trim()).filter(Boolean))].join(' / ')
}

/**
 * What a Practice hint belongs to, for a report to the admins (`PracticeHint`'s `reportContext`): the set by the title
 * it has in the Practice library, the question, and their identifiers ("At the Café · What did you hear? / 咖啡 ·
 * LISTENING #14 / 2").
 */
export function hintReportContext(
  set: Pick<PracticeSet, 'type' | 'id' | 'title'>,
  item?: Pick<PracticeItem, 'key' | 'prompt' | 'hanzi' | 'meaning' | 'audioText'>,
): string {
  const id = `${set.type} #${set.id}`
  return [set.title, item && questionReportText(item), item ? `${id} / ${item.key}` : id].filter(Boolean).join(' · ')
}
