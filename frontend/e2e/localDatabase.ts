import { execFileSync } from 'node:child_process'

export const E2E_DATABASE =
  process.env.E2E_LOCAL_LIBRARY === '1' ? 'ai_chinese_learning_e2e_library' : 'ai_chinese_learning_e2e'

/** Only the two local, disposable schemas reserved for Playwright. */
export function fixtureSql(sql: string): string {
  const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD } = process.env
  if (!['localhost', '127.0.0.1'].includes(DB_HOST ?? 'localhost') || !DB_USERNAME || !DB_PASSWORD) {
    throw new Error('This fixture requires local disposable database credentials')
  }
  return execFileSync(
    'mysql',
    [
      '--no-defaults',
      '--host=127.0.0.1',
      '--port=' + (DB_PORT ?? '3307'),
      '--user=' + DB_USERNAME,
      '--default-character-set=utf8mb4',
      '--batch',
      '--skip-column-names',
      E2E_DATABASE,
    ],
    { input: sql, env: { ...process.env, MYSQL_PWD: DB_PASSWORD }, encoding: 'utf8' },
  )
}
