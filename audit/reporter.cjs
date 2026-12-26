// Opt-in Playwright reporter. Use only with the single-worker loopback demo suite.
// The JSONL contains source locations, routes without query strings and counters.
// No form values, HTTP bodies, headers, account details, tokens or error text are recorded.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

function query(sql) {
  const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD } = process.env
  if (!['127.0.0.1', 'localhost'].includes(DB_HOST) || !DB_USERNAME || !DB_PASSWORD || !/^\d+$/.test(DB_PORT)) {
    throw new Error('Set DB_HOST, DB_PORT, DB_USERNAME and DB_PASSWORD for a disposable local instance')
  }
  const result = execFileSync(
    'mysql',
    [
      '--no-defaults',
      '--host=127.0.0.1',
      '--port=' + DB_PORT,
      '--user=' + DB_USERNAME,
      '--default-character-set=utf8mb4',
      '--batch',
      '--skip-column-names',
      process.env.E2E_LOCAL_LIBRARY === '1' ? 'ai_chinese_learning_e2e_library' : 'ai_chinese_learning_e2e',
    ],
    {
      input: sql,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, MYSQL_PWD: DB_PASSWORD },
    },
  )
  return result
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split('\t'))
}

function counters() {
  return Object.fromEntries(
    query(
      'SELECT OBJECT_NAME, COUNT_FETCH, COUNT_INSERT, COUNT_UPDATE, COUNT_DELETE ' +
        'FROM performance_schema.table_io_waits_summary_by_table WHERE OBJECT_SCHEMA=DATABASE() ORDER BY OBJECT_NAME',
    ).map(([name, ...values]) => [name, values.map(Number)]),
  )
}

module.exports = class AuditReporter {
  onBegin(config, suite) {
    this.file = process.env.AUDIT_PATH
    if (
      config.workers !== 1 ||
      !this.file?.endsWith('.jsonl') ||
      process.env.E2E_AUDIT !== '1' ||
      process.env.E2E_CONTROL_AUDIT !== '1'
    ) {
      throw new Error('Use one worker, both E2E audit flags and a separate AUDIT_PATH ending in .jsonl')
    }
    if (fs.existsSync(this.file)) throw new Error('Use a new AUDIT_PATH for every run')
    fs.writeFileSync(this.file, '', { flag: 'wx' })
    this.total = suite.allTests().length
    this.count = 0
  }

  onTestBegin(test) {
    this.before = counters()
    const spec = path.basename(test.location.file)
    const line = test.location.line
    this.info = { spec, line, title: test.title, steps: [], audit: [] }
    console.log(new Date().toISOString(), ++this.count + '/' + this.total, spec + ':' + line, test.title)
  }

  onStdOut(chunk) {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (/^(?:VIEW|API|UI|CONTROL|EVENT|BRANCH|DESKTOP|CURRICULUM|CHECKPOINT|COURSE|GUIDE|SET|FILTER|RESPONSE)_AUDIT /.test(line)) {
        this.info?.audit.push(line)
      }
    }
  }

  onStepEnd(test, result, step) {
    if (!step.location || !['pw:api', 'expect', 'test.step'].includes(step.category)) return
    const { file, line } = step.location
    this.info.steps.push([path.basename(file), line, step.category, step.error ? 'error' : 'ok'])
  }

  onTestEnd(test, result) {
    const db = {}
    // These deltas include all SQL for the test window, even fixture setup and rolled-back statements.
    for (const [table, counts] of Object.entries(counters())) {
      const delta = counts.map((n, i) => n - (this.before[table]?.[i] ?? 0))
      if (delta.some(Boolean)) db[table] = delta
    }
    const { status, duration: ms, startTime: start } = result
    fs.appendFileSync(this.file, JSON.stringify({ ...this.info, db, status, ms, start }) + '\n')
    if (status !== 'passed') console.error(status, this.info.spec, this.info.line)
  }

  onError(error) {
    console.error(error.message)
  }

  onEnd(result) {
    if (!this.count) return { status: 'failed' }
    const checks = query(fs.readFileSync(path.join(__dirname, 'invariants.sql'), 'utf8'))
    const conflicts = checks.filter(([, n]) => n !== '0')
    const status = !checks.length || conflicts.length || this.count !== this.total ? 'failed' : result.status
    const summary = { status, tests: this.count, expected: this.total, duration: result.duration, checks }
    fs.writeFileSync(this.file + '.checks.json', JSON.stringify(summary, null, 2))
    console.log('END', status, this.count, 'tests,', checks.length, 'rules', conflicts)
    return { status }
  }
}
