<template>
  <!-- Nothing failed: an admin archived the lesson. Its class leads on. -->
  <StatePanel
    v-if="lessonArchived"
    heading-tag="h2"
    tone="empty"
    icon="archive"
    spacious
    :title="t('classes.lessonUnavailableTitle')"
    :message="t('classes.lessonUnavailableMessage')"
  >
    <template #actions>
      <RouterLink v-if="classId" class="btn btn-primary" :to="{ name: 'student-class', params: { classId } }">
        {{ t('classes.openClass') }}
      </RouterLink>
      <RouterLink v-else class="btn btn-primary" :to="backTo">{{ backLabel }}</RouterLink>
    </template>
  </StatePanel>
  <StatePanel v-else heading-tag="h2" tone="error" spacious :title="title" :message="message">
    <template #actions>
      <!-- Trying again cannot open a class the learner is not in. Joining it can. -->
      <RouterLink v-if="notJoined" class="btn btn-primary" :to="{ name: 'student-classes-find' }">
        {{ t('classCatalogue.tabs.find') }}
      </RouterLink>
      <template v-else>
        <button v-if="onRetry && !closed" class="btn btn-secondary" type="button" @click="onRetry()">
          {{ t('common.retry') }}
        </button>
        <RouterLink class="btn btn-primary" :to="backTo">{{ backLabel }}</RouterLink>
      </template>
    </template>
  </StatePanel>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import StatePanel from '@/components/common/StatePanel.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { classCatalogueMessages } from '@/plugins/classCatalogueMessages'
import { classesMessages } from '@/plugins/classesMessages'
import { apiErrorStatus, hasServerMessage } from '@/utils/apiError'
import { lessonClosed } from '@/utils/classes'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

const props = defineProps<{
  title: string
  message: string | null
  backTo: RouteLocationRaw
  backLabel: string
  onRetry?: () => void
  /** The failed request: it can name what the learner can do about it, or that a second try cannot help. */
  reason: unknown
  /** The class of that lesson, where the page knows it. */
  classId?: number | null
}>()

const { t } = useLocalMessages({ classCatalogue: classCatalogueMessages, classes: classesMessages })

const notJoined = computed(() => hasServerMessage(props.reason, SERVER_MESSAGE.JOIN_CLASS_TO_OPEN_LESSONS))
const lessonArchived = computed(() => hasServerMessage(props.reason, SERVER_MESSAGE.LESSON_UNAVAILABLE))
/** What is gone or archived is refused again however often it is asked for. */
const closed = computed(() => apiErrorStatus(props.reason) === 404 || lessonClosed(props.reason))
</script>
