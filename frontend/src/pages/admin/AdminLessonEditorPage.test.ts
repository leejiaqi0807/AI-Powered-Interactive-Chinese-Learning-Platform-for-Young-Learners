import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { lessonEditorApi } from '@/api/adminClasses'
import { setAccessToken } from '@/api/http'
import { i18n } from '@/plugins/i18n'
import { apiStatusError, buttonNamed, canUnload, chooseFile, deferred, fileWithSize } from '@/test/helpers'
import { draftLesson, editorActivity, editorQuestion, editorQuiz, editorVideo } from '@/test/lessonEditorFixtures'
import { mountAtRoute } from '@/test/routes'
import type { EditorQuestion, LessonEditor } from '@/types/adminClasses'
import { SERVER_MESSAGE } from '@/utils/serverMessages'
import * as videoMetadata from '@/utils/videoMetadata'

const api = vi.hoisted(() => ({
  get: vi.fn<typeof lessonEditorApi.get>(),
  copy: vi.fn<typeof lessonEditorApi.copy>(),
  saveContent: vi.fn<typeof lessonEditorApi.saveContent>(),
  saveVideo: vi.fn<typeof lessonEditorApi.saveVideo>(),
  removeVideo: vi.fn<typeof lessonEditorApi.removeVideo>(),
  updateActivity: vi.fn<typeof lessonEditorApi.updateActivity>(),
  updateQuiz: vi.fn<typeof lessonEditorApi.updateQuiz>(),
  addQuestion: vi.fn<typeof lessonEditorApi.addQuestion>(),
  updateQuestion: vi.fn<typeof lessonEditorApi.updateQuestion>(),
  deleteQuestion: vi.fn<typeof lessonEditorApi.deleteQuestion>(),
  keepQuestion: vi.fn<typeof lessonEditorApi.keepQuestion>(),
  publish: vi.fn<typeof lessonEditorApi.publish>(),
  discardChanges: vi.fn<typeof lessonEditorApi.discardChanges>(),
  archive: vi.fn<typeof lessonEditorApi.archive>(),
  restore: vi.fn<typeof lessonEditorApi.restore>(),
}))

vi.mock('@/api/adminClasses', () => ({
  lessonEditorApi: api,
  adminQuizDraftApi: { availability: async () => ({ available: true }) },
}))

import AdminLessonEditorPage from './AdminLessonEditorPage.vue'

function question(number: number, aiDraft = false): EditorQuestion {
  return editorQuestion({
    id: 300 + number,
    number,
    text: `What does word ${number} mean?`,
    explanation: `Word ${number} means it.`,
    options: [
      { id: 3000 + number * 10, text: 'Library', correct: true, feedback: null },
      { id: 3001 + number * 10, text: 'Canteen', correct: false, feedback: 'That’s 食堂.' },
    ],
    aiDraft,
  })
}

/** Questions 1 to `count`; those numbered in `aiDrafts` are SparkBot's and nobody has checked them yet. */
function quiz(count = 5, aiDrafts: readonly number[] = []) {
  return editorQuiz({
    hintsAllowed: true,
    questions: Array.from({ length: count }, (_, index) => question(index + 1, aiDrafts.includes(index + 1))),
  })
}

/** The lessons below are in the first unit of a published class. */
const PLACE = {
  classTitle: 'Mandarin for Campus Life',
  classStatus: 'PUBLISHED',
  unitTitle: 'First Conversations',
  units: [
    { id: 70, title: 'First Conversations' },
    { id: 71, title: 'Campus Life' },
  ],
} satisfies Partial<LessonEditor>

/** A complete published lesson. */
function lesson(id = 13, overrides: Partial<LessonEditor> = {}): LessonEditor {
  const lessonQuiz = overrides.quiz === undefined ? quiz() : overrides.quiz
  const questionCount = lessonQuiz?.questions.length ?? 0
  return draftLesson({
    lessonId: id,
    ...PLACE,
    status: 'PUBLISHED',
    title: id === 13 ? 'University Life' : `Lesson ${id}`,
    keyPhrases: [{ chinese: '我是大学生。', pinyin: 'wǒ shì dàxuéshēng.', meaning: 'I’m a university student.' }],
    video: editorVideo(),
    activities: [
      editorActivity('FLASHCARDS', 1, 'University Life Phrases'),
      editorActivity('TRACING', 2, 'Trace 学 and 生', {
        characters: [{ character: '学', pinyin: 'xué', meaning: 'study' }],
      }),
      editorActivity('MATCHING', 3, 'Campus Places', {
        pairs: [
          { chinese: '图书馆', pinyin: 'túshūguǎn', meaning: 'library' },
          { chinese: '教室', pinyin: 'jiàoshì', meaning: 'classroom' },
        ],
      }),
    ],
    quiz: lessonQuiz,
    checklist: {
      videoAdded: true,
      keyPhrasesAdded: true,
      activitiesComplete: true,
      quizReady: questionCount === 5,
      pinyinComplete: true,
    },
    ...overrides,
  })
}

/** A lesson just added to a class: a draft with nothing in it yet. */
function newLesson(): LessonEditor {
  return draftLesson(PLACE)
}

function mountEditor(path = '/admin/content/classes/5/lessons/13', options?: { attachTo: HTMLElement }) {
  return mountAtRoute(AdminLessonEditorPage, path, options)
}

/** The server's answer to a change of a version that is no longer the latest. */
const CHANGED = apiStatusError(409, 'This content has changed. Reload the page to review the latest version.')

const statusLine = (wrapper: VueWrapper) => wrapper.find('[data-testid="lesson-status"]')
const publishHint = (wrapper: VueWrapper) => wrapper.find('[data-testid="publish-hint"]')
const publishButton = (wrapper: VueWrapper) => wrapper.get<HTMLButtonElement>('[data-testid="open-publish"]')
const saveDraftButton = (wrapper: VueWrapper) => wrapper.get<HTMLButtonElement>('[data-testid="save-draft"]')

async function saveTitle(wrapper: VueWrapper, title: string): Promise<void> {
  await wrapper.get('#lesson-title').setValue(title)
  await saveDraftButton(wrapper).trigger('click')
  await flushPromises()
}

async function confirmLessonPublication(wrapper: VueWrapper): Promise<void> {
  await publishButton(wrapper).trigger('click')
  await wrapper.get('[data-testid="publish-confirm"]').trigger('click')
  await flushPromises()
}

/** Chooses a recording that shows no picture: the page asks before it uploads one. */
async function chooseRecordingWithoutPicture(wrapper: VueWrapper): Promise<File> {
  vi.spyOn(videoMetadata, 'probeVideoMetadata').mockResolvedValue({ hasPicture: false, durationSeconds: 1 })
  const recording = new File(['audio'], 'notes.webm', { type: 'video/webm' })
  await chooseFile(wrapper.get('#lesson-video-file'), recording)
  await flushPromises()
  expect(wrapper.get('#lesson-video-picture').text()).toContain('notes.webm')
  return recording
}

describe('AdminLessonEditorPage', () => {
  beforeEach(() => {
    api.get.mockImplementation(async (id: number) => (id === 21 ? newLesson() : lesson(id)))
  })

  it.each(['Lesson was not found.', 'Class was not found.'])(
    'retains selectable edits without offering another save after deletion (%s)',
    async (message) => {
      api.saveContent.mockRejectedValueOnce(apiStatusError(404, message))
      const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/21')
      await saveTitle(wrapper, 'An edit to copy')
      const title = wrapper.get<HTMLInputElement>('#lesson-title').element
      expect(title.value).toBe('An edit to copy')
      expect(title.readOnly).toBe(true)
      expect(title.disabled).toBe(false)
      expect(saveDraftButton(wrapper).element.disabled).toBe(true)
      expect(wrapper.find('[data-testid="retry-save"]').exists()).toBe(false)
      expect(wrapper.get('.data-notice a').attributes('href')).toBe('/admin/content')
    },
  )

  it('opens a new draft lesson that learners can’t see, saying what publishing needs', async () => {
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/21')

    expect(wrapper.get('h1').text()).toBe('At the Hawker Stall')
    expect(wrapper.get('.breadcrumb').text()).toContain('Mandarin for Campus Life')
    // The unit is named with its place in the class, in the unit line and the Unit field.
    expect(wrapper.get('.page-header p').text()).toBe('Unit 1: First Conversations')
    expect(wrapper.findAll('#lesson-unit option').map((option) => option.text())).toEqual([
      'Unit 1: First Conversations',
      'Unit 2: Campus Life',
    ])
    expect(statusLine(wrapper).text()).toContain('Draft')
    expect(statusLine(wrapper).text()).toContain('Learners can’t see this lesson until you publish it.')
    expect(publishHint(wrapper).text()).toBe(
      'To publish, add a video, key phrases, all 3 activities and a 5-question quiz.',
    )
    expect(publishButton(wrapper).element.disabled).toBe(true)
    expect(publishButton(wrapper).attributes('aria-describedby')).toBe('lesson-publish-hint')
    expect(saveDraftButton(wrapper).element.disabled).toBe(true)
  })

  it('says how many questions the quiz still needs when the rest is there', async () => {
    api.get.mockResolvedValue(lesson(13, { status: 'DRAFT', quiz: quiz(4) }))
    const { wrapper } = await mountEditor()

    expect(publishHint(wrapper).text()).toBe('Add 1 question to publish. A lesson quiz has exactly 5.')
    expect(publishButton(wrapper).element.disabled).toBe(true)
  })

  it('validates, previews and saves the same visible title and phrase text', async () => {
    const { wrapper, router } = await mountEditor()
    const title = wrapper.get('#lesson-title')
    await title.setValue('\u200b\u2060')
    await title.trigger('blur')
    expect(title.attributes('aria-invalid')).toBe('true')
    expect(saveDraftButton(wrapper).element.disabled).toBe(true)
    expect(publishHint(wrapper).text()).toBe('Add a lesson title.')

    await title.setValue('Campus\u200b')
    await wrapper.get('.lesson-phrase-field input').setValue('我\u2060好')
    await router.push('/admin/content/classes/5/lessons/13/preview')
    await flushPromises()
    expect(wrapper.get('.lesson-preview-title').text()).toBe('Campus')
    expect(wrapper.get('.lesson-preview-sheet').text()).toContain('我好')
    await router.push('/admin/content/classes/5/lessons/13')
    await flushPromises()
    api.saveContent.mockResolvedValueOnce(lesson(13, { title: 'Campus' }))
    await saveDraftButton(wrapper).trigger('click')
    await flushPromises()
    expect(api.saveContent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: 'Campus', keyPhrases: [expect.objectContaining({ chinese: '我好' })] }),
    )
  })

  it('keeps an edited lesson with a missing title or flashcard pinyin out of the publish dialog', async () => {
    const incomplete = lesson(13, { status: 'DRAFT' })
    incomplete.activities[0]!.cards = [{ chinese: '书', pinyin: '', meaning: 'book' }]
    incomplete.checklist.pinyinComplete = false
    api.get.mockResolvedValue(incomplete)
    const { wrapper } = await mountEditor()
    await wrapper.get('#lesson-title').setValue('Revised title')
    expect(publishHint(wrapper).text()).toBe('To publish, add pinyin to every new word.')
    expect(publishButton(wrapper).element.disabled).toBe(true)

    await wrapper.get('#lesson-title').setValue(' ')
    expect(publishHint(wrapper).text()).toBe('Add a lesson title.')
    expect(publishButton(wrapper).element.disabled).toBe(true)
  })

  it('says on the unit line that learners keep the published lesson, with nothing to publish yet', async () => {
    const { wrapper } = await mountEditor()

    expect(wrapper.get('.page-header p').text()).toBe(
      'Unit 1: First Conversations · learners keep seeing the published version until you publish your edits',
    )
    expect(statusLine(wrapper).exists()).toBe(false)
    expect(wrapper.find('[data-testid="discard-changes"]').exists()).toBe(false)
    expect(wrapper.findAll('.route-tab').map((tab) => tab.text())).toEqual([
      'Content',
      'Activities3',
      'Quiz5',
      'Preview',
    ])
    expect(publishHint(wrapper).text()).toBe('No changes to publish.')
    expect(publishButton(wrapper).element.disabled).toBe(true)
  })

  it('updates only the editable copy of a phrase when Chinese composition ends', async () => {
    const source = lesson(13)
    api.get.mockResolvedValue(source)
    const { wrapper } = await mountEditor()
    const phrase = wrapper.get<HTMLInputElement>('.lesson-phrase-field input')
    await phrase.trigger('compositionstart')
    phrase.element.value = 'ni'
    await phrase.trigger('input')
    expect(saveDraftButton(wrapper).element.disabled).toBe(true)
    phrase.element.value = '你'
    await phrase.trigger('compositionend')
    expect(saveDraftButton(wrapper).element.disabled).toBe(false)
    expect(source.keyPhrases[0]!.chinese).toBe('我是大学生。')
  })

  it('saves a draft of a published lesson that learners don’t see until it is published', async () => {
    api.saveContent.mockResolvedValue(lesson(13, { title: 'University Life 2', hasUnpublishedChanges: true }))
    const { wrapper } = await mountEditor()

    await wrapper.get('#lesson-title').setValue('  University Life 2 ')
    await buttonNamed(wrapper, 'Add phrase').trigger('click')
    expect(saveDraftButton(wrapper).element.disabled).toBe(false)
    expect(publishButton(wrapper).element.disabled).toBe(false)
    await saveDraftButton(wrapper).trigger('click')
    await flushPromises()

    expect(api.saveContent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
      {
        title: 'University Life 2',
        unitId: 70,
        // The blank row added last is left out.
        keyPhrases: [{ chinese: '我是大学生。', pinyin: 'wǒ shì dàxuéshēng.', meaning: 'I’m a university student.' }],
      },
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Draft saved.')
    expect(wrapper.get('.page-header p').text()).toContain('learners keep seeing the published version')
    // The saved edits can be dropped from beside Publish.
    expect(wrapper.find('.lesson-footer [data-testid="discard-changes"]').exists()).toBe(true)
    expect(publishButton(wrapper).element.disabled).toBe(false)
  })

  it('keeps the edits on the page when a draft save cannot be confirmed, and saves again from the banner', async () => {
    api.saveContent.mockRejectedValueOnce({ request: {}, message: 'Network Error' })
    api.saveContent.mockResolvedValueOnce(lesson(13, { title: 'University Life 2', hasUnpublishedChanges: true }))
    const { wrapper } = await mountEditor(undefined, { attachTo: document.body })

    await wrapper.get('#lesson-title').setValue('University Life 2')
    saveDraftButton(wrapper).element.focus()
    await saveDraftButton(wrapper).trigger('click')
    // Emulate browser dropping focus to document.body while Save draft is disabled mid-flight.
    saveDraftButton(wrapper).element.blur()
    await flushPromises()

    const banner = wrapper.get('.data-notice')
    expect(banner.text()).toContain('We couldn’t confirm whether your draft was saved.')
    expect(banner.text()).toContain('Check your connection, then try again. Your edits are still on this page.')
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('University Life 2')
    expect(document.activeElement).toBe(saveDraftButton(wrapper).element)

    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(banner.text()).toContain('Kami belum dapat mengesahkan sama ada draf anda telah disimpan.')
    i18n.global.locale.value = 'zh-CN'
    await flushPromises()
    expect(banner.text()).toContain('暂时无法确认草稿是否已保存。')
    expect(banner.text()).toContain('请检查网络连接后重试。你的修改仍保留在此页面上。')
    expect(api.saveContent).toHaveBeenCalledOnce()
    i18n.global.locale.value = 'en'
    await flushPromises()

    const retry = wrapper.get<HTMLButtonElement>('[data-testid="retry-save"]')
    retry.element.focus()
    await retry.trigger('click')
    retry.element.blur()
    await flushPromises()
    expect(api.saveContent).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Draft saved.')
    expect(document.activeElement).toBe(publishButton(wrapper).element)
  })

  it('reads back a saved draft after its response is lost and preserves newer edits', async () => {
    const saved = deferred<LessonEditor>()
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValueOnce(new Error('response lost'))
    api.get.mockReturnValueOnce(saved.promise)

    await saveTitle(wrapper, 'Title sent')
    const title = wrapper.get<HTMLInputElement>('#lesson-title')
    await title.setValue('Further edits')
    saved.resolve(lesson(13, { title: 'Title sent', hasUnpublishedChanges: true }))
    await flushPromises()

    expect(api.saveContent).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Draft saved.')
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(title.element.value).toBe('Further edits')
    expect(saveDraftButton(wrapper).element.disabled).toBe(false)
  })

  it('goes on after its own save when neither its answer nor the lesson could be read', async () => {
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValueOnce({ request: {} }).mockRejectedValueOnce(CHANGED)
    api.get.mockRejectedValueOnce(new Error('offline'))
    await saveTitle(wrapper, 'First')
    expect(wrapper.find('.data-notice').exists()).toBe(true)

    const own = lesson(13, { title: 'First', hasUnpublishedChanges: true, updatedAt: 'own-version' })
    api.get.mockResolvedValueOnce(own)
    api.saveContent.mockResolvedValueOnce({ ...own, title: 'First and more', updatedAt: 'saved' })
    await saveTitle(wrapper, 'First and more')
    expect(api.saveContent).toHaveBeenLastCalledWith(own, expect.objectContaining({ title: 'First and more' }))
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    expect(wrapper.get('h1').text()).toBe('First and more')
  })

  it('keeps the original title saveable until a lost change is settled', async () => {
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValueOnce({ request: {} }).mockResolvedValueOnce(lesson())
    api.get.mockRejectedValueOnce(new Error('offline'))
    await saveTitle(wrapper, 'Unconfirmed title')

    await wrapper.get('#lesson-title').setValue('University Life')
    expect(saveDraftButton(wrapper).element.disabled).toBe(false)
    await saveDraftButton(wrapper).trigger('click')
    await flushPromises()
    expect(api.saveContent).toHaveBeenCalledTimes(2)
    expect(saveDraftButton(wrapper).element.disabled).toBe(true)
  })

  it('keeps a unit move made elsewhere after an unconfirmed title save', async () => {
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValueOnce({ request: {} }).mockRejectedValueOnce(CHANGED)
    api.get.mockRejectedValueOnce(new Error('offline'))
    await saveTitle(wrapper, 'First')

    api.get.mockResolvedValueOnce(lesson(13, { title: 'First', unitId: 71, updatedAt: 'moved' }))
    await saveTitle(wrapper, 'First and more')

    expect(api.saveContent).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.data-notice').text()).toContain('Review the saved version.')
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('First and more')
  })

  it('does not reuse a lost save to overwrite a later edit after discarding the draft', async () => {
    api.get.mockResolvedValueOnce(lesson(13, { hasUnpublishedChanges: true }))
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValueOnce({ request: {} })
    api.get.mockRejectedValueOnce(new Error('offline'))
    await saveTitle(wrapper, 'Campus')

    api.discardChanges.mockResolvedValueOnce(lesson(13, { updatedAt: 'discarded' }))
    await wrapper.get('[data-testid="discard-changes"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('University Life')

    // Another editor independently used the same title after the discard.
    api.saveContent.mockRejectedValueOnce(CHANGED)
    api.get.mockResolvedValueOnce(lesson(13, { title: 'Campus', updatedAt: 'theirs', hasUnpublishedChanges: true }))
    await saveTitle(wrapper, 'Campus conversations')
    expect(api.saveContent).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.data-notice').text()).toContain('Review the saved version.')
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('Campus conversations')
  })

  it.each(['Newer title', 'original'])('warns before leaving edits made after the save was sent (%s)', async (edit) => {
    const saved = deferred<LessonEditor>()
    api.saveContent.mockReturnValueOnce(saved.promise)
    const { wrapper, router } = await mountEditor()
    const title = wrapper.get<HTMLInputElement>('#lesson-title')
    const newerTitle = edit === 'original' ? title.element.value : edit
    await title.setValue('Submitted title')
    await saveDraftButton(wrapper).trigger('click')
    await title.setValue(newerTitle)

    await router.push('/admin/content/classes/5')
    expect(wrapper.get('[data-testid="confirm-dialog"] h2').text()).toBe('Leave without saving?')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')

    saved.resolve(lesson(13, { title: 'Submitted title', hasUnpublishedChanges: true }))
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Submitted title')
    expect(title.element.value).toBe(newerTitle)
    expect(saveDraftButton(wrapper).element.disabled).toBe(false)
  })

  it('shows the server’s reason when it refuses the draft', async () => {
    api.saveContent.mockRejectedValue({
      response: {
        status: 400,
        data: {
          message: SERVER_MESSAGE.VALIDATION_FAILED,
          fieldErrors: { 'keyPhrases.0.pinyin': ['Pinyin is required for every key phrase.'] },
        },
      },
    })
    const { wrapper } = await mountEditor()

    await saveTitle(wrapper, 'University Life 2')

    expect(wrapper.get('.data-notice').text()).toContain('Pinyin is required for every key phrase.')
  })

  it('publishes a complete draft after a checklist, and says learners see it now', async () => {
    api.get.mockResolvedValue(lesson(13, { status: 'DRAFT' }))
    api.publish.mockResolvedValue(lesson(13))
    // In the document, so the focus can move to the new status.
    const { wrapper } = await mountEditor(undefined, { attachTo: document.body })

    expect(publishHint(wrapper).exists()).toBe(false)
    await publishButton(wrapper).trigger('click')
    const dialog = wrapper.get('[data-testid="publish-dialog"]')
    expect(dialog.get('h2').text()).toBe('Publish “University Life”?')
    expect(dialog.findAll('.authoring-checklist li').map((row) => row.text())).toEqual([
      'Video and key phrases added',
      'All 3 activities: Flashcards, Tracing and Matching',
      'Quiz has 5 questions with correct answers; AI drafts checked',
      'Pinyin added for new words',
    ])
    expect(dialog.text()).not.toContain('saved first')
    await dialog.get('[data-testid="publish-confirm"]').trigger('click')
    await flushPromises()

    expect(api.publish).toHaveBeenCalledWith(expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }))
    expect(wrapper.find('[data-testid="publish-dialog"]').exists()).toBe(false)
    expect(statusLine(wrapper).text()).toContain('Published. Learners see this version now.')
    // The status line says it: the unit line is the unit alone.
    expect(wrapper.get('.page-header p').text()).toBe('Unit 1: First Conversations')
    expect(document.activeElement).toBe(statusLine(wrapper).element)
    // The class page is the next step.
    const openClass = statusLine(wrapper).get('[data-testid="open-class"]')
    expect(openClass.text()).toBe('Open class')
    expect(openClass.attributes('href')).toBe('/admin/content/classes/5')
  })

  it('keeps a newly published lesson in a draft class visibly pending class publication', async () => {
    api.get.mockResolvedValue(lesson(13, { status: 'DRAFT', classStatus: 'DRAFT' }))
    api.publish.mockResolvedValue(lesson(13, { status: 'PUBLISHED', classStatus: 'DRAFT' }))
    const { wrapper } = await mountEditor()
    await confirmLessonPublication(wrapper)
    expect(statusLine(wrapper).text()).toContain('Learners can open published lessons once you publish the class.')
    expect(wrapper.text()).not.toContain('Learners see this version now.')
    expect(statusLine(wrapper).get('a').attributes('href')).toBe('/admin/content/classes/5')
  })

  it('offers Open class only once the lesson was just published', async () => {
    api.get.mockResolvedValue(lesson(13, { status: 'DRAFT' }))
    const { wrapper } = await mountEditor()

    expect(wrapper.find('[data-testid="open-class"]').exists()).toBe(false)
  })

  it('uses the class that owns a linked lesson for its address and navigation', async () => {
    const { wrapper, router } = await mountEditor('/admin/content/classes/6/lessons/13/preview')
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/13/preview')
    expect(wrapper.get('.breadcrumb a[href$="/classes/5"]').text()).toBe('Mandarin for Campus Life')
  })

  it('preserves the current video until the author accepts a recording with no visible picture', async () => {
    const { wrapper } = await mountEditor()
    const recording = await chooseRecordingWithoutPicture(wrapper)

    expect(wrapper.get('.lesson-video-file strong').text()).toBe('Around the campus')
    expect(api.saveVideo).not.toHaveBeenCalled()
    api.saveVideo.mockResolvedValue(lesson(13, { video: editorVideo({ title: 'notes', durationSeconds: 1 }) }))
    await buttonNamed(wrapper, 'Upload this file anyway').trigger('click')
    await flushPromises()

    expect(videoMetadata.probeVideoMetadata).toHaveBeenCalledOnce()
    expect(api.saveVideo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
      { title: 'notes', durationSeconds: 1, file: recording },
      expect.any(AbortSignal),
      expect.any(String),
    )
    expect(wrapper.find('#lesson-video-picture').exists()).toBe(false)
  })

  it.each([
    { outcome: 'conflict', sourceVideoId: 9, saved: false },
    { outcome: 'lost response', sourceVideoId: 9, saved: true },
    { outcome: 'copy of the current recording', sourceVideoId: 8, saved: false },
  ])('checks an upload with the same name and duration after a $outcome', async ({ outcome, sourceVideoId, saved }) => {
    const { wrapper } = await mountEditor()
    const { durationSeconds, title } = editorVideo()
    vi.spyOn(videoMetadata, 'probeVideoMetadata').mockResolvedValue({ hasPicture: true, durationSeconds })
    api.saveVideo.mockRejectedValueOnce(outcome === 'conflict' ? CHANGED : new Error('response lost'))
    api.get.mockResolvedValueOnce(lesson(13, { updatedAt: 'newer', video: editorVideo({ id: 9, sourceVideoId }) }))
    await chooseFile(wrapper.get('#lesson-video-file'), new File(['data'], `${title}.mp4`, { type: 'video/mp4' }))
    await flushPromises()
    expect(api.saveVideo).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(saved)
    if (saved) expect(wrapper.find('#lesson-video-error').exists()).toBe(false)
    else expect(wrapper.get('#lesson-video-error').text()).toContain('You see the latest version now.')
  })

  it.each([
    ['  Around\u200b the campus .mp4', 'Around the campus'],
    [`${'茶'.repeat(199)} stall.mp4`, '茶'.repeat(199)],
  ])('recognises the saved title after a lost upload response (case %#)', async (name, title) => {
    const { wrapper } = await mountEditor()
    const video = editorVideo({ id: 9, title })
    vi.spyOn(videoMetadata, 'probeVideoMetadata').mockResolvedValue({ hasPicture: true, durationSeconds: 340 })
    api.saveVideo.mockRejectedValueOnce(new Error('response lost'))
    api.get.mockResolvedValueOnce(lesson(13, { updatedAt: 'newer', video }))
    const file = new File(['data'], name, { type: 'video/mp4' })
    await chooseFile(wrapper.get('#lesson-video-file'), file)
    await flushPromises()

    expect(api.saveVideo.mock.calls[0]?.[1].title).toBe(title)
    expect(wrapper.find('#lesson-video-error').exists()).toBe(false)
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(true)
  })

  it('does not confirm another editor’s matching upload when the original response was lost', async () => {
    const { wrapper } = await mountEditor()
    const { durationSeconds, title } = editorVideo()
    const newer = lesson(13, { updatedAt: 'newer', video: editorVideo({ id: 9 }) })
    vi.spyOn(videoMetadata, 'probeVideoMetadata').mockResolvedValue({ hasPicture: true, durationSeconds })
    api.saveVideo.mockRejectedValueOnce(new Error('response lost'))
    api.get.mockImplementation(async (_, operationId) => {
      if (operationId) throw CHANGED
      return newer
    })

    await chooseFile(wrapper.get('#lesson-video-file'), new File(['data'], `${title}.mp4`, { type: 'video/mp4' }))
    await flushPromises()

    expect(api.saveVideo).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    expect(wrapper.get('#lesson-video-error').text()).toContain('You see the latest version now.')
    const operationId = api.saveVideo.mock.calls[0]?.[3]
    expect(operationId).toEqual(expect.any(String))
    expect(api.get).toHaveBeenCalledWith(13, operationId)
    expect(api.get).toHaveBeenLastCalledWith(13)
  })

  it('clears the upload confirmation when saving the lesson reveals a different video', async () => {
    const { wrapper } = await mountEditor()
    await chooseRecordingWithoutPicture(wrapper)

    api.saveContent.mockResolvedValueOnce(
      lesson(13, { title: 'My title', updatedAt: 'new', video: editorVideo({ id: 9 }) }),
    )
    await saveTitle(wrapper, 'My title')
    expect(wrapper.find('#lesson-video-picture').exists()).toBe(false)
    expect(api.saveVideo).not.toHaveBeenCalled()
  })

  it('drops an unconfirmed recording when the author opens a different lesson', async () => {
    const { wrapper, router } = await mountEditor()
    await chooseRecordingWithoutPicture(wrapper)
    await router.push('/admin/content/classes/5/lessons/14')
    await flushPromises()
    expect(wrapper.find('#lesson-video-picture').exists()).toBe(false)
    expect(api.saveVideo).not.toHaveBeenCalled()
  })

  it.each(['\u200b.mp4', `${'\u3164'.repeat(200)}A.mp4`])(
    'asks for a visible video title before probing or uploading the recording (case %#)',
    async (name) => {
      const { wrapper } = await mountEditor()
      const probe = vi.spyOn(videoMetadata, 'probeVideoMetadata').mockResolvedValue(null)
      await chooseFile(wrapper.get('#lesson-video-file'), new File(['movie'], name, { type: 'video/mp4' }))
      await flushPromises()
      expect(probe).not.toHaveBeenCalled()
      expect(api.saveVideo).not.toHaveBeenCalled()
      expect(wrapper.get('#lesson-video-error').text()).toContain('Rename the file')
    },
  )

  it('refuses a video larger than the limit of its lesson and clears the error when the lesson changes', async () => {
    api.get.mockResolvedValueOnce(lesson(13, { videoUploadMaxBytes: 1024 }))
    const { wrapper, router } = await mountEditor()
    const hint = () => wrapper.get('#lesson-video-file-hint')
    const error = () => wrapper.find('#lesson-video-file-hint + [role="alert"]')
    expect(hint().text()).toBe('MP4, WebM or MOV · up to 1 KB. Learners see the file name as the video’s title.')

    await chooseFile(wrapper.get('#lesson-video-file'), fileWithSize('campus.mp4', 'video/mp4', 1025))
    expect(error().text()).toBe('The file is larger than 1 KB. Choose a smaller file.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(error().text()).toBe('Fail melebihi 1 KB. Pilih fail yang lebih kecil.')
    i18n.global.locale.value = 'en'
    expect(api.saveVideo).not.toHaveBeenCalled()

    await router.push('/admin/content/classes/5/lessons/14')
    await flushPromises()
    expect(error().exists()).toBe(false)
    expect(hint().text()).toBe('MP4, WebM or MOV · up to 200 MB. Learners see the file name as the video’s title.')
  })

  it('uploads a large MOV within the configured size limit even if its metadata stalls', async () => {
    api.get.mockResolvedValue(lesson(13, { videoUploadMaxBytes: 256 * 1024 * 1024 }))
    const { wrapper } = await mountEditor()
    const picker = wrapper.get<HTMLInputElement>('#lesson-video-file')
    expect(wrapper.get('#lesson-video-file-hint').text()).toBe(
      'MP4, WebM or MOV · up to 256 MB. Learners see the file name as the video’s title.',
    )
    expect(picker.attributes('accept')?.split(',')).toContain('.mov')
    const title = '字'.repeat(199)
    const file = fileWithSize(`${title}𠀀.mov`, 'video/quicktime', 201 * 1024 * 1024)
    const revoke = vi.fn()
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = () => 'blob:lesson-video'
        static override revokeObjectURL = revoke
      },
    )
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    api.saveVideo.mockResolvedValue(lesson())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await chooseFile(picker, file)
    expect(api.saveVideo).not.toHaveBeenCalled()
    await vi.runOnlyPendingTimersAsync()
    await flushPromises()

    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:lesson-video')
    expect(api.saveVideo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
      { title, file, durationSeconds: null },
      expect.any(AbortSignal),
      expect.any(String),
    )
  })

  it('saves unsaved edits before it publishes them', async () => {
    api.saveContent.mockResolvedValue(
      lesson(13, { title: 'University Life 2', hasUnpublishedChanges: true, updatedAt: 'saved-version' }),
    )
    api.publish.mockResolvedValue(lesson(13, { title: 'University Life 2' }))
    const { wrapper } = await mountEditor()

    await wrapper.get('#lesson-title').setValue('University Life 2')
    await publishButton(wrapper).trigger('click')
    expect(wrapper.get('[data-testid="publish-dialog"]').text()).toContain('Your unsaved edits are saved first.')
    await wrapper.get('[data-testid="publish-confirm"]').trigger('click')
    await flushPromises()

    expect(api.saveContent).toHaveBeenCalledOnce()
    // It publishes the version that the save has answered with.
    expect(api.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ updatedAt: 'saved-version' }))
    expect(statusLine(wrapper).text()).toContain('Published.')
  })

  it('requires a new review when a lost save response is followed by another edit before publication', async () => {
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValueOnce(new Error('response lost'))
    api.get.mockResolvedValueOnce(
      lesson(13, {
        title: 'Edited',
        hasUnpublishedChanges: true,
        updatedAt: 'another-version',
        quiz: { ...quiz(), hintsAllowed: false },
      }),
    )
    await wrapper.get('#lesson-title').setValue('Edited')
    await confirmLessonPublication(wrapper)
    expect(api.publish).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="publish-dialog"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast"]').text()).toContain('Review the latest lesson')
    expect(saveDraftButton(wrapper).element.disabled).toBe(true)
    expect(publishButton(wrapper).element.disabled).toBe(false)
  })

  it('does not adopt another title as the base of local edits when reading back a quiz setting', async () => {
    const { wrapper, router } = await mountEditor()
    await wrapper.get('#lesson-title').setValue('Local')
    await router.push('/admin/content/classes/5/lessons/13/quiz')
    api.updateQuiz.mockRejectedValueOnce(new Error('response lost'))
    api.get.mockResolvedValueOnce(
      lesson(13, {
        title: 'Concurrent',
        updatedAt: 'another-version',
        quiz: { ...quiz(), hintsAllowed: false },
      }),
    )
    await wrapper.get('[data-testid="quiz-hints"]').setValue(false)
    await flushPromises()
    expect(api.updateQuiz).toHaveBeenCalledOnce()
    expect(wrapper.get('[role="alert"]').text()).toContain('Review the saved version.')
    await router.push('/admin/content/classes/5/lessons/13')
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('Local')
    await saveDraftButton(wrapper).trigger('click')
    expect(api.saveContent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ updatedAt: 'lesson-version' }),
      expect.objectContaining({ title: 'Local' }),
    )
  })

  it.each(['saved', 'unknown'])(
    'stops the publish sequence after a session change during save (%s)',
    async (outcome) => {
      const save = deferred<LessonEditor>()
      api.saveContent.mockReturnValueOnce(save.promise)
      api.publish.mockResolvedValue(lesson())
      const { wrapper } = await mountEditor()
      await wrapper.get('#lesson-title').setValue('New title')
      await publishButton(wrapper).trigger('click')
      await wrapper.get('[data-testid="publish-confirm"]').trigger('click')
      expect(api.saveContent).toHaveBeenCalledOnce()
      setAccessToken('another-session')
      onTestFinished(() => setAccessToken(null))
      if (outcome === 'saved') save.resolve(lesson(13, { title: 'New title', hasUnpublishedChanges: true }))
      else save.reject(new Error('response lost'))
      await flushPromises()
      expect(api.get).toHaveBeenCalledOnce()
      expect(api.publish).not.toHaveBeenCalled()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    },
  )

  it('translates the publish failure in the open dialog without publishing again', async () => {
    api.get.mockResolvedValue(lesson(13, { status: 'DRAFT' }))
    api.publish.mockRejectedValue(new Error('offline'))
    const { wrapper } = await mountEditor()
    await confirmLessonPublication(wrapper)
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('[data-testid="publish-dialog"] [role="alert"]').text()).toBe(
      'Pelajaran tidak dapat diterbitkan.',
    )
    expect(api.publish).toHaveBeenCalledOnce()
  })

  it('keeps locally edited content while a video write is pending and then saves it on the new lesson', async () => {
    const removed = deferred<LessonEditor>()
    api.removeVideo.mockReturnValueOnce(removed.promise)
    const { wrapper } = await mountEditor()
    await wrapper.get('button[aria-label="Remove the video Around the campus"]').trigger('click')
    expect(api.removeVideo).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    await wrapper.get('#lesson-title').setValue('New title')
    expect(saveDraftButton(wrapper).element.disabled).toBe(true)
    removed.resolve(lesson(13, { video: null, hasUnpublishedChanges: true }))
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('New title')
    expect(saveDraftButton(wrapper).element.disabled).toBe(false)
    api.saveContent.mockResolvedValueOnce(lesson(13, { video: null, title: 'New title', hasUnpublishedChanges: true }))
    await saveDraftButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('New title')
    expect(wrapper.find('button[aria-label="Remove the video Around the campus"]').exists()).toBe(false)
  })

  it('disables other lesson tabs while a panel write is in flight and stays on the tab when it fails', async () => {
    const removed = deferred<LessonEditor>()
    api.removeVideo.mockReturnValueOnce(removed.promise)
    const { wrapper, router } = await mountEditor()

    await wrapper.get('button[aria-label="Remove the video Around the campus"]').trigger('click')
    expect(api.removeVideo).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    const disabledTabs = wrapper.findAll('.route-tab[aria-disabled="true"]')
    expect(disabledTabs).toHaveLength(3)

    // Programmatic tab switch is blocked immediately rather than queued to jump later.
    await router.push('/admin/content/classes/5/lessons/13/quiz')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/13')

    removed.reject(new Error('offline'))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/13')
    expect(wrapper.findAll('.route-tab[aria-disabled="true"]')).toHaveLength(0)
    expect(wrapper.get('#lesson-video-error[role="alert"]').text()).toBe('The video could not be removed.')
    i18n.global.locale.value = 'ms'
    await flushPromises()
    expect(wrapper.get('#lesson-video-error').text()).toBe('Video tidak dapat dibuang.')
    expect(api.removeVideo).toHaveBeenCalledOnce()
  })

  it('keeps the publish dialog open with the reason when publishing is refused', async () => {
    api.get.mockResolvedValue(lesson(13, { status: 'DRAFT' }))
    api.publish.mockRejectedValue(apiStatusError(400, 'Add pinyin to every new word before you publish.'))
    const { wrapper } = await mountEditor()

    await confirmLessonPublication(wrapper)

    expect(wrapper.get('[data-testid="publish-dialog"] [role="alert"]').text()).toBe(
      'Add pinyin to every new word before you publish.',
    )
    expect(statusLine(wrapper).text()).toContain('Learners can’t see this lesson until you publish it.')
  })

  it('says that question changes were left out when learners took the quiz before they were published', async () => {
    const edited = quiz()
    api.get.mockResolvedValue(lesson(13, { hasUnpublishedChanges: true, quiz: edited }))
    api.publish.mockResolvedValue(
      lesson(13, {
        quiz: {
          ...edited,
          questionsLocked: true,
          correctionsWaiting: true,
          questions: edited.questions.map((item) => (item.number === 1 ? { ...item, text: 'The old question' } : item)),
        },
      }),
    )
    const { wrapper, router } = await mountEditor()
    const reveal = vi.spyOn(Element.prototype, 'scrollIntoView')
    await confirmLessonPublication(wrapper)
    // Publish is at the end of the page and the notice at its top.
    expect(reveal.mock.contexts).toEqual([wrapper.get('.data-notice').element])
    expect(wrapper.get('.data-notice').text()).toContain('Your question changes weren’t published.')
    expect(wrapper.get('.data-notice').text()).toContain('copy the lesson as a new draft')
    expect(statusLine(wrapper).exists()).toBe(false)

    // They are kept for the copy, and can still be dropped.
    expect(publishHint(wrapper).text()).toContain('The Quiz tab says how to use your question changes.')
    expect(wrapper.find('[data-testid="discard-changes"]').exists()).toBe(true)
    await router.push('/admin/content/classes/5/lessons/13/quiz')
    await flushPromises()
    expect(wrapper.get('[data-testid="corrections-waiting"]').text()).toContain('The copy will have them.')
    expect(wrapper.find('[data-testid="copy-lesson"]').exists()).toBe(true)
  })

  it('confirms the last attempt after a version conflict followed by a lost reply', async () => {
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValueOnce(CHANGED).mockRejectedValueOnce(new Error('response lost'))
    api.get
      .mockResolvedValueOnce(lesson(13, { updatedAt: 'theirs' }))
      .mockResolvedValueOnce(lesson(13, { title: 'My title', updatedAt: 'mine', hasUnpublishedChanges: true }))
    await saveTitle(wrapper, 'My title')
    expect(api.saveContent).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Draft saved.')
    expect(saveDraftButton(wrapper).element.disabled).toBe(true)
  })

  it('stops after one retry even when another unrelated edit arrives', async () => {
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValue(CHANGED)
    api.get
      .mockResolvedValueOnce(lesson(13, { updatedAt: 'first edit' }))
      .mockResolvedValueOnce(lesson(13, { updatedAt: 'second edit' }))
    await saveTitle(wrapper, 'My title')
    expect(api.saveContent).toHaveBeenCalledTimes(2)
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('My title')
    expect(saveDraftButton(wrapper).element.disabled).toBe(false)
    expect(wrapper.find('[data-testid="retry-save"]').exists()).toBe(true)
  })

  it('saves a draft of a lesson that was changed elsewhere, as long as nobody else wrote what it replaces', async () => {
    const { wrapper } = await mountEditor()
    api.saveContent
      .mockRejectedValueOnce(CHANGED)
      .mockResolvedValueOnce(lesson(13, { title: 'My title', hasUnpublishedChanges: true, updatedAt: 'mine' }))
    api.get.mockResolvedValueOnce(lesson(13, { updatedAt: 'theirs', quiz: { ...quiz(), hintsAllowed: false } }))
    await saveTitle(wrapper, 'My title')

    expect(api.saveContent.mock.calls.map((call) => call[0].updatedAt)).toEqual(['lesson-version', 'theirs'])
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Draft saved.')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    // The same text changed on both sides: nothing is overwritten, and trying again would not help.
    api.saveContent.mockRejectedValueOnce(CHANGED)
    api.get.mockResolvedValueOnce(lesson(13, { title: 'Their title', updatedAt: 'theirs again' }))
    await saveTitle(wrapper, 'My newer title')
    expect(api.saveContent).toHaveBeenCalledTimes(3)
    expect(wrapper.get('.data-notice').text()).toContain('Review the saved version.')
    expect(wrapper.find('[data-testid="retry-save"]').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('My newer title')
  })

  it('reviews the saved version field by field and saves the kept edits over it', async () => {
    const { wrapper } = await mountEditor(undefined, { attachTo: document.body })
    api.saveContent.mockRejectedValueOnce(CHANGED)
    const theirs = lesson(13, { title: 'Their title', updatedAt: 'theirs' })
    api.get.mockResolvedValueOnce(theirs)
    await wrapper.get('[aria-label="Phrase 1: Meaning"]').setValue('My meaning')
    await saveTitle(wrapper, 'My title')

    // The first try cannot read the lesson: the edits and the way on stay.
    api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(theirs)
    await wrapper.get('[data-testid="review-saved"]').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('My title')
    await wrapper.get('[data-testid="review-saved"]').trigger('click')
    await flushPromises()

    const title = wrapper.get<HTMLInputElement>('#lesson-title').element
    expect(title.value).toBe('Their title')
    expect(document.activeElement).toBe(title)
    expect(wrapper.find('.data-notice').exists()).toBe(false)
    api.saveContent.mockResolvedValueOnce(theirs)
    await saveDraftButton(wrapper).trigger('click')
    await flushPromises()
    expect(api.saveContent).toHaveBeenLastCalledWith(theirs, {
      title: 'Their title',
      unitId: 70,
      keyPhrases: [expect.objectContaining({ meaning: 'My meaning' })],
    })
  })

  it('shows a lesson archived elsewhere only once the admin has had the chance to copy the edits', async () => {
    const { wrapper } = await mountEditor()
    const archived = lesson(13, { status: 'ARCHIVED', editable: false, updatedAt: 'theirs' })
    api.saveContent.mockRejectedValueOnce(CHANGED)
    api.get.mockResolvedValueOnce(archived).mockResolvedValueOnce(archived)
    await saveTitle(wrapper, 'My title')
    expect(wrapper.get('.data-notice').text()).toContain('This lesson can no longer be edited')
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('My title')

    await wrapper.get('[data-testid="review-saved"]').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('University Life')
    expect(wrapper.find('[data-testid="restore-lesson"]').exists()).toBe(true)
  })

  it('closes the publish dialog when the edits to publish collide with a version from elsewhere', async () => {
    const { wrapper } = await mountEditor()
    api.saveContent.mockRejectedValueOnce(CHANGED)
    api.get.mockResolvedValueOnce(lesson(13, { title: 'Their title', updatedAt: 'theirs' }))
    await wrapper.get('#lesson-title').setValue('My title')
    await confirmLessonPublication(wrapper)
    expect(wrapper.find('[data-testid="publish-dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="review-saved"]').exists()).toBe(true)
    expect(api.publish).not.toHaveBeenCalled()
  })

  it.each([
    ['publish', 'open-publish', 'publish-confirm', 'publish-dialog'],
    ['discardChanges', 'discard-changes', 'confirm-dialog-confirm', 'confirm-dialog'],
  ] as const)('shows what was changed elsewhere before it lets the admin %s', async (action, open, confirm, dialog) => {
    api.get.mockResolvedValueOnce(lesson(13, { hasUnpublishedChanges: true }))
    const { wrapper } = await mountEditor()
    api[action].mockRejectedValueOnce(CHANGED).mockResolvedValueOnce(lesson())
    api.get.mockResolvedValueOnce(
      lesson(13, { title: 'Their title', hasUnpublishedChanges: true, updatedAt: 'theirs' }),
    )
    await wrapper.get(`[data-testid="${open}"]`).trigger('click')
    await wrapper.get(`[data-testid="${confirm}"]`).trigger('click')
    await flushPromises()

    expect(api[action]).toHaveBeenCalledOnce()
    expect(wrapper.get(`[data-testid="${dialog}"] [role="alert"]`).text()).toContain('You see the latest version now.')
    expect(wrapper.get('h1').text()).toBe('Their title')
    await wrapper.get(`[data-testid="${confirm}"]`).trigger('click')
    await flushPromises()
    expect(api[action]).toHaveBeenLastCalledWith(expect.objectContaining({ updatedAt: 'theirs' }))
    expect(wrapper.find(`[data-testid="${dialog}"]`).exists()).toBe(false)
  })

  it.each([
    ['publish', 'open-publish', 'publish-confirm', 'publish-dialog'],
    ['discardChanges', 'discard-changes', 'confirm-dialog-confirm', 'confirm-dialog'],
  ] as const)(
    'closes the dialog when another admin archived the lesson before %s',
    async (action, open, confirm, dialog) => {
      api.get.mockResolvedValueOnce(lesson(13, { hasUnpublishedChanges: true }))
      const { wrapper } = await mountEditor()
      api[action].mockRejectedValueOnce(CHANGED)
      api.get.mockResolvedValueOnce(lesson(13, { status: 'ARCHIVED', editable: false, updatedAt: 'theirs' }))
      await wrapper.get(`[data-testid="${open}"]`).trigger('click')
      await wrapper.get(`[data-testid="${confirm}"]`).trigger('click')
      await flushPromises()

      expect(api[action]).toHaveBeenCalledOnce()
      expect(wrapper.find(`[data-testid="${dialog}"]`).exists()).toBe(false)
      expect(wrapper.get('.data-notice').text()).toContain('You see the latest version now.')
      expect(wrapper.find('[data-testid="restore-lesson"]').exists()).toBe(true)
    },
  )

  it('offers no retry of a restore once another admin archived the class', async () => {
    api.get
      .mockResolvedValueOnce(lesson(13, { status: 'ARCHIVED', editable: false }))
      .mockResolvedValueOnce(
        lesson(13, { status: 'ARCHIVED', editable: false, classStatus: 'ARCHIVED', updatedAt: 'theirs' }),
      )
    api.restore.mockRejectedValueOnce(CHANGED)
    const { wrapper } = await mountEditor()
    await wrapper.get('[data-testid="restore-lesson"]').trigger('click')
    await flushPromises()

    const notice = wrapper.get('.data-notice')
    expect(notice.text()).toContain('You see the latest version now.')
    expect(notice.find('button').exists()).toBe(false)
  })

  it('withdraws the publish checklist when a concurrent edit leaves the quiz incomplete', async () => {
    api.get.mockResolvedValueOnce(lesson(13, { hasUnpublishedChanges: true }))
    const { wrapper } = await mountEditor()
    api.publish.mockRejectedValueOnce(CHANGED)
    api.get.mockResolvedValueOnce(lesson(13, { quiz: quiz(4), hasUnpublishedChanges: true, updatedAt: 'theirs' }))

    await confirmLessonPublication(wrapper)

    expect(api.publish).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="publish-dialog"]').exists()).toBe(false)
    expect(wrapper.get('.data-notice').text()).toContain('You see the latest version now.')
    expect(publishHint(wrapper).text()).toContain('Add 1 question to publish.')
    expect(publishButton(wrapper).element.disabled).toBe(true)
    expect(wrapper.find('[data-testid="discard-changes"]').exists()).toBe(true)
  })

  it.each([
    ['publish', 'conflict'],
    ['publish', 'lost response'],
    ['discardChanges', 'conflict'],
    ['discardChanges', 'lost response'],
  ] as const)(
    'does not confirm %s after a %s when another admin has just decided the opposite',
    async (action, outcome) => {
      const publishing = action === 'publish'
      const now = publishing ? 'The published title' : 'My title'
      api.get.mockResolvedValueOnce(lesson(13, { title: 'My title', hasUnpublishedChanges: true }))
      const { wrapper } = await mountEditor()
      api[action].mockRejectedValueOnce(outcome === 'conflict' ? CHANGED : new Error('response lost'))
      api.get.mockResolvedValueOnce(lesson(13, { title: now, updatedAt: 'theirs' }))
      if (publishing) await confirmLessonPublication(wrapper)
      else {
        await wrapper.get('[data-testid="discard-changes"]').trigger('click')
        await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
        await flushPromises()
      }
      const dialog = publishing ? 'publish-dialog' : 'confirm-dialog'
      expect(wrapper.find(`[data-testid="${dialog}"]`).exists()).toBe(false)
      expect(wrapper.get('.data-notice').text()).toContain('You see the latest version now.')
      expect(publishButton(wrapper).element.disabled).toBe(true)
      expect(wrapper.find('[data-testid="discard-changes"]').exists()).toBe(false)
      expect(wrapper.text()).not.toMatch(/Published\. Learners|Changes discarded\./)
      expect(wrapper.get('h1').text()).toBe(now)
    },
  )

  it.each([
    ['open-publish', 'publish-dialog'],
    ['discard-changes', 'confirm-dialog'],
    ['archive-lesson', 'confirm-dialog'],
  ])('requires fresh confirmation of %s when a preview refresh changes the lesson', async (open, dialog) => {
    api.get.mockResolvedValueOnce(lesson(13, { hasUnpublishedChanges: true }))
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/preview')
    const preview = deferred<LessonEditor>()
    api.get.mockReturnValueOnce(preview.promise)
    wrapper.getComponent({ name: 'LessonVideo' }).vm.$emit('unavailable')
    await wrapper.get(`[data-testid="${open}"]`).trigger('click')
    expect(wrapper.find(`[data-testid="${dialog}"]`).exists()).toBe(true)

    preview.resolve(lesson(13, { updatedAt: 'newer', title: 'Their title', hasUnpublishedChanges: true }))
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Their title')
    expect(wrapper.find(`[data-testid="${dialog}"]`).exists()).toBe(false)
    expect(wrapper.get('.data-notice').text()).toContain('You see the latest version now.')
  })

  it.each([
    ['activities', 'open-publish', 'publish-dialog', true],
    ['quiz', 'discard-changes', 'confirm-dialog', true],
    ['activities', 'archive-lesson', 'confirm-dialog', true],
    ['quiz', 'open-publish', 'publish-dialog', false],
  ] as const)('handles %s drawer readback during %s (%s, changed = %s)', async (tab, open, dialog, changed) => {
    const original = lesson(13, { hasUnpublishedChanges: true })
    api.get.mockResolvedValueOnce(original)
    const { wrapper } = await mountEditor(`/admin/content/classes/5/lessons/13/${tab}`)
    const readback = deferred<LessonEditor>()
    api.get.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(readback.promise)
    if (tab === 'activities') {
      api.updateActivity.mockRejectedValueOnce(new Error('response lost'))
      await wrapper.get('button[aria-label="Edit Campus Places"]').trigger('click')
      await wrapper.get('[data-testid="activity-title"]').setValue('New places')
    } else {
      api.updateQuestion.mockRejectedValueOnce(new Error('response lost'))
      await wrapper.get('button[aria-label="Edit question 1"]').trigger('click')
      await wrapper.get('[role="dialog"] textarea').setValue('New question')
    }
    await wrapper.get('[role="dialog"] form').trigger('submit')
    await flushPromises()
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenCalledTimes(3)
    await wrapper.get(`[data-testid="${open}"]`).trigger('click')
    expect(wrapper.find(`[data-testid="${dialog}"]`).exists()).toBe(true)
    readback.resolve(changed ? { ...original, title: 'Another version', updatedAt: 'newer' } : { ...original })
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe(changed ? 'Another version' : original.title)
    expect(wrapper.find(`[data-testid="${dialog}"]`).exists()).toBe(!changed)
    if (changed) expect(wrapper.get('.data-notice').text()).toContain('You see the latest version now.')
  })

  it.each([{ classStatus: 'ARCHIVED', editable: false }, { quiz: { ...quiz(), questionsLocked: true } }] as const)(
    'requires a fresh publish decision after a class or quiz change (case %#)',
    async (change) => {
      const original = lesson(13, { hasUnpublishedChanges: true })
      api.get.mockResolvedValueOnce(original)
      const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/preview')
      const refresh = deferred<LessonEditor>()
      api.get.mockReturnValueOnce(refresh.promise)
      wrapper.getComponent({ name: 'LessonVideo' }).vm.$emit('unavailable')
      await publishButton(wrapper).trigger('click')
      expect(wrapper.find('[data-testid="publish-dialog"]').exists()).toBe(true)
      refresh.resolve({ ...original, ...change })
      await flushPromises()
      expect(wrapper.find('[data-testid="publish-dialog"]').exists()).toBe(false)
      expect(wrapper.get('.data-notice').text()).toContain('You see the latest version now.')
    },
  )

  it.each(['conflict', 'lost response'])(
    'does not report a publication after a %s when a different recording has the same title and length',
    async (outcome) => {
      api.get.mockResolvedValueOnce(lesson(13, { hasUnpublishedChanges: true }))
      const { wrapper } = await mountEditor()
      api.publish.mockRejectedValueOnce(outcome === 'conflict' ? CHANGED : new Error('response lost'))
      api.get.mockResolvedValueOnce(lesson(13, { updatedAt: 'theirs', video: editorVideo({ id: 9 }) }))
      await confirmLessonPublication(wrapper)
      expect(api.publish).toHaveBeenCalledOnce()
      expect(wrapper.find('[data-testid="publish-dialog"]').exists()).toBe(false)
      expect(wrapper.get('.data-notice').text()).toContain('You see the latest version now.')
      expect(publishButton(wrapper).element.disabled).toBe(true)
      expect(wrapper.text()).not.toContain('Published. Learners')
    },
  )

  it('ignores a stale video refresh that arrives after publishing a newer lesson', async () => {
    api.get.mockResolvedValueOnce(lesson(13, { hasUnpublishedChanges: true }))
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/preview')
    const preview = deferred<LessonEditor>()
    api.get.mockReturnValueOnce(preview.promise)
    wrapper.getComponent({ name: 'LessonVideo' }).vm.$emit('unavailable')
    api.publish.mockResolvedValueOnce(lesson(13, { updatedAt: 'published' }))
    await confirmLessonPublication(wrapper)
    preview.resolve(lesson(13, { updatedAt: 'before publish', title: 'Old title', hasUnpublishedChanges: true }))
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('University Life')
    expect(statusLine(wrapper).text()).toContain('Published.')
  })

  it('closes a removal prompt if a preview refresh finds a different recording with the same title', async () => {
    const { wrapper, router } = await mountEditor('/admin/content/classes/5/lessons/13/preview')
    const refreshed = deferred<LessonEditor>()
    api.get.mockReturnValueOnce(refreshed.promise)
    wrapper.getComponent({ name: 'LessonVideo' }).vm.$emit('unavailable')
    await router.push('/admin/content/classes/5/lessons/13')
    await flushPromises()
    await wrapper.get('button[aria-label="Remove the video Around the campus"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(true)

    refreshed.resolve(lesson(13, { updatedAt: 'replaced', video: editorVideo({ id: 9 }) }))
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(api.removeVideo).not.toHaveBeenCalled()
  })

  it('shows the version there is now when the recording in an open preview is gone', async () => {
    api.get.mockResolvedValueOnce(lesson())
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/preview')
    api.get.mockResolvedValueOnce(
      lesson(13, { updatedAt: 'theirs', hasUnpublishedChanges: true, video: editorVideo({ id: 9 }) }),
    )
    wrapper.getComponent({ name: 'LessonVideo' }).vm.$emit('unavailable')
    await flushPromises()
    expect(wrapper.getComponent({ name: 'LessonVideo' }).props('video')).toMatchObject({ id: 9 })
    expect(wrapper.get('.data-notice').text()).toContain('You see the latest version now.')

    // Nothing has changed: the player keeps its own error, with Retry.
    api.get.mockResolvedValueOnce(lesson(13, { updatedAt: 'theirs', video: editorVideo({ id: 9 }) }))
    wrapper.getComponent({ name: 'LessonVideo' }).vm.$emit('unavailable')
    await flushPromises()
    expect(api.get).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['publish', 'open-publish', 'publish-confirm', lesson(13, { hasUnpublishedChanges: true }), lesson(), 'Published.'],
    [
      'archive',
      'archive-lesson',
      'confirm-dialog-confirm',
      lesson(),
      lesson(13, { status: 'ARCHIVED', editable: false }),
      'Lesson archived.',
    ],
  ] as const)(
    'shows that %s was done although its answer was lost',
    async (action, open, confirm, before, after, text) => {
      api.get.mockResolvedValueOnce(before).mockResolvedValueOnce({ ...after, updatedAt: 'later' })
      api[action].mockRejectedValueOnce(new Error('response lost'))
      const { wrapper } = await mountEditor()
      await wrapper.get(`[data-testid="${open}"]`).trigger('click')
      await wrapper.get(`[data-testid="${confirm}"]`).trigger('click')
      await flushPromises()
      expect(api[action]).toHaveBeenCalledOnce()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.text()).toContain(text)
    },
  )

  it('puts a deleted question back into the lesson as it is now', async () => {
    const left = lesson(13, { hasUnpublishedChanges: true, quiz: quiz(4), updatedAt: 'after-delete' })
    api.deleteQuestion.mockResolvedValue(left)
    api.addQuestion.mockRejectedValueOnce(CHANGED).mockResolvedValueOnce(lesson())
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/quiz')
    await wrapper.get('button[aria-label="Delete question 5"]').trigger('click')
    await flushPromises()
    api.get.mockResolvedValueOnce({ ...left, updatedAt: 'theirs' })
    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()
    expect(api.addQuestion.mock.calls.map((call) => call[0].updatedAt)).toEqual(['after-delete', 'theirs'])
    expect(wrapper.findAll('[data-testid="quiz-question"]')).toHaveLength(5)
  })

  it.each(['A new recording', 'Around the campus'])(
    'shows the replacement recording "%s" without removing it',
    async (title) => {
      const { wrapper } = await mountEditor()
      api.removeVideo.mockRejectedValueOnce(CHANGED)
      api.get.mockResolvedValueOnce(lesson(13, { updatedAt: 'replaced', video: editorVideo({ id: 9, title }) }))
      await wrapper.get('button[aria-label="Remove the video Around the campus"]').trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
      await flushPromises()
      expect(api.removeVideo).toHaveBeenCalledOnce()
      expect(wrapper.get('#lesson-video-error').text()).toContain('You see the latest version now.')
      expect(wrapper.get('.lesson-video-file').text()).toContain(title)
    },
  )

  it('says from the start that a full class has no place for another published lesson', async () => {
    api.get.mockResolvedValue({ ...newLesson(), classFull: true })
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/21')
    expect(statusLine(wrapper).text()).toContain('This class already has 6 published lessons. Archive one before')
  })

  it.each(['discard-changes', 'archive-lesson'])('warns before %s that unsaved edits go too', async (action) => {
    api.get.mockResolvedValue(lesson(13, { hasUnpublishedChanges: true }))
    const { wrapper } = await mountEditor()
    await wrapper.get(`[data-testid="${action}"]`).trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).not.toContain('Your unsaved edits')
    await wrapper.get('#lesson-title').setValue('Typed, not saved')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Your unsaved edits on this page')
  })

  it('discards the unpublished changes of a published lesson after asking', async () => {
    api.get.mockResolvedValue(lesson(13, { title: 'University Life 2', hasUnpublishedChanges: true }))
    api.discardChanges.mockResolvedValue(lesson(13))
    const { wrapper } = await mountEditor()

    await wrapper.get('[data-testid="discard-changes"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"]').text()).toContain('Discard your changes?')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(api.discardChanges).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Changes discarded.')
    expect(wrapper.get('h1').text()).toBe('University Life')
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('University Life')
    expect(statusLine(wrapper).exists()).toBe(false)
  })

  it('asks before leaving with unsaved edits, and leaves only when told', async () => {
    const { wrapper, router } = await mountEditor()
    await wrapper.get('#lesson-title').setValue('University Life 2')

    // The other tabs keep the form: no question.
    await router.push('/admin/content/classes/5/lessons/13/quiz')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/13/quiz')

    await router.push('/admin/content/classes/5')
    await flushPromises()
    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.get('h2').text()).toBe('Leave without saving?')
    expect(dialog.text()).toContain(
      'This lesson has changes you haven’t saved. Keep editing to save a draft, or leave and lose them.',
    )
    expect(wrapper.get('[data-testid="confirm-dialog-cancel"]').text()).toBe('Keep editing')
    expect(wrapper.get('[data-testid="confirm-dialog-confirm"]').text()).toBe('Leave without saving')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/13/quiz')

    await router.push('/admin/content/classes/5')
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5')
    expect(api.saveContent).not.toHaveBeenCalled()
  })

  it('asks before the breadcrumb leaves for Classes with unsaved edits', async () => {
    const { wrapper, router } = await mountEditor()
    await wrapper.get('#lesson-title').setValue('University Life 2')

    const classes = wrapper.get('.breadcrumb a')
    expect(classes.text()).toBe('Classes')
    await classes.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/13')
    expect(wrapper.get('[data-testid="confirm-dialog"] h2').text()).toBe('Leave without saving?')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content')
  })

  it('keeps a question draft through a cancelled close and asks once before switching tabs', async () => {
    const path = '/admin/content/classes/5/lessons/13'
    const { wrapper, router } = await mountEditor(path)
    await wrapper.get('#lesson-title').setValue('Unsaved lesson')
    await router.push(path + '/quiz')
    await wrapper.get('button[aria-label="Edit question 1"]').trigger('click')
    await wrapper.get('textarea').setValue('Unsaved question')
    await wrapper.get('.overlay-header button').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Unsaved question')
    await router.push(path)
    expect(router.currentRoute.value.path).toBe(path + '/quiz')
    expect(wrapper.findAll('[data-testid="confirm-dialog"]')).toHaveLength(1)
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(path)
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('Unsaved lesson')
  })

  it('protects activity rows on unload and close without prompting after a complete revert', async () => {
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/activities')
    await wrapper.get('button[aria-label="Edit Campus Places"]').trigger('click')
    const field = wrapper.get<HTMLInputElement>('.lesson-rows-grid input')
    const original = field.element.value
    await field.setValue('修改')
    expect(canUnload()).toBe(false)
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(field.element.value).toBe('修改')
    await field.setValue(original)
    await buttonNamed(wrapper, 'Cancel').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="activity-drawer"]').exists()).toBe(false)
    expect(canUnload()).toBe(true)
  })

  it('deletes a question at once and puts it back in its place with Undo', async () => {
    const full = lesson(13, { hasUnpublishedChanges: true })
    api.get.mockResolvedValue(full)
    api.deleteQuestion.mockResolvedValue(lesson(13, { hasUnpublishedChanges: true, quiz: quiz(4) }))
    api.addQuestion.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(full)
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/quiz')

    await wrapper.get('button[aria-label="Delete question 5"]').trigger('click')
    await flushPromises()

    expect(api.deleteQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
      305,
    )
    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.text()).toContain('Question 5 deleted.')
    expect(publishHint(wrapper).text()).toBe('Add 1 question to publish. A lesson quiz has exactly 5.')

    // The first try does not reach the server.
    api.get.mockResolvedValue(lesson(13, { hasUnpublishedChanges: true, quiz: quiz(4) }))
    await toast.get('.toast-action').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="retry-save"]').trigger('click')
    await flushPromises()
    expect(api.addQuestion.mock.calls[0]).toEqual(api.addQuestion.mock.calls[1])
    expect(api.addQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
      3,
      {
        questionType: 'MULTIPLE_CHOICE',
        questionText: 'What does word 5 mean?',
        points: 2,
        correctAnswerText: null,
        explanation: 'Word 5 means it.',
        hint: null,
        audioUrl: null,
        imageUrl: null,
        options: [
          { optionText: 'Library', correctOption: true, feedback: null },
          { optionText: 'Canteen', correctOption: false, feedback: 'That’s 食堂.' },
        ],
        aiDraft: false,
        position: 5,
      },
      expect.any(String),
    )
    expect(wrapper.findAll('[data-testid="quiz-question"]')).toHaveLength(5)
  })

  it('lets the admin keep or explicitly leave unconfirmed AI questions when switching tabs', async () => {
    api.get.mockResolvedValue(lesson(13, { status: 'DRAFT', quiz: quiz(4) }))
    api.addQuestion.mockRejectedValueOnce(new Error('lost reply'))
    const path = '/admin/content/classes/5/lessons/13'
    const { wrapper, router } = await mountEditor(path + '/quiz')
    wrapper.findComponent({ name: 'AdminQuizDraftPanel' }).vm.$emit('quiz-draft', {
      title: 'Food',
      status: 'SUCCESS',
      questions: [
        {
          questionText: 'What does 茶 mean?',
          questionType: 'MULTIPLE_CHOICE',
          options: ['tea', 'milk'],
          correctAnswer: 'tea',
        },
      ],
    })
    await flushPromises()
    await router.push(path + '/activities')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(path + '/quiz')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.text()).toContain('Questions awaiting confirmation: 1.')
    await router.push(path + '/activities')
    await flushPromises()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(path + '/activities')
    await router.push(path + '/quiz')
    await flushPromises()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Questions awaiting confirmation')
  })

  it('puts a deleted AI draft back as one, so publishing still waits for it', async () => {
    const full = lesson(13, { status: 'DRAFT', quiz: quiz(5, [5]) })
    api.get.mockResolvedValue(full)
    api.deleteQuestion.mockResolvedValue(lesson(13, { status: 'DRAFT', quiz: quiz(4) }))
    api.addQuestion.mockResolvedValue(full)
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/quiz')

    await wrapper.get('button[aria-label="Delete question 5"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="toast"] .toast-action').trigger('click')
    await flushPromises()

    expect(api.addQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
      3,
      expect.objectContaining({ aiDraft: true, position: 5 }),
      expect.any(String),
    )
    expect(publishHint(wrapper).text()).toBe('Check the AI draft (question 5) before you publish: Keep it or Edit it.')
  })

  it('waits to publish until every AI draft is kept or edited', async () => {
    api.get.mockResolvedValue(lesson(13, { status: 'DRAFT', quiz: quiz(5, [4, 5]) }))
    api.keepQuestion
      .mockResolvedValueOnce(lesson(13, { status: 'DRAFT', quiz: quiz(5, [5]) }))
      .mockResolvedValueOnce(lesson(13, { status: 'DRAFT' }))
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/quiz')

    expect(publishHint(wrapper).text()).toBe(
      'Check the AI drafts (questions 4 and 5) before you publish: Keep or Edit each one.',
    )
    expect(publishButton(wrapper).element.disabled).toBe(true)

    await wrapper.get('button[aria-label="Keep question 4"]').trigger('click')
    await flushPromises()
    expect(api.keepQuestion).toHaveBeenLastCalledWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
      304,
    )
    expect(publishHint(wrapper).text()).toBe('Check the AI draft (question 5) before you publish: Keep it or Edit it.')
    expect(publishButton(wrapper).element.disabled).toBe(true)

    await wrapper.get('button[aria-label="Keep question 5"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="ai-draft-tag"]').exists()).toBe(false)
    expect(publishHint(wrapper).exists()).toBe(false)
    expect(publishButton(wrapper).element.disabled).toBe(false)
    await publishButton(wrapper).trigger('click')
    expect(wrapper.get('[data-testid="publish-dialog"]').text()).toContain('AI drafts checked')
  })

  it.each([true, false])('keeps lesson edits until the save settles before leaving (saved: %s)', async (success) => {
    const saved = deferred<LessonEditor>()
    api.saveContent.mockReturnValueOnce(saved.promise)
    const { wrapper, router } = await mountEditor()
    const source = router.currentRoute.value.fullPath
    const target = '/admin/content/classes/5/lessons/14'
    await wrapper.get('#lesson-title').setValue('University Life 2')
    await saveDraftButton(wrapper).trigger('click')

    const navigation = router.push(target)
    await flushPromises()
    if (success) saved.resolve(lesson(13, { title: 'University Life 2', hasUnpublishedChanges: true }))
    else saved.reject(new Error('save failed'))
    await navigation
    await flushPromises()

    expect(api.saveContent).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe(success ? target : source)
    if (success) {
      expect(wrapper.get('h1').text()).toBe('Lesson 14')
      expect(wrapper.find('[data-testid="toast"]').exists()).toBe(false)
    } else {
      expect(wrapper.get<HTMLInputElement>('#lesson-title').element.value).toBe('University Life 2')
      expect(saveDraftButton(wrapper).element.disabled).toBe(false)
      expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    }
  })

  it('points an empty lesson to Content even when quiz settings already exist', async () => {
    api.get.mockResolvedValue(draftLesson({ quiz: quiz(0) }))
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/21/preview')

    expect(wrapper.text()).toContain('Nothing to preview yet')
    expect(wrapper.text()).toContain('Add lesson content, an activity or a quiz question to start the preview.')
    const goToContent = wrapper.get('.state-panel a')
    expect(goToContent.text()).toBe('Go to Content')
    expect(goToContent.attributes('href')).toBe('/admin/content/classes/5/lessons/21')
  })

  it.each<[string, Partial<LessonEditor>, string]>([
    ['activity', { activities: [editorActivity('FLASHCARDS', 1, 'Campus greetings')] }, 'Campus greetings'],
    ['quiz', { quiz: quiz(1) }, '1 question'],
  ])('previews a saved %s before a video or key phrases have been added', async (_, parts, expected) => {
    api.get.mockResolvedValue(draftLesson(parts))
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/21/preview')

    expect(wrapper.get('.lesson-preview-sheet').text()).toContain(expected)
    expect(wrapper.find('.state-panel').exists()).toBe(false)
    expect(wrapper.findAll('.lesson-preview-section h3').map((heading) => heading.text())).not.toContain('Content')
    expect(publishButton(wrapper).element.disabled).toBe(true)
  })

  it('previews the lesson as learners will see it, with the edits typed so far and nothing that starts', async () => {
    const { wrapper, router } = await mountEditor()
    await wrapper.get('#lesson-title').setValue('University Life 2')

    await router.push('/admin/content/classes/5/lessons/13/preview')
    await flushPromises()

    expect(wrapper.text()).toContain('Learner view, including unpublished changes.')
    expect(wrapper.get('.lesson-preview-title').text()).toBe('University Life 2')
    expect(wrapper.text()).toContain('Mandarin for Campus Life · Unit 1: First Conversations')
    expect(wrapper.text()).toContain('3 activities · lesson quiz')
    expect(wrapper.text()).toContain('Activity 2 · Tracing')
    expect(wrapper.text()).toContain('5 questions')
    expect(buttonNamed(wrapper, 'Start quiz').element.disabled).toBe(true)
    // An empty card list selects the lesson’s key phrases.
    expect(wrapper.text()).toContain('Cards from the lesson’s key phrases')
  })

  it('lets the admin watch the video of the preview, and nothing that only a learner does', async () => {
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/preview')
    const row = wrapper.get('.lesson-video-row')
    expect(row.text()).toContain('Around the campus')
    expect(row.findAll('button').map((button) => button.text())).toEqual(['Play video'])

    api.get.mockResolvedValue(
      lesson(13, { video: editorVideo({ streamPath: null, externalUrl: 'https://videos.example/campus' }) }),
    )
    const outside = (await mountEditor('/admin/content/classes/5/lessons/13/preview')).wrapper.get('.lesson-video-row')
    expect(outside.get('a').attributes('href')).toBe('https://videos.example/campus')
    expect(outside.find('button').exists()).toBe(false)
  })

  it('previews the Flashcards cards: each word with its pinyin and meaning', async () => {
    const withCards = lesson()
    withCards.activities[0]!.cards = [
      { chinese: '图书馆', pinyin: 'túshūguǎn', meaning: 'library' },
      { chinese: '食堂', pinyin: 'shítáng', meaning: 'canteen' },
    ]
    api.get.mockResolvedValue(withCards)
    const { wrapper } = await mountEditor('/admin/content/classes/5/lessons/13/preview')

    const cards = wrapper.get('[data-testid="preview-cards"]')
    expect(cards.attributes('aria-label')).toBe('Cards')
    expect(cards.findAll('li').map((card) => card.text())).toEqual([
      '图书馆túshūguǎn · library',
      '食堂shítáng · canteen',
    ])
    expect(cards.findAll('[lang="zh-Latn"]').map((pinyin) => pinyin.text())).toEqual(['túshūguǎn', 'shítáng'])
    expect(wrapper.text()).not.toContain('Cards from the lesson’s key phrases')
  })

  it('shows a lesson of an archived class read-only, with the way back to its class', async () => {
    api.get.mockResolvedValue(lesson(13, { classStatus: 'ARCHIVED', editable: false }))
    const { wrapper, router } = await mountEditor()

    expect(statusLine(wrapper).text()).toContain(
      'The class is archived. Restore it on the class page to edit this lesson.',
    )
    expect(wrapper.get('[data-testid="read-only-reason"]').text()).toBe('Read-only while the class is archived')
    expect(wrapper.find('[data-testid="save-draft"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="open-publish"]').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#lesson-title').element.disabled).toBe(true)
    expect(wrapper.get('.lesson-footer a').attributes('href')).toBe('/admin/content/classes/5')
    await wrapper.get('.lesson-footer a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/admin/content/classes/5')
  })

  it('says once that the lesson was just created, and takes that out of the address', async () => {
    const { wrapper, router } = await mountEditor('/admin/content/classes/5/lessons/21?created=1')
    await flushPromises()

    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Lesson created as a draft.')
    expect(router.currentRoute.value.fullPath).toBe('/admin/content/classes/5/lessons/21')
  })

  it('keeps the leave confirmation active while discardChanges is pending with unsaved edits', async () => {
    const pendingDiscard = deferred<LessonEditor>()
    api.get.mockResolvedValue(lesson(13, { hasUnpublishedChanges: true }))
    api.discardChanges.mockReturnValueOnce(pendingDiscard.promise)
    const { wrapper, router } = await mountEditor()

    await wrapper.get('#lesson-title').setValue('Unsaved draft title')
    await wrapper.get('[data-testid="discard-changes"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')

    // Save draft button must NOT report aria-busy while discard is running.
    expect(saveDraftButton(wrapper).attributes('aria-busy')).toBe('false')

    // Navigating away while discard is still pending must prompt to confirm leaving.
    await router.push('/admin/content/classes/5')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-lesson')
    expect(wrapper.findAll('[data-testid="confirm-dialog"] h2').map((heading) => heading.text())).toContain(
      'Leave without saving?',
    )

    pendingDiscard.resolve(lesson())
    await flushPromises()
  })

  it('keeps the discard dialog open with the server error when discarding changes fails', async () => {
    api.get.mockResolvedValue(lesson(13, { hasUnpublishedChanges: true }))
    api.discardChanges.mockRejectedValueOnce(apiStatusError(500, 'Temporary database error.'))
    const { wrapper } = await mountEditor()

    await wrapper.get('[data-testid="discard-changes"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    const dialog = wrapper.get('[data-testid="confirm-dialog"]')
    expect(dialog.get('[role="alert"]').text()).toBe('Temporary database error.')
    expect(wrapper.find('.data-notice').exists()).toBe(false)
  })

  it.each(['Phrase 1: Chinese', 'Phrase 1: Meaning'])(
    'blocks publishing when a dirty key phrase is missing %s',
    async (fieldLabel) => {
      api.get.mockResolvedValue(
        lesson(13, {
          status: 'DRAFT',
          keyPhrases: [{ chinese: '你好', pinyin: 'nǐ hǎo', meaning: 'hello' }],
        }),
      )
      const { wrapper } = await mountEditor()

      await wrapper.get(`input[aria-label="${fieldLabel}"]`).setValue('')
      expect(publishHint(wrapper).text()).toContain('finish every key phrase')
      expect(publishButton(wrapper).element.disabled).toBe(true)
    },
  )

  it.each(['archive', 'restore'] as const)('does not %s a newer lesson without review', async (action) => {
    const archiving = action === 'archive'
    const state = archiving ? {} : ({ status: 'ARCHIVED', editable: false } as const)
    const after = archiving ? lesson(13, { status: 'ARCHIVED', editable: false }) : lesson()
    api.get
      .mockResolvedValueOnce(lesson(13, state))
      .mockResolvedValueOnce(lesson(13, { ...state, title: 'Another version', updatedAt: 'newer' }))
    api[action].mockRejectedValueOnce(CHANGED).mockResolvedValueOnce(after)
    const { wrapper } = await mountEditor()
    const open = `[data-testid="${action}-lesson"]`
    const confirm = archiving ? '[data-testid="confirm-dialog-confirm"]' : open
    if (archiving) await wrapper.get(open).trigger('click')
    await wrapper.get(confirm).trigger('click')
    await flushPromises()
    expect(api[action]).toHaveBeenCalledOnce()
    expect(wrapper.get('h1').text()).toBe('Another version')
    expect(wrapper.get('[role="alert"]').text()).toContain('You see the latest version now.')
    await wrapper.get(confirm).trigger('click')
    await flushPromises()
    expect(api[action]).toHaveBeenLastCalledWith(expect.objectContaining({ updatedAt: 'newer' }))
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('archives an editable lesson after confirming and restores an archived lesson', async () => {
    api.archive.mockResolvedValueOnce(lesson(13, { status: 'ARCHIVED', editable: false }))
    api.restore.mockResolvedValueOnce(lesson())
    const { wrapper } = await mountEditor()

    await wrapper.get('[data-testid="archive-lesson"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-dialog"] h2').text()).toBe('Archive “University Life”?')
    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(api.archive).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="archive-lesson"]').trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(api.archive).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Lesson archived.')
    expect(wrapper.find('[data-testid="archive-lesson"]').exists()).toBe(false)

    await wrapper.get('[data-testid="restore-lesson"]').trigger('click')
    await flushPromises()

    expect(api.restore).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('“University Life” is restored and published.')
    expect(wrapper.find('[data-testid="archive-lesson"]').exists()).toBe(true)
  })

  it('does not name the unpublished version when the lesson returns as it was published', async () => {
    const changed = { title: 'A corrected title', hasUnpublishedChanges: true }
    api.get.mockResolvedValue(lesson(13, { ...changed, status: 'ARCHIVED', editable: false }))
    api.restore.mockResolvedValueOnce(lesson(13, changed))
    const { wrapper } = await mountEditor()
    await wrapper.get('[data-testid="restore-lesson"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="toast"]').text()).toBe(
      'Lesson restored as it was published. Your changes still wait for Publish.',
    )
  })

  it('says that a published lesson moves to another unit as soon as that is saved, and that it has moved', async () => {
    api.saveContent.mockResolvedValueOnce(lesson(13, { unitId: 71, unitTitle: 'Campus Life' }))
    const { wrapper } = await mountEditor()

    expect(wrapper.get('#lesson-unit-hint').text()).toContain('updates live as soon as you save')
    await wrapper.get('#lesson-unit').setValue('71')
    await saveDraftButton(wrapper).trigger('click')
    await flushPromises()
    expect(api.saveContent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lessonId: 13, updatedAt: 'lesson-version' }),
      expect.objectContaining({ unitId: 71 }),
    )
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Lesson moved to the new unit.')
  })

  it('corrects a quiz that learners have taken in a copy of the lesson, which opens on its quiz', async () => {
    const locked = lesson(13, { quiz: { ...quiz(), questionsLocked: true } })
    const copied = lesson(14, { status: 'DRAFT' })
    api.get.mockImplementation(async (id: number) => (id === 14 ? copied : locked))
    api.copy.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValueOnce(copied)
    const { wrapper, router } = await mountEditor('/admin/content/classes/5/lessons/13/quiz')

    await wrapper.get('[data-testid="copy-lesson"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('The lesson could not be copied.')
    await wrapper.get('[data-testid="retry-save"]').trigger('click')
    await flushPromises()

    // The same operation, so a copy made by the unanswered request is reused.
    const [first, second] = api.copy.mock.calls
    expect(second).toEqual(first)
    expect(first).toEqual([13, expect.any(String)])
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/14/quiz')
    expect(wrapper.get('[data-testid="toast"]').text()).toBe('Copied as a draft. Correct it here, then publish it.')
    expect(wrapper.find('[data-testid="copy-lesson"]').exists()).toBe(false)
  })

  it.each(['cancelled', 'rejected'])('reopens the existing copy if navigation was %s', async (outcome) => {
    api.get.mockResolvedValueOnce(lesson(13, { quiz: { ...quiz(), questionsLocked: true } }))
    const { wrapper, router } = await mountEditor('/admin/content/classes/5/lessons/13/quiz')
    api.copy.mockResolvedValueOnce(lesson(14, { status: 'DRAFT' }))
    const unblock = router.beforeEach(() => false)
    if (outcome === 'rejected') vi.spyOn(router, 'push').mockRejectedValueOnce(new Error('route failed'))
    await wrapper.get('[data-testid="copy-lesson"]').trigger('click')
    await flushPromises()
    unblock()
    expect(wrapper.text()).toContain('Lesson copied as a draft.')
    expect(wrapper.text()).toContain('We couldn’t open that page.')
    expect(wrapper.text()).not.toContain('The lesson could not be copied.')

    await wrapper.get('[data-testid="retry-save"]').trigger('click')
    await flushPromises()
    expect(api.copy).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/14/quiz')
  })

  it('keeps the confirmed quiz in view while creating a copy', async () => {
    api.get.mockResolvedValueOnce(lesson(13, { quiz: { ...quiz(), questionsLocked: true } }))
    const { wrapper, router } = await mountEditor('/admin/content/classes/5/lessons/13/quiz')
    const copied = deferred<LessonEditor>()
    api.copy.mockReturnValueOnce(copied.promise)
    await wrapper.get('[data-testid="copy-lesson"]').trigger('click')
    await router.push('/admin/content/classes/5/lessons/13')
    expect(router.currentRoute.value.params.tab).toBe('quiz')

    copied.resolve(lesson(14, { status: 'DRAFT' }))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/14/quiz')
  })

  it('asks about unsaved edits before it copies the lesson', async () => {
    api.get.mockResolvedValue(lesson(13, { quiz: { ...quiz(), questionsLocked: true } }))
    const { wrapper, router } = await mountEditor()
    await wrapper.get('#lesson-title').setValue('An unsaved title')
    await router.push('/admin/content/classes/5/lessons/13/quiz')
    await flushPromises()

    await wrapper.get('[data-testid="copy-lesson"]').trigger('click')
    expect(wrapper.get('[role="alertdialog"], [role="dialog"]').text()).toContain('changes you haven’t saved')
    expect(api.copy).not.toHaveBeenCalled()
    api.copy.mockResolvedValueOnce(lesson(14, { status: 'DRAFT' }))
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(api.copy).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/admin/content/classes/5/lessons/14/quiz')
  })
})
