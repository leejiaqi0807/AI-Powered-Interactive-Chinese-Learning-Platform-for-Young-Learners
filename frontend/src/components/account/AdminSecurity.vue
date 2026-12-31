<template>
  <section class="panel admin-security" data-testid="admin-security">
    <h2 class="card-title">{{ s.title }}</h2>
    <p v-if="failed" role="alert" class="callout is-danger">{{ s.error }}</p>
    <template v-if="status">
      <p>{{ status.enrolled ? s.on : status.configured ? s.off : s.unavailable }}</p>
      <p>{{ s.expiry }}</p>
      <p v-if="status.enrolled">
        {{ s.remaining }} · {{ status.remaining }}
        <span v-if="status.expires"> · {{ s.expires }} {{ date(status.expires) }}</span>
      </p>
      <p v-if="renew" class="callout is-warning">{{ s.renew }}</p>
      <p>{{ s.backup }} · {{ status.readyAdmins }}</p>
      <p v-if="status.readyAdmins < 2" class="callout is-warning">{{ s.alone }}</p>
      <AdminRecovery v-if="status.configured" :enrolled="status.enrolled" @changed="leave" />
      <h3 class="card-title">{{ s.devices }}</h3>
      <div class="session-list">
        <div v-for="device of status.sessions" :key="device.ref" class="session">
          <div>
            <strong>{{ device.label }}</strong>
            <p>{{ s.started }} {{ date(device.started) }} · {{ s.seen }} {{ date(device.seen) }}</p>
          </div>
          <span v-if="device.current">{{ s.current }}</span>
          <button
            v-else
            type="button"
            class="btn btn-secondary"
            :disabled="busy"
            :aria-label="s.revoke + ' · ' + device.label + ' · ' + date(device.started)"
            @click="target = device"
          >
            {{ s.revoke }}
          </button>
        </div>
      </div>
    </template>
    <ConfirmDialog
      v-if="target"
      :title="s.revokePrompt"
      :message="target.label + ' · ' + s.started + ' ' + date(target.started)"
      :confirm-label="s.revoke"
      @confirm="revoke"
      @cancel="target = null"
    />
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { securityText as s } from '@/api/adminSecurity'
import { apiGet, apiPost } from '@/api/request'
import { useAuthStore } from '@/stores/auth'
import { appLocale } from '@/plugins/i18n'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import AdminRecovery from './AdminRecovery.vue'
interface Device {
  ref: string
  label: string
  started: string
  seen: string
  current: boolean
}
interface Details {
  configured: boolean
  enrolled: boolean
  remaining: number
  expires: string | null
  readyAdmins: number
  sessions: Device[]
}
const auth = useAuthStore(),
  router = useRouter()
const status = ref<Details | null>(null),
  failed = ref(false),
  busy = ref(false),
  target = ref<Device | null>(null)
const renew = computed(
  () =>
    status.value?.enrolled &&
    (!status.value.expires ||
      status.value.remaining < 3 ||
      Date.parse(status.value.expires) < Date.now() + 30 * 86400000),
)
const date = (d: string) => new Date(d).toLocaleString(appLocale.value)
async function refresh() {
  failed.value = false
  try {
    status.value = await apiGet<Details>('/admin/security')
  } catch {
    failed.value = true
  }
}
async function revoke() {
  if (!target.value || busy.value) return
  const key = target.value.ref
  target.value = null
  busy.value = true
  try {
    await apiPost('/admin/security/revoke', { ref: key })
    await refresh()
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
function leave() {
  auth.clearSessionInAllTabs()
  void router.replace({ name: 'auth' })
}
onMounted(refresh)
</script>
<style scoped>
.admin-security {
  display: grid;
  gap: 0.8rem;
  padding: 1.5rem;
  justify-items: start;
}
.session-list {
  width: 100%;
  max-height: 20rem;
  overflow-y: auto;
}
.session {
  padding-block: 0.5rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  width: 100%;
}
</style>
