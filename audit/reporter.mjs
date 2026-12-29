// Opt-in Playwright reporter. Use only with the single-worker loopback demo suite.
// Both checklists must describe the same committed state, even when background jobs are active.
import fs from 'node:fs'
import path from 'node:path'
import { fixtureSql } from '../frontend/e2e/localDatabase.ts'

function checkDatabase() {
  const rules = ['invariants.sql', 'supplement.sql'].map((file) =>
    fs.readFileSync(path.join(import.meta.dirname, file), 'utf8'),
  )
  const rows = fixtureSql(['START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY;', ...rules, 'COMMIT;'].join('\n'))
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split('\t'))
  if (!rows.length || new Set(rows.map(([rule]) => rule)).size !== rows.length) {
    throw new Error('Missing or duplicate SQL check results')
  }
  return rows
}

export default class AuditReporter {
  onBegin(config, suite) {
    this.file = process.env.AUDIT_PATH
    if (config.workers !== 1 || !this.file?.endsWith('.checks.json') || process.env.E2E_AUDIT !== '1') {
      throw new Error('Use one worker, E2E_AUDIT=1 and a separate AUDIT_PATH ending in .checks.json')
    }
    if (fs.existsSync(this.file)) throw new Error('Use a new AUDIT_PATH for every run')
    this.total = suite.allTests().length
    this.cases = []
  }

  onTestEnd(test, result) {
    const { file, line } = test.location
    this.cases.push({
      file: path.basename(file),
      line,
      title: test.titlePath().slice(2).join(' › '),
      status: result.status,
      ms: result.duration,
      observations: result.attachments
        .filter((entry) => entry.name === 'browser-observations')
        .flatMap((entry) => JSON.parse(entry.body.toString('utf8'))),
    })
  }

  onError(error) {
    console.error(error.message)
  }

  onEnd(result) {
    const tests = this.cases.length
    if (!tests) return { status: 'failed' }
    const passed = this.cases.filter((item) => item.status === 'passed').length
    const checks = checkDatabase()
    const conflicts = checks.filter(([, n]) => n !== '0')
    // Playwright can report success for a skipped test. An audit needs one passing result per selected case.
    const complete = tests === this.total && passed === this.total
    const status = conflicts.length || !complete ? 'failed' : result.status
    const summary = {
      status,
      tests,
      passed,
      expected: this.total,
      duration: result.duration,
      checks,
      cases: this.cases,
    }
    fs.writeFileSync(this.file, JSON.stringify(summary, null, 2), { flag: 'wx' })
    console.log('END', status, tests, 'tests,', checks.length, 'rules', conflicts)
    return { status }
  }
}
