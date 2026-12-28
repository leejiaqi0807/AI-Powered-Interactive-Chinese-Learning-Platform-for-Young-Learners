import type { Response } from '@playwright/test'

type Schema = {
  $ref?: string
  type?: string
  enum?: unknown[]
  const?: unknown
  items?: Schema
  required?: string[]
  properties?: Record<string, Schema>
  oneOf?: Schema[]
  allOf?: Schema[]
  additionalProperties?: Schema | boolean
}
type Operation = { responses?: Record<string, { content?: Record<string, { schema?: Schema }> }> }
type Document = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, Schema> } }

/**
 * A read-only check of the field types, required fields and discriminators of actual server JSON.
 * Optional nulls are allowed as in the Java DTOs. Strings such as dates aren't format-checked here.
 * Record only a schema field location, never actual keys from dynamic maps, response values or headers.
 */
export function responseInspector(document: Document) {
  const routes = Object.entries(document.paths)
    .map(([path, methods]) => ({
      parts: path.split('/'),
      variables: path.split('{').length - 1,
      methods,
    }))
    .sort((a, b) => a.variables - b.variables)

  function check(schema: Schema, value: unknown, at: string): string | null {
    if (schema.$ref) {
      const target = document.components.schemas[schema.$ref.split('/').at(-1)!]
      return target ? check(target, value, at) : at + '.reference'
    }
    if (schema.oneOf && !schema.oneOf.some((branch) => !check(branch, value, at))) return at + '.variant'
    for (const branch of schema.allOf ?? []) {
      const issue = check(branch, value, at)
      if (issue) return issue
    }
    if (schema.enum && !schema.enum.includes(value)) return at + '.enum'
    if (Object.hasOwn(schema, 'const') && schema.const !== value) return at + '.const'
    if (schema.type) {
      const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
      if (schema.type === 'integer' ? !Number.isInteger(value) : actual !== schema.type) return at + '.type'
    }
    if (Array.isArray(value) && schema.items) {
      for (const item of value) {
        const issue = check(schema.items, item, at + '[]')
        if (issue) return issue
      }
    } else if (value && typeof value === 'object') {
      const fields = value as Record<string, unknown>
      for (const field of schema.required ?? []) {
        if (!Object.hasOwn(fields, field) || fields[field] == null) return at + '.' + field + '.required'
      }
      for (const [key, entry] of Object.entries(fields)) {
        if (entry === null) continue
        const fixed = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined
        const child = fixed ?? schema.additionalProperties
        if (child === false) return at + '.extra'
        if (!child || child === true) continue
        const issue = check(child, entry, fixed ? at + '.' + key : at + '.*')
        if (issue) return issue
      }
    }
    return null
  }

  return async function inspect(response: Response, path: string) {
    const method = response.request().method().toLowerCase()
    const pieces = path.split('/')
    const route = routes.find(
      (candidate) =>
        candidate.methods[method] &&
        candidate.parts.length === pieces.length &&
        candidate.parts.every((part, i) => part === pieces[i] || (part.startsWith('{') && pieces[i])),
    )
    const schema = route?.methods[method]?.responses?.[response.status()]?.content?.['application/json']?.schema
    if (!schema) return 'undocumented'
    let value: unknown
    try {
      value = await response.json()
    } catch {
      // A navigation may close the page before Playwright can read the body.
      return 'unreadable'
    }
    return check(schema, value, 'root') ?? 'ok'
  }
}
