import { describe, expect, it } from 'vitest'

import { parseWebUrl } from './webUrl'

describe('parseWebUrl', () => {
  it.each([
    'https://example.com/lesson',
    'http://example.com:8080/video?id=1',
    'https://example.com/lesson?contact=name@example.com',
  ])('parses a full web link: %s', (link) => {
    expect(parseWebUrl(link)?.href).toBe(link)
  })

  it.each([
    'https://example.com:0/lesson',
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'https://user:pass@example.com/lesson',
    'https://@example.com/lesson',
    'https:///example.com/lesson',
    'https://example.com\\lesson',
    'https://example.com/lesson\n',
    'https://example.com/lesson\u0085one',
    '//example.com/lesson',
    '/student/classes',
    '',
    'not a url',
  ])('rejects a malformed or unsafe link: %s', (link) => {
    expect(parseWebUrl(link)).toBeNull()
  })
})
