<template>
  <AppOverlay :open="!!verification" :title="s.verify" :busy="busy" @close="verification?.(false)">
    <form class="auth-form" @submit.prevent="submit">
      <p>{{ s.detail }}</p>
      <label class="field"
        >{{ s.password }}<input v-model="password" type="password" required autocomplete="current-password"
      /></label>
      <label class="field"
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
      <button class="btn btn-primary" :disabled="busy">{{ s.confirm }}</button>
    </form>
  </AppOverlay>
</template>
<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { verification, securityText as s } from '@/api/adminSecurity'
import { apiPost } from '@/api/request'
import { apiErrorStatus } from '@/utils/apiError'
import AppOverlay from '@/components/common/AppOverlay.vue'
const password = ref(''),
  otp = ref(''),
  error = ref(''),
  busy = ref(false)
onUnmounted(() => verification.value?.(false))
async function submit() {
  if (busy.value) return
  busy.value = true
  try {
    await apiPost('/admin/security/verify', { password: password.value, otp: otp.value })
    verification.value?.(true)
  } catch (reason) {
    error.value = apiErrorStatus(reason) === 429 ? s.value.limited : s.value.error
  } finally {
    password.value = ''
    otp.value = ''
    busy.value = false
  }
}
</script>
