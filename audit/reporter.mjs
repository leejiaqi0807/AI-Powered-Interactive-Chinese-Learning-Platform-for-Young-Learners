// Opt-in Playwright reporter. Use only with the single-worker loopback demo suite.
// The JSONL contains source locations, routes without query strings and counters.
// No form values, HTTP bodies, headers, account details, tokens or error text are recorded.
import fs from 'node:fs'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fixtureSql } from '../frontend/e2e/localDatabase.ts'

function query(sql) {
  return fixtureSql(sql)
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

export default class AuditReporter {
  decoder = new StringDecoder('utf8')
  partial = ''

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
    this.passed = 0
  }

  onTestBegin(test) {
    this.before = counters()
    const spec = path.basename(test.location.file)
    const line = test.location.line
    this.info = { spec, line, title: test.title, steps: [], audit: [] }
    console.log(new Date().toISOString(), ++this.count + '/' + this.total, spec + ':' + line, test.title)
  }

  onStdOut(chunk) {
    if (!this.info) return
    // A worker can split a record (or a UTF-8 character) across writes. Keep only complete lines.
    const lines = (this.partial + this.decoder.write(chunk)).split(/\r?\n/)
    this.partial = lines.pop()
    for (const line of lines) {
      if (/^(?:VIEW|API|SHAPE|UI|CONTROL|EVENT|BRANCH|DESKTOP|CURRICULUM|CHECKPOINT|COURSE|GUIDE|SET|FILTER|RESPONSE)_AUDIT /.test(line)) {
        this.info.audit.push(line)
      }
    }
  }

  onStepEnd(test, result, step) {
    if (!step.location || !['pw:api', 'expect', 'test.step'].includes(step.category)) return
    const { file, line } = step.location
    // The final number is the count of audit records received when this step finished.
    // It locates nearby events without recording arguments. Worker output can arrive after a step ends.
    this.info.steps.push([path.basename(file), line, step.category, step.error ? 'error' : 'ok', this.info.audit.length])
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
    if (status === 'passed') this.passed++
    else console.error(status, this.info.spec, this.info.line)
    this.info = undefined
    this.partial = ''
    this.decoder.end()
  }

  onError(error) {
    console.error(error.message)
  }

  onEnd(result) {
    if (!this.count) return { status: 'failed' }
    const checks = query(fs.readFileSync(path.join(import.meta.dirname, 'invariants.sql'), 'utf8'))
    const conflicts = checks.filter(([, n]) => n !== '0')
    // Playwright can report success for a skipped test. An audit needs one passing result per selected case.
    const complete = this.count === this.total && this.passed === this.total
    const status = !checks.length || conflicts.length || !complete ? 'failed' : result.status
    const summary = { status, tests: this.count, passed: this.passed, expected: this.total, duration: result.duration, checks }
    fs.writeFileSync(this.file + '.checks.json', JSON.stringify(summary, null, 2))
    console.log('END', status, this.count, 'tests,', checks.length, 'rules', conflicts)
    return { status }
  }
}
