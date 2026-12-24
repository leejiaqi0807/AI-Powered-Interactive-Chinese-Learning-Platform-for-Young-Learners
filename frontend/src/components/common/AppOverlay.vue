<template>
  <Teleport v-if="shown" to="body">
    <div ref="overlay" class="overlay" :class="`overlay--${variant}`" @mousedown.self="closeFromScrim">
      <section
        ref="panel"
        tabindex="-1"
        class="overlay-panel"
        :class="[`overlay-panel--${variant}`, `is-${size}`]"
        :role="role"
        aria-modal="true"
        :aria-labelledby="titleId"
        :aria-describedby="describedBy"
        :aria-busy="busy || undefined"
        :data-testid="testId"
        @keydown="keepPanelKeys"
      >
        <div class="overlay-header">
          <div class="overlay-heading">
            <h2 :id="titleId" class="overlay-title">{{ title }}</h2>
            <p v-if="subtitle" :id="subtitleId" class="overlay-subtitle">{{ subtitle }}</p>
          </div>
          <button
            ref="closeButton"
            type="button"
            class="btn btn-ghost btn-icon btn-sm"
            :aria-label="t('common.close')"
            :title="t('common.close')"
            :disabled="busy"
            @mousedown.prevent
            @click="requestClose"
          >
            <IconGlyph name="close" :size="18" />
          </button>
        </div>
        <div
          ref="body"
          class="overlay-body"
          :tabindex="bodyScrolls ? 0 : undefined"
          :role="bodyScrolls ? 'group' : undefined"
          :aria-labelledby="bodyScrolls ? titleId : undefined"
        >
          <div class="overlay-body-content"><slot /></div>
        </div>
        <div v-if="$slots.footer" class="overlay-footer">
          <slot name="footer" />
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import IconGlyph from '@/components/common/IconGlyph.vue'
import { useOverlayExit } from '@/composables/useOverlayExit'
import { useOverlayFocus } from '@/composables/useOverlayFocus'
import { focusStayedOrDropped } from '@/utils/focus'

/**
 * The one modal layer of the app: a centred dialog (`variant="dialog"`) or a side drawer (`variant="drawer"`) with a
 * title, a body and an optional footer of actions. Escape, the close button and a press on the scrim close it, except
 * while `busy`; focus is trapped inside while it is open, starts on a `[data-autofocus]` element when there is one, and
 * returns to the opener afterwards. `open` defaults to true, so a parent may also show it with `v-if`.
 *
 * Inside a part of the page kept alive behind the others (the AI Helper's tabs), an open overlay leaves the screen with
 * that part and comes back with it: drawn in the body, it would otherwise stay over the next tab, and its buttons
 * (Allow microphone…) would act in a tab no longer on screen.
 */
interface Props {
  title: string
  open?: boolean
  subtitle?: string
  variant?: 'dialog' | 'drawer'
  /** md: a 520px dialog or a 480px drawer; lg: 720px wide, either way. */
  size?: 'md' | 'lg'
  /** True while an action runs: the overlay cannot be closed meanwhile. */
  busy?: boolean
  /** True while async body content is loading (does not block close; reclaims dropped focus and runs autofocus once ready). */
  loading?: boolean
  role?: 'dialog' | 'alertdialog'
  /** Id of an additional element that describes the overlay; combined with the subtitle when both are set. */
  describedById?: string
  testId?: string
}

const props = withDefaults(defineProps<Props>(), {
  open: true,
  subtitle: '',
  variant: 'dialog',
  size: 'md',
  busy: false,
  loading: false,
  role: 'dialog',
  describedById: undefined,
  testId: undefined,
})

const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const overlay = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const body = ref<HTMLElement | null>(null)
const bodyScrolls = ref(false)
const baseId = useId()
const titleId = `${baseId}-title`
const subtitleId = `${baseId}-subtitle`
const describedBy = computed(
  () => [props.subtitle ? subtitleId : '', props.describedById ?? ''].filter(Boolean).join(' ') || undefined,
)

// A long read-only drawer needs a keyboard scroll target. Short dialogs keep their natural tab order.
watch(
  body,
  (element, _, onCleanup) => {
    bodyScrolls.value = false
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      bodyScrolls.value = element.scrollHeight > element.clientHeight + 1
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    onCleanup(() => observer.disconnect())
    measure()
  },
  { flush: 'post' },
)

/** False while a KeepAlive ancestor is deactivated (these hooks never run outside one). */
const onScreen = ref(true)
onActivated(() => {
  onScreen.value = true
})
onDeactivated(() => {
  onScreen.value = false
})
const shown = computed(() => props.open && onScreen.value)

function requestClose(): void {
  if (!props.busy) emit('close')
}

/** Not with the second half of the double click that opened it. */
function closeFromScrim(event: MouseEvent): void {
  if (event.detail < 2) requestClose()
}

/** The panel's own controls receive their keys before page shortcuts. Escape and Tab reach the focus trap. */
function keepPanelKeys(event: KeyboardEvent): void {
  if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation()
}

// Disabling the active submit/confirm button when an overlay turns busy drops focus to document.body; reclaim it inside the panel.
watch(
  () => props.busy,
  (isBusy) => {
    if (!isBusy || !shown.value || !panel.value || panel.value.closest('[inert]')) return
    const active = document.activeElement
    if (!active || !panel.value.contains(active) || (active instanceof HTMLElement && active.matches(':disabled'))) {
      panel.value.focus({ preventScroll: true })
    }
  },
  { flush: 'post' },
)

// Retrying a failed body load unmounts the Retry button; reclaim focus inside the panel, then move to [data-autofocus] once loaded.
watch(
  () => props.loading,
  (isLoading, wasLoading) => {
    if (!shown.value || !panel.value || panel.value.closest('[inert]')) return
    if (isLoading) {
      if (focusStayedOrDropped(null)) panel.value.focus({ preventScroll: true })
      return
    }
    if (wasLoading && (focusStayedOrDropped(panel.value) || document.activeElement === closeButton.value)) {
      const autofocus = panel.value.querySelector<HTMLElement>('[data-autofocus]:not(:disabled)')
      autofocus?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' },
)

useOverlayExit(shown, overlay)
useOverlayFocus({
  active: shown,
  container: panel,
  onClose: requestClose,
})
</script>
