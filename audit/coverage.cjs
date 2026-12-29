// Usage: node audit/coverage.cjs outputDir [--plan list.txt] [--recheck file] finalDirOrFile... [--observed labelledDir...]
// Only successful cases contribute UI/API observations. An observation is not a business assertion.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const ts = require('../frontend/node_modules/typescript')
const root = path.resolve(__dirname, '..')
const src = path.join(root, 'frontend/src')
const java = path.join(root, 'backend/src/main/java/com/example/aichinese')
const read = (f) => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')
const files = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .sort()
    .map((p) => p.replaceAll('\\', '/'))
const [out, ...folders] = process.argv.slice(2)
const planIndex = folders.indexOf('--plan')
const plan = planIndex < 0 ? null : folders.splice(planIndex, 2)[1]
const recheckIndex = folders.indexOf('--recheck')
const recheckFile = recheckIndex < 0 ? null : folders.splice(recheckIndex, 2)[1]
if (planIndex >= 0 && !plan) throw Error('Missing --plan file')
if (recheckIndex >= 0 && !recheckFile) throw Error('Missing --recheck file')

function isSqlCheck(row) {
  if (!Array.isArray(row) || row.length !== 2) return false
  const [rule, count] = row
  return typeof rule === 'string' && rule.trim() !== '' && typeof count === 'string' && /^\d+$/.test(count)
}

// A passing summary alone cannot certify individual cases or replace a missing SQL checklist.
function readRun(file) {
  const run = JSON.parse(read(file))
  const { cases, tests, passed, expected, checks } = run
  if (
    !Number.isSafeInteger(expected) ||
    expected < 1 ||
    !Array.isArray(cases) ||
    !cases.length ||
    cases.length !== tests ||
    cases.filter((c) => c.status === 'passed').length !== passed ||
    (run.status === 'passed' && (tests !== expected || passed !== expected))
  )
    throw Error('Inconsistent case counts in ' + file)
  if (
    !Array.isArray(checks) ||
    !checks.length ||
    !checks.every(isSqlCheck) ||
    new Set(checks.map(([rule]) => rule)).size !== checks.length
  )
    throw Error('Invalid SQL checklist in ' + file)
  if (run.status === 'passed' && checks.some(([, count]) => count !== '0'))
    throw Error('SQL conflict in passing run ' + file)
  return run
}

const recheck = recheckFile && readRun(recheckFile)
if (recheck && recheck.status !== 'passed') throw Error('Incomplete regression in ' + recheckFile)
fs.mkdirSync(out, { recursive: true })
const write = (file, rows) =>
  fs.writeFileSync(
    path.join(out, file + '.tsv'),
    rows.map((row) => row.map((s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n') + '\n',
  )
const controls = JSON.parse(
  execFileSync(process.execPath, [path.join(__dirname, 'controls.cjs')], {
    encoding: 'utf8',
  }),
)
const hits = new Map()
const groups = [['group', 'status', 'expected', 'passed', 'ms', 'conflicts', 'rules']]
const cases = [
  [
    'case',
    'spec:line',
    'outcome',
    'ms',
    'scenario',
    'browser paths (unique, unordered)',
    'browser responses',
    'template events (matching diagnostic case)',
    'scope',
    'original outcome',
    'evidence file',
  ],
]
const sql = new Map()
const stats = {}
let diagnostic = false
const log = (key, id) => {
  if (!hits.has(key)) hits.set(key, new Set())
  hits.get(key).add(id)
}
const list = (key) => [...(hits.get(key) ?? [])].join(',')
for (const input of folders) {
  if (input === '--observed') {
    diagnostic = true
    continue
  }
  const single = input.endsWith('.checks.json')
  const dir = single ? path.dirname(input) : input
  const names = single
    ? [path.basename(input)]
    : fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.checks.json'))
        .sort()
  const ids = new Set()
  if (diagnostic) {
    const source = JSON.parse(read(dir + '.json'))
    for (const row of controls) {
      const old = source.find((c) => c.id === row.id)
      if (old?.tag === row.tag && old.signature === row.signature) ids.add(row.id)
    }
  }
  for (const name of names) {
    const data = readRun(path.join(dir, name))
    const suite = (diagnostic ? path.basename(dir) + '/' : '') + name.split('.')[0]
    if (!diagnostic) {
      if (groups.some(([key]) => key === suite)) throw Error('Duplicate group ' + suite)
      const rules = data.checks.map(([check]) => check)
      const expectedRules = groups.length > 1 ? [...sql.keys()] : recheck?.checks.map(([check]) => check)
      if (expectedRules && JSON.stringify(rules) !== JSON.stringify(expectedRules))
        throw Error('Inconsistent SQL checklist in ' + name)
      groups.push([
        suite,
        data.status,
        data.expected,
        data.passed,
        Math.round(data.duration),
        data.checks.filter((c) => +c[1]).length,
        data.checks.length,
      ])
      for (const [rule, n] of data.checks) {
        if (!sql.has(rule)) sql.set(rule, [])
        sql.get(rule).push(n)
      }
    }
    for (const [index, original] of data.cases.entries()) {
      const retry =
        !diagnostic &&
        original.status === 'failed' &&
        recheck?.cases.find(
          (c) =>
            c.file === original.file && c.line === original.line && c.title === original.title && c.status === 'passed',
        )
      const c = retry || original
      const id = suite + '-' + String(index + 1).padStart(3, '0')
      const events = [...new Set(c.observations)]
      const pages = events.filter((e) => e.startsWith('PAGE ')).map((e) => e.slice(5))
      const api = events.filter((e) => e.includes(' /api/v1/'))
      const ui = events.filter((e) => e.startsWith('UI ') && ids.has(e.split(' ')[1])).map((e) => e.slice(3))
      const title = c.title.replace(c.file + ' › ', '')
      const key = c.file + ':' + c.line
      if (!diagnostic) {
        cases.push([
          id,
          key,
          c.status,
          c.ms,
          title,
          pages.join(' '),
          api.join(', '),
          ui.join(', '),
          '',
          original.status,
          retry
            ? path.basename(path.dirname(recheckFile)) + '/' + path.basename(recheckFile)
            : path.basename(dir) + '/' + name,
        ])
        if (c.status === 'passed') {
          log('title ' + c.file + ' ' + title, id)
          log('source ' + key, id)
          for (const event of events) log(event, id)
        }
      } else if (c.status === 'passed') {
        const match = list('title ' + c.file + ' ' + title)
        if (!match && cases.length > 1) continue
        for (const item of ui) {
          for (const ref of (match || key).split(',')) {
            log('control ' + item.split(' ')[0], ref)
            log('events ' + ref, item)
          }
        }
      }
    }
  }
}
if (plan) {
  const actual = new Map()
  for (const [id, line, , , title] of cases.slice(1)) {
    const ref = id.split('-')[0] + ' ' + line + ' › ' + title
    if (actual.has(ref)) throw Error('Repeated result ' + ref)
    actual.set(ref, id)
  }
  let group
  const missing = []
  for (const line of read(plan).split(/\r?\n/)) {
    const section = line.match(/^\[(\w+)\]/)
    if (section) group = section[1]
    const scenario = line.match(/^  (.+\.spec\.ts:\d+):\d+( › .+)$/)
    if (!scenario) continue
    const ref = group + ' ' + scenario[1] + scenario[2]
    if (!actual.delete(ref)) missing.push(ref)
  }
  if (missing.length || actual.size || cases.length < 2)
    throw Error(JSON.stringify({ missing, extra: [...actual.keys()] }))
  stats.matchedPlan = cases.length - 1
}
for (const row of cases.slice(1)) {
  row[7] = list('events ' + row[0])
  const key = row[1]
  if (key.startsWith('concurrency.spec.ts:')) row[8] = '20 browser contexts (see concurrency.tsv)'
  else if (!row[5])
    row[8] =
      row[0].startsWith('default-') &&
      /^(02-auth-and-access\.spec\.ts:289|02-auth-and-access\.spec\.ts:298|04d-student-ai-and-progress\.spec\.ts:31|11-hints-and-publication\.spec\.ts:108)$/.test(
        key,
      )
        ? 'HTTP only'
        : 'no recorded browser path'
  else if (key === '01-public.spec.ts:162' || (key === 'workspaces.spec.ts:37' && row[4].includes('the guest')))
    row[8] = 'direct browser navigation'
  else if (key === '12-class-contract.spec.ts:7') row[8] = 'HTTP with browser readback'
  else if (key.startsWith('10-desktop.')) row[8] = 'desktop layout and navigation'
  else row[8] = 'browser (see evidence-scope.md for fixtures)'
}
// Keep the first run's status and counts unchanged. Report the matched recheck separately.
write('runs', groups)
write('cases', cases)
write('checks', [
  ['rule', ...groups.slice(1).map((g) => g[0])],
  ...Array.from(sql, ([rule, counts]) => [rule, ...counts]),
])
// closest() only records the innermost element. Check delegated handlers,
// native media and polymorphic components against their browser assertions.
const indirect = {
  'AiVoiceTab:6': ['04d-student-ai-and-progress.spec.ts:341', '录音预览及播放反馈'],
  'SayStep:4': ['04a-student-learn.spec.ts:261', '课程录音及回放'],
  'QuizAttemptStage:4': ['04c-student-classes.spec.ts:210', '选项组方向键与焦点'],
  'TypingStage:1': ['07-practice-activities.spec.ts:69', '键盘选择候选字'],
  'GoalDatePicker:1': ['05-student-setup.spec.ts:169', '键盘移动日期'],
  'AuthPage:1': ['32-desktop-returns.spec.ts:15', '键盘切换登录和注册'],
  'RouteTabs:dynamic': ['04d-student-ai-and-progress.spec.ts:229', '子路由标签切换'],
  'AiStoryResult:dynamic': ['provider.spec.ts:153', '点击生词并检查朗读'],
  'StudentClassLessonPage:dynamic': ['09-class-activities.spec.ts:5', '从课节进入活动并完成'],
  'StudentClassLessonPage:2': ['curriculum.spec.ts:250', '归档后按钮禁用且不产生作答'],
  'LessonPreviewPanel:2': ['15-admin-handoffs.spec.ts:75', '管理员预览禁用测验且不产生作答'],
}
const supplement = (id) => list('source ' + indirect[id]?.[0])
write('controls', [
  [
    'id',
    'vue:line',
    'tag',
    'definition',
    'observed in (labelled copy)',
    'related assertion',
    'assertion in final cases',
  ],
  ...controls.map((c) => [
    c.id,
    c.file + ':' + c.line,
    c.tag,
    c.signature,
    list('control ' + c.id),
    indirect[c.id]?.join(' '),
    supplement(c.id),
  ]),
])
stats.controls = [controls.length, controls.filter((c) => !list('control ' + c.id) && !supplement(c.id)).length]
const components = files(src).filter((f) => f.endsWith('.vue'))
const imports = new Map()
for (const file of [...components, 'router/routes.ts', 'main.ts']) {
  for (const [, component] of read(path.join(src, file)).matchAll(/['"](?:[^'"\n]*\/)?([\w-]+\.vue)['"]/g)) {
    if (!imports.has(component)) imports.set(component, new Set())
    imports.get(component).add(file)
  }
}
write('components', [
  ['vue', 'template controls', 'direct parents'],
  ...components.map((f) => [
    f,
    controls.filter((c) => c.file === f).length,
    [...(imports.get(path.basename(f)) ?? [])].join(', '),
  ]),
])
stats.components = components.length
const records = []
const routes = ts.createSourceFile('routes.ts', read(path.join(src, 'router/routes.ts')), ts.ScriptTarget.Latest, true)
function visit(node, base = '') {
  if (ts.isObjectLiteralExpression(node)) {
    const fields = Object.fromEntries(
      node.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.getText(), p.initializer]),
    )
    if (fields.path) {
      const field = fields.path.getText().slice(1, -1)
      if (field) base = field.startsWith('/') ? field : base.replace(/\/$/, '') + '/' + field
      if (fields.name || fields.redirect) {
        const matcher = base
          .replaceAll('\\\\', '\\')
          .replace(/\$\{\w+\}/g, '[^/]+')
          .replace(/\/:\w+\(([^()]+)\)\?/g, '(?:/($1))?')
          .replace(/:\w+\(/g, '(')
        const re = new RegExp('^' + matcher + '/?$', 'i')
        records.push([
          base,
          fields.name?.text || 'redirect',
          fields.component?.getText() || fields.redirect?.getText(),
          routes.getLineAndCharacterOfPosition(fields.path.getStart()).line + 1,
          re,
        ])
      }
    }
  }
  ts.forEachChild(node, (n) => visit(n, base))
}
visit(routes)
const matchPaths = new Map(records.map((r) => [r[0], new Set()]))
for (const [event, ids] of hits) {
  if (!event.startsWith('PAGE ')) continue
  const route = records.find((r) => r[4].test(event.slice(5)))
  if (route) for (const id of ids) matchPaths.get(route[0]).add(id)
}
write('routes', [
  ['route', 'name', 'target', 'routes.ts line', 'case IDs with navigation'],
  ...records.map((r) => [...r.slice(0, 4), [...matchPaths.get(r[0])].join(',')]),
])
stats.routes = records.length
const endpoints = []
for (const file of files(path.join(java, 'controller')).filter((f) => f.endsWith('Controller.java'))) {
  const source = read(path.join(java, 'controller', file))
  const base = source.match(/@RequestMapping\("([^"]+)"/)[1]
  for (const m of source.matchAll(/@(Get|Put|Post|Patch|Delete)Mapping(?:\((.*)\))?/g)) {
    const url = base + (m[2]?.match(/"([^"]+)"/)?.[1] ?? '')
    const verb = m[1].toUpperCase()
    const method = source.slice(m.index).split(/\r?\n    }/)[0]
    const role = /\/admin\//.test(url)
      ? 'ADMIN'
      : /\/(ai|students)\/|\/users\/me\/support/.test(url)
        ? 'STUDENT'
        : /\/public\/|\/health$/.test(url) || (/\/auth\//.test(url) && !url.endsWith('/me') && !url.endsWith('/logout'))
          ? 'PUBLIC'
          : 'SIGNED IN'
    const signature = verb + ' ' + url.replace(/:[^}]+\}/g, '}')
    const re = new RegExp('^' + signature.replace(/\{[^}]+\}/g, '[^/ ]+') + ' (\\d+)$')
    const calls = [...new Set([...method.matchAll(/\b(\w+\.\w+)\(/g)].map((m) => m[1]).filter((s) => /^[a-z]/.test(s)))]
    endpoints.push({
      signature,
      re,
      location: file + ':' + source.slice(0, m.index).split('\n').length,
      role,
      calls,
      results: new Set(),
      ids: new Set(),
    })
  }
}
endpoints.sort(
  (a, b) => a.signature.split('{').length - b.signature.split('{').length || a.signature.localeCompare(b.signature),
)
for (const [event, ids] of hits) {
  if (!event.includes(' /api/v1/')) continue
  const endpoint = endpoints.find((e) => e.re.test(event))
  if (!endpoint) {
    console.error('unmapped', event)
    continue
  }
  endpoint.results.add(event.split(' ').at(-1))
  for (const id of ids) endpoint.ids.add(id)
}
write('api', [
  ['method and path', 'guard', 'controller:line', 'direct calls', 'observed HTTP status', 'case IDs'],
  ...endpoints.map((e) => [
    e.signature,
    e.role,
    e.location,
    e.calls.join(', '),
    [...e.results].sort().join(','),
    [...e.ids].join(','),
  ]),
])
stats.api = [endpoints.length, endpoints.filter((e) => !e.ids.size).length]
const schema = read(path.join(root, 'backend/src/main/resources/db/migration/V1__schema.sql'))
const db = read(path.join(__dirname, 'invariants.sql'))
const extra = path.join(__dirname, 'supplement.sql')
const supplements = fs.existsSync(extra) ? read(extra) : ''
const repositories = files(java)
  .filter((f) => f.endsWith('Repository.java'))
  .map((file) => [file, read(path.join(java, file))])
const e2e = path.join(root, 'frontend/e2e')
const specs = files(e2e)
  .filter((f) => f.endsWith('.spec.ts'))
  .map((file) => [file, read(path.join(e2e, file))])
const models = files(java)
  .filter((f) => f.startsWith('entity/') && f.endsWith('.java'))
  .map((file) => [file, read(path.join(java, file))])
const tables = [...schema.matchAll(/CREATE TABLE .(\w+). \(([\s\S]*?)\r?\n\)/g)]
write('database', [
  [
    'table',
    'schema line',
    'FK targets',
    'entity mapping',
    'invariants.sql lines',
    'supplement.sql lines',
    'repository references',
    'specs naming the table (setup or assertion)',
  ],
  ...tables.map((m) => {
    const table = m[1]
    const rule = new RegExp('\\b' + table + '\\b', 'i')
    const entities = models.filter(([, s]) => s.includes('"' + table + '"')).map(([f]) => f)
    const references = entities.map((file) => new RegExp('\\b' + path.basename(file, '.java') + '\\b'))
    return [
      table,
      schema.slice(0, m.index).split('\n').length,
      [...m[2].matchAll(/REFERENCES .(\w+). /g)].map((v) => v[1]).join(','),
      entities.join(','),
      db
        .split('\n')
        .flatMap((line, i) => (rule.test(line) ? [i + 1] : []))
        .join(','),
      supplements
        .split('\n')
        .flatMap((line, i) => (rule.test(line) ? [i + 1] : []))
        .join(','),
      repositories
        .filter(([, s]) => references.some((re) => re.test(s)) || rule.test(s))
        .map(([f]) => path.basename(f))
        .join(','),
      specs
        .filter(([, s]) => rule.test(s))
        .map(([f]) => f)
        .join(','),
    ]
  }),
])
stats.tables = tables.length
stats.cases = cases.length - 1
console.log(stats)
