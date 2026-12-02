import { describe, expect, it } from 'vitest'

import { adminAiQuizDraft, draftLesson, editorActivity, editorQuestion } from '@/test/lessonEditorFixtures'
import type { EditorQuestion, LessonEditor } from '@/types/adminClasses'

import {
  DEFAULT_QUESTION_POINTS,
  lessonPublishBlocker,
  normalizeKeyPhrases,
  questionPayload,
  quizDraftToQuestionPayloads,
} from './lessonEditor'

describe('questionPayload', () => {
  it('sends a question back as it was, so Undo restores it unchanged, an unchecked AI draft as one', () => {
    const question: EditorQuestion = {
      revision: 'question-version',
      id: 30,
      sourceQuestionId: 25,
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
    expect(drafts[0].options?.filter((option) => option.correctOption).map((option) => option.optionText)).toEqual([
      '我要一杯茶。',
    ])
    expect(drafts[2].questionType).toBe('TRUE_FALSE')
  })

  it('reads the type the AI wrote and falls back to multiple choice when options or media do not match', () => {
    const [fillBlank, essay, threeOptionTrueFalse, listenChoose, matchImage] = quizDraftToQuestionPayloads({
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
    expect(fillBlank.questionType).toBe('FILL_BLANK')
    expect(fillBlank.options).toEqual([])
    expect(essay.questionType).toBe('MULTIPLE_CHOICE')
    expect(threeOptionTrueFalse.questionType).toBe('MULTIPLE_CHOICE')
    expect(listenChoose.questionType).toBe('MULTIPLE_CHOICE')
    expect(matchImage.questionType).toBe('MULTIPLE_CHOICE')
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
    expect(draft.correctAnswerText).toBe('Canteen')
    expect(draft.options?.map((option) => option.correctOption)).toEqual([false, true])
  })

  it('marks only the literal answer when another option differs by Chinese punctuation', () => {
    const [draft] = quizDraftToQuestionPayloads({
      ...adminAiQuizDraft,
      questions: [{ ...adminAiQuizDraft.questions[0], options: ['茶。', '茶', '水'], correctAnswer: '茶' }],
    })
    expect(draft.options?.map((option) => option.correctOption)).toEqual([false, true, false])
  })
})

function readyLesson(overrides: Partial<LessonEditor> = {}): LessonEditor {
  return draftLesson({
    status: 'PUBLISHED',
    title: 'University Life',
    keyPhrases: [{ chinese: '学习', pinyin: 'xuéxí', meaning: 'study' }],
    video: { title: 'Campus tour', durationSeconds: 120 },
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
    quizzes: [
      {
        id: 3,
        hintsAllowed: true,
        questionsLocked: false,
        questions: Array.from({ length: 5 }, (_, index) => editorQuestion({ id: 10 + index, number: index + 1 })),
      },
    ],
    checklist: {
      videoAdded: true,
      keyPhrasesAdded: true,
      activitiesComplete: true,
      quizzesReady: true,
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
            quizzesReady: false,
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
          quizzes: [
            {
              id: 3,
              hintsAllowed: true,
              questionsLocked: false,
              questions: [editorQuestion(), editorQuestion({ id: 2, number: 2 })],
            },
          ],
          checklist: {
            videoAdded: true,
            keyPhrasesAdded: true,
            activitiesComplete: true,
            quizzesReady: false,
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
          quizzes: [
            {
              id: 3,
              hintsAllowed: true,
              questionsLocked: false,
              questions: Array.from({ length: 5 }, (_, index) =>
                editorQuestion({ id: 10 + index, number: index + 1, aiDraft: index === 1 || index === 4 }),
              ),
            },
          ],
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

  it('keeps an incomplete matching activity blocked after an unrelated title edit', () => {
    const editor = readyLesson({ status: 'DRAFT' })
    const activity = editor.activities.find((item) => item.type === 'MATCHING')!
    editor.checklist.activitiesComplete = false
    const first = activity.pairs[0]
    for (const pairs of [[first], [first, { ...activity.pairs[1], meaning: 'ＳＣＨ ＯＯＬ' }]]) {
      activity.pairs = pairs
      expect(lessonPublishBlocker(editor, { title: 'Edited', keyPhrases: editor.keyPhrases }, true)).toEqual({
        kind: 'missingParts',
        parts: ['matchingChoices'],
      })
    }
  })

  it('identifies quiz questions whose required recording or picture is missing', () => {
    const editor = readyLesson()
    editor.checklist.quizzesReady = false
    const [listening, image] = editor.quizzes[0].questions
    listening.type = 'LISTEN_CHOOSE'
    image.type = 'MATCH_WORD_IMAGE'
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
