import path from 'node:path'

import { defineConfig, devices } from '@playwright/test'

import { E2E_ACCOUNTS, E2E_BACKEND_PORT, E2E_FRONTEND_PORT, E2E_PROVIDER_PORT, E2E_SMTP_PORT } from './e2e/accounts'
import { E2E_DATABASE } from './e2e/localDatabase'

/**
 * End-to-end tests run against the real stack: the Spring Boot backend in its `demo` profile (the demo personas and
 * content seeded at start-up into a rebuilt MySQL database, AI provider off) and Vite preview proxying `/api/v1`
 * to it. Both use their own ports and the backend its own database. The backend reaches MySQL through DB_HOST,
 * DB_PORT, DB_USERNAME and DB_PASSWORD. Running the packaged jar also works in Windows paths outside the system code page.
 */
const isWindows = process.platform === 'win32'
const backendUrl = `http://127.0.0.1:${E2E_BACKEND_PORT}`
const frontendUrl = `http://127.0.0.1:${E2E_FRONTEND_PORT}`
const backendBuildDir = 'target-e2e'
const localLibrary = process.env.E2E_LOCAL_LIBRARY === '1'
const localJobs = process.env.E2E_LOCAL_JOBS === '1'
const lifecycleMail = process.env.E2E_LOCAL_MAIL_LIFECYCLE === '1'
const localMail = process.env.E2E_LOCAL_MAIL === '1' || localJobs || lifecycleMail
const localVoice = process.env.E2E_LOCAL_VOICE === '1'
const localAi = process.env.E2E_LOCAL_AI === '1'
const mailTests = '**/mail.spec.ts'
const lifecycleTests = '**/mail-lifecycle.spec.ts'
const jobTests = '**/jobs.spec.ts'
const voiceTests = '**/voice.spec.ts'
const aiTests = '**/provider.spec.ts'
const roleTests = '**/workspaces.spec.ts'
const businessTests = '**/business-*.spec.ts'
const concurrencyTests = '**/concurrency.spec.ts'
const curriculumTests = ['**/curriculum.spec.ts', '**/publication.spec.ts']
const libraryTests = '**/library-courses.spec.ts'
const localTests = [
  ...(localLibrary ? [libraryTests] : []),
  ...(localJobs ? [jobTests] : lifecycleMail ? [lifecycleTests] : localMail ? [mailTests] : []),
  ...(localVoice ? [voiceTests] : []),
  ...(localAi ? [aiTests] : []),
  ...(process.env.E2E_LOCAL_ROLES === '1' ? [roleTests] : []),
  ...(process.env.E2E_LOCAL_BUSINESS === '1' ? [businessTests] : []),
  ...(process.env.E2E_LOCAL_CONCURRENCY === '1' ? [concurrencyTests] : []),
  ...(process.env.E2E_LOCAL_CURRICULUM === '1' ? curriculumTests : []),
]
if (localLibrary && localTests.length !== 1) {
  throw new Error('Run the local course library on its own disposable schema, separately from demo tests.')
}
const javaBin = process.env.JAVA_HOME
  ? `"${path.join(process.env.JAVA_HOME, 'bin', isWindows ? 'java.exe' : 'java')}"`
  : 'java'

// The voice suite compiles a loopback-only assessment fixture outside the packaged application.
// All other runs start the ordinary jar, which contains no test classes.
const unpacked = ['BOOT-INF/classes', 'BOOT-INF/lib/*'].join(path.delimiter)
const bootCommand = localVoice
  ? [
      `cd ${backendBuildDir}`,
      'jar -xf mandarinspark.jar BOOT-INF',
      `javac -proc:none -cp "${unpacked}" -d fixture ../../audit/LoopbackVoice.java`,
      'cd ..',
      `${javaBin} -cp "${['fixture', 'BOOT-INF/classes', 'BOOT-INF/lib/*'].map((p) => backendBuildDir + '/' + p).join(path.delimiter)}" com.example.aichinese.service.ai.LoopbackVoice`,
    ].join(' && ')
  : `${javaBin} -jar ${backendBuildDir}/mandarinspark.jar --spring.profiles.active=${localLibrary ? 'local' : 'demo'}`

export default defineConfig({
  testDir: './e2e',
  forbidOnly: process.env.E2E_AUDIT === '1',
  ...(localTests.length
    ? { testMatch: localTests }
    : {
        testIgnore: [
          libraryTests,
          mailTests,
          lifecycleTests,
          jobTests,
          aiTests,
          voiceTests,
          roleTests,
          businessTests,
          concurrencyTests,
          ...curriculumTests,
        ],
      }),
  expect: { timeout: 15_000 },
  timeout: 90_000,
  // The tests share one seeded backend and some of them change its data, so they run one at a time, in file order.
  workers: 1,
  // The health check answers before the demo data is seeded; this waits for the seed after the servers are up.
  globalSetup: './e2e/global-setup.ts',
  use: {
    ...(process.env.E2E_DESKTOP_EDGE === '1'
      ? { ...devices['Desktop Edge'], channel: 'msedge' }
      : devices['Desktop Chrome']),
    baseURL: frontendUrl,
    // No retries are configured, so keep the trace of every failing test.
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      stdout: localVoice ? 'pipe' : 'ignore',
      command: `${isWindows ? '.\\mvnw.cmd' : './mvnw'} -q -Dmaven.test.skip=true -Dmandarinspark.build.directory=${backendBuildDir} clean package && ${bootCommand}`,
      cwd: '../backend',
      url: `${backendUrl}/api/v1/health`,
      timeout: 300_000,
      env: {
        // Use only the jar's profiles. In particular, the library suite must not read private local settings.
        SPRING_CONFIG_LOCATION: 'classpath:/',
        SERVER_PORT: String(E2E_BACKEND_PORT),
        DEFAULT_ADMIN_EMAIL: E2E_ACCOUNTS.admin.email,
        DEFAULT_ADMIN_PASSWORD: E2E_ACCOUNTS.admin.password,
        DEMO_STUDENT_PASSWORD: E2E_ACCOUNTS.student.password,
        ...(localLibrary ? { DB_NAME: E2E_DATABASE, COURSE_LIBRARY_ENABLED: 'true' } : { DEMO_DB_NAME: E2E_DATABASE }),
        // Sign-ins and session refreshes are each limited to three times this number. All browser contexts share one
        // loopback address, and the suite refreshes more than the default 300 times in 15 minutes.
        REGISTER_REQUESTS_PER_WINDOW: '200',
        UPLOAD_DIR: `${backendBuildDir}/uploads`,
        RECORDED_VIDEO_UPLOAD_DIR: `${backendBuildDir}/uploads/recorded-videos`,
        APP_CORS_ALLOWED_ORIGINS: frontendUrl,
        // Never leak real external AI/SMTP calls if the host shell has credentials or flags exported.
        AI_ENABLE_REAL_PROVIDER: String(localAi || localVoice),
        APP_AI_ENABLE_REAL_PROVIDER: String(localAi || localVoice),
        APP_AI_PROVIDER: 'openai',
        APP_AI_API_BASE_URL: `http://127.0.0.1:${E2E_PROVIDER_PORT}/v1`,
        APP_AI_API_KEY: localAi ? 'local-test-only' : '',
        APP_AI_API_KEY_FILE: '',
        APP_AI_MODEL_NAME: 'local-test-model',
        APP_AI_PRONUNCIATION_SECRET_ID: '',
        APP_AI_PRONUNCIATION_SECRET_KEY: '',
        APP_AI_PRONUNCIATION_SOE_APP_ID: '',
        APP_AI_LIVE_VIDEO_DEPLOYMENT_ID: '',
        // The tests expect the AI Helper without the live video call, whatever a developer's shell names.
        TAVUS_DEPLOYMENT_ID: '',
        SMTP_ENABLED: String(localMail),
        APP_EMAIL_ENABLED: String(localMail),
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
        APP_EMAIL_PASSWORD_RESET_BASE_URL: frontendUrl + '/reset-password',
        // Run the real scheduler only in its own profile. Choose a platform zone where both jobs are due.
        APP_SCHEDULING_ENABLED: String(localJobs),
        ...(localJobs ? { APP_DEFAULT_TIME_ZONE: eveningZone() } : {}),
      },
    },
    {
      // Each fresh browser context loads production chunks instead of hundreds of individual dev modules.
      command: `npm run preview:e2e -- --host 127.0.0.1 --port ${E2E_FRONTEND_PORT} --strictPort`,
      url: `${frontendUrl}/`,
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
