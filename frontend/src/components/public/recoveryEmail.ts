// One in-memory handoff between the sign-in and recovery forms in the same tab.
let pending = ''

export function setRecoveryEmail(email: string): void {
  pending = email
}

export function takeRecoveryEmail(): string {
  const email = pending
  pending = ''
  return email
}
