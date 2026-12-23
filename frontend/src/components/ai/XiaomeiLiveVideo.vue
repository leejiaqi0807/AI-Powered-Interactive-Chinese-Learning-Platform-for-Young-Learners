<template>
  <tavus-embed
    v-if="loaded"
    ref="embed"
    :deployment-id="deploymentId"
    :conversational-context="context"
    :custom-greeting="greeting"
    :override-config="EMBED_OPTIONS"
    camera-on-start="off"
    @tavus:ready="startConversation"
    @tavus:conversation-started="onConnected"
    @tavus:conversation-ended="onEnded"
    @tavus:state-change="onStateChange"
    @tavus:mode-change="onModeChange"
    @tavus:error="onTavusError"
    @tavus:protocol-message="onProtocolMessage"
  ></tavus-embed>
  <Transition name="xiaomei-loading">
    <div v-if="!ready" class="xiaomei-live-placeholder" aria-hidden="true">
      <XiaomeiAvatar class="xiaomei-live-portrait" state="idle" />
      <span class="spinner is-sm" />
    </div>
  </Transition>
</template>

<script setup lang="ts">
import type { TavusElement, TavusEventMap } from '@tavus/embed'
import { onBeforeUnmount, onMounted, ref } from 'vue'

import { useStaleGuard } from '@/composables/useStaleGuard'
import type { XiaomeiTurn } from '@/types/ai'

import { MICROPHONE_MISSING } from './xiaomeiTalk'

import XiaomeiAvatar from './XiaomeiAvatar.vue'

defineProps<{ deploymentId: string; context: string; greeting: string }>()
const emit = defineEmits<{
  /** The call didn't start by itself: the video shows its own start button and what it needs first. */
  waiting: [waiting: boolean]
  connected: []
  ended: []
  failed: [code?: string]
  utterance: [speaker: XiaomeiTurn['speaker'], text: string]
}>()

const EMBED_OPTIONS = JSON.stringify({ customization: { conversation: { unique_memory_tag: false } } })
const embed = ref<TavusElement | null>(null)
const loaded = ref(false)
const ready = ref(false)
const { guardRequest } = useStaleGuard()
const isStale = guardRequest()
// Bound initial loading only. The learner may take as long as needed to answer the browser prompt.
const READY_TIMEOUT_MS = 30_000
const EMBED_REASON_MS = 500
let readyTimer: ReturnType<typeof setTimeout> | undefined
/** The embed is joining the call or in it. */
let joining = false
let connected = false

/** Blocked for this site, or not plugged in. A browser that can't tell counts as having one. */
async function microphoneMissing(): Promise<boolean> {
  try {
    const permission = await navigator.permissions?.query({ name: 'microphone' as PermissionName })
    if (permission?.state === 'denied') return true
    const devices = await navigator.mediaDevices?.enumerateDevices()
    return devices ? !devices.some(({ kind }) => kind === 'audioinput') : false
  } catch {
    return false
  }
}

async function startConversation(): Promise<void> {
  if (isStale() || ready.value) return
  clearTimeout(readyTimer)
  if (!embed.value?.startConversation) return emit('failed')
  ready.value = true
  try {
    await embed.value.startConversation()
    // The embed reports neither a refused nor a missing microphone: it only goes back to its start button. It does name
    // a page that may not use the microphone, a moment after the start: wait for that better reason first.
    await new Promise((resolve) => {
      setTimeout(resolve, EMBED_REASON_MS)
    })
    if (isStale() || joining || connected) return
    const noMicrophone = await microphoneMissing()
    if (isStale() || joining || connected) return
    if (noMicrophone) emit('failed', MICROPHONE_MISSING)
    else emit('waiting', true)
  } catch {
    if (!isStale()) emit('failed')
  }
}

function onStateChange(event: Event): void {
  const state = (event as CustomEvent<TavusEventMap['tavus:state-change']>).detail?.state
  joining = state === 'connecting' || state === 'connected'
  if (joining && !isStale()) emit('waiting', false)
}

function onConnected(): void {
  connected = true
  if (!isStale()) emit('connected')
}

function onEnded(): void {
  if (isStale()) return
  // A call the service refuses (busy, out of minutes, down) also ends, without having started.
  if (connected) emit('ended')
  else emit('failed')
}

function onModeChange(event: Event): void {
  if (isStale()) return
  if ((event as CustomEvent<TavusEventMap['tavus:mode-change']>).detail?.mode === 'unavailable') {
    emit('failed')
  }
}

function onTavusError(event: Event): void {
  if (isStale()) return
  emit('failed', (event as CustomEvent<TavusEventMap['tavus:error']>).detail?.code)
}

function onProtocolMessage(event: Event): void {
  if (isStale()) return
  const speechEvent = (
    event as CustomEvent<{
      event_type?: string
      properties?: { role?: string; speech?: unknown; final?: boolean }
    }>
  ).detail
  const properties = speechEvent?.properties
  // Tavus sends one complete utterance without a final field; boolean flags belong to its streaming previews.
  if (speechEvent?.event_type !== 'conversation.utterance' || !properties || typeof properties.final === 'boolean') {
    return
  }
  const { role, speech } = properties
  const text = typeof speech === 'string' ? speech.trim() : ''
  if (!text) return
  if (role === 'user') emit('utterance', 'STUDENT', text)
  else if (role === 'replica' || role === 'pal') emit('utterance', 'XIAOMEI', text)
}

onMounted(async () => {
  readyTimer = setTimeout(() => {
    if (!isStale() && !ready.value) emit('failed')
  }, READY_TIMEOUT_MS)
  try {
    await import('@tavus/embed')
    if (!isStale()) loaded.value = true
  } catch {
    if (!isStale()) emit('failed')
  }
})

onBeforeUnmount(async () => {
  clearTimeout(readyTimer)
  try {
    await embed.value?.endConversation?.()
  } catch {
    // The embed may have already ended the call and removed its session.
  }
})
</script>

<style scoped>
tavus-embed,
.xiaomei-live-placeholder {
  position: absolute;
  inset: 0;
}

tavus-embed {
  display: block;
  z-index: 0;
  width: 100%;
  height: 100%;
}

.xiaomei-live-placeholder {
  display: grid;
  z-index: 1;
  place-content: center;
  justify-items: center;
  gap: var(--space-3);
  background:
    var(--pattern-grid-paper) 50% 100% / var(--pattern-grid-size),
    radial-gradient(ellipse at 50% 65%, var(--color-primary-100), var(--color-primary-50) 70%);
  pointer-events: none;
}

.xiaomei-live-portrait {
  --ai-avatar-size: clamp(76px, 15vh, 124px);
}

@media (prefers-reduced-motion: no-preference) {
  .xiaomei-loading-leave-active {
    transition: opacity var(--duration-slow) var(--ease-out);
  }

  .xiaomei-loading-leave-to {
    opacity: 0;
  }
}
</style>
