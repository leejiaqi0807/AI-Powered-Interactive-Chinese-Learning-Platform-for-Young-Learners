import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { byTestId, pressEscape, visibleElementRects } from '@/test/helpers'
import { itemAt } from '@/test/itemAt'

import ConfirmDialog from './ConfirmDialog.vue'

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(visibleElementRects())
})

describe('ConfirmDialog', () => {
  it('starts on Cancel and names the action on the confirm button', async () => {
    const wrapper = mount(ConfirmDialog, {
      attachTo: document.body,
      props: {
        title: 'Archive the unit?',
        message: 'Students stop seeing it.',
        confirmLabel: 'Archive',
        tone: 'danger',
      },
    })
    await flushPromises()

    const buttons = Array.from(byTestId('confirm-dialog').querySelectorAll<HTMLButtonElement>('.overlay-footer button'))
    const cancel = itemAt(buttons, 0)
    const confirm = itemAt(buttons, 1)
    expect(cancel.textContent?.trim()).toBe('Cancel')
    expect(confirm.textContent?.trim()).toBe('Archive')
    expect(confirm.classList).toContain('btn-danger')
    expect(document.activeElement).toBe(cancel)
    expect(byTestId('confirm-dialog').getAttribute('role')).toBe('alertdialog')
    confirm.click()
    pressEscape()
    expect(wrapper.emitted('confirm')).toHaveLength(1)
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })

  it('also backs out through the × in the header, like every dialog', async () => {
    const wrapper = mount(ConfirmDialog, {
      attachTo: document.body,
      props: { title: 'Leave Mandarin for Campus Life?', confirmLabel: 'Leave class', cancelLabel: 'Stay in class' },
    })
    await flushPromises()

    byTestId('confirm-dialog').querySelector<HTMLButtonElement>('.overlay-header button[aria-label="Close"]')?.click()
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })

  it('puts Keep going left with the focus and the primary Leave right in a leave step', async () => {
    const wrapper = mount(ConfirmDialog, {
      attachTo: document.body,
      props: { title: 'Leave the quiz?', confirmLabel: 'Leave', cancelLabel: 'Keep going' },
    })
    await flushPromises()

    const [left, right] = Array.from(
      byTestId('confirm-dialog').querySelectorAll<HTMLButtonElement>('.overlay-footer button'),
    )
    const leave = byTestId('confirm-dialog-confirm')
    const keepGoing = byTestId('confirm-dialog-cancel')
    expect(left).toBe(keepGoing)
    expect(right).toBe(leave)
    expect(keepGoing.textContent?.trim()).toBe('Keep going')
    expect(keepGoing.classList).toContain('btn-secondary')
    expect(leave.textContent?.trim()).toBe('Leave')
    expect(leave.classList).toContain('btn-primary')
    // Enter on the focused button stays; only the button the title names leaves.
    expect(document.activeElement).toBe(keepGoing)

    keepGoing.click()
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
    leave.click()
    expect(wrapper.emitted('confirm')).toHaveLength(1)
  })

  it('cannot be dismissed while its action runs', async () => {
    const wrapper = mount(ConfirmDialog, {
      attachTo: document.body,
      props: { title: 'Delete the check?', confirmLabel: 'Delete', busy: true, error: 'Could not delete.' },
    })
    await flushPromises()

    pressEscape()
    byTestId('confirm-dialog-cancel').click()
    expect(wrapper.emitted('cancel')).toBeUndefined()
    expect(byTestId('confirm-dialog-confirm').hasAttribute('disabled')).toBe(true)
    expect(byTestId('confirm-dialog').textContent).toContain('Could not delete.')
  })
})
