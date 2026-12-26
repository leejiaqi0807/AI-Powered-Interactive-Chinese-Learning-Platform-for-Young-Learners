import { getAuthSessionVersion } from '@/api/http'
import { planApi } from '@/api/plan'
import { notifyDataChanged } from '@/composables/dataChanges'
import { invalidateHintSettings } from '@/composables/useHintSettings'
import { isWriteOutcomeUnknown } from '@/utils/apiError'

/** How the setup ends: "Start my path" confirms the draft, "Set up later" skips the setup and discards it. */
export type SetupAction = 'confirm' | 'skip'

/** Checks the intended result after a missing receipt; an older skip alone cannot confirm this draft was discarded. */
async function actionApplied(action: SetupAction, draftId: number | undefined): Promise<boolean> {
  if (action === 'confirm') return draftId !== undefined && (await planApi.plan())?.id === draftId
  const [home, remaining] = await Promise.all([planApi.home(), draftId === undefined ? null : planApi.plan(true)])
  return home.setupState === 'SKIPPED' && remaining === null
}

/** Saves how the setup ends. A lost answer is a failure only when the server does not show that it was saved. */
export async function saveSetup(
  action: SetupAction,
  draftId: number | undefined,
  { session, isStale }: { session: number; isStale: () => boolean },
): Promise<void> {
  const refreshStudy = () => {
    if (action === 'confirm' && session === getAuthSessionVersion()) invalidateHintSettings()
    notifyDataChanged('study', session, { current: !isStale() })
  }
  try {
    await planApi[action](draftId)
  } catch (reason) {
    if (!isWriteOutcomeUnknown(reason)) throw reason
    const applied = !isStale() && (await actionApplied(action, draftId).catch(() => false))
    if (!applied) {
      refreshStudy()
      throw reason
    }
  }
  refreshStudy()
}
