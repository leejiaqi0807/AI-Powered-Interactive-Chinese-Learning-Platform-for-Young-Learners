<template>
  <div v-if="scene" class="scene-study">
    <section class="primer" aria-labelledby="starter-title">
      <h3 id="starter-title" class="page-eyebrow">{{ t('bridge.starter') }}</h3>
      <p class="type-caption">{{ t('bridge.words') }}</p>
      <div class="primer-words">
        <div v-for="word in scene.words.slice(2)" :key="word.chinese">
          <b lang="zh-CN">{{ word.chinese }}</b>
          <span lang="zh-Latn">{{ word.pinyin }}</span>
          <span>{{ word.meaning }}</span>
          <ListenButtons :text="word.chinese" />
        </div>
      </div>
    </section>
    <video
      :key="url"
      :src="url"
      controls
      preload="metadata"
      playsinline
      :aria-label="scene.title"
      @ended="$emit('watched')"
      @error="failed = true"
    />
    <p v-if="failed" role="alert">{{ t('bridge.fallback') }}</p>
    <p class="type-caption">{{ t('bridge.video') }}</p>
    <div class="scene-task">
      <h3 class="page-eyebrow">{{ t('bridge.role') }}</h3>
      <p>{{ t('bridge.swapRole') }}</p>
      <div v-if="scene.words[0]" class="role-line">
        <strong lang="zh-CN">{{ scene.words[0].chinese }}</strong>
        <span>{{ scene.words[0].pinyin }} · {{ scene.words[0].meaning }}</span>
        <ListenButtons :text="scene.words[0].chinese" />
      </div>
      <button class="btn btn-secondary btn-sm" type="button" :aria-expanded="showReply" @click="showReply = !showReply">
        {{ t(showReply ? 'bridge.hide' : 'bridge.model') }}
      </button>
      <div v-if="showReply && scene.words[1]" class="role-line">
        <strong lang="zh-CN">{{ scene.words[1].chinese }}</strong>
        <span>{{ scene.words[1].pinyin }} · {{ scene.words[1].meaning }}</span>
        <ListenButtons :text="scene.words[1].chinese" />
      </div>
      <p v-if="showReply" class="type-caption">{{ t('bridge.swap') }} {{ scene.task }}</p>
      <RouterLink class="btn btn-secondary btn-sm" to="/student/ai/talk">{{ t('bridge.talk') }}</RouterLink>
    </div>
    <h3 v-if="links.length" class="page-eyebrow">{{ t('bridge.links') }}</h3>
    <details v-for="part in links" :key="part.model.number" class="scene-detail">
      <summary>
        {{ part.model.meaning }} · {{ part.model.zh }} <span class="type-caption">{{ part.model.pinyin }}</span>
      </summary>
      <p>{{ part.model.note }}</p>
      <div class="scene-skill">
        <ListenButtons :text="part.model.zh" />
        <RouterLink
          v-if="part.stop && part.stop.state !== 'LOCKED'"
          class="btn btn-secondary btn-sm"
          :to="{ name: 'student-learn-lesson', params: { lessonId: part.stop.id } }"
        >
          {{ t(part.stop.state === 'DONE' ? 'bridge.revisit' : 'bridge.learn') }}
        </RouterLink>
        <span v-else-if="part.unit" class="type-caption">{{ t('bridge.locked', { n: part.unit }) }}</span>
      </div>
    </details>
  </div>
</template>
<script setup lang="ts">
import ListenButtons from '@/components/learn/ListenButtons.vue'
import { computed, ref, watch } from 'vue'
import { learnApi } from '@/api/learn'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { useResource } from '@/composables/useResource'
import { bridgeMessages } from '@/plugins/bridgeMessages'
import { models } from '@/config/curriculum'
import courses from '../../../../backend/src/main/resources/courses/scenes-v2.json'
const props = defineProps<{ url: string }>()
defineEmits<{ watched: [] }>()
const { t } = useLocalMessages({ bridge: bridgeMessages })
const failed = ref(false)
const showReply = ref(false)
watch(
  () => props.url,
  () => {
    failed.value = false
    showReply.value = false
  },
)
const path = useResource(() => learnApi.path())
const scene = computed(() =>
  courses.flatMap((c) => c.sections).find((section) => props.url === '/assets/' + section.video + '.mp4'),
)
const links = computed(() => {
  const units = path.data.value?.levels.flatMap((level) => level.units) ?? []
  return models
    .filter((item) => scene.value?.needs.includes(item.number))
    .map((model) => {
      const unit = units.find((u) => u.lessons.some((s) => s.title === model.title))
      return { model, unit: unit?.number, stop: unit?.lessons.find((s) => s.title === model.title) }
    })
})
</script>
<style scoped>
.primer {
  display: grid;
  gap: 4px;
}
.primer-words {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.primer-words > div,
.role-line {
  display: grid;
  gap: 4px;
  justify-items: start;
  padding: 12px;
  border-radius: 12px;
  background: var(--surface-soft, #f5f5fe);
  overflow-wrap: anywhere;
}
.primer-words b,
.role-line strong {
  font-size: 21px;
}
.primer-words span {
  font-size: 14px;
}
.scene-detail {
  border-top: 1px solid #e5e7f0;
  padding: 12px 0;
}
.scene-detail summary {
  cursor: pointer;
  font-weight: 600;
}
.scene-detail p {
  margin: 12px 0;
  line-height: 1.6;
}
.role-line {
  background: transparent;
  padding: 6px 0;
}
.scene-study {
  display: grid;
  gap: 12px;
}
.scene-study video {
  width: 100%;
  aspect-ratio: 16/9;
  background: #17172a;
  border-radius: 16px;
}
.scene-skill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.scene-task {
  background: var(--color-primary-50);
  color: var(--color-primary-900);
  padding: 16px;
  border-radius: 14px;
  display: grid;
  gap: 10px;
  justify-items: start;
}
.scene-study p {
  margin: 0;
}
</style>
