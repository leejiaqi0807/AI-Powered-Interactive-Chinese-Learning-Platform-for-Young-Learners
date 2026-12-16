/**
 * The Learn module's endpoints: the Learn path and lesson player, Practice, Mistakes, XP and the daily goal, the
 * Progress page, the level check and the admin Learning path and Practice library.
 */
import { PRACTICE_ACTIVITIES } from '@/config/practiceActivities'
import type { ContentStatus, PageResponse, RewardSummaryResponse } from '@/types/api'
import type {
  AdminLearningPath,
  AdminPracticeSetDetail,
  AdminPracticeSetRow,
  AdminUnitDetail,
  AnswerCheck,
  AnswerInsights,
  DailyGoal,
  Guidebook,
  HintMode,
  HintRun,
  HintSettings,
  HintStep,
  LearnPath,
  LessonPlay,
  LessonResult,
  LevelCheckAnswer,
  LevelCheckQuestionDetail,
  LevelCheckQuestionPayload,
  LevelCheckQuestionRow,
  LevelCheckStep,
  MandarinLevel,
  MistakeAnswer,
  MistakeList,
  MistakeReview,
  MistakeReviewResult,
  MistakeSource,
  PracticeItemAnswer,
  PracticeResult,
  PracticeSet,
  PracticeSetAction,
  PracticeSetPayload,
  PracticeSetSummary,
  PracticeType,
  ProgressOverview,
  QuestionAnswer,
  SkillProgress,
  TodaySummary,
} from '@/types/learn'

import { apiGet, apiPost, apiPut, withOperationId, withRevision, withUpdatedAt, writeWithReadback } from './request'

/** `/{id}` naming one record of a collection path, or nothing for the collection itself. */
const idSegment = (id?: number) => (id === undefined ? '' : `/${id}`)

const practicePath = (type: PracticeType, id?: number) =>
  `/students/practice/${PRACTICE_ACTIVITIES[type].slug}/sets${idSegment(id)}`

const adminSetPath = (type: PracticeType, id?: number) =>
  `/admin/practice-sets/${PRACTICE_ACTIVITIES[type].slug}${idSegment(id)}`

/** What a hint request sends of its run: its start and the server's signature of it (both null without a run). */
const runOf = (run: HintRun | null) => ({
  runStartedAt: run?.runStartedAt ?? null,
  runSignature: run?.runSignature ?? null,
})

export const learnApi = {
  path() {
    return apiGet<LearnPath>('/students/learn/path')
  },
  guidebook(unitId: number) {
    return apiGet<Guidebook>(`/students/learn/units/${unitId}/guidebook`)
  },
  lesson(lessonId: number) {
    return apiGet<LessonPlay>(`/students/learn/lessons/${lessonId}`)
  },
  checkLesson(lessonId: number, answer: QuestionAnswer, operationId?: string) {
    return apiPost<AnswerCheck>(`/students/learn/lessons/${lessonId}/check`, answer, withOperationId(operationId))
  },
  completeLesson(lessonId: number, answers: readonly QuestionAnswer[], operationId?: string) {
    return apiPost<LessonResult>(
      `/students/learn/lessons/${lessonId}/complete`,
      { answers },
      withOperationId(operationId),
    )
  },
  /**
   * The hint for a question of an open lesson (checkpoints have none); a hint is one step. `run` is the played copy's
   * own (`LessonPlay`): the server counts the run's hints against the level's limit.
   */
  hint(lessonId: number, questionId: number, run: HintRun | null) {
    return apiPost<HintStep>(`/students/learn/lessons/${lessonId}/hint`, { questionId, ...runOf(run) })
  },
}

export const practiceApi = {
  sets(type: PracticeType) {
    return apiGet<{ sets: PracticeSetSummary[] }>(practicePath(type)).then((data) => data.sets)
  },
  set(type: PracticeType, id: number) {
    return apiGet<PracticeSet>(practicePath(type, id))
  },
  check(type: PracticeType, id: number, answer: PracticeItemAnswer, operationId?: string, expectedRevision?: string) {
    return apiPost<AnswerCheck>(`${practicePath(type, id)}/check`, answer, {
      params: { operationId, expectedRevision },
    })
  },

  checkPairs(id: number, answers: readonly PracticeItemAnswer[], operationId: string, expectedRevision: string) {
    return apiPost<{ correctByItem: Record<string, boolean> }>(
      `${practicePath('MATCHING', id)}/check-pairs`,
      { answers },
      { params: { operationId, expectedRevision } },
    )
  },
  /** Flashcards send one rating per card. Tracing sends the number of strokes drawn. */
  complete(
    type: PracticeType,
    id: number,
    answers: readonly PracticeItemAnswer[],
    strokeCount?: number,
    operationId?: string,
    expectedRevision?: string,
  ) {
    return apiPost<PracticeResult>(
      `${practicePath(type, id)}/complete`,
      { answers, strokeCount },
      { params: { operationId, expectedRevision } },
    )
  },
  /**
   * The one hint for an item; Matching names the word the student is stuck on (a board has one hint). `run` is the
   * played copy's own (`PracticeSet`): the server counts the run's hints against the level's limit.
   */
  hint(type: PracticeType, id: number, itemKey: string, run: HintRun & { readonly revision?: string }) {
    return apiPost<HintStep>(`${practicePath(type, id)}/hint`, { itemKey, ...runOf(run) }, withRevision(run.revision))
  },
  /** Typing: the words the typed pinyin spells (none until the pinyin of a word is complete). */
  candidates(id: number, itemKey: string, pinyin: string, expectedRevision?: string) {
    return apiPost<{ words: string[] }>(
      `${practicePath('TYPING', id)}/candidates`,
      { itemKey, pinyin },
      withRevision(expectedRevision),
    ).then((data) => data.words)
  },
}

export const hintApi = {
  settings() {
    return apiGet<HintSettings>('/students/hint-settings')
  },
  setMode(mode: HintMode) {
    return apiPut<HintSettings>('/students/hint-settings', { mode })
  },
}

export const mistakesApi = {
  list(source: MistakeSource | null, size: number, page = 0) {
    return apiGet<MistakeList>('/students/mistakes', { params: { source: source ?? 'all', size, page } })
  },
  review(source: MistakeSource | null = null, mistakeId?: number) {
    return apiGet<MistakeReview>('/students/mistakes/review', { params: { source: source ?? 'all', mistakeId } })
  },
  check(answer: MistakeAnswer) {
    return apiPost<AnswerCheck>('/students/mistakes/review/check', answer)
  },
  complete(answers: readonly MistakeAnswer[], operationId?: string) {
    return apiPost<MistakeReviewResult>('/students/mistakes/review/complete', { answers }, withOperationId(operationId))
  },
  /** A waiting mistake's one hint. `run` is the review's own (`MistakeReview`): its hints count against the level's limit. */
  hint(questionId: number, run: HintRun | null, expectedWrongCount?: number) {
    return apiPost<HintStep>('/students/mistakes/review/hint', { questionId, expectedWrongCount, ...runOf(run) })
  },
}

export const xpApi = {
  rewards() {
    return apiGet<RewardSummaryResponse>('/students/rewards')
  },
  today() {
    return apiGet<TodaySummary>('/students/today')
  },
  dailyGoal() {
    return apiGet<DailyGoal>('/students/daily-goal')
  },
  /** Home, Plan and Account confirm an uncertain save from the current account's stored goal. */
  setDailyGoal(dailyGoalXp: number): Promise<DailyGoal> {
    return writeWithReadback(
      () => apiPut<DailyGoal>('/students/daily-goal', { dailyGoalXp }),
      xpApi.dailyGoal,
      (saved) => saved.dailyGoalXp === dailyGoalXp,
    )
  },
  /** `month` is `yyyy-MM`; omitted for this month. */
  progress(month?: string | null) {
    return apiGet<ProgressOverview>('/students/progress/overview', { params: month ? { month } : {} })
  },
  /** The Skills card: percent and weekly change per skill, and the weakest one. */
  progressSkills() {
    return apiGet<SkillProgress>('/students/progress/skills')
  },
  /** How sure the last 7 days' Practice answers were, and how many came after a hint. */
  progressAnswers() {
    return apiGet<AnswerInsights>('/students/progress/answers')
  },
}

export const levelCheckApi = {
  /** Send all answers so far with the previous step's signed token. A null option means "I don't know yet". */
  next(startLevel: MandarinLevel | null, answers: readonly LevelCheckAnswer[], runToken?: string | null) {
    const body = runToken ? { startLevel, answers, runToken } : { startLevel, answers }
    return apiPost<LevelCheckStep>('/students/level-check/next', body)
  },
}

interface SaveOptions {
  operationId?: string
  expectedRevision?: string
}

interface PracticeLibraryQuery {
  q?: string
  type?: PracticeType | null
  status?: ContentStatus | null
  page: number
  size: number
}

// A later GET confirms the status, but the revision may belong to another editor. Only the POST can authorize Undo.
type StatusChange<T> = T & { readonly fromReadback?: true }

function readbackStatus<T>(detail: T): StatusChange<T> {
  return { ...detail, fromReadback: true }
}

// Undoing an archive restores the previous state. Restoring from the library always creates a draft.
const practiceActionStatuses: Readonly<Record<PracticeSetAction, readonly ContentStatus[]>> = {
  publish: ['PUBLISHED'],
  unpublish: ['DRAFT'],
  archive: ['ARCHIVED'],
  restore: ['DRAFT'],
  unarchive: ['PUBLISHED', 'DRAFT'],
}

export const adminLearningApi = {
  path() {
    return apiGet<AdminLearningPath>('/admin/learning-path')
  },
  unit(unitId: number) {
    return apiGet<AdminUnitDetail>(`/admin/learning-path/units/${unitId}`)
  },
  setUnitPublished(unitId: number, published: boolean, expectedUpdatedAt: string): Promise<AdminUnitDetail> {
    return writeWithReadback(
      () =>
        apiPost<AdminUnitDetail>(
          `/admin/learning-path/units/${unitId}/${published ? 'publish' : 'unpublish'}`,
          undefined,
          withUpdatedAt(expectedUpdatedAt),
        ),
      () => adminLearningApi.unit(unitId),
      (saved) => saved.unit.status === (published ? 'PUBLISHED' : 'DRAFT'),
    )
  },
  questions(page: number, size: number) {
    return apiGet<PageResponse<LevelCheckQuestionRow>>('/admin/learning-path/level-check-questions', {
      params: { page, size },
    })
  },
  question(id: number) {
    return apiGet<LevelCheckQuestionDetail>(`/admin/learning-path/level-check-questions/${id}`)
  },
  saveQuestion(id: number | null, payload: LevelCheckQuestionPayload, options: SaveOptions = {}) {
    return id === null
      ? apiPost<LevelCheckQuestionDetail>(
          '/admin/learning-path/level-check-questions',
          payload,
          withOperationId(options.operationId),
        )
      : apiPut<LevelCheckQuestionDetail>(
          `/admin/learning-path/level-check-questions/${id}`,
          payload,
          withRevision(options.expectedRevision),
        )
  },
  /** Changes just the publication status of the stored question, including Undo from the library. */
  setQuestionPublished(
    id: number,
    published: boolean,
    expectedUpdatedAt: string,
  ): Promise<StatusChange<LevelCheckQuestionDetail>> {
    return writeWithReadback(
      () =>
        apiPost<LevelCheckQuestionDetail>(
          `/admin/learning-path/level-check-questions/${id}/${published ? 'publish' : 'unpublish'}`,
          undefined,
          withUpdatedAt(expectedUpdatedAt),
        ),
      () => adminLearningApi.question(id).then(readbackStatus),
      (saved) => saved.status === (published ? 'PUBLISHED' : 'DRAFT'),
    )
  },
  practiceSets(query: PracticeLibraryQuery) {
    const params = {
      q: query.q || undefined,
      type: query.type ? PRACTICE_ACTIVITIES[query.type].slug : undefined,
      status: query.status ?? undefined,
      page: query.page,
      size: query.size,
    }
    return apiGet<PageResponse<AdminPracticeSetRow>>('/admin/practice-sets', { params })
  },
  practiceSet(type: PracticeType, id: number) {
    return apiGet<AdminPracticeSetDetail>(adminSetPath(type, id))
  },
  savePracticeSet(type: PracticeType, id: number | null, payload: PracticeSetPayload, options: SaveOptions = {}) {
    return id === null
      ? apiPost<AdminPracticeSetDetail>(adminSetPath(type), payload, withOperationId(options.operationId))
      : apiPut<AdminPracticeSetDetail>(adminSetPath(type, id), payload, withRevision(options.expectedRevision))
  },
  changePracticeSet(
    type: PracticeType,
    id: number,
    action: PracticeSetAction,
    expectedUpdatedAt: string,
  ): Promise<StatusChange<AdminPracticeSetDetail>> {
    const path = adminSetPath(type, id)
    return writeWithReadback(
      () => apiPost<AdminPracticeSetDetail>(`${path}/${action}`, undefined, withUpdatedAt(expectedUpdatedAt)),
      () => adminLearningApi.practiceSet(type, id).then(readbackStatus),
      (set) => practiceActionStatuses[action].includes(set.status),
    )
  },
}
