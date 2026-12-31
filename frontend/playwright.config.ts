import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { defineConfig, devices } from '@playwright/test'

import {
  E2E_ACCOUNTS,
  E2E_BACKEND_PORT,
  E2E_FRONTEND_PORT,
  E2E_FRONTEND_URL,
  E2E_PROVIDER_PORT,
  E2E_SMTP_PORT,
} from './e2e/accounts'
import { E2E_DATABASE, E2E_INSTALLED, e2eDatabasePort } from './e2e/localDatabase'

/**
 * End-to-end tests run against the real stack: the Spring Boot backend in its `demo` profile (the demo personas and
 * content seeded at start-up into a rebuilt MySQL database, AI provider off) and Vite preview proxying `/api/v1`
 * to it. Both use their own ports and the backend its own database. The backend reaches MySQL through DB_HOST,
 * DB_PORT, DB_USERNAME and DB_PASSWORD. Running the packaged jar also works in Windows paths outside the system code page.
 */
const isWindows = process.platform === 'win32'
const backendUrl = `http://127.0.0.1:${E2E_BACKEND_PORT}`
const backendBuildDir = path.join(process.env.MS_QA_DIR || 'target-e2e', '..', 'files')
const localLibrary = process.env.E2E_LOCAL_LIBRARY === '1'
const localTimers = process.env.E2E_LOCAL_TIMERS === '1'
const localBatch = process.env.E2E_LOCAL_BATCH === '1'
const localDigest = process.env.E2E_LOCAL_DIGEST === '1'
const localMidnight = process.env.E2E_LOCAL_MIDNIGHT === '1'
const localJobs = process.env.E2E_LOCAL_JOBS === '1'
const lifecycleMail = process.env.E2E_LOCAL_MAIL_LIFECYCLE === '1'
const localMail = process.env.E2E_LOCAL_MAIL === '1' || localJobs || lifecycleMail
const localVoice = process.env.E2E_LOCAL_VOICE === '1'
const localAi = process.env.E2E_LOCAL_AI === '1'
const aiMidnight = localAi && localMidnight
const localCurriculum = process.env.E2E_LOCAL_CURRICULUM === '1'
const localCourses = process.env.E2E_LOCAL_COURSES === '1'
const localVolume = process.env.E2E_LOCAL_VOLUME === '1'
// Course chat and the volume ledger start their own provider without opting into all AI specs.
const localModel = localAi || localCourses || localVolume || localDigest
const standardMail = localMail && !lifecycleMail && !localJobs
const providerTests = localAi && !localMidnight
const providerAndMail = providerTests && standardMail

// Exclude the same suites from the default run that we opt into on a dedicated stack.
// The three SMTP suites use separate server windows and cannot share the mailbox.
const localSuites = {
  '**/77-admin-mfa.spec.ts': process.env.E2E_LOCAL_ADMIN_MFA === '1',
  '**/library-courses.spec.ts': localLibrary,
  '**/jobs.spec.ts': localJobs,
  '**/timers.spec.ts': localTimers,
  '**/day-boundary.spec.ts': localMidnight && !localAi,
  '**/42-ai-day-boundary.spec.ts': aiMidnight,
  '**/43-continuity-audit.spec.ts': providerAndMail,
  '**/44-provider-handoff.spec.ts': providerTests,
  '**/*-reentry.spec.ts': process.env.E2E_LOCAL_REENTRY === '1',
  '**/48-link-expiry.spec.ts': standardMail,
  '**/49-learning-states.spec.ts': process.env.E2E_LOCAL_CONDITIONS === '1',
  '**/50-operations-paths.spec.ts': providerAndMail,
  '**/51-course-branches.spec.ts': localCourses,
  '**/52-level-transitions.spec.ts': process.env.E2E_LOCAL_TRANSITIONS === '1',
  '**/53-admin-session.spec.ts': providerAndMail,
  '**/54-voice-expiry.spec.ts': localVoice,
  '**/55-large-catalogue.spec.ts': localCourses && localAi,
  '**/56-service-handoffs.spec.ts': providerAndMail,
  '**/57-learning-edges.spec.ts': process.env.E2E_LOCAL_EDGES === '1',
  '**/58-identity-edges.spec.ts': standardMail,
  '**/59-notification-delivery.spec.ts': process.env.E2E_LOCAL_NOTICES === '1',
  '**/60-class-visibility.spec.ts': process.env.E2E_LOCAL_VISIBILITY === '1',
  '**/61-practice-revision.spec.ts': process.env.E2E_LOCAL_REVISION === '1',
  '**/62-editor-onboarding.spec.ts': providerAndMail,
  '**/63-retention.spec.ts': providerAndMail,
  '**/64-learning-retention.spec.ts': providerAndMail,
  '**/65-class-retention.spec.ts': providerAndMail,
  '**/66-account-retention.spec.ts': providerAndMail,
  '**/67-class-completion.spec.ts': process.env.E2E_LOCAL_CLASS_COMPLETION === '1',
  '**/68-learning-completion.spec.ts': providerAndMail,
  '**/69-service-completion.spec.ts': providerAndMail,
  '**/70-account-completion.spec.ts': standardMail,
  '**/71-volume-completion.spec.ts': localVolume,
  '**/72-session-cleanup.spec.ts': localBatch,
  '**/73-digest-completion.spec.ts': localDigest,
  '**/74-visitor-completion.spec.ts': standardMail,
  '**/75-class-conflicts.spec.ts': standardMail,
  '**/76-notification-handoffs.spec.ts': providerAndMail,
  '**/77-session-renewal.spec.ts': process.env.E2E_LOCAL_RENEWAL === '1',
  '**/mail-lifecycle.spec.ts': lifecycleMail && !localJobs,
  '**/mail.spec.ts': standardMail,
  '**/40-account-audit.spec.ts': standardMail,
  '**/voice.spec.ts': localVoice,
  '**/provider.spec.ts': providerTests,
  // These support replies must be delivered in-app with email explicitly off.
  '**/39-operations-audit.spec.ts': providerTests && !localMail,
  '**/workspaces.spec.ts': process.env.E2E_LOCAL_ROLES === '1',
  '**/business-*.spec.ts': process.env.E2E_LOCAL_BUSINESS === '1',
  '**/concurrency.spec.ts': process.env.E2E_LOCAL_CONCURRENCY === '1',
  '**/curriculum.spec.ts': localCurriculum,
  '**/publication.spec.ts': localCurriculum,
}
const localTests = Object.entries(localSuites)
  .filter(([, enabled]) => enabled)
  .map(([pattern]) => pattern)
if (E2E_INSTALLED && localTests.length !== 1) {
  throw new Error('Run the local course library on its own disposable schema, separately from demo tests.')
}

// Spring accepts dotted names and compact environment aliases (e.g. APP_AI_APIBASEURL).
// Reject direct overrides before they can redirect migrations, mail, uploads or model requests.
for (const [name, value] of Object.entries(process.env)) {
  if (!value) continue
  const key = name.replace(/[.-]/g, '_')
  const springOverride = /^SPRING_(DATASOURCE|FLYWAY|APPLICATION_JSON|CONFIG|PROFILES|MAIL|JPA)(_|$)/i.test(key)
  const appOverride = /^APP_(AI|EMAIL|UPLOAD|SECURITY_PUBLIC_?AUTH_?RATE_?LIMIT)(_|$)/i.test(key)
  const javaOverride =
    /^(JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS)$/i.test(name) &&
    /-D(spring[.]|app[.]|DB_|DEMO_DB_NAME|TEST_DB_NAME)/i.test(value)
  if (springOverride || appOverride || javaOverride)
    throw new Error('Clear ' + name + ' before running the disposable Playwright stack.')
}

const javaBin = process.env.JAVA_HOME
  ? `"${path.join(process.env.JAVA_HOME, 'bin', isWindows ? 'java.exe' : 'java')}"`
  : 'java'

// Generated from Maven test-compile. Fixtures never enter the production jar.
const main = localVoice ? 'service.ai.LoopbackVoice' : 'AichineseApplication'
const profiles = localDigest ? 'local,loopback' : E2E_INSTALLED ? 'local' : 'demo'
const bootCommand = `${javaBin} -Xmx640m @target-e2e/classpath.args com.example.aichinese.${main} --spring.profiles.active=${profiles}`
const platformTimeZone = localMidnight ? beforeMidnightZone() : eveningZone()

export default defineConfig({
  metadata: { platformTimeZone },
  testDir: './e2e',
  forbidOnly: process.env.E2E_AUDIT === '1',
  ...(process.env.MS_QA_INVENTORY === '1' && process.argv.includes('--list')
    ? { testMatch: '**/*.spec.ts' }
    : localTests.length
      ? { testMatch: localTests }
      : { testIgnore: Object.keys(localSuites) }),
  expect: { timeout: 15_000 },
  timeout: 90_000,
  // The tests share one seeded backend and some of them change its data, so they run one at a time, in file order.
  workers: 1,
  retries: 0,
  outputDir: 'test-results/' + E2E_FRONTEND_PORT,
  reporter: [['line'], ['json', { outputFile: 'test-results/run-' + E2E_FRONTEND_PORT + '.json' }]],
  // The health check answers before the demo data is seeded; this waits for the seed after the servers are up.
  globalSetup: './e2e/global-setup.ts',
  use: {
    ...(process.env.E2E_DESKTOP_EDGE === '1'
      ? {
          ...devices['Desktop Edge'],
          channel: 'msedge',
          // Allow an isolated, version-checked Edge alongside the desktop user's existing installation.
        }
      : devices['Desktop Chrome']),
    baseURL: E2E_FRONTEND_URL,
    launchOptions: {
      args: [
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
        ...(process.env.MS_QA_SMOOTH_SCROLL === '1' ? ['--enable-smooth-scrolling'] : []),
      ],
      executablePath: process.env.E2E_EDGE_EXECUTABLE_PATH || undefined,
    },
    // No retries are configured, so keep the trace of every failing test.
    trace: process.env.MS_QA_MFA ? 'off' : 'retain-on-failure',
  },
  webServer: [
    {
      stdout: 'pipe',
      command: bootCommand,
      cwd: '../backend',
      url: `${backendUrl}/api/v1/health`,
      timeout: 300_000,
      env: {
        // Use only the jar's profiles. In particular, the library suite must not read private local settings.
        SPRING_CONFIG_LOCATION: 'classpath:/',
        DB_HOST: '127.0.0.1',
        DB_PORT: e2eDatabasePort(),
        ...(process.env.MS_QA_RESTRICTED === 'true'
          ? {
              SPRING_DATASOURCE_URL:
                `jdbc:mysql://127.0.0.1:${e2eDatabasePort()}/${E2E_DATABASE}?sslMode=VERIFY_IDENTITY` +
                '&allowPublicKeyRetrieval=false&connectionTimeZone=%2B08:00&forceConnectionTimeZoneToSession=true' +
                '&characterEncoding=utf8&fallbackToSystemTrustStore=false&trustCertificateKeyStoreType=JKS' +
                '&trustCertificateKeyStoreUrl=' +
                encodeURIComponent(pathToFileURL(path.resolve(process.env.MS_QA_DIR!, '..', 'public-ca.jks')).href),
            }
          : {}),
        SERVER_ADDRESS: '127.0.0.1',
        SERVER_PORT: String(E2E_BACKEND_PORT),
        APP_ADMIN_DIRECTORY: process.env.MS_QA_MFA || '',
        APP_ADMIN_REQUIRED: process.env.MS_QA_MFA ? 'true' : 'false',
        DEFAULT_ADMIN_EMAIL: E2E_ACCOUNTS.admin.email,
        DEFAULT_ADMIN_PASSWORD: E2E_ACCOUNTS.admin.password,
        DEMO_STUDENT_PASSWORD: E2E_ACCOUNTS.student.password,
        ...(E2E_INSTALLED ? { DB_NAME: E2E_DATABASE, COURSE_LIBRARY_ENABLED: 'true' } : { DEMO_DB_NAME: E2E_DATABASE }),
        // All browser contexts share one IP. The full desktop suite exceeds 600 refreshes per 15 minutes.
        // Login and refresh each use 3x this allowance. Keep the independent ten-request limits under test.
        REGISTER_REQUESTS_PER_WINDOW: '400',
        FORGOT_PASSWORD_REQUESTS_PER_WINDOW: '10',
        UPLOAD_DIR: `${backendBuildDir}/uploads`,
        RECORDED_VIDEO_UPLOAD_DIR: `${backendBuildDir}/uploads/recorded-videos`,
        APP_CORS_ALLOWED_ORIGINS: E2E_FRONTEND_URL,
        // Never leak real external AI/SMTP calls if the host shell has credentials or flags exported.
        APP_AI_ENABLE_REAL_PROVIDER: String(localModel || localVoice),
        APP_AI_PROVIDER: 'openai',
        APP_AI_API_BASE_URL: `http://127.0.0.1:${E2E_PROVIDER_PORT}/v1`,
        APP_AI_API_KEY: localModel ? 'local-test-only' : '',
        APP_AI_API_KEY_FILE: '',
        APP_AI_MODEL_NAME: 'local-test-model',
        APP_AI_PRONUNCIATION_SECRET_ID: '',
        APP_AI_PRONUNCIATION_SECRET_KEY: '',
        APP_AI_PRONUNCIATION_SOE_APP_ID: '',
        // The tests expect the AI Helper without the live video call, whatever a developer's shell names.
        APP_AI_LIVE_VIDEO_DEPLOYMENT_ID: '',
        APP_EMAIL_ENABLED: String(localMail || localTimers || localDigest),
        // Mail tests receive messages in memory on loopback. Never inherit a developer's transport or credentials.
        SPRING_MAIL_HOST: '127.0.0.1',
        SPRING_MAIL_PORT: String(E2E_SMTP_PORT),
        SPRING_MAIL_PROTOCOL: 'smtp',
        SPRING_MAIL_USERNAME: '',
        SPRING_MAIL_PASSWORD: '',
        SPRING_MAIL_PROPERTIES_MAIL_SMTP_AUTH: 'false',
        SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_ENABLE: 'false',
        SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_REQUIRED: 'false',
        APP_EMAIL_FROM: 'test@example.test',
        APP_EMAIL_PASSWORD_RESET_BASE_URL: E2E_FRONTEND_URL + '/reset-password',
        APP_SCHEDULING_ENABLED: String(localJobs || localTimers || localBatch || localDigest),
        // Start in the evening so jobs are due and seeded XP and quotas stay on the same platform day.
        APP_DEFAULT_TIME_ZONE: platformTimeZone,
        AI_REQUESTS_PER_DAY: aiMidnight ? '2' : '100',
        AI_REQUESTS_PER_MINUTE: '10',
        // Exercise real expiry, renewal and scheduled cleanup in a fresh installation.
        ...(localTimers || localBatch ? { JWT_EXPIRATION: '30000', JWT_REFRESH_EXPIRATION: '120000' } : {}),
      },
    },
    {
      // Each fresh browser context loads production chunks instead of hundreds of individual dev modules.
      command: `node node_modules/vite/bin/vite.js preview --mode e2e --outDir test-results/site --strictPort --bypass-lock --host 127.0.0.1 --port ${E2E_FRONTEND_PORT}`,
      url: `${E2E_FRONTEND_URL}/`,
      env: {
        VITE_API_BASE_URL: '/api/v1',
        VITE_API_PROXY_TARGET: backendUrl,
      },
    },
  ],
})

function eveningZone(): string {
  const offset = ((20 - new Date().getUTCHours() + 12) % 24) - 12
  return 'UTC' + (offset < 0 ? '-' : '+') + String(Math.abs(offset)).padStart(2, '0') + ':00'
}

// Pick a fixed UTC offset once, before startup. Leave all browser, JVM and database clocks alone.
function beforeMidnightZone(): string {
  const now = new Date()
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes()
  const offset = ((24 * 60 - 4 - minutes + 720) % 1440) - 720
  const hh = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')
  const mm = String(Math.abs(offset) % 60).padStart(2, '0')
  return 'UTC' + (offset < 0 ? '-' : '+') + hh + ':' + mm
}
