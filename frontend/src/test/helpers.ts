import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { onTestFinished } from 'vitest'
import { defineComponent, type Component, type Plugin } from 'vue'

import type { ToastEvent } from '@/composables/useToast'
import { aiSafetyMessages } from '@/plugins/aiSafetyMessages'
import type { AiHelperStatus, AiReportPayload, StudentAiResponseReportResponse } from '@/types/ai'
import type {
  CurrentUserResponse,
  NotificationResponse,
  PageResponse,
  PublicPlatformSettingsResponse,
} from '@/types/api'
import type { ClassCard } from '@/types/classes'
import type { PracticeSet } from '@/types/learn'

import { itemAt } from './itemAt'

/** Exactly 150 characters in the field. Lowercasing İ adds a combining dot to the submitted address. */
export const EXPANDING_EMAIL = 'İ@' + 'a'.repeat(60) + '.' + 'b'.repeat(60) + '.' + 'c'.repeat(22) + '.com'

/** Looks up a teleported or attached element in `document.body` by `data-testid`. */
export function byTestId(id: string): HTMLElement {
  const element = document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  if (!element) throw new Error(`no [data-testid="${id}"]`)
  return element
}

/** A button outside the component under test, for a learner who moves the focus away. It is gone after the test. */
export function buttonElsewhere(): HTMLButtonElement {
  const button = document.body.appendChild(document.createElement('button'))
  onTestFinished(() => button.remove())
  return button
}

/** Dispatches a bubbling Escape keydown event on `document`. */
export function pressEscape(): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

/**
 * RouterLink for tests that mock vue-router: an `<a>` carrying the target in `href` (a path as is, a route object as
 * JSON). A `vi.mock` factory is hoisted above imports, so it loads the stub itself:
 * `RouterLink: (await import('@/test/helpers')).routerLinkStub`.
 */
export const routerLinkStub = {
  name: 'RouterLink',
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : JSON.stringify(to)" @click.prevent><slot /></a>',
}

export const staticPageRouter = { RouterLink: routerLinkStub, useRoute: () => ({ hash: '' }) }

export const toastMessageStub = { props: ['message'], template: '<p data-testid="toast">{{ message }}</p>' }

/** One page of a paged API response, like the backend's PageResponse. */
export function pageOf<T>(items: T[], page = 0, totalItems = items.length, size = 10): PageResponse<T> {
  return { items, page, totalItems, totalPages: Math.ceil(totalItems / size) }
}

/** A signed-in account: a new learner unless `overrides` gives it other roles. */
export function accountOf(fullName: string, overrides: Partial<CurrentUserResponse> = {}): CurrentUserResponse {
  const roles = overrides.roles ?? ['STUDENT']
  return {
    id: 1,
    fullName,
    email: 'learner@example.com',
    preferredLanguage: null,
    roles,
    studentProfile: roles.includes('STUDENT') ? { totalPoints: 0 } : null,
    ...overrides,
  }
}

/** Start with all AI services off. Each test enables the features it needs independently. */
export function publicSettings(
  overrides: Partial<PublicPlatformSettingsResponse> = {},
): PublicPlatformSettingsResponse {
  return {
    aiDisclaimerText: aiSafetyMessages.en.disclaimer,
    emailDeliveryAvailable: false,
    supportScreenshotMaxBytes: 10 * 1024 * 1024,
    textConversationAvailable: false,
    learningPlanAvailable: false,
    aiProviders: [],
    handwritingProvider: null,
    pronunciationAvailable: false,
    liveVideoDeploymentId: null,
    ...overrides,
  }
}

/** The student's status response with all tools available unless a test switches some off. */
export function aiStatus({
  features,
  ...overrides
}: Omit<Partial<AiHelperStatus>, 'features'> & {
  features?: Partial<AiHelperStatus['features']>
} = {}): AiHelperStatus {
  return {
    features: {
      CHAT_TUTOR: true,
      XIAOMEI_CONVERSATION: true,
      QUIZ_GENERATOR: true,
      STORY_GENERATOR: true,
      HANDWRITING_CHECK: true,
      PRONUNCIATION_CHECK: true,
      ...features,
    },
    audioUploadMaxBytes: 10 * 1024 * 1024,
    imageUploadMaxBytes: 10 * 1024 * 1024,
    usedToday: 12,
    dailyLimit: 100,
    dailyQuotaResetsAt: '2026-05-25T16:00:00Z',
    aiNotice: aiSafetyMessages.en.disclaimer,
    ...overrides,
  }
}

/** A student's own report of an AI answer; no admin has read it yet. */
export function studentReport(
  overrides: Partial<StudentAiResponseReportResponse> = {},
): StudentAiResponseReportResponse {
  return {
    id: 1,
    featureKey: 'CHAT_TUTOR',
    reasonCategory: 'UNCLEAR_EXPLANATION',
    promptSnapshot: null,
    aiResponseSnapshot: null,
    status: 'PENDING_REVIEW',
    createdAt: '2026-05-25T09:00:00Z',
    reviewedAt: null,
    reviewerNote: null,
    ...overrides,
  }
}

export async function acceptReport({
  featureKey,
  reasonCategory,
}: AiReportPayload): Promise<StudentAiResponseReportResponse> {
  return studentReport({ featureKey, reasonCategory })
}

export function classCard(
  id: number,
  title: string,
  topicName: string,
  bestAfterUnit: number | null = null,
): ClassCard {
  return { id, title, description: null, topicName, bestAfterUnit, lessonCount: 5, videoSeconds: null }
}

/** An unread notification of a learner. */
export function notification(id: number, overrides: Partial<NotificationResponse> = {}): NotificationResponse {
  return {
    id,
    title: `Daily goal reached ${id}`,
    message: 'You earned 30 XP today.',
    type: 'DAILY_GOAL_REMINDER',
    status: 'UNREAD',
    targetPath: '/student/progress',
    createdAt: '2026-05-18T15:30:00',
    ...overrides,
  }
}

/** A request the server refused with `message`. An error inside an open chat stream has no status of its own. */
export function apiStatusError(status: number | undefined, message: string) {
  return { response: { status, data: { message } } }
}

/** A cancelable beforeunload returns false if a guard prevented navigation. */
export function canUnload(): boolean {
  return window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
}

/** A promise the test settles itself, for a request that is still pending while something else happens. */
export function deferred<T = unknown>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

/** The button whose whole text is `name`; a test without one fails here, naming the button it looked for. */
export function buttonNamed(wrapper: Pick<VueWrapper, 'findAll'>, name: string): DOMWrapper<HTMLButtonElement> {
  const button = wrapper.findAll('button').find((candidate) => candidate.text() === name)
  if (!button) throw new Error(`No button named "${name}"`)
  return button
}

/** A file with the reported byte size of an upload, without allocating its full contents. */
export function fileWithSize(name: string, type: string, bytes: number): File {
  const file = new File(['test upload'], name, { type })
  Object.defineProperty(file, 'size', { value: bytes })
  return file
}

/** Selects a file in a file input the way a browser does: set `files`, then fire `change`. */
export async function chooseFile(input: Omit<DOMWrapper<Element>, 'exists'>, file: File): Promise<void> {
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  await input.trigger('change')
}

export function lastActionToast(wrapper: VueWrapper, event = 'toast') {
  const toast = wrapper.emitted<ToastEvent>(event)?.at(-1)
  if (!toast?.[1]) throw new Error('Expected a toast with an action.')
  return [toast[0], toast[1]] as const
}

export function pickAiQuizOption(wrapper: VueWrapper, question: number, option: number): Promise<void> {
  const row = itemAt(wrapper.findAll('.ai-question'), question)
  return itemAt(row.findAll('input[type="radio"]'), option).setValue(true)
}

/** Picks and checks a multiple-choice answer in a Learn, review or level check player. */
export async function checkChoice(wrapper: VueWrapper, index: number): Promise<void> {
  await wrapper.get(`[data-testid="option-${index}"]`).trigger('click')
  await wrapper.get('[data-testid="check"]').trigger('click')
  await flushPromises()
}

/** Turns the flashcard on screen and rates it. */
export async function rateFlashcard(wrapper: VueWrapper, rating: 'learning' | 'known'): Promise<void> {
  await wrapper.get('[data-testid="flip"]').trigger('click')
  await wrapper.get(`[data-testid="rate-${rating}"]`).trigger('click')
  await flushPromises()
}

/** In the document (so focus can be followed), with dialogs and toasts rendered in place. */
export async function mountPlayer(component: Component, set: PracticeSet): Promise<VueWrapper> {
  const wrapper = mount(component, { props: { set }, attachTo: document.body, global: { stubs: { teleport: true } } })
  await flushPromises()
  return wrapper
}

/** Runs a composable in the setup of a mounted render-less component, so its lifecycle hooks and injections work. */
export function withSetup<T>(composable: () => T, plugins: Plugin[] = []): { result: T; wrapper: VueWrapper } {
  let result!: T
  const wrapper = mount(
    defineComponent({
      setup() {
        result = composable()
        return () => null
      },
    }),
    { global: { plugins } },
  )
  return { result, wrapper }
}
