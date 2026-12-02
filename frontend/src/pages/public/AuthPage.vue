<template>
  <AuthShell class="auth-access" :class="{ 'auth-access--register': isRegister }">
    <template #heading>
      <h1 ref="heading" class="auth-access-title" tabindex="-1">
        {{ isRegister ? t('shell.createAccount') : t('auth.signInTitle') }}
      </h1>
    </template>

    <!-- Keep drafts and the sign-in countdown when following the link between the two forms. -->
    <KeepAlive>
      <AuthRegisterForm v-if="isRegister" id="auth-panel-register" @fallback-sign-in="onFallbackSignIn" />
      <AuthSignInForm
        v-else
        id="auth-panel-signin"
        :initial-email="signInEmail"
        :account-created="registration?.created"
      />
    </KeepAlive>

    <p ref="switchPrompt" class="auth-access-switch">
      <span>{{ isRegister ? t('auth.alreadyHaveAccount') : t('auth.newToPlatform') }}</span>
      <RouterLink :to="otherView" replace>
        {{ isRegister ? t('common.signIn') : t('auth.createAccountLink') }}
      </RouterLink>
    </p>
  </AuthShell>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import AuthRegisterForm from '@/components/public/AuthRegisterForm.vue'
import AuthShell from '@/components/public/AuthShell.vue'
import AuthSignInForm from '@/components/public/AuthSignInForm.vue'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { authMessages } from '@/plugins/authMessages'
import { useAuthStore } from '@/stores/auth'
import { restoreFocusIfDropped } from '@/utils/focus'
import { withoutQueryKeys } from '@/utils/routeQuery'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const { t } = useLocalMessages({ auth: authMessages })
const heading = ref<HTMLHeadingElement | null>(null)
const switchPrompt = ref<HTMLElement | null>(null)
const isRegister = computed(() => route.query.tab === 'register')
const registration = ref<{ email: string; created: boolean } | null>(null)
const signInEmail = computed(
  () => registration.value?.email ?? (route.query.reason === 'expired' ? (auth.endedSessionEmail ?? '') : ''),
)
const otherView = computed(() => {
  const query = withoutQueryKeys(route.query, 'reset', 'email', 'invite', 'reason', 'role', 'tab')
  if (!isRegister.value) query.tab = 'register'
  return { path: route.path, query }
})

watch(isRegister, async (registering) => {
  if (registering) registration.value = null
  if (switchPrompt.value?.contains(document.activeElement)) {
    await nextTick()
    heading.value?.focus()
  }
})

async function onFallbackSignIn(email: string, created: boolean): Promise<void> {
  registration.value = { email, created }
  await router.replace(otherView.value)
  await restoreFocusIfDropped(() => document.getElementById('login-password'))
}
</script>
