import { describe, expect, it } from 'vitest'

import { adminAiQuizDraft, draftLesson, editorActivity, editorQuestion, editorVideo } from '@/test/lessonEditorFixtures'
import { itemAt } from '@/test/itemAt'
import type { EditorQuestion, LessonEditor } from '@/types/adminClasses'
import type { KeyPhrase } from '@/types/classes'

import {
  DEFAULT_QUESTION_POINTS,
  lessonPublishBlocker,
  normalizeKeyPhrases,
  questionAdded,
  questionChange,
  questionPayload,
  quizDraftToQuestionPayloads,
  sameLessonContent,
} from './lessonEditor'

describe('sameLessonContent', () => {
  it('compares what learners get from two versions, whatever the ids of their parts', () => {
    const phrase: KeyPhrase = { chinese: '茶', pinyin: 'chá', meaning: 'tea' }
    const version = (firstId: number, meaning = 'tea', text = 'What is 茶?'): LessonEditor =>
      draftLesson({
        updatedAt: `version ${firstId}`,
        keyPhrases: [{ ...phrase, meaning }],
        video: editorVideo({ id: firstId, streamPath: `/video/${firstId}` }),
        activities: [editorActivity('MATCHING', 3, 'Match', { id: firstId, pairs: [phrase] })],
        quiz: {
          id: firstId,
          hintsAllowed: false,
          questionsLocked: false,
          correctionsWaiting: false,
          questions: [editorQuestion({ id: firstId, text })],
        },
      })
    expect(sameLessonContent(version(1), version(90))).toBe(true)
    expect(sameLessonContent(version(1), version(1, 'green tea'))).toBe(false)
    expect(sameLessonContent(version(1), version(1, 'tea', 'What is 水?'))).toBe(false)
    expect(sameLessonContent(version(1), { ...version(1), video: null })).toBe(false)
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
      aiDraft: true,
    })
    expect(
      itemAt(drafts, 0)
        .options?.filter((option) => option.correctOption)
        .map((option) => option.optionText),
    ).toEqual(['我要一杯茶。'])
    expect(itemAt(drafts, 2).questionType).toBe('TRUE_FALSE')
  })

  it('reads the type the AI wrote and falls back to multiple choice when options or media do not match', () => {
    const drafts = quizDraftToQuestionPayloads({
      ...adminAiQuizDraft,
      questions: [
        { questionText: 'Fill in the blank', questionType: 'fill blank', options: ['好', '坏'], correctAnswer: '好' },
        { questionText: 'Write an essay', questionType: 'essay', options: [], correctAnswer: '好' },
        {
          questionText: 'Is 茶 tea?',
          questionType: 'TRUE_FALSE',
          options: ['True', 'False', 'Maybe'],
          correctAnswer: 'True',
        },
        {
          questionText: 'Which word?',
          questionType: 'LISTEN_CHOOSE',
          options: ['茶', '水'],
          correctAnswer: '茶',
        },
        {
          questionText: 'Match picture',
          questionType: 'MATCH_WORD_IMAGE',
          options: ['茶', '水'],
          correctAnswer: '茶',
        },
      ],
    })
    expect(drafts).toMatchObject([
      { questionType: 'FILL_BLANK', options: [] },
      { questionType: 'MULTIPLE_CHOICE' },
      { questionType: 'MULTIPLE_CHOICE' },
      { questionType: 'MULTIPLE_CHOICE' },
      { questionType: 'MULTIPLE_CHOICE' },
    ])
  })

  it('marks the correct option for letter answer keys', () => {
    const [draft] = quizDraftToQuestionPayloads({
      ...adminAiQuizDraft,
      questions: [
        {
          questionText: 'What does 食堂 mean?',
          questionType: 'MULTIPLE_CHOICE',
          options: ['Library', 'Canteen'],
          correctAnswer: 'B',
        },
      ],
    })
    expect(draft?.correctAnswerText).toBe('Canteen')
    expect(draft?.options?.map((option) => option.correctOption)).toEqual([false, true])
  })

  it('marks only the literal answer when another option differs by Chinese punctuation', () => {
    const [draft] = quizDraftToQuestionPayloads({
      ...adminAiQuizDraft,
      questions: [{ ...itemAt(adminAiQuizDraft.questions, 0), options: ['茶。', '茶', '水'], correctAnswer: '茶' }],
    })
    expect(draft?.options?.map((option) => option.correctOption)).toEqual([false, true, false])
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
    quiz: {
      id: 3,
      hintsAllowed: true,
      questionsLocked: false,
      correctionsWaiting: false,
      questions: Array.from({ length: 5 }, (_, index) => editorQuestion({ id: 10 + index, number: index + 1 })),
    },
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

  it('enforces title, missing parts, quiz size, unchecked AI drafts, and pinyin precedence', () => {
    const base = readyLesson({ status: 'DRAFT' })
    const draft = { title: base.title, keyPhrases: base.keyPhrases }

    expect(lessonPublishBlocker(base, { ...draft, title: '  ' }, true)).toEqual({ kind: 'titleMissing' })
    expect(
      lessonPublishBlocker(
        readyLesson({
          status: 'DRAFT',
          checklist: {
            videoAdded: false,
            keyPhrasesAdded: true,
            activitiesComplete: true,
            quizReady: false,
            pinyinComplete: true,
          },
        }),
        draft,
        false,
      ),
    ).toEqual({ kind: 'missingParts', parts: ['video', 'quiz'] })

    expect(
      lessonPublishBlocker(
        readyLesson({
          status: 'DRAFT',
          quiz: {
            id: 3,
            hintsAllowed: true,
            questionsLocked: false,
            correctionsWaiting: false,
            questions: [editorQuestion(), editorQuestion({ id: 2, number: 2 })],
          },
          checklist: {
            videoAdded: true,
            keyPhrasesAdded: true,
            activitiesComplete: true,
            quizReady: false,
            pinyinComplete: true,
          },
        }),
        draft,
        false,
      ),
    ).toEqual({ kind: 'questionsShort', missing: 3 })

    expect(
      lessonPublishBlocker(
        readyLesson({
          status: 'DRAFT',
          quiz: {
            id: 3,
            hintsAllowed: true,
            questionsLocked: false,
            correctionsWaiting: false,
            questions: Array.from({ length: 5 }, (_, index) =>
              editorQuestion({ id: 10 + index, number: index + 1, aiDraft: index === 1 || index === 4 }),
            ),
          },
        }),
        draft,
        false,
      ),
    ).toEqual({ kind: 'aiDrafts', numbers: [2, 5] })

    expect(
      lessonPublishBlocker(
        base,
        { title: base.title, keyPhrases: [{ chinese: '学习', pinyin: '', meaning: 'study' }] },
        true,
      ),
    ).toEqual({ kind: 'needsPinyin' })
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
