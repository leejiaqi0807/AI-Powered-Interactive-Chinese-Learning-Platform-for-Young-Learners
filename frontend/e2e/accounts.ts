/** Ports and sign-in details of the end-to-end stack (the demo profile seeds these accounts at start-up). */
export const E2E_BACKEND_PORT = Number(process.env.MS_QA_BACKEND || 8185)
export const E2E_FRONTEND_PORT = Number(process.env.MS_QA_FRONTEND || 5185)
export const E2E_FRONTEND_URL = `http://127.0.0.1:${E2E_FRONTEND_PORT}`
export const E2E_SMTP_PORT = Number(process.env.MS_QA_SMTP || 25285)
export const E2E_PROVIDER_PORT = Number(process.env.MS_QA_PROVIDER || 25816)

export const E2E_ACCOUNTS = {
  admin: { email: 'admin@fyp.local', password: 'E2e-Admin-Pass-2026', name: 'Platform Administrator' },
  student: { email: 'student@fyp.local', password: 'E2e-Student-Pass-2026', name: 'Amira Hassan' },
} as const

export interface E2eAccount {
  readonly email: string
  readonly password: string
  readonly name: string
}

/** Password of every learner that a spec registers through the sign-up form (`newStudent` in support.ts). */
export const NEW_STUDENT_PASSWORD = 'E2e-New-Student-2026'
