import { computed, ref } from 'vue'

import { publicClassesApi } from '@/api/classes'
import { adminLearningApi } from '@/api/learn'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useResource } from '@/composables/useResource'
import type { AdminClassPage } from '@/types/adminClasses'
import { classDetailsForm, classDetailsPayload } from '@/utils/classes'

/**
 * A Learn path unit a class can be recommended after; `title` is null while the path is not known. Learners see the
 * recommendation only while the unit is published, so a `draft` says so.
 */
export interface LearnUnitOption {
  readonly number: number
  readonly title: string | null
  readonly draft: boolean
}

/** The Learn path units the server accepts for "best after" (1 to 12). */
const LEARN_PATH_UNITS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

/**
 * The choices of a class's details form: the class themes and the Learn path units ("Unit 3 · First sentences"),
 * loaded when the form opens. Successful results are kept; a later opening retries any missing list.
 */
export function useClassForm(missingTitle: () => string) {
  const form = ref(classDetailsForm())
  const payload = computed(() => classDetailsPayload(form.value))
  const title = useFieldCheck(
    computed(() => form.value.title),
    (value) => (value.trim() ? null : missingTitle()),
  )

  function reset(current?: AdminClassPage): void {
    form.value = classDetailsForm(current)
    title.reset()
  }

  const topics = useResource(publicClassesApi.topics, false)
  const path = useResource(adminLearningApi.path, false)

  const themes = computed(() => topics.data.value ?? [])
  const learnUnits = computed<LearnUnitOption[]>(() => {
    const units = new Map(
      (path.data.value?.levels ?? []).flatMap((level) => level.units).map((unit) => [unit.number, unit]),
    )
    return LEARN_PATH_UNITS.map((number) => {
      const unit = units.get(number)
      return { number, title: unit?.title ?? null, draft: unit?.status === 'DRAFT' }
    })
  })

  function load(): void {
    if (!topics.data.value && !topics.loading.value) void topics.reload()
    if (!path.data.value && !path.loading.value) void path.reload()
  }

  return {
    form,
    payload,
    reset,
    titleError: title.error,
    validateTitle: title.validate,
    themes,
    topicsError: topics.error,
    reloadTopics: topics.reload,
    learnUnits,
    load,
  }
}
