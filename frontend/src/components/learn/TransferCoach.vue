<template>
  <section
    v-if="data && (data.task || data.target || data.learning || data.retained || result)"
    class="panel application"
    aria-live="polite"
  >
    <header>
      <h2 class="card-title">{{ t('bridge.title') }}</h2>
      <span v-if="data.learning || data.retained" class="type-caption">
        {{
          data.retained || data.due
            ? t('bridge.summary', { due: data.due, done: data.retained })
            : t('bridge.scheduled', { count: data.learning })
        }}
      </span>
    </header>
    <p v-if="data.waiting && data.task" class="type-caption">
      <RouterLink :to="reviewRoute">{{ t('bridge.review', { count: data.waiting }) }}</RouterLink>
    </p>
    <template v-if="result">
      <p>
        <strong>{{ t(result.correct ? 'bridge.done' : 'bridge.repair') }}</strong>
      </p>
      <p>
        <span lang="zh-CN">{{ result.expected }}</span> · {{ result.pinyin }} · {{ result.meaning }}
      </p>
      <div class="application-row">
        <RouterLink v-if="!result.correct" class="btn btn-secondary btn-sm" :to="reviewRoute">{{
          t('bridge.revise')
        }}</RouterLink>
        <RouterLink class="btn btn-secondary btn-sm" to="/student/ai/talk">{{ t('bridge.talk') }}</RouterLink>
        <button v-if="data.task" class="btn btn-primary btn-sm" @click="result = null">{{ t('bridge.next') }}</button>
      </div>
    </template>
    <template v-else-if="data.task">
      <p class="type-caption">{{ data.task.title }} · {{ t('bridge.round', { n: data.task.round }) }}</p>
      <p>
        {{ t(data.task.variation ? 'bridge.variation' : 'bridge.prompt') }} <strong>{{ data.task.prompt }}</strong>
      </p>
      <form class="application-row" @submit.prevent="check">
        <input
          v-model="response"
          class="input"
          lang="zh-CN"
          :aria-label="t(data.task.variation ? 'bridge.variation' : 'bridge.prompt')"
          maxlength="200"
          autocomplete="off"
          :disabled="busy"
        />
        <button type="submit" class="btn btn-primary btn-sm" :disabled="busy || !response.trim()">
          {{ t('bridge.check') }}
        </button>
      </form>
      <CharacterPicker v-model="response" :disabled="busy" :limit="200" />
    </template>
    <p v-if="data.minutesUntilNext && !data.due" class="type-caption">
      {{ t('bridge.upcoming', { hours: Math.ceil(data.minutesUntilNext / 60) }) }}
    </p>
    <p v-else-if="!result && data.learning && !data.due" class="type-caption">{{ t('bridge.later') }}</p>
    <div v-if="data.target && !lessonId" class="application-row">
      <span
        >{{ t(data.focus === 'RECORDING' ? 'bridge.speak' : 'bridge.write') }}
        <strong lang="zh-CN">{{ data.target }}</strong></span
      >
      <button class="btn btn-secondary btn-sm" @click="recheck">{{ t('bridge.retry') }}</button>
    </div>
    <p v-if="failed" role="alert">{{ t('bridge.stale') }}</p>
  </section>
</template>

<script setup lang="ts">
import CharacterPicker from '@/components/learn/CharacterPicker.vue'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { apiGet, apiPost } from '@/api/request'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { bridgeMessages } from '@/plugins/bridgeMessages'

interface Coach {
  task: { lessonId: number; title: string; prompt: string; round: number; key: string; variation: boolean } | null
  minutesUntilNext?: number | null
  waiting: number
  due: number
  retained: number
  learning: number
  focus: string
  target: string
}
interface Result {
  correct: boolean
  expected: string
  pinyin: string
  meaning: string
}
const props = defineProps<{ lessonId?: number; classId?: number | null }>()
const reviewRoute = computed(() => ({
  name: 'student-practice',
  params: { type: 'revision' },
  query:
    props.lessonId && props.classId
      ? { fromClass: String(props.classId), fromLesson: String(props.lessonId) }
      : { fromHome: '1' },
}))
const { t } = useLocalMessages({ bridge: bridgeMessages })
const router = useRouter()
const data = ref<Coach | null>(null)
const result = ref<Result | null>(null)
const response = ref('')
const busy = ref(false)
const failed = ref(false)
const url = '/students/learn/coach'
let loading = 0
async function load() {
  const request = ++loading
  try {
    const state = await apiGet<Coach>(props.lessonId ? url + '?lessonId=' + props.lessonId : url)
    if (request === loading) data.value = state
  } catch {
    if (request === loading && data.value) failed.value = true
  }
}
watch(
  () => props.lessonId,
  () => {
    data.value = null
    result.value = null
    response.value = ''
    failed.value = false
    void load()
  },
  { immediate: true },
)
async function check() {
  const task = data.value?.task
  if (!task || !response.value.trim() || busy.value) return
  busy.value = true
  failed.value = false
  const current = loading
  try {
    const feedback = await apiPost<Result>(url + '/' + task.lessonId, { key: task.key, answer: response.value.trim() })
    if (current === loading) {
      result.value = feedback
      response.value = ''
    }
  } catch {
    failed.value = true
  } finally {
    busy.value = false
    await load()
  }
}
function recheck() {
  const info = data.value
  if (info)
    void router.push({ path: '/student/ai/voice', state: { reviewTarget: info.target, reviewType: info.focus } })
}
</script>

<style scoped>
.application {
  display: grid;
  gap: 12px;
  border-inline-start: 4px solid var(--color-primary-500);
  padding: 22px 24px;
}
.application header,
.application-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.application header {
  justify-content: space-between;
}
.application p {
  margin: 0;
}
.application .input {
  max-width: 34rem;
  flex: 1;
  min-width: 12rem;
}
.application strong[lang] {
  font-size: 1.15rem;
}
</style>
