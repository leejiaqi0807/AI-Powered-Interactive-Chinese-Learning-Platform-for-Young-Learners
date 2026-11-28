<template>
  <PortraitAvatar class="class-avatar" :name="title" :size="size" :initials="initials" />
</template>

<script setup lang="ts">
import { computed } from 'vue'

import PortraitAvatar from '@/components/common/PortraitAvatar.vue'
import { classInitials } from '@/utils/classes'

/**
 * A class's avatar: its initials ("MC" for Mandarin for Campus Life) on a circle in the class's tint, the
 * same on every page. It always sits beside the class's visible title, so it is hidden from assistive technology.
 */
const props = defineProps<{ title: string; size: number }>()

const initials = computed(() => classInitials(props.title))
</script>
