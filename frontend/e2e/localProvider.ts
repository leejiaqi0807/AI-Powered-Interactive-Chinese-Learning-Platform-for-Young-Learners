import { once } from 'node:events'
import { createServer } from 'node:http'

import { E2E_PROVIDER_PORT } from './accounts'

// Only the model is simulated. The provider client, SSE, storage, reports and notifications use the real stack.
const slowQuestion = 'Please wait before explaining the second tone.'
const failedQuestion = 'Please explain the first tone.'
const answer = '早上好 means good morning.'
const requests: string[] = []
const cancelledQuestion = 'Is this answer still wanted?'
export const cafeOrders = ['红茶', '绿茶', '奶茶', '白茶', '花茶', '凉茶']
export const planSummary = 'You want to ask for directions and order a drink on your next trip.'
export const firstMilestone = 'Start by ordering tea and asking the price in Mandarin.'

export const model = {
  failProbe: false,
  omitReplyField: null as 'pinyin' | 'translation' | null,
  requests,
  lateAnswer: Promise.withResolvers<void>(),
  slowQuestion,
  failedQuestion,
  cancelledQuestion,
  answer,
}

const provider = createServer((req, res) => {
  let body = ''
  req.setEncoding('utf8')
  req.on('data', (chunk: string) => (body += chunk))
  req.on('end', async () => {
    const anthropic = req.url === '/anthropic/v1/messages'
    const chat = req.url === '/deepseek/chat/completions' || req.url === '/openai-compatible/chat/completions'
    if (
      req.method !== 'POST' ||
      (!anthropic && !chat && req.url !== '/v1/responses' && req.url !== '/openai/responses')
    ) {
      res.writeHead(404).end()
      return
    }
    requests.push(body)
    if (model.failProbe && body.includes('connection test from the MandarinSpark admin page')) {
      res.writeHead(503).end()
      return
    }
    // No reply for this question. The actual Java client must enforce its deadline.
    if (body.includes(slowQuestion)) return
    if (body.includes(failedQuestion)) {
      res.writeHead(503).end()
      return
    }
    // The cancellation test releases this answer after the server records that the learner left.
    if (body.includes(cancelledQuestion)) {
      await model.lateAnswer.promise
      if (res.destroyed) return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    const text = modelText(body)
    if (anthropic) {
      res.end(
        JSON.stringify({
          type: 'message',
          role: 'assistant',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text }],
          usage: { input_tokens: 16, output_tokens: 12 },
        }),
      )
    } else if (chat) {
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: text } }],
          usage: { total_tokens: 24 },
        }),
      )
    } else res.end(completed(text))
  })
})

const drinkQuestion = { chinese: '你喝什么？', pinyin: 'Nǐ hē shénme?', translation: 'What do you drink?' }

function modelText(body: string): string {
  const order = cafeOrders.find((drink) => body.includes('给我' + drink))
  if (body.includes('The learner has ended the conversation.'))
    return JSON.stringify({
      goodbye: { chinese: '再见！', pinyin: 'Zàijiàn!', translation: 'Goodbye!' },
      feedback: 'You used a complete sentence about tea.',
      newExpressions: [drinkQuestion],
      wordsUsed: [{ chinese: '茶', pinyin: 'chá', translation: 'Tea' }],
      remember: order
        ? [
            'private@example.test',
            'https://example.test',
            'Talk Learner',
            'I enjoy ' + order + '.',
            'I order ' + order + ' in Mandarin.',
          ]
        : ['I drink tea.'],
    })
  if (body.includes('Reply as Xiaomei.') && model.omitReplyField)
    return JSON.stringify({ reply: { ...drinkQuestion, [model.omitReplyField]: undefined } })
  if (body.includes('Reply as Xiaomei.'))
    return JSON.stringify({
      ...(order ? { naturalVersion: '请给我一杯' + order + '。', tip: 'Use 请 to make a polite request.' } : {}),
      ...(body.includes('给水我') ? { naturalVersion: '请给我一杯水。' } : {}),
      reply: body.includes('我喝茶')
        ? { chinese: '好喝吗？', pinyin: 'Hǎo hē ma?', translation: 'Is it good?' }
        : drinkQuestion,
    })
  if (body.includes('Write a short beginner Mandarin story'))
    return JSON.stringify({
      title: '喝茶',
      titleTranslation: body.includes('喝茶时间') ? '喝茶' : 'Drinking tea',
      lines: [
        { chinese: '早上好！', pinyin: 'Zǎoshang hǎo!', translation: 'Good morning!' },
        { chinese: '我喝茶。', pinyin: 'Wǒ hē chá.', translation: 'I drink tea.' },
        { chinese: '你喝水。', pinyin: 'Nǐ hē shuǐ.', translation: 'You drink water.' },
        ...(body.includes('Six lines about tea')
          ? [
              { chinese: '谢谢！', pinyin: 'Xièxie!', translation: 'Thank you!' },
              { chinese: '不客气。', pinyin: 'Bú kèqi.', translation: 'You are welcome.' },
            ]
          : []),
        ...(body.includes('Three lines about tea')
          ? []
          : [{ chinese: '再见！', pinyin: 'Zàijiàn!', translation: 'Goodbye!' }]),
      ],
      vocabularyList: [
        ['喝', 'hē', 'drink', 'minum'],
        ['茶', 'chá', 'tea', 'teh'],
        ['水', 'shuǐ', 'water', 'air'],
        ['我', 'wǒ', 'I', 'saya'],
      ].map(([chineseWord, pinyin, englishMeaning, bahasaMelayuMeaning]) => ({
        chineseWord,
        pinyin,
        englishMeaning,
        bahasaMelayuMeaning,
      })),
      comprehensionQuestions: [
        { question: 'When is it?', options: ['Morning', 'Noon', 'Evening'], answer: 'Morning' },
        { question: 'What do I drink?', options: ['Coffee', 'Tea', 'Milk'], answer: 'Tea' },
      ],
    })
  if (body.includes('Generate a short beginner Mandarin quiz')) return quizText(body)
  if (body.includes('literal reference text')) {
    if (body.includes('重拍')) return JSON.stringify({ status: 'UNREADABLE' })
    return JSON.stringify({
      status: 'READABLE',
      score: 88,
      headline: 'Check the proportions',
      feedback: 'The left side is wide.',
      tip: 'Leave space for 子.',
    })
  }
  if (body.includes('Help plan a MandarinSpark learning path')) {
    // Only use the actual candidate list supplied to the model, even in the local provider.
    const choices = Array.from(body.matchAll(/- ([UC]\d+):/gu), (match) => match[1])
    return JSON.stringify({
      goalTitle: 'Travel and order drinks',
      summary: planSummary,
      workOn: ['Directions', 'Drinks'],
      targetLevel: 'BEGINNER_1',
      unrealistic: body.includes('Master Mandarin in a week'),
      milestone: firstMilestone,
      outcomes: ['Read a station name', 'Order a drink', 'Ask for help', 'Thank the waiter'],
      steps: choices.map((id) => ({ id, reason: 'Learn useful travel phrases.' })),
    })
  }
  return answer
}

function quizText(body: string): string {
  if (!body.includes('Topic: Review tea'))
    return JSON.stringify({
      title: 'Greetings',
      questions: [
        {
          questionText: 'Which word means hello?',
          questionType: 'MULTIPLE_CHOICE',
          options: ['你好', '谢谢', '明天'],
          correctAnswer: '你好',
        },
      ],
    })
  const count = Number(/Number of questions: (\d+)/.exec(body)?.[1])
  const options = ['茶', '水', '菜']
  const labels = ['tea', 'water', 'vegetables', 'tea in a café', 'drinking water']
  const questions = Array.from({ length: count }, (_, index) => ({
    questionText: 'Which word means ' + labels[index] + '?',
    questionType: 'MULTIPLE_CHOICE',
    options: body.includes('Review tea duplicate') && index === count - 1 ? ['茶', '水', '茶'] : options,
    correctAnswer: options[index % 3],
    explanation: 'Read each Chinese word before choosing.',
  }))
  if (body.includes('Review tea short')) questions.pop()
  return JSON.stringify({ title: 'Practice at the café', questions })
}

function completed(text: string): string {
  return JSON.stringify({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    usage: { total_tokens: 25 },
  })
}

export async function startProvider() {
  // Playwright can run several spec files in the same worker. Each opens its own provider.
  requests.length = 0
  model.lateAnswer = Promise.withResolvers<void>()
  model.failProbe = false
  model.omitReplyField = null
  provider.listen(E2E_PROVIDER_PORT, '127.0.0.1')
  await once(provider, 'listening')
}

export function stopProvider() {
  provider.close()
  provider.closeAllConnections()
  model.lateAnswer.resolve()
}
