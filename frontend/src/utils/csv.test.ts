import { describe, expect, it } from 'vitest'

import { toCsv } from './csv'

describe('CSV text', () => {
  it('quotes cells with commas, quotes and line breaks', () => {
    expect(toCsv([['plain', 'a, b', 'say "hi"', 'two\nlines', null, 42]])).toBe(
      'plain,"a, b","say ""hi""","two\nlines",,42\r\n',
    )
  })

  it('neutralises text a spreadsheet would run as a formula, including leading whitespace or newlines, but not negative numbers', () => {
    expect(toCsv([['=SUM(A1:A2)', '@cmd', '+1', ' =1+1', '\u00a0@cmd', '\n=1+1', -3]])).toBe(
      "'=SUM(A1:A2),'@cmd,'+1,' =1+1,'\u00a0@cmd,\"'\n=1+1\",-3\r\n",
    )
  })

  it('checks control characters after spaces and keeps plain indentation', () => {
    expect(toCsv([[' \tvalue', '\u3000\rvalue', '\uFEFF\nvalue', '  text', '  ', '']])).toBe(
      '\' \tvalue,"\'\u3000\rvalue","\'\uFEFF\nvalue",  text,  ,\r\n',
    )
  })

  it('protects full-width operators and invisible prefixes without changing ordinary text or numbers', () => {
    expect(toCsv([['＝1', '＋2', '－3', '＠name', '\u200b =4', '\u0085+5', ' 你好', -6]])).toBe(
      "'＝1,'＋2,'－3,'＠name,'\u200b =4,'\u0085+5, 你好,-6\r\n",
    )
  })

  it('joins rows with CRLF and returns empty string for an empty dataset', () => {
    expect(toCsv([])).toBe('')
    expect(toCsv([['Metric', 'Value'], ['Users', 15], []])).toBe('Metric,Value\r\nUsers,15\r\n\r\n')
  })
})
