import { expect, request, type FullConfig } from '@playwright/test'

import type { PageResponse } from '../src/types/api'
import type { SupportQueueResponse } from '../src/types/ops'
import { E2E_ACCOUNTS } from './accounts'
import { E2E_INSTALLED, fixtureSql, seedPermissions } from './localDatabase'
import { API_BASE_URL, apiAuthHeaders, resultOf } from './support'

/**
 * Waits until the demo data is in. The backend answers its health check (the webServer `url`) as soon as Tomcat is
 * up, but the demo profile seeds in start-up runners that finish seconds later (config/seed), so the first spec could
 * otherwise meet an empty class catalogue. Signs in once only: sign-in attempts are rate-limited.
 */
export default async function waitForDemoData(config: FullConfig): Promise<void> {
  // Workers may start in a different hour. Keep the zone the server was launched with.
  process.env.MS_QA_PLATFORM_ZONE = config.metadata.platformTimeZone
  const api = await request.newContext()
  try {
    // DemoClassesSeeder has published the catalogue; the admin account (DataSeeder, run first) exists by then.
    await expect
      .poll(
        async () => {
          const classes = await resultOf<PageResponse<unknown>>(api.get(`${API_BASE_URL}/public/classes?page=0&size=1`))
          return classes.totalItems
        },
        { timeout: 120_000 },
      )
      .toBeGreaterThan(0)
    seedPermissions()

    // The local library installs all seven courses in one transaction and has no demo tickets.
    if (E2E_INSTALLED) return

    // DemoOpsSeeder runs last and saves everything in one transaction: once its support requests are there, so is
    // the rest of the demo data.
    if (process.env.MS_QA_MFA) {
      // An enforced, unbound administrator cannot obtain an API token. Wait for the same committed demo rows.
      await expect
        .poll(() => Number(fixtureSql('SELECT COUNT(*) FROM support_requests')), { timeout: 120000 })
        .toBeGreaterThan(0)
      return
    }
    const headers = await apiAuthHeaders(api, E2E_ACCOUNTS.admin)
    await expect
      .poll(
        async () => {
          const queue = await resultOf<SupportQueueResponse>(
            api.get(`${API_BASE_URL}/admin/support?page=0&size=1`, { headers }),
          )
          return queue.requests.totalItems
        },
        { timeout: 120_000 },
      )
      .toBeGreaterThan(0)
    seedPermissions()
  } finally {
    await api.dispose()
  }
}
