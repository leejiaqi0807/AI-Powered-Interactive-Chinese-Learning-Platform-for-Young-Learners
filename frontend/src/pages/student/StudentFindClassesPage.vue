<template>
  <div class="page-stack student-classes-page">
    <ClassCatalogueList :load="studentClassesApi.catalogue" student-list>
      <template #header="{ catalogueCount, theme, options, filter }">
        <StudentClassesTabs :joined-count="joinedCount" :catalogue-count="catalogueCount">
          <label v-if="catalogueCount" class="student-classes-filter">
            <IconGlyph name="filter" :size="16" />
            <select
              class="select"
              :aria-label="t('classCatalogue.filters.label')"
              :value="theme ?? ''"
              @change="filter(($event.target as HTMLSelectElement).value || null)"
            >
              <option v-for="option in options" :key="option.value ?? ''" :value="option.value ?? ''">
                {{ option.value === null ? t('classCatalogue.filters.allThemes') : option.label
                }}{{ option.count != null ? ` · ${option.count}` : '' }}
              </option>
            </select>
          </label>
        </StudentClassesTabs>
      </template>
      <template #card="{ card, query, first }">
        <StudentClassCard :summary="card" :featured="first">
          <template #badge>
            <span v-if="planClassIds.has(card.id)" class="tag" data-testid="in-your-plan">
              <IconGlyph name="route" :size="14" />{{ t('classCatalogue.find.inYourPlan') }}
            </span>
          </template>
          <div class="student-classes-course-info">
            <p v-if="card.topicName" class="student-classes-next">
              <IconGlyph name="layers" :size="20" /><span><CjkText :text="card.topicName" /></span>
            </p>
            <p class="student-classes-course-facts">
              <IconGlyph name="learn" :size="16" />
              {{ t('classCatalogue.lessons', card.lessonCount)
              }}<template v-if="card.bestAfterUnit">
                · {{ t('classCatalogue.bestAfterInline', { unit: card.bestAfterUnit }) }}</template
              >
            </p>
          </div>
          <template #actions>
            <RouterLink
              class="btn student-classes-preview"
              :class="first ? 'btn-primary' : 'btn-secondary'"
              :to="classRoute(card.id, query)"
              :aria-label="t('classCatalogue.find.viewClassNamed', { title: card.title })"
            >
              {{ t('classCatalogue.find.viewClass') }}<IconGlyph v-if="first" name="arrowRight" :size="19" />
            </RouterLink>
          </template>
        </StudentClassCard>
      </template>
      <template #empty>
        <StatePanel
          v-if="membershipLoading"
          heading-tag="h2"
          tone="loading"
          :title="t('common.loadingTitle')"
          :message="t('common.loadingMessage')"
        />
        <StatePanel
          v-else-if="membershipError"
          heading-tag="h2"
          tone="error"
          :title="t('common.errorTitle')"
          :message="membershipError"
        >
          <template #actions>
            <button class="btn btn-secondary" type="button" @click="reloadMembership">
              {{ t('common.retry') }}
            </button>
            <RouterLink class="btn btn-primary" :to="{ name: 'student-classes' }">
              {{ t('classCatalogue.tabs.mine') }}
            </RouterLink>
          </template>
        </StatePanel>
        <StatePanel
          v-else
          heading-tag="h2"
          tone="empty"
          icon="classes"
          :title="joinedCount ? t('classCatalogue.find.emptyTitle') : t('classCatalogue.noClassesTitle')"
          :message="t('classCatalogue.noClassesMessage')"
        >
          <template v-if="joinedCount" #actions>
            <RouterLink class="btn btn-primary" :to="{ name: 'student-classes' }">
              {{ t('classCatalogue.tabs.mine') }}
            </RouterLink>
          </template>
        </StatePanel>
      </template>
    </ClassCatalogueList>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, type LocationQueryRaw } from 'vue-router'

import { studentClassesApi } from '@/api/classes'
import StudentClassCard from '@/components/classes/StudentClassCard.vue'
import CjkText from '@/components/learning/CjkText.vue'
import ClassCatalogueList from '@/components/classes/ClassCatalogueList.vue'
import StudentClassesTabs from '@/components/classes/StudentClassesTabs.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import StatePanel from '@/components/common/StatePanel.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { classCatalogueMessages } from '@/plugins/classCatalogueMessages'

const { t } = useLocalMessages({ classCatalogue: classCatalogueMessages })

// The catalogue remains browsable while account-specific counts and plan badges load.
const {
  data: membership,
  loading: membershipLoading,
  error: membershipError,
  reload: reloadMembership,
} = useResource(studentClassesApi.catalogueMembership)
const joinedCount = computed(() => membership.value?.joinedCount)
const planClassIds = computed(() => new Set(membership.value?.plannedClassIds))

function classRoute(classId: number, query: LocationQueryRaw) {
  return { name: 'student-class', params: { classId }, query }
}
</script>
