import { describe, expect, it } from 'vitest'

import {
  adminAiQuizDraft,
  draftLesson,
  editorActivity,
  editorQuestion,
  editorQuiz,
  editorVideo,
} from '@/test/lessonEditorFixtures'
import { itemAt } from '@/test/itemAt'
import type { EditorQuestion, LessonEditor } from '@/types/adminClasses'
import type { AiGeneratedQuizQuestionResponse } from '@/types/api'
import type { KeyPhrase } from '@/types/classes'

import {
  DEFAULT_QUESTION_POINTS,
  lessonPublishBlocker,
  matchesPublishedLesson,
  normalizeKeyPhrases,
  questionAdded,
  questionChange,
  questionPayload,
  quizDraftToQuestionPayloads,
} from './lessonEditor'

describe('matchesPublishedLesson', () => {
  it('compares what learners get from two versions, whatever the ids of their parts', () => {
    const phrase: KeyPhrase = { chinese: '茶', pinyin: 'chá', meaning: 'tea' }
    const version = (firstId: number, meaning = 'tea', text = 'What is 茶?'): LessonEditor =>
      draftLesson({
        updatedAt: `version ${firstId}`,
        keyPhrases: [{ ...phrase, meaning }],
        video: editorVideo({ id: firstId, sourceVideoId: 1 }),
        activities: [editorActivity('MATCHING', 3, 'Match', { id: firstId, pairs: [phrase] })],
        quiz: editorQuiz({ id: firstId, questions: [editorQuestion({ id: firstId, text })] }),
      })
    expect(matchesPublishedLesson(version(1), version(90))).toBe(true)
    expect(matchesPublishedLesson(version(1), { ...version(90), video: editorVideo({ id: 90 }) })).toBe(false)
    expect(matchesPublishedLesson(version(1), version(1, 'green tea'))).toBe(false)
    expect(matchesPublishedLesson(version(1), version(1, 'tea', 'What is 水?'))).toBe(false)
    expect(matchesPublishedLesson(version(1), { ...version(1), video: null })).toBe(false)
  })

  it('still compares the video, lesson details and hint setting when the quiz gets locked', () => {
    const expected = readyLesson()
    const published = readyLesson()
    const quiz = published.quiz!
    quiz.questionsLocked = true
    quiz.correctionsWaiting = true
    itemAt(quiz.questions, 0).text = 'Previously published question'
    expect(matchesPublishedLesson(published, expected)).toBe(true)
    expect(matchesPublishedLesson({ ...published, title: 'Different lesson' }, expected)).toBe(false)
    expect(matchesPublishedLesson({ ...published, video: null }, expected)).toBe(false)
    quiz.hintsAllowed = !quiz.hintsAllowed
    expect(matchesPublishedLesson(published, expected)).toBe(false)
  })
})

describe('quiz changes after reading a newer lesson', () => {
  it('confirms Add or Undo only when there is another copy of the question', () => {
    const before = readyLesson()
    const payload = questionPayload(itemAt(before.quiz!.questions, 0))
    before.quiz!.questions.pop()
    expect(questionAdded(before, before, payload)).toBe(false)
    expect(questionAdded(before, readyLesson(), payload)).toBe(true)
  })

  it('keeps a moved question only when it can be identified uniquely in the working copy', () => {
    const before = readyLesson()
    const target = itemAt(before.quiz!.questions, 1)
    target.text = 'Which one?'
    const copy = readyLesson()
    const moved = { ...target, id: 300, number: 1 }
    copy.quiz!.questions = [moved, editorQuestion({ id: 301, number: 2 })]
    const change = questionChange(before, target, null)
    expect(change.stillApplies(copy)).toBe(true)
    expect(change.idIn(copy)).toBe(moved.id)
    copy.quiz!.questions.push({ ...moved, id: 302, number: 3 })
    expect(change.stillApplies(copy)).toBe(false)
  })
})

describe('questionPayload', () => {
  it('sends a question back as it was, so Undo restores it unchanged, an unchecked AI draft as one', () => {
    const question: EditorQuestion = {
      id: 30,
      number: 5,
      type: 'LISTEN_CHOOSE',
      text: 'Listen: which word do you hear?',
      points: 3,
      correctAnswerText: null,
      explanation: '每天 (měitiān) means every day.',
      hint: 'Listen for the tone.',
      audioUrl: 'https://example.com/meitian.mp3',
      imageUrl: null,
      options: [
        { id: 1, text: '每天', correct: true, feedback: null },
        { id: 2, text: '明天', correct: false, feedback: '明天 (míngtiān) is tomorrow.' },
      ],
      aiDraft: true,
    }

    expect(questionPayload(question)).toEqual({
      questionType: 'LISTEN_CHOOSE',
      questionText: 'Listen: which word do you hear?',
      points: 3,
      correctAnswerText: null,
      explanation: '每天 (měitiān) means every day.',
      hint: 'Listen for the tone.',
      audioUrl: 'https://example.com/meitian.mp3',
      imageUrl: null,
      options: [
        { optionText: '每天', correctOption: true, feedback: null },
        { optionText: '明天', correctOption: false, feedback: '明天 (míngtiān) is tomorrow.' },
      ],
      aiDraft: true,
    })
  })
})

describe('quizDraftToQuestionPayloads (FRAI05)', () => {
  it('turns AI quiz questions into save-ready question payloads with the correct option marked', () => {
    const drafts = quizDraftToQuestionPayloads(adminAiQuizDraft)

    expect(drafts).toHaveLength(3)
    expect(drafts[0]).toMatchObject({
      questionType: 'MULTIPLE_CHOICE',
      questionText: 'Which phrase means "I want one cup of tea"?',
      points: DEFAULT_QUESTION_POINTS,
      correctAnswerText: '我要一杯茶。',
      explanation: '要 means "want" and 一杯 is "one cup". · Wǒ yào yì bēi chá. · I want one cup of tea.',
      aiDraft: true,
    })
    expect(
      itemAt(drafts, 0)
        .options?.filter((option) => option.correctOption)
        .map((option) => option.optionText),
    ).toEqual(['我要一杯茶。'])
    expect(itemAt(drafts, 2).questionType).toBe('TRUE_FALSE')
  })

  it('keeps the answer of a typed question, which has no options', () => {
    const typed: AiGeneratedQuizQuestionResponse = {
      questionText: 'Write “tea” in Chinese.',
      questionType: 'FILL_BLANK',
      options: [],
      correctAnswer: '茶',
      explanation: null,
      pinyin: null,
      translation: null,
    }
    expect(quizDraftToQuestionPayloads({ ...adminAiQuizDraft, questions: [typed] })).toEqual([
      {
        questionType: 'FILL_BLANK',
        questionText: 'Write “tea” in Chinese.',
        points: DEFAULT_QUESTION_POINTS,
        correctAnswerText: '茶',
        explanation: null,
        options: [],
        aiDraft: true,
      },
    ])
  })
})

function readyLesson(overrides: Partial<LessonEditor> = {}): LessonEditor {
  return draftLesson({
    status: 'PUBLISHED',
    title: 'University Life',
    keyPhrases: [{ chinese: '学习', pinyin: 'xuéxí', meaning: 'study' }],
    video: editorVideo({ title: 'Campus tour', durationSeconds: 120 }),
    activities: [
      editorActivity('FLASHCARDS', 1, 'Flashcards'),
      editorActivity('TRACING', 2, 'Tracing', {
        characters: [{ character: '学', pinyin: 'xué', meaning: 'study' }],
      }),
      editorActivity('MATCHING', 3, 'Matching', {
        pairs: [
          { chinese: '学校', pinyin: 'xuéxiào', meaning: 'school' },
          { chinese: '学生', pinyin: 'xuéshēng', meaning: 'student' },
        ],
      }),
    ],
    quiz: editorQuiz({
      questions: Array.from({ length: 5 }, (_, index) => editorQuestion({ id: 10 + index, number: index + 1 })),
    }),
    checklist: {
      videoAdded: true,
      keyPhrasesAdded: true,
      activitiesComplete: true,
      quizReady: true,
      pinyinComplete: true,
    },
    ...overrides,
  })
}

describe('normalizeKeyPhrases', () => {
  it('trims phrase fields, drops completely blank rows, and preserves partially filled rows', () => {
    expect(
      normalizeKeyPhrases([
        { chinese: '  你好 ', pinyin: ' nǐ hǎo ', meaning: ' hello ' },
        { chinese: '  ', pinyin: '', meaning: ' ' },
        { chinese: '茶', pinyin: '', meaning: '' },
      ]),
    ).toEqual([
      { chinese: '你好', pinyin: 'nǐ hǎo', meaning: 'hello' },
      { chinese: '茶', pinyin: '', meaning: '' },
    ])
  })
})

describe('lessonPublishBlocker', () => {
  it('returns nothingNew for an unchanged published lesson and clears when publishable content is dirty', () => {
    const editor = readyLesson()
    const draft = { title: editor.title, keyPhrases: editor.keyPhrases }
    expect(lessonPublishBlocker(editor, draft, false)).toEqual({ kind: 'nothingNew' })
    expect(lessonPublishBlocker(editor, { ...draft, title: 'Updated title' }, true)).toBeNull()
  })

  it.each([false, true])('names one blocker at a time, in the order of the server (unsaved edits: %s)', (dirty) => {
    const ready = readyLesson({ status: 'DRAFT' })
    const questions = ready.quiz!.questions
    const form = { title: ready.title, keyPhrases: [{ chinese: '学习', pinyin: '', meaning: 'study' }] }
    // Everything is wrong at first. Each step puts one thing right.
    const editor = {
      ...ready,
      quiz: editorQuiz({ questions: questions.slice(0, 2) }),
      checklist: { ...ready.checklist, videoAdded: false, quizReady: false, pinyinComplete: false },
    }
    expect(lessonPublishBlocker(editor, { ...form, title: '  ' }, dirty)).toEqual({ kind: 'titleMissing' })
    expect(lessonPublishBlocker(editor, form, dirty)).toEqual({ kind: 'missingParts', parts: ['video', 'quiz'] })

    editor.checklist.videoAdded = true
    expect(lessonPublishBlocker(editor, form, dirty)).toEqual({ kind: 'questionsShort', missing: 3 })
    editor.quiz = editorQuiz({ questions: [...questions, editorQuestion({ id: 20, number: 6 })] })
    expect(lessonPublishBlocker(editor, form, dirty)).toEqual({ kind: 'questionsOver', extra: 1 })

    editor.checklist.quizReady = true
    editor.quiz = editorQuiz({
      questions: questions.map((item) => ({ ...item, aiDraft: [2, 5].includes(item.number) })),
    })
    expect(lessonPublishBlocker(editor, form, dirty)).toEqual({ kind: 'aiDrafts', numbers: [2, 5] })

    editor.quiz = ready.quiz!
    expect(lessonPublishBlocker(editor, form, dirty)).toEqual({ kind: 'needsPinyin' })
    editor.checklist.pinyinComplete = true
    expect(lessonPublishBlocker(editor, { ...form, keyPhrases: ready.keyPhrases }, dirty)).toBeNull()
  })

  it('names an unfinished phrase row instead of parts that are there', () => {
    const editor = readyLesson()
    const [first] = editor.keyPhrases
    const withRow = (row: Partial<KeyPhrase>) =>
      lessonPublishBlocker(
        editor,
        { title: editor.title, keyPhrases: [first!, { chinese: '', pinyin: '', meaning: '', ...row }] },
        true,
      )
    expect(withRow({ chinese: '茶' })).toEqual({ kind: 'phrasesIncomplete' })
    expect(withRow({ chinese: '茶', pinyin: 'chá' })).toEqual({ kind: 'phrasesIncomplete' })
    expect(withRow({ pinyin: 'chá', meaning: 'tea' })).toEqual({ kind: 'phrasesIncomplete' })
    expect(withRow({ chinese: '茶', meaning: 'tea' })).toEqual({ kind: 'needsPinyin' })
    expect(withRow({ chinese: '茶', pinyin: 'chá', meaning: 'tea' })).toBeNull()
    // Without any phrase, they are what is missing.
    expect(lessonPublishBlocker(editor, { title: editor.title, keyPhrases: [] }, true)).toMatchObject({
      kind: 'missingParts',
      parts: expect.arrayContaining(['phrases']) as string[],
    })
  })

  it('keeps an incomplete matching activity blocked after an unrelated title edit', () => {
    const editor = readyLesson({ status: 'DRAFT' })
    const activity = editor.activities.find((item) => item.type === 'MATCHING')!
    editor.checklist.activitiesComplete = false
    const first = itemAt(activity.pairs, 0)
    for (const pairs of [[first], [first, { ...itemAt(activity.pairs, 1), meaning: 'ＳＣＨ ＯＯＬ' }]]) {
      activity.pairs = pairs
      expect(lessonPublishBlocker(editor, { title: 'Edited', keyPhrases: editor.keyPhrases }, true)).toEqual({
        kind: 'missingParts',
        parts: ['matchingChoices'],
      })
    }
  })

  it('identifies quiz questions whose required recording or picture is missing', () => {
    const editor = readyLesson()
    editor.checklist.quizReady = false
    const questions = editor.quiz!.questions
    itemAt(questions, 0).type = 'LISTEN_CHOOSE'
    itemAt(questions, 1).type = 'MATCH_WORD_IMAGE'
    expect(lessonPublishBlocker(editor, { title: editor.title, keyPhrases: editor.keyPhrases }, false)).toEqual({
      kind: 'questionMedia',
      numbers: [1, 2],
    })
  })

  it('points to malformed links in older drafts even when all five questions are present', () => {
    const editor = readyLesson()
    editor.checklist.quizReady = false
    const questions = editor.quiz!.questions
    Object.assign(itemAt(questions, 0), { type: 'LISTEN_CHOOSE', audioUrl: 'broken link' })
    Object.assign(itemAt(questions, 1), { type: 'MATCH_WORD_IMAGE', imageUrl: 'https://name@example.com/file' })
    Object.assign(itemAt(questions, 2), { type: 'LISTEN_CHOOSE', audioUrl: 'https://example.com/file?to=a@b' })
    expect(lessonPublishBlocker(editor, { title: editor.title, keyPhrases: editor.keyPhrases }, false)).toEqual({
      kind: 'questionMedia',
      numbers: [1, 2],
    })
  })

  it('requires real tracing and matching material when publishable content is dirty', () => {
    const emptyTracing = readyLesson({
      status: 'DRAFT',
      activities: [
        editorActivity('FLASHCARDS', 1, 'Flashcards'),
        editorActivity('TRACING', 2, 'Tracing'),
        editorActivity('MATCHING', 3, 'Matching', {
          pairs: [{ chinese: '学校', pinyin: 'xuéxiào', meaning: 'school' }],
        }),
      ],
    })
    expect(lessonPublishBlocker(emptyTracing, { title: 'Edited', keyPhrases: emptyTracing.keyPhrases }, true)).toEqual({
      kind: 'missingParts',
      parts: ['activities'],
    })
  })
})
