<template>
  <div class="page-stack">
    <h1 class="sr-only">{{ t('nav.learningPath') }}</h1>
    <AdminContentTabs skip="units" />

    <ResourcePanel
      v-if="path.loading.value || path.error.value"
      heading-tag="h2"
      spacious
      :resource="path"
      :loading-title="t('common.loadingTitle')"
      :loading-message="t('common.loadingMessage')"
      :error-title="t('common.errorTitle')"
    />
    <section v-else-if="path.data.value" class="panel admin-path" aria-labelledby="learning-path-title">
      <h2 id="learning-path-title" class="card-title">{{ t('adminLearning.unitsTitle') }}</h2>
      <StatePanel
        v-if="!path.data.value.levels.length"
        tone="empty"
        icon="route"
        :title="t('adminLearning.noUnits')"
        :message="t('adminLearning.noUnitsHint')"
      />
      <section
        v-for="level in path.data.value.levels"
        :key="level.level"
        class="admin-path-level"
        :aria-labelledby="`learning-path-level-${level.level}`"
      >
        <h3 :id="`learning-path-level-${level.level}`" class="page-eyebrow">
          {{ hskLevelName(t, level.hskLevel) }}
        </h3>
        <ul class="row-list">
          <li v-for="unit in level.units" :key="unit.id" :data-testid="`unit-row-${unit.number}`">
            <span class="admin-path-unit">
              <span class="tag is-strong admin-path-tag">{{
                t('adminLearning.unitTag', { number: unit.number })
              }}</span>
              <span class="row-list-copy">
                <span class="row-list-title">
                  {{ unit.title }} · <span class="cjk-text" lang="zh-CN">{{ unit.titleZh }}</span>
                </span>
                <span class="row-list-meta">{{ unitRowMeta(t, unit) }}</span>
              </span>
            </span>
            <span class="row-list-actions">
              <StatusPill :label="t(setStatusKey(unit.status))" :tone="contentStatusTone(unit.status)" />
              <button
                class="btn btn-secondary btn-sm"
                type="button"
                :aria-label="t('adminLearning.openUnit', { number: unit.number, title: unit.title })"
                :data-testid="`open-unit-${unit.number}`"
                @click="openUnit(unit.id)"
              >
                {{ t('common.open') }}
              </button>
            </span>
          </li>
        </ul>
      </section>
    </section>

    <!-- Waits for the units above it: arriving later, they would push it out of the window. -->
    <section v-if="!path.loading.value" class="panel admin-table-card">
      <div class="section-header">
        <h2 id="level-check-title" class="card-title title-with-count">
          {{ t('adminLearning.levelCheckTitle') }}
          <span v-if="questionTotal" class="count-badge" aria-hidden="true">{{ formatBadgeCount(questionTotal) }}</span>
          <span v-if="questionTotal" class="sr-only">
            {{ t('common.questionCount', { count: formatNumber(questionTotal) }, questionTotal) }}
          </span>
        </h2>
        <div
          v-if="questions.loading.value || questions.error.value || questionRows.length || filtered"
          class="btn-group"
        >
          <button
            v-if="lastSavedId !== null && !questionRows.some((row) => row.id === lastSavedId)"
            class="btn btn-secondary"
            type="button"
            :disabled="publishingId !== null"
            data-testid="open-saved-question"
            @click="openQuestion(lastSavedId)"
          >
            {{ t('adminLearning.openLastSaved') }}
          </button>
          <button
            class="btn btn-primary"
            type="button"
            :disabled="publishingId !== null"
            data-testid="new-question"
            @click="openQuestion(null)"
          >
            <IconGlyph name="plus" :size="16" />
            <span>{{ t('adminLearning.newQuestion') }}</span>
          </button>
        </div>
      </div>
      <DataNotice :error="questionActionError" />
      <form class="admin-filters" role="search" @submit.prevent>
        <div class="field is-search">
          <label class="field-label" for="level-check-search">{{ t('common.search') }}</label>
          <div class="input-with-icon">
            <IconGlyph class="input-icon" name="search" :size="16" />
            <input
              id="level-check-search"
              ref="searchField"
              v-model="searchTerm"
              class="input"
              type="search"
              maxlength="200"
              autocomplete="off"
              :placeholder="t('adminLearning.questionSearchPlaceholder')"
              data-testid="question-search"
            />
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="level-check-status">{{ t('adminLearning.status') }}</label>
          <select id="level-check-status" v-model="statusFilter" class="select" data-testid="question-status">
            <option value="">{{ t('adminLearning.statusAll') }}</option>
            <option v-for="status in PUBLISH_STATUSES" :key="status" :value="status">
              {{ t(setStatusKey(status)) }}
            </option>
          </select>
        </div>
      </form>

      <ResourcePanel
        v-if="questions.loading.value || questions.error.value"
        class="admin-questions-loading"
        :resource="questions"
        :loading-title="t('adminLearning.questionsLoading')"
        :loading-message="t('adminLearning.questionsLoadingHint')"
        :error-title="t('adminLearning.questionsError')"
      />
      <StatePanel
        v-else-if="!questionRows.length && filtered"
        tone="empty"
        icon="search"
        :title="
          keyword ? t('adminLearning.noQuestionsMatchSearch', { term: keyword }) : t('adminLearning.noQuestionsMatch')
        "
        :message="searchOnly ? t('adminLearning.noQuestionsMatchSearchHint') : t('adminLearning.noQuestionsMatchHint')"
      >
        <template #actions>
          <button class="btn btn-secondary" type="button" data-testid="questions-clear" @click="clearFilters">
            {{ searchOnly ? t('common.clearSearch') : t('common.clearFilters') }}
          </button>
        </template>
      </StatePanel>
      <StatePanel
        v-else-if="!questionRows.length"
        tone="empty"
        icon="quiz"
        :title="t('adminLearning.noQuestions')"
        :message="t('adminLearning.noQuestionsHint')"
      >
        <template #actions>
          <button
            class="btn btn-primary"
            type="button"
            :disabled="publishingId !== null"
            data-testid="new-question"
            @click="openQuestion(null)"
          >
            <IconGlyph name="plus" :size="16" />
            <span>{{ t('adminLearning.newQuestion') }}</span>
          </button>
        </template>
      </StatePanel>
      <template v-else>
        <div
          ref="questionsTableRef"
          class="data-table-wrap admin-table-wrap"
          role="region"
          aria-labelledby="level-check-title"
          tabindex="0"
        >
          <table class="data-table admin-table admin-table-fixed admin-questions-table">
            <thead>
              <tr>
                <th scope="col">{{ t('adminLearning.question') }}</th>
                <th scope="col" class="admin-questions-col-skill">{{ t('adminLearning.skill') }}</th>
                <th scope="col" class="admin-questions-col-difficulty">{{ t('adminLearning.difficulty') }}</th>
                <th scope="col" class="admin-questions-col-level">{{ t('adminLearning.level') }}</th>
                <th scope="col" class="admin-questions-col-status">{{ t('adminLearning.status') }}</th>
                <th scope="col" class="col-actions admin-questions-col-actions">
                  <span class="sr-only">{{ t('adminLearning.actions') }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in questionRows"
                :key="row.id"
                :class="{ 'is-selected': row.id === questionId }"
                :data-question-id="row.id"
                data-testid="question-row"
                @click="onQuestionRowClick(row.id)"
              >
                <td>
                  <span class="row-list-copy">
                    <span class="admin-cell-strong"><CjkText :text="row.prompt" /></span>
                    <span v-if="questionChinese(row)" class="row-list-meta cjk-text" lang="zh-CN">
                      {{ questionChinese(row) }}
                    </span>
                  </span>
                </td>
                <td class="admin-cell-muted">{{ t(SKILL_KEYS[row.skill]) }}</td>
                <td class="admin-cell-muted">{{ t(DIFFICULTY_KEYS[row.difficulty]) }}</td>
                <td class="admin-cell-muted admin-cell-level">
                  {{ t('hsk.number', { level: LEVEL_HSK[row.level] }) }}
                </td>
                <td><StatusPill :label="t(setStatusKey(row.status))" :tone="contentStatusTone(row.status)" /></td>
                <td class="col-actions">
                  <span class="admin-questions-actions">
                    <!-- A draft is not asked in level checks until it is published (A4.06 → A4.16). -->
                    <button
                      v-if="row.status === 'DRAFT'"
                      class="btn btn-secondary btn-sm"
                      type="button"
                      :disabled="publishingId !== null"
                      :aria-busy="publishingId === row.id"
                      :aria-label="t('adminLearning.publishQuestionLabel', { question: questionName(row) })"
                      data-testid="publish-question"
                      @click.stop="setQuestionPublished(row, true)"
                    >
                      {{ t('adminLearning.publish') }}
                    </button>
                    <button
                      class="btn btn-secondary btn-sm"
                      type="button"
                      :disabled="publishingId !== null"
                      :aria-label="t('adminLearning.openQuestion', { question: questionName(row) })"
                      @click.stop="openQuestion(row.id)"
                    >
                      {{ t('common.open') }}
                    </button>
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <PaginationBar
          :page="displayedPage"
          :total-pages="questionPages"
          :label="t('adminLearning.questionPages')"
          icon-only
          @update:page="goToQuestionPage"
        />
      </template>
    </section>

    <UnitDetail
      v-if="unitId !== null"
      :unit-id="unitId"
      @close="unitId = null"
      @changed="path.reload"
      @stale="path.reload"
    />
    <LevelCheckQuestionDrawer
      v-if="questionId !== undefined"
      :question-id="questionId"
      @close="closeQuestion"
      @saved="onQuestionSaved"
    />
    <AppToast :message="toast" :action="toastAction" />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'

import { adminLearningApi } from '@/api/learn'
import { syncContentCount } from '@/components/admin/adminContentCounts'
import AdminContentTabs from '@/components/admin/AdminContentTabs.vue'
import { contentStatusTone } from '@/components/admin/adminDisplay'
import { useAdminContentList } from '@/components/admin/useAdminContentList'
import AppToast from '@/components/common/AppToast.vue'
import DataNotice from '@/components/common/DataNotice.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import PaginationBar from '@/components/common/PaginationBar.vue'
import ResourcePanel from '@/components/common/ResourcePanel.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import StatusPill from '@/components/common/StatusPill.vue'
import LevelCheckQuestionDrawer from '@/components/learn/admin/LevelCheckQuestionDrawer.vue'
import UnitDetail from '@/components/learn/admin/UnitDetail.vue'
import { unitRowMeta } from '@/components/learn/admin/unitLessons'
import CjkText from '@/components/learning/CjkText.vue'
import { useStaleGuard } from '@/composables/useStaleGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useRequestFailure, useResource } from '@/composables/useResource'
import { useToast } from '@/composables/useToast'
import { adminLearningPathBundle } from '@/plugins/adminLearningPathMessages'
import {
  PUBLISH_STATUSES,
  type LevelCheckQuestionDetail,
  type LevelCheckQuestionRow,
  type PublishStatus,
} from '@/types/learn'
import { apiErrorStatus } from '@/utils/apiError'
import { restoreFocusIfDropped } from '@/utils/focus'
import { formatBadgeCount, formatNumber } from '@/utils/format'
import { hskLevelName } from '@/utils/hsk'
import { DIFFICULTY_KEYS, LEVEL_HSK, setStatusKey, SKILL_KEYS } from '@/utils/learnLabels'
import '@/styles/admin-shared.css'
import '@/styles/learn-admin.css'

/** Eight questions a page (A4.01). */
const QUESTION_PAGE_SIZE = 8

const { t } = useLocalMessages({ adminLearning: adminLearningPathBundle })
const { toast, toastAction, showToast, hideToast } = useToast()
const { isUnmounted, guardRequest } = useStaleGuard()

const path = useResource(adminLearningApi.path)
watch(path.data, (loaded) => {
  if (loaded) syncContentCount('units', loaded.unitCount)
})

// The level check questions, kept in the address (q, status and page).
const {
  resource: questions,
  items: questionRows,
  displayedPage,
  totalItems: questionTotal,
  totalPages: questionPages,
  goToPage: goToQuestionPage,
  searchTerm,
  keyword,
  status: statusFilter,
  filtered,
  searchOnly,
  clearFilters,
} = useAdminContentList<never, LevelCheckQuestionRow, PublishStatus>({
  types: [],
  statuses: PUBLISH_STATUSES,
  size: QUESTION_PAGE_SIZE,
  load: ({ keyword: q, status, page, size }) => adminLearningApi.questions({ q, status, page, size }),
})

/** Many questions share a prompt ("Listen and choose"): the Chinese it does not name tells them apart. */
function questionChinese({ prompt, hanzi, audioText }: LevelCheckQuestionRow): string | null {
  const chinese = hanzi ?? audioText
  return chinese && !prompt.includes(chinese) ? chinese : null
}

function questionName(row: LevelCheckQuestionRow): string {
  const chinese = questionChinese(row)
  return chinese ? `${row.prompt} · ${chinese}` : row.prompt
}

// One unit, in a drawer

const unitId = ref<number | null>(null)

function openUnit(id: number): void {
  if (toastAction.value) hideToast()
  unitId.value = id
}

// One level check question, in a drawer (a null id is a new question)

const questionId = ref<number | null>()
// Questions are ordered by level and difficulty. Reopen an off-page save by ID with fresh server data.
const lastSavedId = ref<number | null>(null)
const questionsTableRef = ref<HTMLElement | null>(null)
/** Why the last Publish of a row, or its Undo, failed (the page's notice: no drawer is open then). */
const { failure: questionActionFailure, error: questionActionError } = useRequestFailure()
/** The row whose Publish (or its Undo) is on its way: one at a time. */
const publishingId = ref<number | null>(null)

function onQuestionRowClick(id: number): void {
  if (window.getSelection()?.toString()) return
  openQuestion(id)
}

function openQuestion(id: number | null): void {
  if (publishingId.value !== null) return
  if (toastAction.value) hideToast()
  questionId.value = id
}

function closeQuestion(unconfirmed: boolean): void {
  questionId.value = undefined
  if (unconfirmed) void questions.reload()
}

/**
 * A new question is saved as a draft unless its Status says otherwise: a draft waits for Publish on its row (A4.06).
 * The toast says how the question was kept; publishing a new or draft question can be taken back with Undo.
 */
// The list may predate another editor's change. Only undo a publication made by this save.
function onQuestionSaved(question: LevelCheckQuestionDetail, previousStatus: PublishStatus | null): void {
  const published = question.status === 'PUBLISHED'
  lastSavedId.value = question.id
  questionId.value = undefined
  questionActionFailure.value = null
  if (previousStatus !== 'PUBLISHED' && published) showPublished(question)
  else if (previousStatus === null) showToast(t('adminLearning.questionAddedDraft'))
  else showToast(t(published ? 'adminLearning.questionSaved' : 'adminLearning.questionSavedDraft'))
  void questions.reload()
}

function showPublished(receipt: LevelCheckQuestionRow | null): void {
  showToast(
    t('adminLearning.questionPublished'),
    receipt
      ? {
          label: t('common.undo'),
          run: () => void setQuestionPublished(receipt, false),
        }
      : undefined,
  )
}

/**
 * Publishes a draft question from its row, as it is stored (A4.16), or, as the Undo of Publish, makes it a draft again
 * so new learners are not asked it; then lists the questions again.
 */
async function setQuestionPublished({ id, updatedAt }: LevelCheckQuestionRow, publish: boolean): Promise<void> {
  if (publishingId.value !== null || questionId.value !== undefined) return
  const hadFocus = Boolean(document.activeElement && questionsTableRef.value?.contains(document.activeElement))
  hideToast()
  const isStale = guardRequest()
  publishingId.value = id
  questionActionFailure.value = null
  try {
    const updated = await adminLearningApi.setQuestionPublished(id, publish, updatedAt)
    if (isStale()) return
    await questions.reload()
    if (isStale()) return
    if (publish) showPublished(updated.fromReadback ? null : updated)
    else showToast(t('adminLearning.questionUnpublished'))
  } catch (reason) {
    if (!isStale()) {
      const failed = publish ? 'adminLearning.questionPublishFailed' : 'adminLearning.saveFailed'
      questionActionFailure.value = { reason, fallback: () => t(failed) }
      if (apiErrorStatus(reason) === 409) await questions.reload()
    }
  } finally {
    if (!isUnmounted()) publishingId.value = null
  }
  if (isStale()) return
  if (hadFocus) {
    const button = questionActionFailure.value ? 'button:not(:disabled)' : 'button:last-child'
    const selector = `tr[data-question-id="${id}"] .admin-questions-actions ${button}`
    await restoreFocusIfDropped(
      () => questionsTableRef.value?.querySelector<HTMLButtonElement>(selector) ?? questionsTableRef.value,
      () => !isStale(),
    )
  }
}
</script>
