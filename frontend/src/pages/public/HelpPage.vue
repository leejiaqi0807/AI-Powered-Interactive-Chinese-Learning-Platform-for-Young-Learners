<template>
  <div class="page-stack public-doc">
    <PageHeaderBlock :title="t('nav.help')" />
    <AppToast :message="toast" />

    <div class="public-rail-layout">
      <aside ref="rail" class="panel public-rail">
        <form role="search" @submit.prevent>
          <label class="sr-only" for="help-search">{{ t('help.searchLabel') }}</label>
          <span class="input-with-icon">
            <IconGlyph class="input-icon" name="search" :size="16" />
            <input
              id="help-search"
              ref="searchInput"
              v-model="search"
              class="input"
              type="search"
              autocomplete="off"
              :maxlength="SEARCH_MAX_LENGTH"
              :placeholder="t('help.searchLabel')"
            />
          </span>
          <!-- Always on the page, so every new count is announced while the visitor types. -->
          <p class="sr-only" role="status" data-testid="help-search-status">{{ searchSummary }}</p>
        </form>

        <!-- While searching, the results take the place of the topics. -->
        <nav v-if="!query" class="help-topics" :aria-label="t('help.topics')">
          <p class="page-eyebrow" aria-hidden="true">{{ t('help.topics') }}</p>
          <ul class="public-rail-list">
            <li v-for="topic in railTopics" :key="topic.id">
              <a
                class="public-rail-link"
                :class="{ 'is-active': topic.id === activeId }"
                :href="`#${topic.id}`"
                :aria-current="topic.id === activeId ? 'location' : undefined"
                @click.exact="pinSection(topic.id)"
              >
                <IconGlyph :name="topic.icon" :size="16" />
                <span>{{ topic.title }}</span>
              </a>
            </li>
          </ul>
        </nav>
      </aside>

      <div class="help-main">
        <div v-if="query" class="help-search-summary" data-testid="help-search-results">
          <p>{{ searchSummary }}</p>
          <button class="btn btn-secondary btn-sm" type="button" @click="clearSearch">
            {{ t('common.clearSearch') }}
          </button>
        </div>

        <section
          v-for="topic in visibleTopics"
          :id="topic.id"
          :key="topic.id"
          class="panel help-card"
          :aria-labelledby="`${topic.id}-title`"
        >
          <h2 :id="`${topic.id}-title`" class="card-title">{{ topic.title }}</h2>
          <ul class="row-list is-flush help-questions">
            <li v-for="item in topic.items" :key="item.id">
              <div class="row-list-copy">
                <h3 class="row-list-title">{{ item.question }}</h3>
                <p class="help-answer">
                  {{ item.answer }}
                  <RouterLink v-if="item.guidanceLink !== undefined" to="/responsible-ai">
                    {{ item.guidanceLink }}
                  </RouterLink>
                </p>
              </div>
            </li>
          </ul>
        </section>

        <section
          id="contact"
          ref="contactSection"
          class="panel help-card"
          tabindex="-1"
          aria-labelledby="help-contact-title"
        >
          <h2 id="help-contact-title" class="card-title">{{ t('shell.footerContact') }}</h2>

          <RouterLink v-if="auth.roles.includes('STUDENT')" class="btn btn-link help-personal" to="/student/support">
            {{ t('help.personal') }}
            <IconGlyph name="chevronRight" :size="16" />
          </RouterLink>
          <p v-if="mailPaused" class="callout is-warning" role="status">
            <IconGlyph name="mail" :size="18" />
            <span>{{ t('help.paused') }}</span>
          </p>
          <!-- The toast announces the send; the card keeps the confirmation where the form was. -->
          <template v-if="receipt">
            <div class="help-sent" data-testid="help-sent">
              <span class="seal help-sent-seal" aria-hidden="true"><IconGlyph name="check" :size="20" /></span>
              <div class="row-list-copy">
                <h3 class="card-title">{{ t('help.sentTitle') }}</h3>
                <span class="type-caption">{{ t('help.requestNumber', { number: receipt.number }) }}</span>
                <p v-if="mailAvailable">{{ t('help.sentCopy', { email: receipt.email }) }}</p>
                <p v-else>{{ receipt.email }}</p>
              </div>
            </div>
            <div class="form-actions">
              <button
                ref="sendAnotherButton"
                class="btn btn-secondary"
                type="button"
                data-testid="help-send-another"
                @click="sendAnother"
              >
                {{ t('help.sendAnother') }}
              </button>
            </div>
          </template>

          <form v-else class="help-form" novalidate @submit.prevent="submit">
            <p class="row-list-meta">
              {{ privacyText.support }} <RouterLink to="/privacy">{{ routeTitle({ name: 'privacy' }) }}</RouterLink>
            </p>
            <div class="form-grid two">
              <div class="field">
                <label class="field-label" for="help-email">
                  {{ t('help.email') }}<span class="required-mark" aria-hidden="true">*</span>
                </label>
                <input
                  id="help-email"
                  ref="emailInput"
                  v-model="form.email"
                  class="input"
                  type="email"
                  autocomplete="email"
                  required
                  :readonly="sending"
                  :maxlength="EMAIL_MAX_LENGTH"
                  :placeholder="t('help.emailPlaceholder')"
                  :aria-invalid="Boolean(emailError)"
                  :aria-describedby="emailError ? 'help-email-error' : undefined"
                  @blur="validateEmail"
                />
                <p v-if="emailError" id="help-email-error" class="field-error" role="alert">
                  {{ t(emailError) }}
                </p>
              </div>
              <div class="field">
                <label class="field-label" for="help-topic">
                  {{ t('help.topic') }}<span class="required-mark" aria-hidden="true">*</span>
                </label>
                <select id="help-topic" v-model="form.topic" class="select" required :disabled="sending">
                  <option v-for="topic in SUPPORT_TOPICS" :key="topic" :value="topic">
                    {{ t(SUPPORT_TOPIC_KEYS[topic]) }}
                  </option>
                </select>
              </div>
            </div>
            <div class="field">
              <label class="field-label" for="help-message">
                {{ t('help.message') }}<span class="required-mark" aria-hidden="true">*</span>
              </label>
              <textarea
                id="help-message"
                ref="messageInput"
                v-model="form.message"
                class="textarea"
                rows="4"
                required
                :readonly="sending"
                :maxlength="MESSAGE_MAX_LENGTH"
                :placeholder="t('help.messagePlaceholder')"
                :aria-invalid="Boolean(messageError)"
                :aria-describedby="messageError ? 'help-message-error help-message-hint' : 'help-message-hint'"
                @blur="validateMessage"
              />
              <p v-if="messageError" id="help-message-error" class="field-error" role="alert">
                {{ t(messageError) }}
              </p>
            </div>
            <!-- Beside the button that sends again, so the visitor sees it where they are; nothing typed is lost. -->
            <p v-if="sendError" id="help-send-error" :key="sendFailureAttempt" class="callout is-danger" role="alert">
              <IconGlyph name="alert" :size="18" />
              <span>{{ sendError }}</span>
            </p>
            <div class="help-form-footer">
              <p id="help-message-hint" class="field-hint">{{ t('help.noPasswords') }}</p>
              <button
                ref="sendButton"
                class="btn btn-primary"
                type="submit"
                :disabled="sending || hasErrors"
                :aria-busy="sending"
                :aria-describedby="sendButtonDescribedBy"
                data-testid="help-send"
                @mousedown.prevent
              >
                {{ sendLabel }}
              </button>
            </div>
          </form>
          <RouterLink v-if="!auth.roles.length" class="btn btn-link help-personal" to="/student/support">
            {{ t('help.personal') }}
            <IconGlyph name="chevronRight" :size="16" />
          </RouterLink>
        </section>
      </div>
    </div>
    <ConfirmDialog v-bind="leaveDialog" :message="t('opsLabels.leaveDrafts')" />
  </div>
</template>

<script setup lang="ts">
import { routeTitle } from '@/router/pageTitle'
import { privacyText } from '@/api/privacy'
import { computed, nextTick, reactive, ref, shallowRef, useTemplateRef, watch, watchPostEffect } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { publicApi } from '@/api/services'
import AppToast from '@/components/common/AppToast.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import IconGlyph from '@/components/common/IconGlyph.vue'
import { usePublicSectionNav } from '@/components/public/usePublicSectionNav'
import PageHeaderBlock from '@/components/layout/PageHeaderBlock.vue'
import { useFieldCheck } from '@/composables/useFieldCheck'
import { useEditorLeaveGuard } from '@/composables/useEditorLeaveGuard'
import { useLocalMessages } from '@/composables/useLocalMessages'
import { usePublicPlatformSettings } from '@/composables/usePublicPlatformSettings'
import { useToast } from '@/composables/useToast'
import { aiDisclosureMessages, aiFeatureDisclosures } from '@/plugins/aiDisclosureMessages'
import { helpMessages } from '@/plugins/helpMessages'
import { opsLabelMessages } from '@/plugins/opsLabelMessages'
import { appLocale } from '@/plugins/i18n'
import { useAuthStore } from '@/stores/auth'
import type { SupportRequestCreated, SupportTopic, VisitorSupportMessage } from '@/types/ops'
import { isNetworkError, isWriteOutcomeUnknown, resolveApiError } from '@/utils/apiError'
import { EMAIL_MAX_LENGTH, isValidEmail, normalizeEmail } from '@/utils/email'
import { focusStayedOrDropped, restoreFocusIfDropped } from '@/utils/focus'
import { formText } from '@/utils/formText'
import { SUPPORT_TOPICS, SUPPORT_TOPIC_KEYS } from '@/utils/opsLabels'
import { parseRecordId } from '@/utils/recordId'
import { retryableSubmission } from '@/utils/retryableSubmission'
import { firstQueryText, queryOption } from '@/utils/routeQuery'
import { truncateText } from '@/utils/truncateText'

// The server's limits (VisitorSupportRequest): the fields stop typed and pasted text there.
const MESSAGE_MAX_LENGTH = 4000

const SEARCH_MAX_LENGTH = 80
/** A long search is shown shortened in the result line, so it never breaks its layout. */
const SHOWN_QUERY_LENGTH = 40

const TOPICS = [
  { id: 'getting-started', icon: 'learn', title: 'help.gettingStarted', items: ['whatIs', 'free', 'createAccount'] },
  { id: 'learning', icon: 'students', title: 'help.learning', items: ['difference', 'xp'] },
  { id: 'your-account', icon: 'account', title: 'help.yourAccount', items: ['forgot', 'changeEmail', 'delete'] },
  { id: 'ai-and-safety', icon: 'ai', title: 'help.aiAndSafety', items: ['sparkBot', 'aiWrong', 'aiData'] },
] as const

const auth = useAuthStore()
const route = useRoute()

const { t } = useLocalMessages({ help: helpMessages, opsLabels: opsLabelMessages, aiDisclosure: aiDisclosureMessages })
const { toast, showToast, hideToast } = useToast()

// Search: filters the questions on the page by the words shown in the current language.

const search = ref('')
const query = computed(() => search.value.trim())
const { settings, liveVideoDeploymentId, mailPaused } = usePublicPlatformSettings()
const mailAvailable = computed(() => settings.value?.emailDeliveryAvailable === true)

function itemAnswer(item: (typeof TOPICS)[number]['items'][number]): string {
  if (item !== 'aiData') return t(`help.${item}Answer`)
  const current = settings.value
  const text = current?.handwritingProvider === null ? 'help.aiDataText' : 'help.aiDataAnswer'
  const parts = [
    t(current?.aiProviders.length === 0 ? 'aiDisclosure.off' : text),
    ...aiFeatureDisclosures(current, t, Boolean(liveVideoDeploymentId.value)),
    t('help.aiDataCaution'),
  ]
  return parts.join(appLocale.value === 'zh-CN' ? '' : ' ')
}

const localizedTopics = computed(() =>
  TOPICS.map((topic) => ({
    id: topic.id,
    icon: topic.icon,
    title: t(topic.title),
    items: topic.items.map((item) => ({
      id: item,
      question: t(`help.${item}Question`),
      answer: itemAnswer(item),
      guidanceLink: item === 'aiData' ? t('help.aiDataLink') : undefined,
    })),
  })),
)

// The rail follows the rendered topics so translations and provider updates also refresh the reading position.
const railTopics = computed(() => [
  ...localizedTopics.value,
  { id: 'contact', icon: 'mail', title: t('shell.footerContact') },
])
const { activeId, pinSection } = usePublicSectionNav(
  () => (query.value ? [] : railTopics.value),
  useTemplateRef<HTMLElement>('rail'),
  () => route.hash,
)

/**
 * Whether a text has the search, whatever the case: from the start of a word ("xp" finds "XP", not "explain"), or
 * anywhere for Chinese, which has no spaces between words.
 */
function searchMatcher(needle: string): (text: string) => boolean {
  if (!/^(?!\p{Script=Han})[\p{L}\p{N}]/u.test(needle)) return (text) => text.toLowerCase().includes(needle)
  const wordStart = new RegExp(`(?<![\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu')
  return (text) => wordStart.test(text)
}

/** Every topic without a search; with one, the topics that still have a matching question, with those questions only. */
const visibleTopics = computed(() => {
  if (!query.value) return localizedTopics.value
  const matches = searchMatcher(query.value.toLowerCase())
  return localizedTopics.value
    .map((topic) => ({
      ...topic,
      items: matches(topic.title)
        ? topic.items
        : topic.items.filter(({ question, answer, guidanceLink }) =>
            matches(`${question} ${answer} ${guidanceLink ?? ''}`),
          ),
    }))
    .filter((topic) => topic.items.length > 0)
})
const searchSummary = computed(() => {
  const text = query.value
  if (!text) return ''
  const count = visibleTopics.value.reduce((total, topic) => total + topic.items.length, 0)
  const shown = text.length > SHOWN_QUERY_LENGTH ? `${truncateText(text, SHOWN_QUERY_LENGTH)}…` : text
  return count ? t('help.searchResults', { query: shown }, count) : t('help.searchEmpty', { query: shown })
})

const searchInput = useTemplateRef<HTMLInputElement>('searchInput')
const emailInput = useTemplateRef<HTMLInputElement>('emailInput')
const messageInput = useTemplateRef<HTMLTextAreaElement>('messageInput')

function clearSearch(): void {
  search.value = ''
  searchInput.value?.focus()
}

// The message form, for everyone (support answers by e-mail). It starts empty, on the topic a link asks for.

const contactSection = useTemplateRef<HTMLElement>('contactSection')
watchPostEffect(() => {
  if (route.hash === '#contact') contactSection.value?.focus({ preventScroll: true })
})

const form = reactive({ email: '', topic: 'ACCOUNT' as SupportTopic, message: '' })

/**
 * The topic a link opens the form on (`/help?topic=SAFETY#contact`: the Safety centre's "Report a concern"), when it is
 * one the form offers; anything else is ignored.
 */
watch(
  () => route.query.topic,
  (value) => {
    const topic = queryOption(value, SUPPORT_TOPICS)
    if (topic) form.topic = topic
  },
  { immediate: true },
)

/**
 * Support's e-mails link here (`/help?request=1046#contact`): the message then starts with that number, so support finds
 * what it is about. That line alone is neither a message nor a draft.
 */
const aboutRequest = computed(() => {
  const number = parseRecordId(firstQueryText(route.query.request))
  return number !== null && number <= 2_147_483_647 ? t('help.aboutRequest', { number }) : ''
})
const cleanMessage = computed(() => formText(form.message))
watch(
  aboutRequest,
  (line, previous = '') => {
    if (cleanMessage.value === previous) form.message = line && `${line} `
  },
  { immediate: true },
)
const hasMessage = computed(() => !!cleanMessage.value && cleanMessage.value !== aboutRequest.value)

// The errors are message keys, so an error shown under a field follows a language switch.
const normalizedEmail = computed(() => normalizeEmail(form.email))
const { error: emailError, validate: validateEmail } = useFieldCheck(normalizedEmail, (email) => {
  if (!email) return 'help.emailRequired'
  return isValidEmail(email) ? null : 'help.emailInvalid'
})
const { error: messageError, validate: validateMessage } = useFieldCheck(cleanMessage, () =>
  hasMessage.value ? null : 'help.messageRequired',
)
const hasErrors = computed(() => Boolean(emailError.value || messageError.value))
// The visitor endpoint has no account owner. A login in another tab must not create a second ticket.
const submission = retryableSubmission('public')
const sending = ref(false)
/** Why the last send failed; the banner's text is built from it, so it follows a language switch. */
const sendFailure = shallowRef<{ reason: unknown; payload: VisitorSupportMessage; outcomeUnknown: boolean } | null>(
  null,
)
const sendFailureAttempt = ref(0)
const receipt = ref<SupportRequestCreated | null>(null)
const { leaveDialog, trackSave } = useEditorLeaveGuard(
  (route) => route.name === 'help',
  computed(() => receipt.value === null && hasMessage.value),
)
const sendButton = useTemplateRef<HTMLButtonElement>('sendButton')
const sendAnotherButton = useTemplateRef<HTMLButtonElement>('sendAnotherButton')

const sendError = computed(() => {
  if (!sendFailure.value) return null
  const { reason } = sendFailure.value
  const cause = isNetworkError(reason) ? t('help.checkConnection') : resolveApiError(reason, t('help.sendFailedRetry'))
  return t(sendFailure.value.outcomeUnknown ? 'help.sendUnconfirmed' : 'help.sendRefused', { reason: cause })
})
const sendButtonDescribedBy = computed(() => {
  const ids = []
  if (emailError.value) ids.push('help-email-error')
  if (messageError.value) ids.push('help-message-error')
  if (sendError.value) ids.push('help-send-error')
  return ids.join(' ') || undefined
})
const sendLabel = computed(() => {
  if (sending.value) return t('common.sending')
  return sendFailure.value ? t('common.retry') : t('help.send')
})

/**
 * Sends the form; after a failure the same button says "Try again", with everything the visitor typed in place. A
 * refused field keeps what was typed in every field, and only the field at fault is marked.
 */
async function submit(): Promise<void> {
  if (sending.value) return
  const emailOk = validateEmail()
  const messageOk = validateMessage()
  if (!emailOk || !messageOk) {
    void nextTick(() => (emailOk ? messageInput.value : emailInput.value)?.focus())
    return
  }
  await trackSave(
    sendMessage({
      email: normalizedEmail.value,
      topic: form.topic,
      message: cleanMessage.value,
      language: appLocale.value,
    }),
  )
}

async function sendMessage(payload: VisitorSupportMessage): Promise<boolean> {
  const previous = sendFailure.value
  // A language switch translates the page. Retrying the same unconfirmed ticket must replay the original request.
  const retryingUnconfirmed =
    previous?.outcomeUnknown &&
    previous.payload.email === payload.email &&
    previous.payload.topic === payload.topic &&
    previous.payload.message === payload.message
  if (retryingUnconfirmed) payload.language = previous.payload.language
  sending.value = true
  try {
    const answer = await submission.send(payload, (id) => publicApi.sendHelpMessage(payload, id))
    sendFailure.value = null
    receipt.value = answer
    // Said where the visitor is looking, whatever part of the page is in view (a search may have shortened it).
    showToast(t(mailAvailable.value ? 'help.sentToast' : 'help.sentTitle'))
  } catch (reason) {
    sendFailureAttempt.value += 1
    sendFailure.value = {
      reason,
      payload,
      outcomeUnknown: Boolean(retryingUnconfirmed) || isWriteOutcomeUnknown(reason),
    }
  } finally {
    sending.value = false
  }
  if (receipt.value !== null) {
    // The form made way for the confirmation in the same card; move focus to the next step only if focus was inside
    // the contact card or dropped to body (never steal focus if the visitor moved elsewhere while sending).
    await nextTick()
    if (focusStayedOrDropped(null) || contactSection.value?.contains(document.activeElement)) {
      sendAnotherButton.value?.focus()
    }
    return true
  }
  // The button is disabled while it sends, and the browser takes the focus from it: it gets the focus back (now
  // "Try again", in view where the visitor is). A visitor who sent the form from a field (Enter) stays there.
  await restoreFocusIfDropped(() => sendButton.value)
  return false
}

/** Back to the form, in the same place: the address and topic stay, the message starts empty. */
async function sendAnother(): Promise<void> {
  hideToast()
  receipt.value = null
  form.message = ''
  await nextTick()
  messageInput.value?.focus()
}
</script>
