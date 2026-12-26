import type { UserRole } from '@/types/api'

const ROLE_PREFIXES: Readonly<Record<UserRole, string>> = {
  STUDENT: '/student',
  ADMIN: '/admin',
}

const ROLE_HOMES: Readonly<Record<UserRole, string>> = {
  STUDENT: '/student/home',
  ADMIN: '/admin/dashboard',
}

/** A page that names no roles is open to everyone, any other to an account that has one of its roles. */
export function mayOpenPage(pageRoles: readonly UserRole[] | undefined, grantedRoles: readonly UserRole[]): boolean {
  return !pageRoles?.length || pageRoles.some((role) => grantedRoles.includes(role))
}

export function workspacePathForRole(role: UserRole, section: 'notifications' | 'account'): string {
  return `${ROLE_PREFIXES[role]}/${section}`
}

export function accountPathForRole(role: UserRole | null): string | null {
  return role ? workspacePathForRole(role, 'account') : null
}

export function defaultRouteForRole(role: UserRole | null): string {
  return (role && ROLE_HOMES[role]) || '/'
}
