<template>
  <Teleport to="body">
    <div class="toast-region" role="status" aria-live="polite" aria-atomic="true" :inert="hasOpenOverlay || undefined">
      <Transition name="toast">
        <p
          v-if="message"
          ref="toastEl"
          class="toast"
          :class="{ 'toast--action': action }"
          :data-tone="tone"
          data-testid="toast"
          @mouseenter="onPointerEnter"
          @mouseleave="onPointerLeave"
          @focusin="onFocusIn"
          @focusout="onFocusOut"
        >
          <IconGlyph :name="icons[tone]" :size="16" />
          <span>{{ typeof message === 'string' ? message : message.text }}</span>
          <!-- Capture this toast's action. Its button stays in the DOM during the leave transition. -->
          <button v-if="action" type="button" class="toast-action" :onClick="action.run">{{ action.label }}</button>
        </p>
      </Transition>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { hasOpenOverlay } from '@/composables/useOverlayFocus'
import type { ToastAction, ToastMessage } from '@/composables/useToast'

/**
 * The short confirmation of a same-page action ("Marked as read."); `useToast` shows and hides it. A reversible action
 * adds its Undo button (`action`), which keeps the toast open while it is hovered or focused.
 */
const props = defineProps<{ message: ToastMessage | null; action?: ToastAction | null }>()

const icons = { success: 'check', info: 'info', error: 'alert' } as const
const tone = computed(() => (props.message && typeof props.message !== 'string' ? props.message.tone : 'success'))
const toastEl = ref<HTMLElement | null>(null)
let hovered = false

function isFocused(): boolean {
  return Boolean(toastEl.value && toastEl.value.contains(document.activeElement))
}

function isHovered(): boolean {
  return hovered || Boolean(toastEl.value?.matches(':hover'))
}

function onPointerEnter(): void {
  hovered = true
  props.action?.hold()
}

function onFocusIn(): void {
  props.action?.hold()
}

function onPointerLeave(): void {
  hovered = false
  if (!isFocused()) props.action?.release()
}

function onFocusOut(event: FocusEvent): void {
  const toast = event.currentTarget as HTMLElement
  if (isHovered() || (event.relatedTarget instanceof Node && toast.contains(event.relatedTarget))) return
  props.action?.release()
}

// Release hover hold if a modal overlay makes the toast region inert while hovered.
watch(hasOpenOverlay, (inert) => {
  if (!inert || !isHovered()) return
  hovered = false
  props.action?.release()
})

// A toast updated in place starts a fresh auto-hide timer in useToast; re-hold it if the user is still interacting.
watch(
  [() => props.message, () => props.action],
  ([message, action]) => {
    if (!message || !action || hasOpenOverlay.value) {
      hovered = false
      return
    }
    if (isHovered()) {
      hovered = true
      action.hold()
    } else if (isFocused()) {
      action.hold()
    }
  },
  { flush: 'post' },
)
</script>
