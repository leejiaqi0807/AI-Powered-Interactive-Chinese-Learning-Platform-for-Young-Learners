import { execFileSync } from 'node:child_process'

export const E2E_DATABASE =
  process.env.E2E_LOCAL_LIBRARY === '1' ? 'ai_chinese_learning_e2e_library' : 'ai_chinese_learning_e2e'

/** Only the two local, disposable schemas reserved for Playwright. */
export function fixtureSql(sql: string): string {
  const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD } = process.env
  const audit = process.env.E2E_AUDIT === '1'
  const host = DB_HOST ?? (audit ? '' : 'localhost')
  const port = DB_PORT ?? (audit ? '' : '3307')
  if (!['localhost', '127.0.0.1'].includes(host) || !/^\d+$/.test(port) || !DB_USERNAME || !DB_PASSWORD) {
    throw new Error('This fixture requires local disposable database credentials')
  }
  return execFileSync(
    'mysql',
    [
      '--no-defaults',
      '--host=127.0.0.1',
      '--port=' + port,
      '--user=' + DB_USERNAME,
      '--default-character-set=utf8mb4',
      '--batch',
      '--skip-column-names',
      E2E_DATABASE,
    ],
    { input: sql, env: { ...process.env, MYSQL_PWD: DB_PASSWORD }, encoding: 'utf8', windowsHide: true },
  )
}

// HEX(JSON_OBJECT(...)) keeps tabs, newlines and Unicode intact across mysql's batch output.
export function readFixture<T>(select: string): T[] {
  return fixtureSql(select)
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(Buffer.from(line, 'hex').toString('utf8')))
}

function idForEmail(query: string, email: string): number {
  // Only simple fixture addresses are interpolated into the local mysql client.
  if (!/^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$/.test(email)) throw new Error('Invalid fixture address')
  const id = Number(fixtureSql(`${query} WHERE u.email='${email}'`))
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Expected one fixture account ID')
  return id
}

export function userId(email: string): number {
  return idForEmail('SELECT u.id FROM users u', email)
}

export function studentId(email: string): number {
  return idForEmail('SELECT s.id FROM student_profiles s JOIN users u ON u.id=s.user_id', email)
}
