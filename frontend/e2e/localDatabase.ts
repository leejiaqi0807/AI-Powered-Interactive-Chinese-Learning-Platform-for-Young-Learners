import { execFileSync } from 'node:child_process'

const demoDatabase = 'ai_chinese_learning_e2e'
const installedSuites = ['digest', 'timers', 'library'] as const
const installedSuite = installedSuites.find((suite) => process.env['E2E_LOCAL_' + suite.toUpperCase()] === '1')
export const E2E_INSTALLED = installedSuite !== undefined
export const E2E_DATABASE = installedSuite ? demoDatabase + '_' + installedSuite : demoDatabase

/** Validate the target before either Spring or the fixture client can connect. Both use IPv4 loopback. */
export function e2eDatabasePort(): string {
  const audit = process.env.E2E_AUDIT === '1'
  const host = process.env.DB_HOST ?? (audit ? '' : 'localhost')
  const port = process.env.DB_PORT ?? (audit ? '' : '3307')
  if (
    !['localhost', '127.0.0.1'].includes(host) ||
    !/^\d{1,5}$/.test(port) ||
    Number(port) < 1 ||
    Number(port) > 65535
  ) {
    throw new Error('Playwright requires a loopback database host and a valid TCP port')
  }
  return port
}

// The test worker and the reporter run separately. Only count fixture calls, never retain their SQL.
export const fixtureCalls = { reads: 0, other: 0 }

/** Only the local, disposable schemas reserved for Playwright. */
export function fixtureSql(sql: string): string {
  if (/^\s*SELECT\b/i.test(sql) && !/;\s*\S/.test(sql)) fixtureCalls.reads++
  else fixtureCalls.other++
  const port = e2eDatabasePort()
  const { DB_USERNAME, DB_PASSWORD } = process.env
  if (!DB_USERNAME || !DB_PASSWORD) {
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

/** A rotated token stays in its family. Only a live, unused refresh token keeps a session open. */
export function activeSessions(accountId: number): number {
  return Number(
    fixtureSql(`SELECT COUNT(DISTINCT family_id) FROM refresh_tokens
      WHERE user_id=${accountId} AND revoked_at IS NULL AND rotated_at IS NULL AND expires_at>NOW()`),
  )
}

export function studentId(email: string): number {
  return idForEmail('SELECT s.id FROM student_profiles s JOIN users u ON u.id=s.user_id', email)
}

/** Read both halves of Account's split save together. */
export function savedProfile(accountId: number) {
  const [profile] = readFixture<{ name: string; goal: number }>(
    `SELECT HEX(JSON_OBJECT('name',u.display_name,'goal',p.daily_goal_xp))
     FROM users u JOIN student_profiles p ON p.user_id=u.id WHERE u.id=${accountId}`,
  )
  if (!profile) throw new Error('Expected a saved learner profile')
  return profile
}

/** One snapshot of total XP and completed Learn lessons for this student profile. */
export function pointsAndLessons(profileId: number) {
  return fixtureSql(`SELECT total_points, (SELECT COUNT(*) FROM learn_lesson_completions WHERE student_id=${profileId})
    FROM student_profiles WHERE id=${profileId}`).trim()
}
