import { messageKey } from '@/utils/serverMessages'

import { itemAt } from './itemAt'
import {
  declaredType,
  depthStep,
  enclosingMethod,
  expressionEnd,
  indexJavaFile,
  isMark,
  isSwitchArrowArm,
  isWildcardQuestion,
  isWord,
  lastWord,
  matchClose,
  splitTopLevel,
  type JavaFile,
  type JavaMethod,
  type JavaToken,
} from './javaSourceIndex'

/*
 * Completeness: the backend's Java sources are read, and every message that can reach a user must be translated.
 * Lexing and declaration indexing live in javaSourceIndex.ts; this file evaluates message expressions and traces
 * ResponseStatusException / Notification sinks across callers.
 */

/** A message part: fixed text, a parameter or record component of the code around it, or any other value. */
type MessagePart =
  | { lit: string }
  | { param: number; text: string }
  | { record: string; arity: number; index: number; text: string }
  | { hole: string }
export type MessageParts = MessagePart[]
type StatusExpression = { code: number } | { param: number }

export type ExtractedMessage = {
  status: number
  parts: MessageParts
  /** A template message finished with a fixed value that the code passes in. */
  example: boolean
}

/** A parameter or record component that ends up in (or as) an exception message. */
type Sink = {
  kind: 'call' | 'new'
  cls: string
  name: string
  arity: number
  isPrivate: boolean
  template: MessageParts
}

/** A recursive caller can keep appending text, so comparing complete templates alone cannot stop cycles. */
class ForwardingQueue<T extends Sink> {
  private readonly entries = new Map<string, { sink: T; path: string[] }>()
  private path: string[] = []

  add(sink: T): void {
    const target = `${sink.cls}.${sink.name}/${sink.arity}`
    if (this.path.includes(target)) throw new Error(`Cyclic message forwarding at ${target}.`)
    const key = JSON.stringify(sink)
    if (!this.entries.has(key)) this.entries.set(key, { sink, path: [...this.path, target] })
  }

  follow(visit: (sink: T) => void): void {
    // Map iteration includes any new callers queued by visit.
    for (const { sink, path } of this.entries.values()) {
      this.path = path
      visit(sink)
    }
  }
}

type MessageSink = Sink & {
  /** Record component index when `kind === 'new'`. */
  fieldIndex: number | null
  status: StatusExpression
  /** The value is part of a longer text (a template), not the whole message. */
  embedded: boolean
  /** True once a template slot has been filled with a fixed literal value from a caller. */
  example: boolean
}

const HTTP_STATUS: Readonly<Record<string, number>> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
}

/** Distinct parameter indices referenced by a message template, in appearance order. */
function paramSlots(parts: MessageParts): number[] {
  return [...new Set(parts.flatMap((part) => ('param' in part ? [part.param] : [])))]
}

/** The call index points to the simple class name even when the source spells out its package. */
function isConstructorCall(tokens: JavaToken[], index: number): boolean {
  let previous = index - 1
  while (isMark(tokens[previous], '.') && tokens[previous - 1]?.kind === 'word') previous -= 2
  return isWord(tokens[previous], 'new')
}

function isAllLiterals(parts: MessageParts): parts is Array<{ lit: string }> {
  return parts.every((part) => 'lit' in part)
}

function isNullHole(parts: MessageParts): boolean {
  const [part] = parts
  return parts.length === 1 && !!part && 'hole' in part && part.hole === 'null'
}

function singleLiteral(alternatives: readonly MessageParts[]): string | null {
  const [parts] = alternatives
  if (alternatives.length !== 1 || !parts || !isAllLiterals(parts)) return null
  return parts.map((part) => part.lit).join('')
}

/** Replaces unresolved parameter/record placeholders with opaque `{}` holes. */
function asHoles(parts: MessageParts): MessageParts {
  return parts.map((p) => ('record' in p || 'param' in p ? { hole: p.text } : p))
}

const NUMERIC_TYPES = new Set(['byte', 'short', 'int', 'long', 'float', 'double', 'Integer', 'Long'])

/** A forwarded call can reach the same value along several paths. Keep each distinct value in discovery order. */
function collectDistinct<T>(items: Map<string, T>, value: T): void {
  items.set(JSON.stringify(value), value)
}

/** The cartesian product: every way of taking one option from each group, in group order. */
function combinations<T>(groups: readonly (readonly T[])[]): T[][] {
  return groups.reduce<T[][]>(
    (partial, options) => partial.flatMap((combination) => options.map((option) => [...combination, option])),
    [[]],
  )
}

/** Substitutes every parameter in `slots` across the cartesian product of caller argument alternatives. */
function substituteSlots(
  template: MessageParts,
  slots: readonly number[],
  choices: readonly MessageParts[][],
): Array<{ parts: MessageParts; substitutedLiteral: boolean }> {
  return combinations(choices).map((combination) => {
    let substitutedLiteral = false
    const parts = template.flatMap((part): MessagePart[] => {
      if (!('param' in part)) return [part]
      const index = slots.indexOf(part.param)
      if (index < 0) return [part]
      const value = itemAt(combination, index)
      if (isAllLiterals(value)) substitutedLiteral = true
      return value
    })
    return { parts, substitutedLiteral }
  })
}

/** Finds the top-level ternary `?` / `:` split in `tokens[from..to)`, respecting nested ternaries and `<?>` wildcards. */
function findTopLevelTernary(
  tokens: JavaToken[],
  from: number,
  to: number,
): { question: number; colon: number } | null {
  let depth = 0
  let question = -1
  let pending = 0
  for (let k = from; k < to; k++) {
    depth += depthStep(itemAt(tokens, k))
    if (depth !== 0) continue
    if (isMark(tokens[k], '?') && !isWildcardQuestion(tokens, k)) {
      if (pending === 0) question = k
      pending++
    } else if (pending && isMark(tokens[k], ':')) {
      if (--pending === 0) return { question, colon: k }
    }
  }
  return null
}

/**
 * Finds the messages the backend sends with a failed request: the message of every ResponseStatusException
 * (GlobalExceptionHandler replaces IllegalArgumentException with the generic invalid-request message), followed
 * through constants, local variables, helper methods and record components (an upload policy's messages).
 */
export class BackendMessageExtractor {
  readonly files: JavaFile[] = []
  private readonly classes = new Map<string, JavaFile>()
  private readonly calls = new Map<string, Array<{ file: JavaFile; index: number }>>()
  private readonly evaluating = new Set<string>()
  /** Record component name -> the records that declare it, with the component's position. */
  private readonly recordComponents = new Map<string, Array<{ record: string; index: number; arity: number }>>()

  constructor(sources: ReadonlyArray<{ path: string; source: string }>) {
    for (const { path, source } of sources) {
      const file = indexJavaFile(path, source)
      this.files.push(file)
      this.classes.set(file.cls, file)
      this.indexCallsAndRecords(file)
    }
  }

  /** The `List.of("...", ...)` strings of a constant, e.g. the pass-through hints of FriendlyErrorMessageResolver. */
  stringList(cls: string, constant: string): string[] {
    const file = this.classes.get(cls)
    if (!file) return []
    const tokens = file.tokens
    for (let k = 0; k < tokens.length - 5; k++) {
      if (
        !isWord(tokens[k], constant) ||
        !isMark(tokens[k + 1], '=') ||
        !isWord(tokens[k + 2], 'List') ||
        !isMark(tokens[k + 3], '.') ||
        !isWord(tokens[k + 4], 'of') ||
        !isMark(tokens[k + 5], '(')
      ) {
        continue
      }
      const close = matchClose(tokens, k + 5)
      return splitTopLevel(tokens, k + 6, close, ',').map(([start, end], index) => {
        const text = singleLiteral(this.evaluate(file, start, end, null))
        if (text === null) throw new Error(`Cannot resolve ${cls}.${constant} item ${index + 1} as a fixed string.`)
        return text
      })
    }
    return []
  }

  /** The literal string value of a `final String` constant, e.g. `PlatformSettingsService.DEFAULT_AI_DISCLAIMER_TEXT`. */
  stringConstant(cls: string, constant: string): string | null {
    const file = this.classes.get(cls)
    const entry = file?.constants.get(constant)
    if (!file || !entry || entry.numeric) return null
    const end = expressionEnd(file.tokens, entry.index)
    return singleLiteral(this.evaluate(file, entry.index, end, null))
  }

  private indexCallsAndRecords(file: JavaFile) {
    const t = file.tokens
    for (let k = 1; k < t.length - 1; k++) {
      const token = t[k]
      if (token?.kind !== 'word' || !isMark(t[k + 1], '(')) continue
      const name = token.value
      const calls = this.calls.get(name) ?? []
      calls.push({ file, index: k })
      this.calls.set(name, calls)
      if (!isWord(t[k - 1], 'record')) continue
      const components = splitTopLevel(t, k + 2, matchClose(t, k + 1), ',', true)
      components.forEach(([s, e], index) => {
        const name = lastWord(t, s, e)
        const records = this.recordComponents.get(name) ?? []
        records.push({ record: token.value, index, arity: components.length })
        this.recordComponents.set(name, records)
      })
    }
  }

  private evaluate(
    file: JavaFile,
    from: number,
    to: number,
    method: JavaMethod | null,
    parenthesised?: string,
  ): MessageParts[] {
    const key = `${file.path}:${from}:${to}`
    if (this.evaluating.has(key)) throw new Error(`Cyclic message expression in ${file.path}.`)
    this.evaluating.add(key)
    try {
      const t = file.tokens
      // `condition ? a : b` gives both messages (supporting nested ternaries and `<?>` generic wildcards).
      const ternary = findTopLevelTernary(t, from, to)
      if (ternary) {
        return [
          ...this.evaluate(file, ternary.question + 1, ternary.colon, method),
          ...this.evaluate(file, ternary.colon + 1, to, method),
        ]
      }
      // `a + b + c` concatenates.
      const operands = splitTopLevel(t, from, to, '+')
      if (operands.length < 2) return this.evaluateOperand(file, from, to, method)
      const groups = operands.map(([s, e]) => this.evaluate(file, s, e, method))
      // Parenthesised arithmetic represents a single unknown value.
      if (
        parenthesised &&
        !groups.some(
          (group, i) =>
            group.some((alt) => alt.some((part) => 'lit' in part)) &&
            !this.isNumericOperand(file, ...itemAt(operands, i), method),
        )
      )
        return [[{ hole: parenthesised }]]
      return combinations(groups).map((combination) => combination.flat())
    } finally {
      this.evaluating.delete(key)
    }
  }

  private constant(file: JavaFile, name: string): MessageParts[] | null {
    const entry = file.constants.get(name)
    return entry === undefined ? null : this.evaluate(file, entry.index, expressionEnd(file.tokens, entry.index), null)
  }

  private isNumericOperand(file: JavaFile, from: number, to: number, method: JavaMethod | null): boolean {
    const t = file.tokens
    const size = to - from
    const first = t[from]
    if (size === 1 && first?.kind === 'number') return true
    if (size === 1 && first?.kind === 'word') {
      const type = declaredType(file, method, first.value, from)
      return type !== null && NUMERIC_TYPES.has(type)
    }
    const member = t[from + 2]
    if (size === 3 && first && member && isMark(t[from + 1], '.')) {
      return this.classes.get(first.value)?.constants.get(member.value)?.numeric === true
    }
    return false
  }

  private localVariable(file: JavaFile, method: JavaMethod, name: string, before: number): MessageParts[] | null {
    const t = file.tokens
    const alternatives: MessageParts[] = []
    const limit = Math.min(before, method.end - 2)
    for (let k = method.start; k < limit; k++) {
      if (!isWord(t[k], name) || isMark(t[k - 1], '.')) continue
      // Compound `+=` mutates the message dynamically: treat as opaque instead of dropping the appended suffix.
      if (isMark(t[k + 1], '+') && isMark(t[k + 2], '=')) return null
      if (isMark(t[k + 1], '=') && !isMark(t[k + 2], '=')) {
        alternatives.push(...this.evaluate(file, k + 2, expressionEnd(t, k + 2), method))
      }
    }
    return alternatives.length ? alternatives : null
  }

  private evaluateSameFileCall(
    file: JavaFile,
    name: string,
    arity: number,
    fallbackText: string,
  ): MessageParts[] | null {
    const helpers = file.methods.filter((m) => m.name === name && m.params.length === arity)
    if (!helpers.length) return null
    const returned = helpers.map((helper) => this.helperTexts(file, helper))
    if (returned.every((values) => values !== null)) return returned.flat()
    return [[{ hole: fallbackText }]]
  }

  private evaluateOperand(file: JavaFile, from: number, to: number, method: JavaMethod | null): MessageParts[] {
    const t = file.tokens
    const size = to - from
    const sourceText = () =>
      t
        .slice(from, to)
        .map((token) => (token.kind === 'text' ? JSON.stringify(token.value) : token.value))
        .join('')
    const first = t[from]
    if (size === 1 && first?.kind === 'text') return [[{ lit: first.value }]]
    if (size === 1 && first?.kind === 'number' && /^[0-9]+[lL]?$/.test(first.value)) {
      return [[{ lit: first.value.replace(/[lL]$/, '') }]]
    }
    if (size === 1 && first?.kind === 'word') {
      const name = first.value
      if (method?.params.includes(name)) return [[{ param: method.params.indexOf(name), text: name }]]
      const local = method ? this.localVariable(file, method, name, from) : null
      if (local) return local
      const constant = this.constant(file, name)
      if (constant) return constant
    }
    const member = t[from + 2]
    const qualified = first?.kind === 'word' && isMark(t[from + 1], '.') && member?.kind === 'word'
    if (size === 3 && qualified) {
      const owner = this.classes.get(first.value)
      const constant = owner && this.constant(owner, member.value)
      if (constant) return constant
    }
    if (isMark(t[from], '(') && matchClose(t, from) === to - 1) {
      return this.evaluate(file, from + 1, to - 1, method, sourceText())
    }
    // `helper(x)` or `this.helper(x)`: all same-file implementations (including inner-class overrides) of that arity.
    const callStart = isWord(t[from], 'this') && isMark(t[from + 1], '.') ? from + 2 : from
    if (t[callStart]?.kind === 'word' && isMark(t[callStart + 1], '(') && matchClose(t, callStart + 1) === to - 1) {
      const arity = splitTopLevel(t, callStart + 2, to - 1, ',').length
      const returned = this.evaluateSameFileCall(file, t[callStart].value, arity, sourceText())
      if (returned) return returned
    }
    // A fixed-message helper, or `value.component()` of a record that carries the message.
    if (size === 5 && qualified && isMark(t[from + 3], '(') && isMark(t[from + 4], ')')) {
      const owner = this.classes.get(first.value)
      const getter = owner?.methods.find((m) => m.name === member.value && m.params.length === 0)
      const body = owner && getter ? owner.tokens.slice(getter.start + 1, getter.end) : []
      if (body.length === 3 && isWord(body[0], 'return') && body[1]?.kind === 'text' && isMark(body[2], ';')) {
        return [[{ lit: body[1].value }]]
      }
      const records = this.recordComponents.get(member.value)
      if (records && !owner) {
        const receiverType = declaredType(file, method, first.value, from)
        const matched = receiverType ? records.filter((r) => r.record === receiverType) : records
        if (matched.length) {
          const text = sourceText()
          return matched.map((r) => [{ record: r.record, arity: r.arity, index: r.index, text }])
        }
      }
    }
    return [[{ hole: sourceText() }]]
  }

  private collectLiteralReturns(
    file: JavaFile,
    from: number,
    to: number,
    method: JavaMethod,
    out: MessageParts[],
  ): boolean {
    for (const parts of this.evaluate(file, from, to, method)) {
      if (isNullHole(parts)) continue
      if (!isAllLiterals(parts)) return false
      out.push(parts)
    }
    return true
  }

  /**
   * The texts a helper method returns: each fixed text of a body that picks one (`return switch (...) { case A ->
   * "..."; }`, or `if (...) return "..."; return "...";`), or the text of a body that is one `return` (its parameters
   * as values). Null for any other body.
   */
  private helperTexts(file: JavaFile, helper: JavaMethod): MessageParts[] | null {
    const t = file.tokens
    if (isWord(t[helper.start + 1], 'return') && isWord(t[helper.start + 2], 'switch')) {
      const block = matchClose(t, helper.start + 3) + 1
      const arms: MessageParts[] = []
      const end = matchClose(t, block)
      for (let k = block + 1; k < end; k++) {
        if (!isMark(t[k], '->')) continue
        const armEnd = expressionEnd(t, k + 1)
        if (!isMark(t[armEnd], ';')) return null
        if (!this.collectLiteralReturns(file, k + 1, armEnd, helper, arms)) return null
        k = armEnd
      }
      return arms.length ? arms : null
    }
    if (isWord(t[helper.start + 1], 'return') && expressionEnd(t, helper.start + 2) === helper.end - 1) {
      return this.evaluate(file, helper.start + 2, helper.end - 1, helper)
        .filter((alt) => !isNullHole(alt))
        .map((alt) => alt.map((p) => ('param' in p ? { hole: p.text } : p)))
    }
    const texts: MessageParts[] = []
    for (let k = helper.start + 1; k < helper.end; k++) {
      // Skip lambda block bodies (which return values for stream predicates, etc.), but enter arrow-switch arms.
      if (isMark(t[k], '->') && isMark(t[k + 1], '{') && !isSwitchArrowArm(t, k)) {
        k = matchClose(t, k + 1)
        continue
      }
      if (!isWord(t[k], 'return')) continue
      const end = expressionEnd(t, k + 1)
      if (!this.collectLiteralReturns(file, k + 1, end, helper, texts)) return null
      k = end
    }
    return texts.length ? texts : null
  }

  /** A status the map does not know counts as a plain 400: the message is shown as sent, so it must be translated. */
  private evaluateStatus(file: JavaFile, from: number, to: number, method: JavaMethod | null): StatusExpression {
    const t = file.tokens
    const last = t[to - 1]
    if (!last) return { code: 400 }
    const code = HTTP_STATUS[last.value]
    if (code !== undefined) return { code }
    if (to - from === 1 && method?.params.includes(last.value)) return { param: method.params.indexOf(last.value) }
    return { code: 400 }
  }

  /** True when tokens[k] (the sink's name followed by `(`) calls the sink's method or constructs its record. */
  private isCallOf(
    sink: Pick<MessageSink, 'kind' | 'cls'>,
    file: JavaFile,
    k: number,
    method: JavaMethod | null,
  ): boolean {
    const t = file.tokens
    const prev = t[k - 1]
    if (sink.kind === 'new') return isConstructorCall(t, k)
    if (prev?.kind === 'mark' && ['>', ']', '::'].includes(prev.value)) return false
    const qualifier = isMark(prev, '.') ? t[k - 2] : null
    if (qualifier) {
      if (qualifier.kind !== 'word') return true
      if (qualifier.value === 'this') return file.cls === sink.cls
      if (this.classes.has(qualifier.value)) return qualifier.value === sink.cls
      const receiverType = declaredType(file, method, qualifier.value, k)
      if (receiverType && (file.cls !== sink.cls || this.classes.has(receiverType))) {
        return receiverType === sink.cls
      }
      return true
    }
    if (prev?.kind === 'word' && !['return', 'throw', 'else'].includes(prev.value)) return false
    return file.cls === sink.cls
  }

  private *callsOf(sink: Sink) {
    for (const { file, index } of this.calls.get(sink.name) ?? []) {
      if (sink.kind === 'call' && sink.isPrivate && file.cls !== sink.cls) continue
      const method = enclosingMethod(file.methods, index)
      if (!this.isCallOf(sink, file, index, method)) continue
      const args = splitTopLevel(file.tokens, index + 2, matchClose(file.tokens, index + 1), ',')
      if (args.length === sink.arity) yield { file, args, method }
    }
  }

  private addCallSink(
    sinks: ForwardingQueue<MessageSink>,
    file: JavaFile,
    method: JavaMethod,
    sink: Pick<MessageSink, 'status' | 'template' | 'embedded' | 'example'>,
  ): void {
    sinks.add({
      kind: 'call',
      cls: file.cls,
      name: method.name,
      arity: method.params.length,
      isPrivate: method.isPrivate,
      fieldIndex: null,
      ...sink,
    })
  }

  /**
   * Records the messages of one throw, or of one place that supplies a helper's message. A parameter or record
   * component that is the whole message is followed to its callers. Inside a longer text it is a value (a status, a
   * content label, a title): the text is a template, and each caller that passes a fixed value adds an example.
   */
  private recordThrown(
    state: { found: Map<string, ExtractedMessage>; sinks: ForwardingQueue<MessageSink> },
    file: JavaFile,
    method: JavaMethod | null,
    status: StatusExpression,
    alternatives: MessageParts[],
    example = false,
  ): void {
    for (const alt of alternatives) {
      const only = alt.length === 1 ? alt[0] : null
      if (only && 'record' in only && 'code' in status) {
        state.sinks.add({
          kind: 'new',
          cls: '',
          name: only.record,
          arity: only.arity,
          isPrivate: false,
          fieldIndex: only.index,
          status,
          template: alt,
          embedded: false,
          example: false,
        })
        continue
      }
      if (only && 'param' in only && method) {
        this.addCallSink(state.sinks, file, method, {
          status,
          template: alt,
          embedded: false,
          example: false,
        })
        continue
      }
      if ('code' in status) {
        collectDistinct(state.found, {
          status: status.code,
          parts: asHoles(alt),
          example: example && isAllLiterals(alt),
        })
      }
      if ((paramSlots(alt).length > 0 || 'param' in status) && method) {
        this.addCallSink(state.sinks, file, method, {
          status,
          template: alt,
          embedded: true,
          example,
        })
      }
    }
  }

  private expandEmbeddedSink(
    state: { found: Map<string, ExtractedMessage>; sinks: ForwardingQueue<MessageSink> },
    sink: MessageSink,
    slots: readonly number[],
    call: { file: JavaFile; args: Array<[number, number]>; method: JavaMethod | null },
    status: StatusExpression,
  ): void {
    const { file, args, method } = call
    if (slots.length === 0) {
      this.recordThrown(state, file, method, status, [sink.template], sink.example)
      return
    }
    if ('param' in sink.status && 'code' in status && !sink.example) {
      collectDistinct(state.found, {
        status: status.code,
        parts: asHoles(sink.template),
        example: false,
      })
    }
    const enqueue = (template: MessageParts, example: boolean) => {
      if (method) {
        this.addCallSink(state.sinks, file, method, { status, template, embedded: true, example })
      }
    }
    const choices = slots.map((slot) => this.evaluate(file, ...itemAt(args, slot), method))
    for (const { parts, substitutedLiteral } of substituteSlots(sink.template, slots, choices)) {
      const nextExample = sink.example || substitutedLiteral
      if (paramSlots(parts).length > 0) {
        enqueue(parts, nextExample)
        if (nextExample && 'param' in status && !sink.example) enqueue(asHoles(sink.template), false)
      } else if (isAllLiterals(parts)) {
        if ('code' in status) {
          collectDistinct(state.found, { status: status.code, parts, example: true })
        } else {
          enqueue(parts, true)
          if (!sink.example) enqueue(asHoles(sink.template), false)
        }
      } else if ('param' in status) {
        enqueue(asHoles(parts), false)
      }
    }
  }

  extract(): ExtractedMessage[] {
    const state = {
      found: new Map<string, ExtractedMessage>(),
      sinks: new ForwardingQueue<MessageSink>(),
    }

    for (const exceptionType of ['ResponseStatusException', 'RetryLaterException']) {
      const isRetryLater = exceptionType === 'RetryLaterException'
      for (const { file, index } of this.calls.get(exceptionType) ?? []) {
        const t = file.tokens
        if (!isConstructorCall(t, index)) continue
        const args = splitTopLevel(t, index + 2, matchClose(t, index + 1), ',')
        const messageArg = isRetryLater ? args[0] : args[1]
        if (!messageArg) continue
        const method = enclosingMethod(file.methods, index)
        const status: StatusExpression = isRetryLater
          ? { code: 429 }
          : this.evaluateStatus(file, ...itemAt(args, 0), method)
        this.recordThrown(state, file, method, status, this.evaluate(file, messageArg[0], messageArg[1], method))
      }
    }

    // Follow each forwarded parameter or record component to the places that supply it, until nothing new is found.
    state.sinks.follow((sink) => {
      const slots = paramSlots(sink.template)
      let called = false
      for (const call of this.callsOf(sink)) {
        called = true
        const { file, args, method } = call
        const status: StatusExpression =
          'param' in sink.status ? this.evaluateStatus(file, ...itemAt(args, sink.status.param), method) : sink.status
        if (!sink.embedded) {
          const argIndex = sink.kind === 'new' ? sink.fieldIndex! : itemAt(slots, 0)
          this.recordThrown(state, file, method, status, this.evaluate(file, ...itemAt(args, argIndex), method))
          continue
        }
        this.expandEmbeddedSink(state, sink, slots, call, status)
      }
      // Fail loudly when a forwarded message or parameterized-status sink has no matching Java call site.
      if (!called && (!sink.embedded || !('code' in sink.status))) {
        collectDistinct(state.found, {
          status: 'code' in sink.status ? sink.status.code : 400,
          parts: asHoles(sink.template),
          example: sink.example && isAllLiterals(sink.template),
        })
      }
    })
    return [...state.found.values()]
  }

  /**
   * The titles and messages of in-app notifications: the text set as a `Notification`'s title or message
   * (`NotificationService.draft`), followed through the parameters that carry it (the `*Draft` helpers and callers of
   * `NotificationService.draft`) to the places that write it. A value the code computes (a name, a title, a number) is
   * a hole.
   */
  notificationTexts(): NotificationText[] {
    type TextSink = Sink & {
      field: NotificationField
      origin?: string
    }
    const found = new Map<string, NotificationText>()
    const sinks = new ForwardingQueue<TextSink>()
    /**
     * A text with a parameter of its method in it is followed to the callers; any other is one the backend writes. The
     * text belongs to the file that wrote its first fixed words, not to the one that passes a value such as a reason.
     */
    const resolve = (
      file: JavaFile,
      method: JavaMethod | null,
      field: NotificationField,
      parts: MessageParts,
      origin = parts.some((p) => 'lit' in p) ? file.path : undefined,
    ) => {
      if (method && parts.some((p) => 'param' in p)) {
        sinks.add({
          kind: 'call',
          cls: file.cls,
          name: method.name,
          arity: method.params.length,
          isPrivate: method.isPrivate,
          field,
          template: parts,
          origin,
        })
        return
      }
      collectDistinct(found, {
        field,
        parts: asHoles(parts),
        file: origin ?? file.path,
      })
    }

    for (const [setter, field] of NOTIFICATION_SETTERS) {
      for (const { file, index } of this.calls.get(setter) ?? []) {
        const t = file.tokens
        const receiver = t[index - 2]
        if (receiver?.kind !== 'word' || !isMark(t[index - 1], '.')) continue
        const method = enclosingMethod(file.methods, index)
        if (declaredType(file, method, receiver.value, index - 2) !== 'Notification') continue
        const end = matchClose(t, index + 1)
        for (const alt of this.evaluate(file, index + 2, end, method)) resolve(file, method, field, alt)
      }
    }

    sinks.follow((sink) => {
      const slots = paramSlots(sink.template)
      let called = false
      for (const { file, args, method } of this.callsOf(sink)) {
        called = true
        const choices = slots.map((slot) => this.evaluate(file, ...itemAt(args, slot), method))
        for (const { parts } of substituteSlots(sink.template, slots, choices)) {
          resolve(file, method, sink.field, parts, sink.origin)
        }
      }
      // A method no Java code calls (a request handler, a scheduled job) gets its parameters from outside: values.
      const owner = this.classes.get(sink.cls)
      if (!called && owner) resolve(owner, null, sink.field, sink.template, sink.origin)
    })
    return [...found.values()]
  }
}

type NotificationField = 'title' | 'message'
/** A notification title or message as the backend writes it, and the file that writes it. */
export type NotificationText = { field: NotificationField; parts: MessageParts; file: string }
const NOTIFICATION_SETTERS = new Map<string, NotificationField>([
  ['setTitle', 'title'],
  ['setMessage', 'message'],
])

/** Renders extracted message parts into normalized English text with `{}` placeholders. */
export function messageText(parts: MessageParts): string {
  return parts
    .map((p) => ('lit' in p ? p.lit : '{}'))
    .join('')
    .split(' ')
    .filter(Boolean)
    .join(' ')
}

/** Every string literal of the backend sources, with `"a" + "b"` joined, as lookup keys. */
export function javaStringLiterals(files: readonly JavaFile[]): Set<string> {
  const keys = new Set<string>()
  for (const { tokens } of files) {
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token?.kind !== 'text') continue
      let text = token.value
      while (isMark(tokens[i + 1], '+') && tokens[i + 2]?.kind === 'text') {
        text += itemAt(tokens, i + 2).value
        i += 2
      }
      keys.add(messageKey(text))
    }
  }
  return keys
}
