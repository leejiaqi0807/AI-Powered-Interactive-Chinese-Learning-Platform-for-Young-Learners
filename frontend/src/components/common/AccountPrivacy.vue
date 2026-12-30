<template>
  <section class="panel account-card" aria-labelledby="privacy-heading">
    <h2 id="privacy-heading" class="card-title">{{ copy.title }}</h2>
    <p class="row-list-meta">
      {{ copy.hint }} <RouterLink to="/privacy">{{ POLICY_VERSION }}</RouterLink>
    </p>
    <template v-if="state">
      <div v-for="key in purposes.filter((item) => learner || item === 'TEXT')" :key="key" class="privacy-choice">
        <div>
          <strong>{{ copy[key] }} · {{ state.choices[key] ? copy.on : copy.off }}</strong>
          <p class="row-list-meta">{{ copy.detail[key] }}</p>
        </div>
        <button
          type="button"
          class="btn btn-secondary"
          :disabled="busy"
          :data-purpose="key"
          :aria-label="copy[key] + ' · ' + (state.choices[key] ? copy.revoke : copy.allow)"
          @click="toggle(key)"
        >
          {{ state.choices[key] ? copy.revoke : copy.allow }}
        </button>
      </div>
    </template>
    <strong>{{ copy.export }}</strong>
    <p class="row-list-meta">{{ copy.note }}</p>
    <form class="privacy-choice" @submit.prevent="download">
      <label for="export-password">{{ copy.pass }}</label>
      <input
        id="export-password"
        v-model="pass"
        class="input"
        type="password"
        autocomplete="current-password"
        maxlength="256"
        required
        :disabled="busy"
      />
      <button type="submit" class="btn btn-secondary" :disabled="busy || !pass">{{ copy.export }}</button>
    </form>
    <p v-if="status" role="status">{{ status }}</p>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { getAuthSessionVersion } from '@/api/http'
import { apiPost } from '@/api/request'
import {
  POLICY_VERSION,
  purposes,
  privacyText as copy,
  changeChoice,
  privacySettings,
  type PrivacySettings,
} from '@/api/privacy'

defineProps<{ learner: boolean }>()
const state = ref<PrivacySettings>()
const busy = ref(false)
const pass = ref('')
const status = ref('')
let closed = false
onBeforeUnmount(() => {
  closed = true
  pass.value = ''
})
onMounted(async () => {
  try {
    state.value = await privacySettings()
  } catch {
    status.value = copy.value.failed
  }
})

async function toggle(key: (typeof purposes)[number]) {
  if (!state.value || busy.value) return
  busy.value = true
  status.value = ''
  try {
    state.value = await changeChoice(state.value, key, !state.value.choices[key])
    status.value = copy.value.saved
  } catch {
    status.value = copy.value.failed
  } finally {
    busy.value = false
  }
}

async function download() {
  if (!pass.value || busy.value) return
  const session = getAuthSessionVersion()
  busy.value = true
  status.value = ''
  try {
    const pending = apiPost('/users/me/privacy/export', { password: pass.value })
    pass.value = ''
    const data = await pending
    if (closed || session !== getAuthSessionVersion()) return
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'MandarinSpark.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    status.value = copy.value.done
  } catch {
    status.value = copy.value.retry
  } finally {
    busy.value = false
    pass.value = ''
  }
}
</script>

<style scoped>
.privacy-choice {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding-block: 0.7rem;
  flex-wrap: wrap;
}
.privacy-choice > div,
.privacy-choice > input {
  flex: 1 1 22rem;
  min-width: 0;
}
.privacy-choice > input {
  border: 1px solid var(--border, #a1acb1);
  padding: 0.65rem;
  border-radius: 0.7rem;
}
</style>
