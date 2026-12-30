import { beforeEach, describe, expect, it, vi } from 'vitest'

// Importing the config builds the launch plan without starting either server.
async function launchPlan() {
  const { default: config } = await import('./playwright.config')
  const backend = Array.isArray(config.webServer) ? config.webServer[0] : config.webServer
  return { backend: backend?.env, included: config.testMatch, excluded: config.testIgnore }
}

describe('disposable Playwright stack', () => {
  beforeEach(() => {
    vi.resetModules()
    for (const name of Object.keys(process.env)) {
      if (/^(E2E_|SPRING[._]|APP[._]|JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS)/i.test(name))
        vi.stubEnv(name, undefined)
    }
    vi.stubEnv('MS_QA_DIR', 'synthetic')
    vi.stubEnv('MS_QA_PORT', '34321')
    vi.stubEnv('DB_HOST', 'localhost')
    vi.stubEnv('DB_PORT', '34321')
  })

  it.each([
    ['DB_HOST', 'db.example.test'],
    ['DB_PORT', '0'],
    ['DB_PORT', '65536'],
    ['DB_PORT', '3307/other'],
    ['SPRING_DATASOURCE_URL', 'jdbc:mysql://db.example.test/app'],
    ['spring.datasource.url', 'jdbc:mysql://db.example.test/app'],
    ['SPRING_FLYWAY_URL', 'jdbc:mysql://db.example.test/app'],
    ['spring.flyway.url', 'jdbc:mysql://db.example.test/app'],
    ['SPRING_APPLICATION_JSON', '{}'],
    ['spring.application.json', '{}'],
    ['APP_AI_APIBASEURL', 'https://provider.example.test'],
    ['APP_AI_APIKEY', 'unexpected'],
    ['spring.mail.host', 'mail.example.test'],
    ['APP_UPLOAD_DIRECTORY', '/outside'],
    ['app.security.public-auth-rate-limit.forgot-password-requests', '999'],
    ['JAVA_TOOL_OPTIONS', '-DDB_HOST=db.example.test'],
    ['JDK_JAVA_OPTIONS', '-Dapp.ai.api-base-url=https://provider.example.test'],
  ])('rejects a conflicting %s before launching the backend', async (name, value) => {
    vi.stubEnv(name, value)
    await expect(launchPlan()).rejects.toThrow(/loopback database|disposable Playwright stack/)
  })

  it('keeps dedicated SMTP and AI suites out of the default demo run', async () => {
    const { backend, excluded } = await launchPlan()
    expect(backend).toMatchObject({ DB_HOST: '127.0.0.1', DB_PORT: '34321', DEMO_DB_NAME: 'ai_chinese_learning_e2e' })
    expect(excluded).toEqual(expect.arrayContaining(['**/mail.spec.ts', '**/provider.spec.ts']))
  })

  it('keeps the support limit at ten even when many desktop tabs share a refresh budget', async () => {
    vi.stubEnv('FORGOT_PASSWORD_REQUESTS_PER_WINDOW', '200')
    const { backend } = await launchPlan()
    expect(backend?.FORGOT_PASSWORD_REQUESTS_PER_WINDOW).toBe('10')
    expect(Number(backend?.REGISTER_REQUESTS_PER_WINDOW) * 3).toBeGreaterThan(600)
  })

  it('selects the support delivery tests for the configured mail transport', async () => {
    vi.stubEnv('E2E_LOCAL_AI', '1')
    const offline = await launchPlan()
    expect(offline.included).toContain('**/39-operations-audit.spec.ts')
    expect(offline.included).not.toContain('**/50-operations-paths.spec.ts')
    vi.resetModules()
    vi.stubEnv('E2E_LOCAL_MAIL', '1')
    const smtp = await launchPlan()
    expect(smtp.included).not.toContain('**/39-operations-audit.spec.ts')
    expect(smtp.included).toContain('**/50-operations-paths.spec.ts')
  })

  it('keeps seeded daily rewards and the provider quota on one platform day near Singapore midnight', async () => {
    vi.spyOn(Date.prototype, 'getUTCHours').mockReturnValue(15)
    expect((await launchPlan()).backend?.APP_DEFAULT_TIME_ZONE).toBe('UTC+05:00')
    vi.resetModules()
    vi.stubEnv('E2E_LOCAL_AI', '1')
    vi.stubEnv('E2E_LOCAL_MAIL', '1')
    const { backend, included } = await launchPlan()
    expect(included).toContain('**/76-notification-handoffs.spec.ts')
    expect(backend?.APP_DEFAULT_TIME_ZONE).toBe('UTC+05:00')
  })

  it.each(['0', '1'])('starts the day-boundary stack four minutes before midnight with AI=%s', async (ai) => {
    vi.spyOn(Date.prototype, 'getUTCHours').mockReturnValue(15)
    vi.spyOn(Date.prototype, 'getUTCMinutes').mockReturnValue(22)
    vi.stubEnv('E2E_LOCAL_MIDNIGHT', '1')
    vi.stubEnv('E2E_LOCAL_AI', ai)
    const { backend, included } = await launchPlan()
    expect(backend?.APP_DEFAULT_TIME_ZONE).toBe('UTC+08:34')
    expect(included).toEqual([ai === '1' ? '**/42-ai-day-boundary.spec.ts' : '**/day-boundary.spec.ts'])
  })

  it.each([
    ['COURSES', '51-course-branches'],
    ['VOLUME', '71-volume-completion'],
  ])('starts the %s suite with its own loopback model', async (suite, spec) => {
    vi.stubEnv('E2E_LOCAL_' + suite, '1')
    const { backend, included } = await launchPlan()
    expect(included).toEqual(['**/' + spec + '.spec.ts'])
    expect(backend?.APP_AI_ENABLE_REAL_PROVIDER).toBe('true')
    expect(backend?.APP_AI_API_KEY).toBe('local-test-only')
    expect(backend?.APP_AI_API_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/)
  })

  it.each(['library', 'timers', 'digest'])('keeps the %s installation separate from demo data', async (suite) => {
    vi.stubEnv('E2E_LOCAL_' + suite.toUpperCase(), '1')
    const { backend, included } = await launchPlan()
    expect(backend?.DB_NAME).toBe('ai_chinese_learning_e2e_' + suite)
    expect(backend?.DEMO_DB_NAME).toBeUndefined()
    expect(included).toHaveLength(1)
  })

  it('rejects mixed installations', async () => {
    vi.stubEnv('E2E_LOCAL_LIBRARY', '1')
    vi.stubEnv('E2E_LOCAL_MAIL', '1')
    await expect(launchPlan()).rejects.toThrow('separately from demo tests')
  })
})
