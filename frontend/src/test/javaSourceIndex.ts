/*
 * Lightweight Java lexical and declaration indexer for backendMessageScanner.ts.
 * Recognises the Java patterns used by this backend (classes, methods, records, fields, constants);
 * not a general Java parser.
 */

import { itemAt } from './itemAt'

export type JavaToken = { kind: 'word' | 'text' | 'number' | 'mark' | 'char'; value: string }

export type JavaMethod = {
  name: string
  params: string[]
  paramTypes: Map<string, string>
  isPrivate: boolean
  start: number
  end: number
}

type JavaConstant = { index: number; numeric: boolean }

export type JavaFile = {
  path: string
  cls: string
  tokens: JavaToken[]
  methods: JavaMethod[]
  constants: Map<string, JavaConstant>
  fieldTypes: Map<string, string>
}

const JAVA_ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', s: ' ' }
const NOT_A_METHOD = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'synchronized',
  'new',
  'record',
  'return',
  'throw',
  'try',
])
const MODIFIERS = new Set(['static', 'final', 'private', 'public', 'protected'])
const OPENERS = new Set(['(', '[', '{'])
const CLOSERS = new Set([')', ']', '}'])
const PRIMITIVES = new Set(['boolean', 'byte', 'short', 'int', 'long', 'float', 'double', 'char'])

function unescapeJava(body: string): string {
  return body.replace(/\\(?:u+([0-9a-fA-F]{4})|(.))/gs, (_, hex, escaped) =>
    hex ? String.fromCharCode(parseInt(hex, 16)) : (JAVA_ESCAPES[escaped] ?? escaped),
  )
}

export function tokenize(src: string): JavaToken[] {
  const tokens: JavaToken[] = []
  let i = 0
  while (i < src.length) {
    const c = src.charAt(i)
    if (c.trim() === '') {
      i++
    } else if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++
    } else if (src.startsWith('/*', i)) {
      const stop = src.indexOf('*/', i + 2)
      if (stop < 0) throw new SyntaxError('Unterminated Java block comment.')
      i = stop + 2
    } else if (c === '"' || c === "'") {
      const block = src.startsWith('"""', i)
      const delimiter = block ? '"""' : c
      const start = i + delimiter.length
      let j = start
      while (j < src.length && !src.startsWith(delimiter, j)) j += src[j] === '\\' ? 2 : 1
      if (j >= src.length) {
        if (block) throw new SyntaxError('Unterminated Java text block.')
        throw new SyntaxError(`Unterminated Java ${c === '"' ? 'string' : 'character'} literal.`)
      }
      // Text blocks contain AI prompts. Keep their content verbatim for the literal inventory.
      const body = src.slice(start, j)
      tokens.push({ kind: c === '"' ? 'text' : 'char', value: block ? body : unescapeJava(body) })
      i = j + delimiter.length
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1
      while (j < src.length && /[A-Za-z0-9_$]/.test(src.charAt(j))) j++
      tokens.push({ kind: 'word', value: src.slice(i, j) })
      i = j
    } else if (/[0-9]/.test(c)) {
      let j = i + 1
      while (j < src.length && /[A-Za-z0-9_.]/.test(src.charAt(j))) j++
      tokens.push({ kind: 'number', value: src.slice(i, j) })
      i = j
    } else if (src.startsWith('->', i) || src.startsWith('::', i)) {
      tokens.push({ kind: 'mark', value: src.slice(i, i + 2) })
      i += 2
    } else {
      tokens.push({ kind: 'mark', value: c })
      i++
    }
  }
  return tokens
}

export function depthStep(token: JavaToken): number {
  if (token.kind !== 'mark') return 0
  return OPENERS.has(token.value) ? 1 : CLOSERS.has(token.value) ? -1 : 0
}

export function isMark(token: JavaToken | undefined, value: string): boolean {
  return token?.kind === 'mark' && token.value === value
}

export function isWord(token: JavaToken | undefined, value: string): boolean {
  return token?.kind === 'word' && token.value === value
}

export function matchClose(tokens: JavaToken[], open: number): number {
  let depth = 0
  for (let k = open; k < tokens.length; k++) {
    depth += depthStep(itemAt(tokens, k))
    if (depth === 0) return k
  }
  return tokens.length - 1
}

/** Splits arguments or concatenated message parts, leaving nested expressions intact. */
export function splitTopLevel(
  tokens: JavaToken[],
  from: number,
  to: number,
  separator: ',' | '+',
  angleBrackets = false,
): Array<[number, number]> {
  const parts: Array<[number, number]> = []
  let depth = 0
  let start = from
  for (let k = from; k < to; k++) {
    const token = itemAt(tokens, k)
    depth += depthStep(token)
    if (angleBrackets && token.kind === 'mark') {
      if (token.value === '<') depth += 1
      else if (token.value === '>') depth = Math.max(0, depth - 1)
    }
    if (depth === 0 && isMark(token, separator)) {
      parts.push([start, k])
      start = k + 1
    }
  }
  if (to > from) parts.push([start, to])
  return parts
}

/** End of the expression starting at `from`: the first top-level `;` or `,`, or an unmatched closing bracket. */
export function expressionEnd(tokens: JavaToken[], from: number): number {
  let depth = 0
  for (let k = from; k < tokens.length; k++) {
    const token = itemAt(tokens, k)
    if (token.kind === 'mark' && CLOSERS.has(token.value) && depth === 0) return k
    depth += depthStep(token)
    if (depth === 0 && token.kind === 'mark' && (token.value === ';' || token.value === ',')) return k
  }
  return tokens.length
}

export function lastWord(tokens: JavaToken[], from: number, to: number): string {
  const idx = lastWordIndex(tokens, from, to)
  return tokens[idx]?.value ?? ''
}

function lastWordIndex(tokens: JavaToken[], from: number, to: number): number {
  for (let k = to - 1; k >= from; k--) if (tokens[k]?.kind === 'word') return k
  return -1
}

/** Simple type name immediately before the variable or parameter at `nameIndex`, or null when none applies. */
function typeBefore(tokens: JavaToken[], nameIndex: number): string | null {
  let k = nameIndex - 1
  if (k >= 2 && isMark(tokens[k], '.') && isMark(tokens[k - 1], '.') && isMark(tokens[k - 2], '.')) k -= 3
  while (isMark(tokens[k], ']') || isMark(tokens[k], '>')) {
    const close = itemAt(tokens, k).value
    const open = close === ']' ? '[' : '<'
    let depth = 0
    while (k >= 0) {
      if (isMark(tokens[k], close)) depth++
      else if (isMark(tokens[k], open)) depth--
      k--
      if (depth === 0) break
    }
  }
  const token = tokens[k]
  if (!token || token.kind !== 'word') return null
  if (!/^[A-Z]/.test(token.value) && !PRIMITIVES.has(token.value)) return null
  return token.value
}

function isMethodPrivate(tokens: JavaToken[], methodNameIndex: number): boolean {
  let depth = 0
  for (let k = methodNameIndex - 1; k >= 0; k--) {
    const token = itemAt(tokens, k)
    if (token.kind === 'mark') {
      if (token.value === ')' || token.value === ']' || token.value === '>') {
        depth++
      } else if (token.value === '(' || token.value === '[' || token.value === '<') {
        if (--depth < 0) break
      } else if (depth === 0 && (token.value === ';' || token.value === '{' || token.value === '}')) {
        break
      }
    } else if (depth === 0 && isWord(token, 'private')) {
      return true
    }
  }
  return false
}

export function enclosingMethod(methods: readonly JavaMethod[], index: number): JavaMethod | null {
  let best: JavaMethod | null = null
  for (const m of methods) if (index > m.start && index < m.end && (!best || m.start > best.start)) best = m
  return best
}

function findMethods(tokens: JavaToken[]): JavaMethod[] {
  const methods: JavaMethod[] = []
  for (let k = 1; k < tokens.length - 1; k++) {
    const token = itemAt(tokens, k)
    if (token.kind !== 'word' || NOT_A_METHOD.has(token.value) || !isMark(tokens[k + 1], '(')) continue
    const prev = itemAt(tokens, k - 1)
    const declared =
      prev.kind === 'word'
        ? !NOT_A_METHOD.has(prev.value) && prev.value !== 'else'
        : ['>', ']'].includes(prev.value) || (/^[A-Z]/.test(token.value) && ['{', ';', '}', ')'].includes(prev.value))
    if (!declared) continue
    const close = matchClose(tokens, k + 1)
    let body = close + 1
    if (isWord(tokens[body], 'throws')) {
      while (body < tokens.length && !isMark(tokens[body], '{') && !isMark(tokens[body], ';')) body++
    }
    if (!isMark(tokens[body], '{')) continue
    const paramTypes = new Map<string, string>()
    const params = splitTopLevel(tokens, k + 2, close, ',', true).map(([s, e]) => {
      const idx = lastWordIndex(tokens, s, e)
      const name = tokens[idx]?.value ?? ''
      if (name) {
        const paramType = typeBefore(tokens, idx)
        if (paramType) paramTypes.set(name, paramType)
      }
      return name
    })
    methods.push({
      name: token.value,
      params,
      paramTypes,
      isPrivate: isMethodPrivate(tokens, k),
      start: body,
      end: matchClose(tokens, body),
    })
  }
  return methods
}

// Index field declarations once, excluding method locals even when they are final.
function findFields(tokens: JavaToken[], methods: JavaMethod[]) {
  const fieldTypes = new Map<string, string>()
  const constants = new Map<string, JavaConstant>()
  for (let k = 1; k < tokens.length - 1; k++) {
    const { kind, value: name } = itemAt(tokens, k)
    const initialized = isMark(tokens[k + 1], '=')
    if (kind !== 'word' || (!initialized && !isMark(tokens[k + 1], ';')) || enclosingMethod(methods, k)) continue
    const type = typeBefore(tokens, k)
    if (!type) continue
    fieldTypes.set(name, type)
    if (!initialized || !['String', 'int', 'long'].includes(type) || !isWord(tokens[k - 1], type)) continue
    for (let q = k - 2; q >= 0; q--) {
      const modifier = tokens[q]
      if (modifier?.kind !== 'word' || !MODIFIERS.has(modifier.value)) break
      if (modifier.value === 'final') {
        constants.set(name, { index: k + 2, numeric: type !== 'String' })
        break
      }
    }
  }
  return { constants, fieldTypes }
}

/** Resolves the simple declared type of an identifier visible at `before` inside `file`/`method`. */
export function declaredType(file: JavaFile, method: JavaMethod | null, name: string, before: number): string | null {
  const paramType = method?.paramTypes.get(name)
  if (paramType) return paramType
  if (method) {
    const t = file.tokens
    for (let k = Math.min(before, method.end - 1) - 1; k > method.start; k--) {
      if (!isWord(t[k], name)) continue
      const nextToken = t[k + 1]
      if (nextToken?.kind !== 'mark') continue
      const next = nextToken.value
      if (next !== '=' && next !== ';' && next !== ':') continue
      const constructor = t[k + 3]
      if (isWord(t[k - 1], 'var') && next === '=' && isWord(t[k + 2], 'new') && constructor?.kind === 'word') {
        return constructor.value
      }
      const localType = typeBefore(t, k)
      if (localType) return localType
    }
  }
  return file.fieldTypes.get(name) ?? null
}

/** True when `tokens[arrowIndex]` (`->`) opens a `case ... ->` or `default ->` switch arm rather than a lambda. */
export function isSwitchArrowArm(tokens: JavaToken[], arrowIndex: number): boolean {
  let depth = 0
  for (let k = arrowIndex - 1; k >= 0; k--) {
    const token = itemAt(tokens, k)
    const step = depthStep(token)
    if (step !== 0) {
      depth -= step
      if (depth < 0) return false
      continue
    }
    if (depth !== 0) continue
    if (token.kind === 'mark') {
      if (token.value === ';' || token.value === '=') return false
      continue
    }
    if (token.kind !== 'word') continue
    if (token.value === 'return' || token.value === 'yield' || token.value === 'throw') return false
    if (token.value === 'case' || token.value === 'default') return true
  }
  return false
}

/** True when `tokens[qIndex]` (`?`) is a Java generic wildcard (`<?>`, `<? extends ...>`) rather than a ternary operator. */
export function isWildcardQuestion(tokens: JavaToken[], qIndex: number): boolean {
  const prev = tokens[qIndex - 1]
  const next = tokens[qIndex + 1]
  return (
    (prev?.kind === 'mark' && (prev.value === '<' || prev.value === ',')) ||
    (next?.kind === 'mark' && (next.value === '>' || next.value === ','))
  )
}

export function indexJavaFile(path: string, source: string): JavaFile {
  const tokens = tokenize(source)
  const methods = findMethods(tokens)
  return {
    path,
    cls: path.slice(path.lastIndexOf('/') + 1, -'.java'.length),
    tokens,
    methods,
    ...findFields(tokens, methods),
  }
}
