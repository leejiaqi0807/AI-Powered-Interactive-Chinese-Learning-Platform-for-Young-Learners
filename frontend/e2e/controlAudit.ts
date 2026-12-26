import { parse } from 'vue/compiler-sfc'
import type { Plugin } from 'vite'

// A repeated row or option shares one source location. Never include entered text or bound IDs.
const controls = new Set(['a', 'button', 'canvas', 'form', 'input', 'RouterLink', 'select', 'summary', 'textarea'])

export function controlLocations(code: string, includeListeners = false) {
  const ast = parse(code).descriptor.template?.ast
  const locations: { line: number; column: number; offset: number; listeners?: string[] }[] = []
  if (!ast) return locations
  function visit(children: NonNullable<typeof ast>['children']) {
    for (const node of children) {
      if (node.type !== 1) continue
      const tag = node.tag
      const start = node.loc.start
      const opening = code.slice(start.offset, node.props.at(-1)?.loc.end.offset ?? start.offset + tag.length + 1)
      const position = { line: start.line, column: start.column, offset: start.offset + 1 + tag.length }
      if (
        controls.has(tag) ||
        (tag === 'component' && /RouterLink|'button'/.test(opening)) ||
        (node.tagType === 0 && /@(click|drop|dragstart|pointerdown)\b|@mousedown\.self|role="button"/.test(opening))
      ) {
        locations.push(position)
      } else if (includeListeners && node.tagType === 0) {
        // Event containers, playback and fallback handling are separate from user-operable controls.
        const listeners = [...opening.matchAll(/\s@(\w+(?:\.esc)?)\b/g)].map((match) => match[1]!)
        if (listeners.length) locations.push({ ...position, listeners })
      }
      visit(node.children)
    }
  }
  visit(ast.children)
  return locations
}

// A rendered button alone cannot tell us whether both the allowed and the blocked action occurred.
// Index the predicates in the original SFC, before adding any audit attributes.
export function branchLocations(code: string) {
  const ast = parse(code).descriptor.template?.ast
  const branches: { line: number; column: number; start: number; end: number; kind: string; expression: string }[] = []
  if (!ast) return branches
  function visit(children: NonNullable<typeof ast>['children']) {
    for (const node of children) {
      if (node.type !== 1) continue
      for (const prop of node.props) {
        if (prop.type !== 7 || !prop.exp) continue
        const kind = prop.name === 'bind' ? ':' + prop.arg?.loc.source : 'v-' + prop.name
        if (!['v-if', 'v-else-if', 'v-show', ':disabled', ':readonly', ':aria-disabled'].includes(kind)) continue
        const { line, column } = prop.loc.start
        const { start, end, source } = prop.exp.loc
        branches.push({ line, column, kind, start: start.offset, end: end.offset, expression: source })
      }
      visit(node.children)
    }
  }
  visit(ast.children)
  return branches
}

/** Used exclusively in opt-in instrumented builds. Preserve template line numbers and reactivity. */
export function controlAudit(): Plugin {
  let browserBuild = false
  return {
    name: 'control-audit',
    enforce: 'pre',
    configResolved(config) {
      browserBuild = config.command === 'build'
    },
    transform(code, id) {
      const file = id.replaceAll('\\', '/').split('/src/').at(-1)
      if (!file?.endsWith('.vue') || !id.includes('/src/')) return
      const edits: { offset: number; text: string }[] = []
      for (const { line, column, offset, listeners } of controlLocations(code, browserBuild)) {
        const position = file + ':' + line + ':' + column
        const marker = listeners
          ? ' data-audit-watch="' + position + ' ' + listeners.join(' ') + '"'
          : ' data-audit-at="' + position + '"'
        edits.push({ offset, text: marker })
      }
      if (browserBuild) {
        for (const { line, column, start, end } of branchLocations(code)) {
          edits.push({ offset: start, text: `auditBranch('${file}:${line}:${column}', (` }, { offset: end, text: '))' })
        }
      }
      for (const { offset, text } of edits.sort((a, b) => b.offset - a.offset)) {
        code = code.slice(0, offset) + text + code.slice(offset)
      }
      // Count a component only once Vue actually mounts it, including overlays and components without controls.
      if (browserBuild) {
        const hook = `import { onMounted as auditMount } from 'vue'
function auditBranch(at, value) {
  window.__auditBranch?.(at, !!value)
  return value
}
auditMount(() => window.__auditView?.(${JSON.stringify(file)}))`
        const end = code.lastIndexOf('</script>')
        code =
          end < 0
            ? code + '\n<script setup>\n' + hook + '\n</script>'
            : code.slice(0, end) + '\n' + hook + '\n' + code.slice(end)
      }
      return { code, map: null }
    },
  }
}
