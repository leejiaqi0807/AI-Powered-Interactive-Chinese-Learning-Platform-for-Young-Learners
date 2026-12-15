<template>
  <StatePanel v-if="resource.loading.value" tone="loading" :title="loadingTitle" :message="loadingMessage" />
  <StatePanel v-else tone="error" :title="errorTitle" :message="resource.error.value" @retry="resource.reload" />
</template>

<script setup lang="ts">
import type { ResourceState } from '@/composables/useResource'

import StatePanel from './StatePanel.vue'

/** The page decides when cached content should remain visible during a reload. */
defineProps<{
  resource: Pick<ResourceState<unknown>, 'loading' | 'error' | 'reload'>
  loadingTitle: string
  loadingMessage?: string
  errorTitle: string
}>()
</script>
