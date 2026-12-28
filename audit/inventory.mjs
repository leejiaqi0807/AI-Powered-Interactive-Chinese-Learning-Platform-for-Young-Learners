// Run from the repository root with Node 26.15.1+ and the frontend dependencies installed. Output is a source index, not proof of runtime coverage.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { templateLocations } from '../frontend/e2e/controlAudit.ts'

const root = process.cwd()
const require = createRequire(path.join(root, 'frontend/package.json'))
const { runnerImport } = require('vite')
const ts = require('typescript')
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
  const { locations, branches: conditions, tags } = templateLocations(code)
  for (const { line, column, kind, expression } of conditions) {
    branches.push({ at: file + ':' + line + ':' + column, kind, expression })
  }
  for (const { line, column, node, listeners } of locations) {
    const at = file + ':' + line + ':' + column
    const tag = node.tag
    if (listeners) {
      extras.push({ at, tag, listeners })
      continue
    }
    const attrs = Object.fromEntries(
      node.props.map((x) =>
        x.type === 6
          ? [x.name, x.value?.content]
          : [
              (x.name === 'bind' ? ':' : x.name === 'on' ? '@' : x.name === 'model' ? 'model' : 'v-' + x.name) +
                (x.arg?.content || ''),
              x.exp?.content,
            ],
      ),
    )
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
  }
  pages.push({ file, tags: [...tags] })
}
for (const item of pages) {
  item.parents = pages.filter((x) => x.tags.includes(path.basename(item.file, '.vue'))).map((x) => x.file)
}
// Keep source lines and lazy component names from TypeScript. Resolve computed paths from the
// actual route table, including the activity slugs. No app entry point or Vite config is loaded.
const frontend = path.join(root, 'frontend')
const routesFile = path.join(frontend, 'src/router/routes.ts')
const { module: router } = await runnerImport(routesFile, {
  root: frontend,
  configFile: false,
  envDir: false,
  resolve: { alias: { '@': path.join(frontend, 'src') } },
})
const src = read(routesFile)
const source = ts.createSourceFile('routes.ts', src, ts.ScriptTarget.Latest, true)
const routes = []
function indexRoutes(nodes, records, prefix = '') {
  if (nodes.length !== records.length) throw new Error('Route definitions do not match the loaded router')
  for (const [index, n] of nodes.entries()) {
    const record = records[index]
    const fields = Object.fromEntries(n.properties.map((x) => [x.name.getText(source), x.initializer]))
    const route = record.path.startsWith('/') ? record.path : prefix + (record.path ? '/' + record.path : '')
    const raw = fields.component?.getText(source)
    const component = raw?.match(/@\/([\w/]+\.vue)/)?.[1] ?? files.find((f) => path.basename(f, '.vue') === raw) ?? raw
    const name = record.name || (record.redirect ? 'redirect' : 'layout')
    const line = source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1
    const redirect = fields.redirect?.getText(source).match(/name: '([^']+)'/)?.[1]
    routes.push({ path: route || '/', name, component, line, redirect })
    if (record.children) indexRoutes(fields.children.elements, record.children, route === '/' ? '' : route)
  }
}
const table = source.statements
  .filter(ts.isVariableStatement)
  .flatMap((statement) => statement.declarationList.declarations)
  .find((decl) => decl.name.getText(source) === 'routes')
indexRoutes(table.initializer.elements, router.routes)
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
