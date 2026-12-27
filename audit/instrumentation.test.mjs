import assert from 'node:assert/strict'
import test from 'node:test'

import { controlAudit, templateLocations } from '../frontend/e2e/controlAudit.ts'
import AuditReporter from './reporter.mjs'

test('the reporter keeps only complete audit lines even across split UTF-8 bytes and CRLF', () => {
  const lines = ['VIEW_AUDIT App.vue', 'UI_AUDIT /帮助', 'BRANCH_AUDIT App.vue:3:8 0']
  const bytes = Buffer.from(['other output', ...lines, 'CONTROL_AUDIT unfinished'].join('\r\n'))
  for (const width of [1, 13, bytes.length]) {
    const reporter = new AuditReporter()
    reporter.info = { audit: [] }
    for (let offset = 0; offset < bytes.length; offset += width) {
      reporter.onStdOut(bytes.subarray(offset, offset + width))
    }
    assert.deepEqual(reporter.info.audit, lines)
  }
})

const template = `<template>
  <Panel v-if="open">
    <button :disabled="busy" @click="send">Send</button>
    <img @error="fallback" />
  </Panel>
</template>`

test('build instrumentation uses the original positions indexed for nested controls, events and conditions', () => {
  const { tags, locations, branches } = templateLocations(template)
  assert.deepEqual([...tags], ['Panel'])
  assert.deepEqual(
    locations.map(({ line, column }) => [line, column]),
    [
      [3, 5],
      [4, 5],
    ],
  )
  assert.deepEqual(
    branches.map(({ kind, expression }) => [kind, expression]),
    [
      ['v-if', 'open'],
      [':disabled', 'busy'],
    ],
  )

  const plugin = controlAudit()
  plugin.configResolved({ command: 'build' })
  const { code } = plugin.transform(template, 'C:\\src\\frontend\\src\\pages\\Example.vue')
  assert.equal(code, plugin.transform(template, '/frontend/src/pages/Example.vue').code)
  assert.match(code, /data-audit-at="pages\/Example.vue:3:5"/)
  assert.match(code, /data-audit-watch="pages\/Example.vue:4:5 error"/)
  for (const { line, column, expression } of branches) {
    assert.ok(code.includes(`auditBranch('pages/Example.vue:${line}:${column}', (${expression}))`))
  }
})

test('the development server only marks controls and ignores files outside the source tree', () => {
  const plugin = controlAudit()
  plugin.configResolved({ command: 'serve' })
  assert.equal(plugin.transform(template, '/fixtures/Example.vue'), undefined)
  const { code } = plugin.transform(template, '/src/Example.vue')
  assert.match(code, /data-audit-at="Example.vue:3:5"/)
  assert.doesNotMatch(code, /data-audit-watch|auditBranch|auditMount/)
})
