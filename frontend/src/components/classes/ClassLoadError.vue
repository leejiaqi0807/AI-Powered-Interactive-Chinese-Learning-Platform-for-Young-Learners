<template>
  <StatePanel heading-tag="h2" tone="error" spacious :title="title" :message="message">
    <template #actions>
      <!-- Trying again cannot open a class the learner is not in. Joining it can. -->
      <RouterLink v-if="notJoined" class="btn btn-primary" :to="{ name: 'student-classes-find' }">
        {{ t('classCatalogue.tabs.find') }}
      </RouterLink>
      <template v-else>
        <button v-if="onRetry" class="btn btn-secondary" type="button" @click="onRetry()">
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
import { hasServerMessage } from '@/utils/apiError'
import { SERVER_MESSAGE } from '@/utils/serverMessages'

const props = defineProps<{
  title: string
  message: string | null
  backTo: RouteLocationRaw
  backLabel: string
  onRetry?: () => void
  /** The failed request, on a page whose address does not name the class. */
  reason?: unknown
}>()

const { t } = useLocalMessages({ classCatalogue: classCatalogueMessages })

const notJoined = computed(() => hasServerMessage(props.reason, SERVER_MESSAGE.JOIN_CLASS_TO_OPEN_LESSONS))
</script>
