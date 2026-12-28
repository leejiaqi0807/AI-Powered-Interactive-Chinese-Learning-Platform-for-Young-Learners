// Starts only the existing desktop Playwright configuration, one isolated group at a time.
// See README.md for prerequisites. The demo profile resets its schema on every boot.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const { parseArgs } = require('node:util')

const groups = {
  default: [[], ['--grep-invert', '10-desktop.spec.ts']],
  desktop: [[], ['10-desktop.spec.ts']],
  roles: [['ROLES']],
  mail: [['MAIL']],
  links: [['MAIL_LIFECYCLE']],
  ai: [['AI']],
  jobs: [['JOBS']],
  combined: [
    ['MAIL', 'AI'],
    ['provider.spec.ts', '-g', 'one verified learner'],
  ],
  curriculum: [['CURRICULUM'], ['--grep-invert', 'daily review pays']],
  daily: [['CURRICULUM'], ['curriculum.spec.ts', '-g', 'daily review pays']],
  business: [['BUSINESS']],
  concurrency: [['CONCURRENCY']],
  library: [['LIBRARY']],
  voice: [['VOICE']],
}
const { values: options, positionals } = parseArgs({
  options: {
    list: { type: 'boolean' },
    edge: { type: 'boolean' },
    timing: { type: 'boolean' },
    output: { type: 'string' },
    'disposable-datadir': { type: 'string' },
  },
  allowPositionals: true,
})
const selected = positionals.length ? positionals : Object.keys(groups)
if (new Set(selected).size !== selected.length || selected.some((g) => !Object.hasOwn(groups, g))) {
  throw new Error('Choose unique groups from ' + Object.keys(groups).join(', '))
}
if (options.edge && (selected.length !== 1 || selected[0] !== 'desktop')) {
  throw new Error('Use --edge desktop to repeat the entire desktop matrix in Microsoft Edge')
}
if (options.timing && (selected.length !== 1 || selected[0] !== 'concurrency')) {
  throw new Error('Use --timing concurrency for uninstrumented browser timings')
}

function verifyTestInstance() {
  const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD } = process.env
  const expected = options['disposable-datadir']
  if (DB_HOST !== '127.0.0.1' || !/^\d+$/.test(DB_PORT ?? '') || !DB_USERNAME || !DB_PASSWORD || !expected) {
    throw new Error('Set DB_HOST=127.0.0.1, DB_PORT, DB_USERNAME, DB_PASSWORD and --disposable-datadir')
  }
  const sql = (text) =>
    execFileSync(
      'mysql',
      [
        '--no-defaults',
        '--host=127.0.0.1',
        '--port=' + DB_PORT,
        '--user=' + DB_USERNAME,
        '--batch',
        '--skip-column-names',
        '--raw',
      ],
      { encoding: 'utf8', input: text, env: { ...process.env, MYSQL_PWD: DB_PASSWORD } },
    ).trim()
  const dir = sql('SELECT @@datadir')
  if (!path.isAbsolute(expected) || !dir || path.relative(fs.realpathSync(expected), fs.realpathSync(dir)) !== '') {
    throw new Error('This MySQL instance does not use the dedicated test data directory')
  }
  if (!sql('SELECT VERSION()').startsWith('26.10.')) {
    throw new Error('The desktop suite requires its own MySQL 26.10.x server')
  }
  const checks = sql(
    'SELECT @@global.innodb_native_foreign_keys AND @@global.foreign_key_checks AND @@session.foreign_key_checks AND @@global.unique_checks AND @@session.unique_checks',
  )
  if (checks !== '1') {
    throw new Error('Enable innodb_native_foreign_keys, foreign_key_checks and unique_checks on the test server')
  }
  if (selected.includes('library')) {
    // Unlike the demo profile, the local profile cannot create a missing schema.
    const schema = 'ai_chinese_learning_e2e_library'
    if (sql(`SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name='${schema}'`) !== '1') {
      throw new Error(`Create an empty ${schema} schema and grant the test account access before running the library`)
    }
    if (sql(`SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${schema}'`) !== '0') {
      throw new Error(`The local course library run requires a new empty ${schema} schema`)
    }
  }
  sql('SELECT COUNT(*) FROM performance_schema.table_io_waits_summary_by_table')
}

const cwd = path.resolve(__dirname, '../frontend')
const output = options.output && path.resolve(options.output)
if (!options.list) {
  if (!output) throw new Error('Choose a new --output directory or use --list')
  verifyTestInstance()
  fs.mkdirSync(output)
}
const flags = new Set(Object.values(groups).flatMap(([names]) => names))
// Boot's inherited settings (including SPRING_APPLICATION_JSON and datasource overrides)
// could redirect a group away from the instance verified above. Only pass the fixture's
// database connection and optional local decoder path through from application settings.
const environment = { ...process.env }
for (const key of Object.keys(environment)) {
  if (/^(DB_(HOST|PORT|USERNAME|PASSWORD)|AI_FFMPEG_PATH)$/i.test(key)) continue
  if (/^(SPRING|SERVER|DB|APP|AI|TENCENT_SOE|SMTP|JWT|VITE)[_.]/i.test(key)) delete environment[key]
}
const failures = []
for (const key of selected) {
  const [enabled, selector = []] = groups[key]
  const env = { ...environment, E2E_AUDIT: '1', E2E_CONTROL_AUDIT: options.timing ? '0' : '1', FORCE_COLOR: '0' }
  for (const name of flags) env['E2E_LOCAL_' + name] = enabled.includes(name) ? '1' : '0'
  env.E2E_DESKTOP_EDGE = options.edge ? '1' : '0'
  const args = ['node_modules/@playwright/test/cli.js', 'test', ...selector]
  const base = output && path.join(output, key)
  let log
  if (options.list) {
    args.push('--list')
  } else {
    env.AUDIT_PATH = base + '.jsonl'
    args.push('--reporter=' + (options.timing ? 'list' : '../audit/reporter.mjs,list'), '--output=' + base + '-results')
    log = fs.openSync(base + '.log', 'wx')
  }
  console.log('[' + key + ']', new Date().toISOString())
  try {
    const result = spawnSync(process.execPath, args, {
      cwd,
      env,
      stdio: options.list ? 'inherit' : ['ignore', log, log],
    })
    if (result.error) throw result.error
    if (result.status !== 0) {
      failures.push(key)
      if (options.list || !fs.existsSync(env.AUDIT_PATH + '.checks.json')) break
    } else if (!options.list && !options.timing) {
      const summary = JSON.parse(fs.readFileSync(env.AUDIT_PATH + '.checks.json', 'utf8'))
      if (
        summary.status !== 'passed' ||
        !summary.tests ||
        summary.tests !== summary.expected ||
        !summary.checks.length ||
        summary.checks.some(([, n]) => Number(n) !== 0)
      )
        failures.push(key)
    }
  } finally {
    if (log !== undefined) fs.closeSync(log)
  }
  if (!options.list) console.log(key, failures.includes(key) ? 'failed' : 'passed', base + '.log')
}
if (failures.length) {
  console.error('Incomplete or failed groups:', failures.join(', '))
  process.exitCode = 1
}
