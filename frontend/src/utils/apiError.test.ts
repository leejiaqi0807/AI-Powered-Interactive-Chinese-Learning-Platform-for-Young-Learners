import { describe, expect, it } from 'vitest'

import {
  apiErrorStatus,
  apiFieldErrors,
  hasServerMessage,
  isNetworkError,
  isWriteOutcomeUnknown,
  resolveApiError,
  retryAfterSeconds,
} from './apiError'
import { SERVER_MESSAGE } from './serverMessages'

describe('request failures', () => {
  it.each([0, NaN, 409.5, '409', {}, 600])('treats an invalid status (%s) as a missing write receipt', (status) => {
    const failure = { response: { status } }
    expect(apiErrorStatus(failure)).toBeNull()
    expect(isWriteOutcomeUnknown(failure)).toBe(true)
  })

  it.each([true, '5.1', '1e12', '0x10', '9007199254740992', ['10'], { toString: null }].map((header) => ({ header })))(
    'ignores a malformed Retry-After header ($header)',
    ({ header }) => {
      const failure = { response: { status: 429, headers: { 'retry-after': header } } }
      expect(retryAfterSeconds(failure)).toBeNull()
      expect(resolveApiError(failure)).toBe('You are doing that too often. Please wait a moment and try again.')
    },
  )

  it.each([' 61 ', 61])('accepts a positive delay (%j) in seconds and displays whole minutes', (header) => {
    const failure = { response: { status: 429, headers: { 'retry-after': header } } }
    expect(retryAfterSeconds(failure)).toBe(61)
    expect(resolveApiError(failure)).toContain('2 min.')
    expect(isWriteOutcomeUnknown(failure)).toBe(false)
  })
})

describe('resolveApiError', () => {
  it('uses sanitized backend messages before generic fallbacks', () => {
    expect(
      resolveApiError({
        response: {
          status: 400,
          data: { message: 'Please upload a smaller file.' },
        },
      }),
    ).toBe('Please upload a smaller file.')
  })

  it('says which rule of a form was broken when that message is known, and nothing technical otherwise', () => {
    const refused = (fieldErrors: Record<string, string[]>) => ({
      response: { status: 400, data: { message: SERVER_MESSAGE.VALIDATION_FAILED, fieldErrors } },
    })
    const pinyin = { 'keyPhrases.0.pinyin': ['Pinyin is required for every key phrase.'] }
    expect(resolveApiError(refused({ size: ['must be less than or equal to 50'], ...pinyin }))).toBe(
      'Pinyin is required for every key phrase.',
    )
    expect(resolveApiError(refused({ size: ['must be less than or equal to 50'] }))).toBe(
      SERVER_MESSAGE.VALIDATION_FAILED,
    )
    document.documentElement.lang = 'zh-CN'
    expect(resolveApiError(refused(pinyin))).toBe('每条重点短语都必须填写拼音。')
  })

  it('maps timeout, cancellation, and network failures to learner-friendly messages', () => {
    expect(resolveApiError({ code: 'ECONNABORTED', message: 'timeout of 20000ms exceeded' })).toContain('too long')
    expect(resolveApiError({ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' })).toContain('too long')
    expect(resolveApiError({ code: 'ERR_CANCELED', name: 'CanceledError', request: {} }, 'Fallback message.')).toBe(
      'Fallback message.',
    )
    expect(resolveApiError({ __CANCEL__: true, request: {} }, 'Fallback message.')).toBe('Fallback message.')
    expect(resolveApiError({ request: {} })).toContain('cannot reach')
  })

  it('recognises genuine network errors without misclassifying responses, cancellations, or timeouts', () => {
    expect(isNetworkError({ request: {} })).toBe(true)
    expect(isNetworkError({ code: 'ERR_NETWORK' })).toBe(true)
    expect(isNetworkError({ code: 'ERR_NETWORK', response: { status: 503 } })).toBe(false)
    expect(isNetworkError({ request: {}, response: { status: 500 } })).toBe(false)
    expect(isNetworkError({ request: {}, code: 'ERR_CANCELED' })).toBe(false)
    expect(isNetworkError({ request: {}, __CANCEL__: true })).toBe(false)
    expect(isNetworkError({ request: {}, code: 'ECONNABORTED' })).toBe(false)
    expect(isNetworkError({ request: {}, code: 'ETIMEDOUT' })).toBe(false)
    expect(isNetworkError(null)).toBe(false)
  })

  it('does not expose transport internals as user-facing messages', () => {
    expect(
      resolveApiError({
        response: {
          status: 500,
          data: { message: 'Network Error' },
        },
      }),
    ).toBe('The learning service is having trouble right now. Please try again shortly.')
  })

  it('cleans unsafe and oversized backend messages before display', () => {
    const message = `  Please retry\u202e\n${'x'.repeat(400)}  `

    const resolved = resolveApiError({
      response: {
        status: 400,
        data: { message },
      },
    })

    expect(resolved).toMatch(/^Please retry x+/)
    expect(resolved).not.toContain('\u202e')
    expect(resolved).not.toContain('\n')
    expect(resolved).toHaveLength(280)
    expect(resolved.endsWith('...')).toBe(true)
  })

  it('uses status-aware fallbacks for common authorization and server failures', () => {
    expect(resolveApiError({ response: { status: 401, data: {} } })).toBe('Please sign in again to continue.')
    expect(resolveApiError({ response: { status: 403, data: {} } })).toBe('You do not have permission to do that.')
    expect(resolveApiError({ response: { status: 404, data: {} } }, 'Missing course.')).toBe('Missing course.')
    expect(resolveApiError({ response: { status: 503, data: {} } })).toContain('having trouble')
  })

  it('explains a missing item and a rate limit when the server sends no readable message (SDD Table 6.3)', () => {
    expect(resolveApiError({ response: { status: 404, data: {} } })).toBe(
      'This item is not available any more. Please go back and choose another one.',
    )
    expect(resolveApiError({ response: { status: 429, data: {} } }, 'Could not load lessons.')).toBe(
      'You are doing that too often. Please wait a moment and try again.',
    )
    expect(resolveApiError({ response: { status: 418, data: {} } })).toBe(
      'We could not complete that request. Please try again.',
    )
  })

  it('localizes generic transport and authorization errors from the active document language', () => {
    document.documentElement.lang = 'zh-CN'
    expect(resolveApiError({ response: { status: 401, data: {} } })).toBe('请重新登录后继续。')
    expect(resolveApiError({ request: {} })).toContain('无法连接学习服务')

    document.documentElement.lang = 'ms'
    expect(resolveApiError({ response: { status: 403, data: {} } })).toContain('tiada kebenaran')
    expect(resolveApiError({ code: 'ECONNABORTED' })).toContain('terlalu lama')
  })
})

describe('hasServerMessage', () => {
  const TAKEN = 'Email is already registered.'
  const refusal = (message: unknown) => ({ response: { status: 400, data: { message } } })

  it('recognises the refusal whatever its case, spacing or final full stop, as translation does', () => {
    expect(hasServerMessage(refusal(TAKEN), TAKEN)).toBe(true)
    expect(hasServerMessage(refusal('  email is\nalready   registered '), TAKEN)).toBe(true)
  })

  it('does not take another message, no message or a failure without an answer for it', () => {
    expect(hasServerMessage(refusal('Invalid email or password.'), TAKEN)).toBe(false)
    expect(hasServerMessage(refusal(undefined), TAKEN)).toBe(false)
    expect(hasServerMessage(new Error(TAKEN), TAKEN)).toBe(false)
    expect(hasServerMessage(null, TAKEN)).toBe(false)
  })
})

describe('apiFieldErrors', () => {
  it('takes the first readable message of each field the server rejected', () => {
    const reason = {
      response: {
        status: 400,
        data: {
          message: 'The information you entered is incomplete or invalid. Please check it and try again.',
          fieldErrors: {
            apiKey: ['Enter the API key.', 'Second'],
            modelName: [null, '  ', 'Network Error', '  Enter the model name  for this provider. '],
            x: [],
          },
        },
      },
    }

    expect(apiFieldErrors(reason)).toEqual({
      apiKey: 'Enter the API key.',
      modelName: 'Enter the model name for this provider.',
    })
  })

  it('is empty for failures without field errors', () => {
    expect(apiFieldErrors(null)).toEqual({})
    expect(apiFieldErrors({ response: { status: 409, data: { message: 'Changed.' } } })).toEqual({})
    expect(apiFieldErrors({ response: { data: { fieldErrors: 'nope' } } })).toEqual({})
    expect(apiFieldErrors({ response: { data: { fieldErrors: [['Not a field.']] } } })).toEqual({})
  })
})
