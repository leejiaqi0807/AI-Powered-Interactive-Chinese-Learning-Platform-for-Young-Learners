<template>
  <button class="btn btn-link" type="button" data-testid="admin-recovery" @click="open = true">{{ s.access }}</button>
  <AppOverlay :open="open" :title="s.access" :busy="busy" @close="close">
    <p v-if="done" class="callout" role="status">{{ s.done }}</p>
    <form v-else class="auth-form" autocomplete="off" @submit.prevent="submit">
      <template v-if="!kit">
        <label class="field"
          >{{ s.title }}
          <select v-model="mode" :disabled="busy" @change="clear">
            <option v-for="entry in modes" :key="entry" :value="entry">{{ s[entry] }}</option>
          </select>
        </label>
        <p v-if="mode === 'RESCUE' || mode === 'PASSWORD'" class="callout">{{ s.rescue }}</p>
        <label class="field"
          >{{ s.email }}<input v-model.trim="email" required type="email" autocomplete="username" maxlength="150"
        /></label>
        <label class="field"
          >{{ mode === 'PASSWORD' ? s.next : s.password }}
          <input
            v-model="password"
            required
            type="password"
            :minlength="mode === 'PASSWORD' ? 12 : 1"
            :autocomplete="mode === 'PASSWORD' ? 'new-password' : 'current-password'"
          />
        </label>
        <label v-if="mode === 'PASSWORD'" class="field"
          >{{ s.repeat }}<input v-model="confirmation" type="password" autocomplete="new-password" required
        /></label>
        <label v-if="mode === 'SETUP'" class="field"
          >{{ s.permit }}<input v-model.trim="permit" required type="password" maxlength="80" autocomplete="off"
        /></label>
        <label v-if="mode === 'RESCUE' || mode === 'PASSWORD'" class="field"
          >{{ s.code }}<input v-model.trim="code" required type="password" maxlength="32" autocomplete="off"
        /></label>
      </template>
      <template v-else>
        <p class="callout is-warning">{{ s.warning }}</p>
        <div v-if="!saved" class="private-kit">
          <strong>{{ kit.manualKey }}</strong>
          <ol>
            <li v-for="(item, i) in kit.recoveryCodes" :key="i">{{ item }}</li>
          </ol>
        </div>
        <label class="choice"><input v-model="saved" type="checkbox" required />{{ s.ready }}</label>
        <label class="field"
          >{{ s.first }}<input v-model.trim="code" required type="password" maxlength="32" autocomplete="off"
        /></label>
      </template>
      <label v-if="kit || mode === 'REPLACE' || mode === 'PASSWORD'" class="field"
        >{{ s.otp
        }}<input
          v-model.trim="otp"
          type="password"
          inputmode="numeric"
          required
          pattern="[0-9]{6}"
          maxlength="6"
          autocomplete="one-time-code"
      /></label>
      <p v-if="error" class="callout is-danger" role="alert">{{ error }}</p>
      <button class="btn btn-primary" :disabled="busy">{{ kit ? s.finish : s.start }}</button>
    </form>
    <template #footer
      ><button type="button" class="btn btn-secondary" :disabled="busy" @click="close">
        {{ done ? s.close : s.cancel }}
      </button></template
    >
  </AppOverlay>
</template>
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { securityText as s } from '@/api/adminSecurity'
import { apiPost } from '@/api/request'
import { apiErrorStatus } from '@/utils/apiError'
import AppOverlay from '@/components/common/AppOverlay.vue'
const modes = ['SETUP', 'REPLACE', 'RESCUE', 'PASSWORD'] as const
type Mode = (typeof modes)[number]
const props = defineProps<{ enrolled?: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const mode = ref<Mode>(props.enrolled ? 'REPLACE' : 'SETUP')
const open = ref(false),
  busy = ref(false),
  saved = ref(false),
  done = ref(false)
const password = ref(''),
  email = ref(''),
  confirmation = ref(''),
  permit = ref(''),
  otp = ref(''),
  code = ref(''),
  error = ref('')
interface Kit {
  enrollmentToken: string
  manualKey: string
  recoveryCodes: string[]
}
const kit = shallowRef<Kit | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let generation = 0
function clear() {
  password.value = confirmation.value = permit.value = otp.value = code.value = error.value = ''
  saved.value = false
}
function close() {
  generation++
  clearTimeout(timer)
  clear()
  open.value = false
  kit.value = null
  email.value = ''
  if (done.value) emit('changed')
  done.value = false
}
onMounted(() => window.addEventListener('pagehide', close))
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', close)
  clearTimeout(timer)
  generation++
  kit.value = null
  clear()
})
async function submit() {
  if (busy.value || (kit.value && !saved.value)) return
  const current = generation
  busy.value = true
  error.value = ''
  try {
    const result = await apiPost<Kit | null>(
      '/auth/admin-recovery',
      kit.value
        ? { action: 'FINISH', enrollmentToken: kit.value.enrollmentToken, otp: otp.value, recoveryCode: code.value }
        : {
            action: mode.value,
            email: email.value,
            password: password.value,
            confirmPassword: confirmation.value,
            permit: permit.value,
            otp: otp.value,
            recoveryCode: code.value,
          },
    )
    if (current !== generation) return
    clear()
    clearTimeout(timer)
    kit.value = result
    if (result) timer = setTimeout(close, 600000)
    else done.value = true
  } catch (reason) {
    clear()
    error.value = apiErrorStatus(reason) === 429 ? s.value.limited : s.value.error
  } finally {
    busy.value = false
  }
}
</script>
<style scoped>
.private-kit {
  font-family: monospace;
  overflow-wrap: anywhere;
  padding: 1rem;
  background: var(--surface);
  user-select: all;
}
.private-kit ol {
  margin-block: 0.6rem 0;
  padding-inline-start: 2rem;
}
</style>
