// Run from the repository root with Node 22.18+ and the frontend dependencies installed. Output is a source index, not proof of runtime coverage.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const root = process.cwd()
const require = createRequire(path.join(root, 'frontend/package.json'))
const { parse } = require('vue/compiler-sfc')
const ts = require('typescript')
const { branchLocations, controlLocations } = await import(pathToFileURL(path.join(root, 'frontend/e2e/controlAudit.ts')))
const read = (file) => fs.readFileSync(file, 'utf8')
const all = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .map((x) => x.replaceAll('\\', '/'))
    .sort()
const files = all('frontend/src').filter((x) => x.endsWith('.vue')),
  pages = [],
  controls = [],
  branches = [],
  extras = []
for (const file of files) {
  const code = read('frontend/src/' + file)
  const locations = controlLocations(code, true)
  for (const { line, column, kind, expression } of branchLocations(code)) {
    branches.push({ at: file + ':' + line + ':' + column, kind, expression })
  }
  const ast = parse(code).descriptor.template?.ast
  const tags = new Set()
  function scan(nodes) {
    for (const n of nodes) {
      if (n.type !== 1) continue
      const tag = n.tag,
        s = n.loc.start
      const attrs = Object.fromEntries(
        n.props.map((x) =>
          x.type === 6
            ? [x.name, x.value?.content]
            : [
                (x.name === 'bind' ? ':' : x.name === 'on' ? '@' : x.name === 'model' ? 'model' : 'v-' + x.name) +
                  (x.arg?.content || ''),
                x.exp?.content,
              ],
        ),
      )
      const at = file + ':' + s.line + ':' + s.column
      if (n.tagType === 1) tags.add(tag)
      const place = locations.find((l) => l.line === s.line && l.column === s.column)
      if (place && !place.listeners) {
        controls.push({
          at,
          tag,
          action:
            attrs['@click'] ||
            attrs['@submit'] ||
            attrs[':to'] ||
            attrs.to ||
            attrs.href ||
            attrs[':href'] ||
            attrs[':onClick'] ||
            attrs.model ||
            attrs['@change'] ||
            attrs['@input'] ||
            attrs['@pointerdown'] ||
            attrs['@drop'] ||
            attrs['@dragstart'] ||
            attrs['data-testid'] ||
            attrs[':data-testid'] ||
            attrs['@keydown'] ||
            attrs['@mousedown'] ||
            (tag === 'summary' && 'details.toggle') ||
            (attrs.role === 'search' && 'search') ||
            attrs.type ||
            attrs.class ||
            '',
          cond: attrs['v-if'] || attrs['v-else-if'] || attrs['v-for'] || attrs['v-show'] || '',
          disabled: Object.hasOwn(attrs, 'disabled') ? 'static' : attrs[':disabled'] || attrs[':aria-disabled'] || '',
          handlers: Object.fromEntries(
            Object.entries(attrs).filter(([name]) => name.startsWith('@') || name === 'model'),
          ),
          label: attrs['data-testid'] || attrs[':data-testid'] || attrs[':aria-label'] || attrs.id || attrs.class || '',
        })
      } else if (place?.listeners) extras.push({ at, tag, listeners: place.listeners })
      scan(n.children)
    }
  }
  if (ast) scan(ast.children)
  pages.push({ file, tags: [...tags] })
}
for (const item of pages) {
  item.parents = pages.filter((x) => x.tags.includes(path.basename(item.file, '.vue'))).map((x) => x.file)
}
const src = read('frontend/src/router/routes.ts')
const source = ts.createSourceFile('routes.ts', src, ts.ScriptTarget.Latest, true)
const routes = []
function visit(n, prefix = '') {
  if (ts.isObjectLiteralExpression(n)) {
    const fields = Object.fromEntries(
      n.properties
        .filter((x) => x.name && x.initializer)
        .map((x) => [x.name.getText(source), x.initializer.getText(source)]),
    )
    if (fields.path) {
      let r = fields.path
        .slice(1, -1)
        .replaceAll('\\\\', '\\')
        .replace(/\$\{practiceSlugPattern\}/, 'flashcards|listening|tracing|drag-drop|matching|typing')
        .replace(/\$\{classActivitySlugPattern\}/, 'flashcards|tracing|matching')
      r = r.startsWith('/') ? r : prefix + (r ? '/' + r : '')
      prefix = r === '/' ? '' : r
      const rawComponent = fields.component?.match(/@\/([\w/]+\.vue)/)?.[1] || fields.component
      const component = files.find((f) => path.basename(f, '.vue') === rawComponent) ?? rawComponent
      const name = fields.name?.slice(1, -1) || (fields.redirect ? 'redirect' : 'layout')
      const line = source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1
      routes.push({ path: r || '/', name, component, line, redirect: fields.redirect?.match(/name: '([^']+)'/)?.[1] })
    }
  }
  n.forEachChild((x) => visit(x, prefix))
}
visit(source)
const dir = 'backend/src/main/java/com/example/aichinese'
const controllers = all(dir + '/controller').filter((x) => x.endsWith('Controller.java')),
  apis = []
for (const file of controllers) {
  const code = read(dir + '/controller/' + file)
  const prefix = code.match(/@RequestMapping\("([^"]+)"\)/)[1]
  const fields = Object.fromEntries([...code.matchAll(/private final (\w+) (\w+);/g)].map((m) => [m[2], m[1]]))
  const mappings = [...code.matchAll(/@(Get|Post|Put|Delete|Patch)Mapping(.*)/g)]
  for (const [i, m] of mappings.entries()) {
    const path = (prefix + (m[2].match(/"(\/[^"]*)"/)?.[1] || '')).replace(/:\\\\d\+/g, '')
    const chunk = code.slice(m.index, mappings[i + 1]?.index ?? code.length)
    const method = m[1].toUpperCase()
    const role = /^\/api\/v1\/admin\//.test(path)
      ? 'ADMIN'
      : /^\/api\/v1\/(students\/|ai\/|users\/me\/support)/.test(path)
        ? 'STUDENT'
        : /^\/api\/v1\/(health|public\/|auth\/(?!me|logout))/.test(path)
          ? 'PUBLIC'
          : 'SIGNED IN'
    const targets = [
      ...new Set(
        [...chunk.matchAll(/\b(\w+)\s*\.\s*(\w+)\(/g)]
          .filter((x) => fields[x[1]])
          .map((x) => fields[x[1]] + '.' + x[2]),
      ),
    ]
    apis.push({ path, method, role, file, line: code.slice(0, m.index).split('\n').length, targets })
  }
}
const sql = read('backend/src/main/resources/db/migration/V1__schema.sql')
const tables = sql
  .split('\n')
  .flatMap((line, i) =>
    line.startsWith('CREATE TABLE') ? [{ table: line.split(String.fromCharCode(96))[1], line: i + 1 }] : [],
  )
const backend = all(dir).filter((x) => x.endsWith('.java'))
const inventory = { controls, branches, extras, pages, routes, apis, tables, backend }
console.log(
  Object.entries(inventory)
    .map(([k, v]) => k + ' ' + v.length)
    .join(' | '),
)
fs.writeFileSync(
  process.argv[2] || path.join(import.meta.dirname, 'inventory.json'),
  JSON.stringify(inventory, null, 2),
)
