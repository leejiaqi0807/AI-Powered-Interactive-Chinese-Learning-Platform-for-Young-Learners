import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'

import { byTestId, pressEscape, visibleElementRects } from '@/test/helpers'

import AppOverlay from './AppOverlay.vue'
import ConfirmDialog from './ConfirmDialog.vue'

function pressTab(shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
  document.dispatchEvent(event)
  return event
}

describe('AppOverlay', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(visibleElementRects())
  })

  it('teleports newly opened overlays to the end of body so stacking order follows open order', async () => {
    const firstOpen = ref(false)
    const secondOpen = ref(true)

    const Host = defineComponent(() => () => [
      h(
        AppOverlay,
        {
          open: firstOpen.value,
          title: 'Confirm action',
          testId: 'first-overlay',
          onClose: () => {
            firstOpen.value = false
          },
        },
        () => h('p', 'First mounted, opened later'),
      ),
      h(
        AppOverlay,
        {
          open: secondOpen.value,
          variant: 'drawer',
          title: 'Detail drawer',
          testId: 'second-overlay',
          onClose: () => {
            secondOpen.value = false
          },
        },
        () => h('p', 'Second mounted, opened earlier'),
      ),
    ])

    mount(Host, { attachTo: document.body, global: { stubs: { IconGlyph: true } } })
    await nextTick()

    expect(document.body.querySelector('[data-testid="first-overlay"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="second-overlay"]')).not.toBeNull()

    // Opening the earlier-mounted overlay while the drawer is open must place it after the drawer in DOM order.
    firstOpen.value = true
    await nextTick()

    const overlays = Array.from(document.body.querySelectorAll('.overlay-panel')).map((el) =>
      el.getAttribute('data-testid'),
    )
    expect(overlays).toEqual(['second-overlay', 'first-overlay'])
  })

  it('closes on a press on the scrim, but not on the second half of the double click that opened it', () => {
    const wrapper = mount(AppOverlay, {
      props: { title: 'Delete account' },
      global: { stubs: { teleport: true, IconGlyph: true } },
    })
    const press = (detail: number) =>
      wrapper.get('.overlay').element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, detail }))
    press(2)
    expect(wrapper.emitted('close')).toBeUndefined()
    press(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('reclaims focus onto the overlay panel when busy disables the active button', async () => {
    const wrapper = mount(AppOverlay, {
      attachTo: document.body,
      props: { open: true, title: 'Save changes', busy: false, testId: 'busy-overlay' },
      slots: {
        footer: '<button type="button" data-testid="confirm-btn">Confirm</button>',
      },
      global: { stubs: { IconGlyph: true } },
    })
    await nextTick()

    const panel = byTestId('busy-overlay')
    const confirmBtn = byTestId('confirm-btn') as HTMLButtonElement
    confirmBtn.focus()
    expect(document.activeElement).toBe(confirmBtn)

    // Simulate disabling the focused button as busy flips to true (browsers drop focus to document.body).
    confirmBtn.disabled = true
    confirmBtn.blur()
    await wrapper.setProps({ busy: true })
    await nextTick()

    expect(document.activeElement).toBe(panel)
  })

  it('holds focus on the panel while every action is disabled', async () => {
    mount(ConfirmDialog, {
      attachTo: document.body,
      props: { title: 'Saving', confirmLabel: 'Save', busy: true },
    })
    await flushPromises()
    const panel = byTestId('confirm-dialog')
    expect(document.activeElement).toBe(panel)
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(panel)
    expect(pressTab(true).defaultPrevented).toBe(true)
  })

  it('wraps Tab around enabled tab stops and recovers focus from outside', async () => {
    mount(AppOverlay, {
      attachTo: document.body,
      props: { title: 'Edit', testId: 'editor' },
      slots: {
        default:
          '<button data-testid="first" data-autofocus>First</button><button data-testid="last">Last</button>' +
          '<button tabindex="-1">Skip</button><button disabled tabindex="0">Disabled</button>',
      },
    })
    await flushPromises()
    const first = byTestId('first')
    const last = byTestId('last')
    const close = byTestId('editor').querySelector<HTMLButtonElement>('.overlay-header button')!
    expect(document.activeElement).toBe(first)
    close.focus()
    expect(pressTab(true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)

    const outside = document.createElement('button')
    document.body.append(outside)
    onTestFinished(() => outside.remove())
    outside.focus()
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)
    outside.focus()
    expect(pressTab(true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)
  })

  it('wraps to the selected radio only within its own form and skips hidden groups', async () => {
    mount(AppOverlay, {
      attachTo: document.body,
      props: { title: 'Choose', testId: 'radio-panel' },
      slots: {
        default:
          '<form><input type="radio" name="choice" checked /></form>' +
          '<form><input type="radio" name="choice" data-testid="selected" checked />' +
          '<input type="radio" name="choice"/></form>' +
          '<input type="radio" name="choice" data-testid="outside-form"/>' +
          '<div hidden><input type="radio" name="other" checked /></div>',
      },
    })
    await flushPromises()
    const close = byTestId('radio-panel').querySelector('button')!
    const outside = byTestId('outside-form') as HTMLInputElement
    close.focus()
    pressTab(true)
    expect(document.activeElement).toBe(outside)
    outside.disabled = true
    close.focus()
    pressTab(true)
    expect(document.activeElement).toBe(byTestId('selected'))
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)
  })

  it('respects keys already handled by a control or an input method', async () => {
    const wrapper = mount(AppOverlay, { attachTo: document.body, props: { title: 'Typing' } })
    await flushPromises()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }))
    const consumed = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    consumed.preventDefault()
    document.dispatchEvent(consumed)
    expect(wrapper.emitted('close')).toBeUndefined()
    pressEscape()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('keeps focus in the top dialog and returns to the original opener when the drawer closes first', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    onTestFinished(() => opener.remove())
    opener.focus()
    const drawer = mount(AppOverlay, { attachTo: document.body, props: { title: 'Drawer' } })
    await flushPromises()
    const dialog = mount(ConfirmDialog, { attachTo: document.body, props: { title: 'Confirm', confirmLabel: 'Save' } })
    await flushPromises()
    const focused = document.activeElement
    expect(focused).toBe(byTestId('confirm-dialog-cancel'))
    await drawer.setProps({ open: false })
    expect(document.activeElement).toBe(focused)
    expect(document.documentElement.classList).toContain('has-overlay-open')
    await dialog.setProps({ open: false })
    expect(document.activeElement).toBe(opener)
  })

  it('closes only the innermost of two open overlays on Escape and keeps the page locked until both close', async () => {
    const app = document.createElement('div')
    app.id = 'app'
    document.body.append(app)
    onTestFinished(() => app.remove())
    const drawerOpen = ref(true)
    const dialogOpen = ref(true)
    const closed: string[] = []
    const Host = defineComponent(() => () => [
      h(
        AppOverlay,
        {
          open: drawerOpen.value,
          title: 'Unit',
          variant: 'drawer',
          testId: 'drawer',
          onClose: () => {
            closed.push('drawer')
            drawerOpen.value = false
          },
        },
        () => h('button', { type: 'button' }, 'Unpublish'),
      ),
      h(ConfirmDialog, {
        open: dialogOpen.value,
        title: 'Unpublish the unit?',
        confirmLabel: 'Unpublish',
        onCancel: () => {
          closed.push('dialog')
          dialogOpen.value = false
        },
      }),
    ])
    mount(Host, { attachTo: document.body })
    await flushPromises()
    expect(document.documentElement.classList).toContain('has-overlay-open')
    expect(app.hasAttribute('inert')).toBe(true)
    expect(byTestId('drawer').hasAttribute('inert')).toBe(true)
    expect(byTestId('confirm-dialog').hasAttribute('inert')).toBe(false)

    pressEscape()
    await flushPromises()
    expect(closed).toEqual(['dialog'])
    expect(document.documentElement.classList).toContain('has-overlay-open')
    expect(app.hasAttribute('inert')).toBe(true)
    expect(byTestId('drawer').hasAttribute('inert')).toBe(false)

    pressEscape()
    await flushPromises()
    expect(closed).toEqual(['dialog', 'drawer'])
    expect(document.documentElement.classList).not.toContain('has-overlay-open')
    expect(app.hasAttribute('inert')).toBe(false)
  })

  it('leaves the screen with a tab the page keeps alive, and comes back with it', async () => {
    const onTab = ref(true)
    const confirmed = vi.fn()
    const cancelled = vi.fn()
    const Tab = defineComponent(
      () => () =>
        h(ConfirmDialog, {
          title: 'Use your microphone?',
          confirmLabel: 'Allow microphone',
          onConfirm: confirmed,
          onCancel: cancelled,
        }),
    )
    const OtherTab = defineComponent(() => () => h('p', 'Other tab'))
    mount(
      defineComponent(() => () => h(KeepAlive, null, () => (onTab.value ? h(Tab) : h(OtherTab)))),
      { attachTo: document.body },
    )
    await flushPromises()
    expect(byTestId('confirm-dialog')).toBeTruthy()

    onTab.value = false
    await flushPromises()
    // Drawn in the body, it would stay over the next tab, its buttons acting in a tab no longer on screen.
    expect(document.body.querySelector('[data-testid="confirm-dialog"]')).toBeNull()
    expect(document.documentElement.classList).not.toContain('has-overlay-open')
    pressEscape()
    expect(cancelled).not.toHaveBeenCalled()

    onTab.value = true
    await flushPromises()
    expect(document.activeElement).toBe(byTestId('confirm-dialog-cancel'))
    expect(document.documentElement.classList).toContain('has-overlay-open')
    byTestId('confirm-dialog-confirm').click()
    expect(confirmed).toHaveBeenCalledOnce()
  })

  it('keeps panel keystrokes away from page shortcuts, while letting Escape and Tab through', async () => {
    const wrapper = mount(AppOverlay, {
      attachTo: document.body,
      props: { title: 'Report', testId: 'shortcut-overlay' },
      slots: {
        default: '<textarea data-testid="note"></textarea>',
        footer: '<button data-testid="send" type="button">Send</button>',
      },
    })
    await flushPromises()
    const pageShortcut = vi.fn()
    document.addEventListener('keydown', pageShortcut)
    onTestFinished(() => document.removeEventListener('keydown', pageShortcut))
    const note = byTestId('note')
    const localKeys = vi.fn()
    note.addEventListener('keydown', localKeys)

    for (const key of ['2', 'Enter', 'a']) {
      note.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    }
    byTestId('send').dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
    byTestId('shortcut-overlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(pageShortcut).not.toHaveBeenCalled()
    expect(localKeys).toHaveBeenCalledTimes(3)

    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(pageShortcut.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual(['Tab', 'Escape'])

    wrapper.unmount()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }))
    expect(pageShortcut).toHaveBeenCalledTimes(3)
  })

  it('moves initial focus to [data-autofocus] once async loading finishes while focus stayed on the close button', async () => {
    const loading = ref(true)
    const Host = defineComponent(
      () => () =>
        h(AppOverlay, { open: true, title: 'Async drawer', loading: loading.value, testId: 'async-overlay' }, () =>
          loading.value
            ? h('p', 'Loading…')
            : h('input', { type: 'text', 'data-autofocus': '', 'data-testid': 'async-input' }),
        ),
    )
    mount(Host, { attachTo: document.body, global: { stubs: { IconGlyph: true } } })
    await flushPromises()

    const panel = byTestId('async-overlay')
    expect(document.activeElement).toBe(panel.querySelector('button[aria-label="Close"]'))

    loading.value = false
    await flushPromises()
    expect(document.activeElement).toBe(byTestId('async-input'))
  })

  it('does not steal focus from a top overlay when an occluded inert overlay toggles busy or loading', async () => {
    const busy = ref(false)
    const loading = ref(true)
    const Host = defineComponent(() => () => [
      h(
        AppOverlay,
        {
          open: true,
          variant: 'drawer',
          title: 'Background drawer',
          busy: busy.value,
          loading: loading.value,
          testId: 'occluded-drawer',
        },
        () =>
          loading.value
            ? h('p', 'Loading…')
            : h('input', { type: 'text', 'data-autofocus': '', 'data-testid': 'occluded-input' }),
      ),
      h(ConfirmDialog, {
        open: true,
        title: 'Confirm action',
        confirmLabel: 'Confirm',
        busy: busy.value,
      }),
    ])
    mount(Host, { attachTo: document.body, global: { stubs: { IconGlyph: true } } })
    await flushPromises()

    const cancel = byTestId('confirm-dialog-cancel')
    expect(byTestId('occluded-drawer').hasAttribute('inert')).toBe(true)
    expect(document.activeElement).toBe(cancel)

    // Loading completes on the occluded drawer: autofocus must not steal focus from the top dialog.
    loading.value = false
    await flushPromises()
    expect(document.activeElement).toBe(cancel)

    // Flipping shared busy disables the top dialog's actions: focus must stay on the top dialog, not the occluded drawer.
    busy.value = true
    await flushPromises()
    expect(document.activeElement).toBe(byTestId('confirm-dialog'))
  })
})
