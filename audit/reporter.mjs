// Opt-in Playwright reporter. Use only with the single-worker loopback demo suite.
// After the last test it runs the read-only checks of invariants.sql and saves the result.
import fs from 'node:fs'
import path from 'node:path'
import { fixtureSql } from '../frontend/e2e/localDatabase.ts'

export default class AuditReporter {
  onBegin(config, suite) {
    this.file = process.env.AUDIT_PATH
    if (config.workers !== 1 || !this.file?.endsWith('.checks.json') || process.env.E2E_AUDIT !== '1') {
      throw new Error('Use one worker, E2E_AUDIT=1 and a separate AUDIT_PATH ending in .checks.json')
    }
    if (fs.existsSync(this.file)) throw new Error('Use a new AUDIT_PATH for every run')
    this.total = suite.allTests().length
    this.count = 0
    this.passed = 0
  }

  onTestEnd(test, result) {
    this.count++
    if (result.status === 'passed') this.passed++
  }

  onError(error) {
    console.error(error.message)
  }

  onEnd(result) {
    if (!this.count) return { status: 'failed' }
    const checks = fixtureSql(fs.readFileSync(path.join(import.meta.dirname, 'invariants.sql'), 'utf8'))
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => line.split('\t'))
    const conflicts = checks.filter(([, n]) => n !== '0')
    // Playwright can report success for a skipped test. An audit needs one passing result per selected case.
    const complete = this.count === this.total && this.passed === this.total
    const status = !checks.length || conflicts.length || !complete ? 'failed' : result.status
    const summary = {
      status,
      tests: this.count,
      passed: this.passed,
      expected: this.total,
      duration: result.duration,
      checks,
    }
    fs.writeFileSync(this.file, JSON.stringify(summary, null, 2), { flag: 'wx' })
    console.log('END', status, this.count, 'tests,', checks.length, 'rules', conflicts)
    return { status }
  }
}
