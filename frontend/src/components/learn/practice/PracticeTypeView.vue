<template>
  <div class="practice-workspace">
    <PracticeSetList
      v-if="setList.length || (sets.loading.value && !completion)"
      :sets="setList"
      :selected-id="selectedId"
      :loading="sets.loading.value && !setList.length"
      :type="type"
    >
      <div v-if="setList.length && sets.error.value" class="callout is-compact" role="status">
        <IconGlyph name="alert" :size="16" />
        <p>{{ t(completion ? 'practice.setsRefreshError' : 'practice.setsError') }}</p>
        <button class="btn btn-secondary btn-sm" type="button" @click="sets.reload">{{ t('common.retry') }}</button>
      </div>
    </PracticeSetList>

    <section class="panel practice-stage" :aria-labelledby="selected ? `${baseId}-title` : undefined">
      <!-- A catalogue refresh must not replace the receipt, even if the last set was withdrawn. -->
      <DataNotice
        v-if="completion && !setList.length && sets.error.value"
        :error="t('practice.setsRefreshError')"
        @retry="sets.reload"
      />
      <ResourcePanel
        v-if="!completion && !setList.length && (sets.loading.value || sets.error.value)"
        class="practice-stage-state"
        heading-tag="h2"
        :resource="sets"
        :loading-title="t('practice.setsLoading')"
        :loading-message="t('practice.setsLoadingHint')"
        :error-title="t('practice.setsError')"
      />
      <StatePanel
        v-else-if="!selected"
        class="practice-stage-state"
        heading-tag="h2"
        tone="empty"
        icon="practice"
        :title="t(hasSetLink ? 'practice.setUnavailable' : 'practice.noSets')"
        :message="defaultSet ? undefined : t('practice.noSetsHint')"
        :data-testid="hasSetLink ? 'unavailable-set' : undefined"
      >
        <template #actions>
          <RouterLink v-if="defaultSet" class="btn btn-primary btn-wrap" :to="practiceSetRoute(type, defaultSet.id)">
            {{ t('practice.openAlternativeSet', { title: defaultSet.title }) }}
          </RouterLink>
          <PracticeSuggestion v-else from="empty" :after="type" class="btn btn-primary btn-wrap" />
        </template>
      </StatePanel>

      <template v-else>
        <!-- The set's name is in the list beside the stage; the heading stays for assistive technology. -->
        <h2 :id="`${baseId}-title`" class="sr-only">{{ selected.title }} · {{ meta }}</h2>

        <StatePanel
          v-if="invalidated.error.value || (detail.error.value && !removedAfterCompletion)"
          class="practice-stage-state"
          tone="error"
          :title="t('practice.setError')"
          :message="invalidated.error.value ?? detail.error.value"
          @retry="retryDetail"
        />
        <StatePanel
          v-else-if="(!completion && detail.loading.value) || detail.data.value?.id !== selected.id"
          class="practice-stage-state"
          tone="loading"
          :title="t('practice.setLoading')"
          :message="t('practice.setLoadingHint')"
        />
        <SetDoneCard
          v-else-if="receipt"
          v-bind="receipt"
          :set="{ ...detail.data.value, done: detail.data.value.done || selected.done }"
          :busy="restarting"
          :available="!!listed"
          @again="practiseAgain"
        />
        <!-- A set read again gets a new player: a run never goes on over a set replaced under it. -->
        <component
          :is="PLAYERS[type]"
          v-else
          ref="player"
          :key="detail.data.value.runSignature"
          :set="detail.data.value"
          @finished="onFinished"
        />
      </template>
    </section>

    <ConfirmDialog
      v-bind="leaveDialog"
      :message="t(leaveMessageKey)"
      :confirm-label="t('practice.leave')"
      :cancel-label="t('practice.keepGoing')"
    />
    <RankUpDialog
      v-if="rankingUp && receipt?.result.xp.rankUp"
      :rank-up="receipt.result.xp.rankUp"
      :streak="receipt.result.xp.currentStreak"
      source="practice"
      @close="dismissRankUp"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, provide, shallowRef, useId, useTemplateRef, watch, type Component } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { practiceApi } from '@/api/learn'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import RankUpDialog from '@/components/learn/RankUpDialog.vue'
import { onDataChange } from '@/composables/dataChanges'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useDeferredReload, useRecordById, useRequestFailure, useResource } from '@/composables/useResource'
import { PRACTICE_ACTIVITIES, practiceSetRoute, practiceXpLabel } from '@/config/practiceActivities'
import { practiceMessages } from '@/plugins/practiceMessages'
import type { PracticeSetSummary, PracticeType } from '@/types/learn'
import { parseRecordId } from '@/utils/recordId'

import AnswerPlayer from './AnswerPlayer.vue'
import FlashcardsPlayer from './FlashcardsPlayer.vue'
import MatchingPlayer from './MatchingPlayer.vue'
import PracticeSetList from './PracticeSetList.vue'
import PracticeSuggestion from './PracticeSuggestion.vue'
import type { PracticeCompletion } from './practiceTypes'
import SetDoneCard from './SetDoneCard.vue'
import TracingPlayer from './TracingPlayer.vue'
import { practiceInvalidated, type PracticeNavigation } from './usePracticeRun'
import { useRankUpLater } from './useRankUpLater'

/**
 * The activity opens the next unfinished set. A direct link opens only its named set; when that set is
 * unavailable, the learner can choose another. A finished run keeps its result and any rank-up dialog in place.
 */
const props = defineProps<{ type: PracticeType }>()

const PLAYERS: Readonly<Record<PracticeType, Component>> = {
  FLASHCARDS: FlashcardsPlayer,
  LISTENING: AnswerPlayer,
  TRACING: TracingPlayer,
  DRAG_DROP: AnswerPlayer,
  MATCHING: MatchingPlayer,
  TYPING: AnswerPlayer,
}

const route = useRoute()
const router = useRouter()
const { t } = useLocalMessages({ practice: practiceMessages })
const baseId = useId()

const sets = useResource(() => practiceApi.sets(props.type))
const setList = computed(() => sets.data.value ?? [])

const activeDefault = shallowRef<number | null>(null)
const hasSetLink = computed(() => route.query.set !== undefined || activeDefault.value !== null)
const defaultSet = computed(() => setList.value.find((item) => !item.done) ?? setList.value[0] ?? null)
watch(
  () => route.query.set,
  () => {
    activeDefault.value = null
  },
)
const wanted = computed(() => activeDefault.value ?? parseRecordId(route.query.set))
const listed = computed(() =>
  hasSetLink.value ? (setList.value.find((item) => item.id === wanted.value) ?? null) : defaultSet.value,
)

// The catalogue can change between saving a result and reloading the list. Keep only the finished run's receipt.
const receiptSet = shallowRef<PracticeSetSummary | null>(null)
const selected = computed(() => listed.value ?? (receiptSet.value?.id === wanted.value ? receiptSet.value : null))
const selectedId = computed(() => selected.value?.id ?? null)
const player = useTemplateRef<PracticeNavigation>('player')
const refreshCatalogue = useDeferredReload(
  sets,
  computed(() => !!player.value?.keepRun),
)
/** Only the answered activities save an item to Revision as it is missed; card ratings wait for the end of the set. */
const leaveMessageKey = computed(() => {
  if (player.value?.unconfirmed) return 'practice.saveUnconfirmed'
  return props.type === 'FLASHCARDS' ? 'practice.leaveFlashcards' : 'practice.leaveMessage'
})
const { leaveDialog } = useEditorLeaveGuard(
  (target) =>
    target.name === 'student-practice' &&
    target.params.type === route.params.type &&
    (target.query.set === route.query.set ||
      (target.query.set === undefined ? defaultSet.value?.id : parseRecordId(target.query.set)) === selectedId.value),
  // An answer on its way is open work: a link asks at once, also when the connection hangs.
  computed(() => !!player.value?.dirty || !!player.value?.busy),
  undefined,
  () => t('practice.leaveTitle'),
)
const detail = useRecordById(selectedId, (id) => practiceApi.set(props.type, id))
onDataChange(['progress', 'resume'], () => {
  // Completing the suggested set in another tab must not move this player to the next set.
  if (!hasSetLink.value) activeDefault.value = selectedId.value
  refreshCatalogue()
})

const completion = shallowRef<{ saved: PracticeCompletion; catalogue: readonly PracticeSetSummary[] } | null>(null)
// Keep the server's suggestion until a fresh catalogue arrives, even when that read fails.
const receipt = computed<PracticeCompletion | null>(() => {
  if (!completion.value) return null
  const { saved, catalogue } = completion.value
  const latest = setList.value
  if (latest === catalogue) return saved

  // Follow PracticeSetDirectory.nextSet. If this set was withdrawn, the original suggestion
  // marks where to start looking. Another tab may already have finished that set too.
  const index = latest.findIndex((item) => item.id === selectedId.value)
  const successor = index < 0 ? latest.findIndex((item) => item.id === saved.result.nextSet?.id) : index + 1
  const nextSet =
    latest.find((item, i) => i >= successor && !item.done) ??
    latest.find((item, i) => i !== index && !item.done) ??
    latest[successor] ??
    null
  return { ...saved, result: { ...saved.result, nextSet } }
})
const removedAfterCompletion = computed(() => !!completion.value && detail.errorStatus.value === 404)
const invalidated = useRequestFailure()
provide(practiceInvalidated, (reason) => {
  if (!completion.value) invalidated.failure.value = { reason }
})
const { rankingUp, dismiss: dismissRankUp } = useRankUpLater(() => receipt.value?.result.xp ?? null)
/** Practise again is reading the set again. */
const restarting = detail.pending
/** "Flashcards · 6 cards · HSK 1 · +10 XP"; a traced set counts strokes, which only the set itself knows. */
const meta = computed(() => {
  const set = selected.value
  if (!set) return ''
  const strokes = detail.data.value?.id === set.id ? detail.data.value.strokeCount : null
  const units = props.type === 'TRACING' ? strokes : set.itemCount
  const parts = [t(`practiceType.${props.type}`)]
  if (units !== null) parts.push(t(PRACTICE_ACTIVITIES[props.type].unitKey, units))
  if (set.hskLevel) parts.push(t('hsk.number', { level: set.hskLevel }))
  parts.push(practiceXpLabel(t, props.type, set))
  return parts.join(' · ')
})

watch(selectedId, () => {
  invalidated.failure.value = null
  receiptSet.value = null
  completion.value = null
})

/** A player sends its result with what only it saw: a recap (Matching, Tracing) or a tally (answered items). */
async function onFinished(done: PracticeCompletion): Promise<void> {
  // Keep the finished set on screen: the reloaded list marks it done, which would move the default choice on.
  const finished = detail.data.value
  if (!finished) return
  if (parseRecordId(route.query.set) !== finished.id) {
    activeDefault.value = finished.id
    await router.replace({ query: { ...route.query, set: finished.id } }).catch(() => undefined)
  }
  if (detail.data.value !== finished || selectedId.value !== finished.id) return
  receiptSet.value = selected.value
  // The saved run is authoritative even if the catalogue refresh fails. Never undo a prior mastery.
  const mastered = finished.done || !!selected.value?.done || done.result.allCorrect
  sets.replace(
    setList.value.map((set) => (set.id === finished.id ? { ...set, done: mastered, started: !mastered } : set)),
  )
  completion.value = { saved: done, catalogue: setList.value }
  // Skip the automatic refresh if the learner is already navigating elsewhere or the guard blocked the pin.
  if (parseRecordId(route.query.set) === finished.id) void sets.reload()
}

/**
 * Practise again keeps the result on screen, its button busy, until the set is read again; the new run then starts in
 * a new player on that copy, so nothing of the last run carries over.
 */
async function practiseAgain(): Promise<void> {
  if (restarting.value) return
  const previous = completion.value
  dismissRankUp()
  await detail.reload()
  if (completion.value !== previous) return
  if (removedAfterCompletion.value) {
    // The 404 invalidates this listing even if the refresh fails. A later catalogue can restore replay.
    sets.replace(setList.value.filter((item) => item.id !== selectedId.value))
    void sets.reload()
    return
  }
  // A failed read shows its panel (Try again comes back here); another set opened meanwhile has its own run.
  if (!detail.error.value) {
    receiptSet.value = null
    completion.value = null
  }
}

/** Try again after a failed read: a failed Practise again tries that again, so its run still starts on a fresh copy. */
function retryDetail(): void {
  if (invalidated.failure.value || detail.errorStatus.value === 404) {
    if (!hasSetLink.value) activeDefault.value = selectedId.value
    invalidated.failure.value = null
    detail.replace(null)
    void sets.reload()
  }
  if (completion.value) void practiseAgain()
  else void detail.reload()
}
</script>
