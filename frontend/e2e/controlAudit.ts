import { parse } from 'vue/compiler-sfc'
import type { Plugin } from 'vite'

// A repeated row or option shares one source location. Never include entered text or bound IDs.
const controls = new Set(['a', 'button', 'canvas', 'form', 'input', 'RouterLink', 'select', 'summary', 'textarea'])

export function controlLocations(code: string) {
  const ast = parse(code).descriptor.template?.ast
  const locations: { line: number; column: number; offset: number; tag: string }[] = []
  if (!ast) return locations
  function visit(children: NonNullable<typeof ast>['children']) {
    for (const node of children) {
      if (node.type !== 1) continue
      const tag = node.tag
      const start = node.loc.start
      const opening = code.slice(start.offset, node.props.at(-1)?.loc.end.offset ?? start.offset + tag.length + 1)
      if (
        controls.has(tag) ||
        (tag === 'component' && /RouterLink|'button'/.test(opening)) ||
        (node.tagType === 0 && /@(click|drop|dragstart|pointerdown)\b/.test(opening))
      ) {
        locations.push({ line: start.line, column: start.column, offset: start.offset + 1 + tag.length, tag })
      }
      visit(node.children)
    }
  }
  visit(ast.children)
  return locations
}

/** Used exclusively in opt-in instrumented builds. Preserve template line numbers and reactivity. */
export function controlAudit(): Plugin {
  return {
    name: 'control-audit',
    enforce: 'pre',
    transform(code, id) {
      const file = id.replaceAll('\\', '/').split('/src/').at(-1)
      if (!file?.endsWith('.vue') || !id.includes('/src/')) return
      for (const { line, column, offset } of controlLocations(code).reverse()) {
        code = code.slice(0, offset) + ' data-audit-at="' + file + ':' + line + ':' + column + '"' + code.slice(offset)
      }
      return { code, map: null }
    },
  }
}
