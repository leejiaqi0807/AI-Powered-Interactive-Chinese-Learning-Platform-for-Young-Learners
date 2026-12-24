import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import { setAccessToken } from '@/api/http'
import { useOverlayFocus } from '@/composables/useOverlayFocus'
import { useToast, type ToastAction } from '@/composables/useToast'
import { byTestId, withSetup } from '@/test/helpers'

import AppToast from './AppToast.vue'

function makeAction(): ToastAction & {
  run: ReturnType<typeof vi.fn<() => void>>
  hold: ReturnType<typeof vi.fn<() => void>>
  release: ReturnType<typeof vi.fn<() => void>>
} {
  return {
    label: 'Undo',
    run: vi.fn(),
    hold: vi.fn(),
    release: vi.fn(),
  }
}

function mountToast(message: string, action: ToastAction | null) {
  const wrapper = mount(AppToast, {
    attachTo: document.body,
    props: { message, action },
    global: { stubs: { IconGlyph: true } },
  })
  return { wrapper, toast: byTestId('toast') }
}

describe('AppToast', () => {
  it('ignores a second click on the Undo button while the old toast is leaving', async () => {
    const action = makeAction()
    const errors = vi.fn()
    const { result } = withSetup(useToast)
    result.showToast('Archived.', action)
    const wrapper = mount(AppToast, {
      attachTo: document.body,
      props: { message: result.toast.value, action: result.toastAction.value },
      global: { stubs: { transition: false }, config: { errorHandler: errors } },
    })
    const button = byTestId('toast').querySelector('button')!
    button.click()
    await wrapper.setProps({ message: result.toast.value, action: result.toastAction.value })
    expect(button.isConnected).toBe(true)
    button.click()
    expect(errors).not.toHaveBeenCalled()
    expect(action.run).toHaveBeenCalledOnce()
  })

  it('changes the icon and readable message when a confirmation is replaced by a notice or failure', async () => {
    const { wrapper, toast } = mountToast('Saved.', null)
    expect(toast.querySelector('icon-glyph-stub')?.getAttribute('name')).toBe('check')
    await wrapper.setProps({ message: { text: 'Check your newest mail.', tone: 'info' } })
    expect(toast.textContent).toBe('Check your newest mail.')
    expect(toast.querySelector('icon-glyph-stub')?.getAttribute('name')).toBe('info')
    await wrapper.setProps({ message: { text: 'The record could not be restored.', tone: 'error' } })
    expect(toast.textContent).toBe('The record could not be restored.')
    expect(toast.querySelector('icon-glyph-stub')?.getAttribute('name')).toBe('alert')
    await wrapper.setProps({ message: 'Saved again.' })
    expect(toast.querySelector('icon-glyph-stub')?.getAttribute('name')).toBe('check')
  })

  it('holds on pointer hover and releases on pointer leave when not focused', () => {
    const action = makeAction()
    const { toast } = mountToast('Archived.', action)
    toast.dispatchEvent(new MouseEvent('mouseenter'))
    expect(action.hold).toHaveBeenCalledTimes(1)

    toast.dispatchEvent(new MouseEvent('mouseleave'))
    expect(action.release).toHaveBeenCalledTimes(1)
  })

  it('keeps holding across focusout while hovered or mouseleave while focused, and releases on leaving both', () => {
    const action = makeAction()
    const { toast } = mountToast('Archived.', action)
    const button = toast.querySelector<HTMLButtonElement>('.toast-action')!

    // Genuinely focusing the button sets document.activeElement inside the toast and holds the timer.
    button.focus()
    expect(document.activeElement).toBe(button)
    expect(action.hold).toHaveBeenCalledTimes(1)

    // Pointer leave while focus remains inside the toast must NOT release the hold.
    toast.dispatchEvent(new MouseEvent('mouseenter'))
    toast.dispatchEvent(new MouseEvent('mouseleave'))
    expect(action.release).not.toHaveBeenCalled()

    // Moving focus to another child inside the toast does not release.
    toast.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: button }))
    expect(action.release).not.toHaveBeenCalled()

    // Leaving focus when not hovered releases immediately.
    button.blur()
    expect(action.release).toHaveBeenCalledTimes(1)

    // When hovered, focusout keeps holding until mouseleave.
    toast.dispatchEvent(new MouseEvent('mouseenter'))
    button.focus()
    button.blur()
    expect(action.release).toHaveBeenCalledTimes(1)
    toast.dispatchEvent(new MouseEvent('mouseleave'))
    expect(action.release).toHaveBeenCalledTimes(2)
  })

  it('clears hovered state when an action toast is replaced in place by a plain toast', async () => {
    const first = makeAction()
    const second = makeAction()
    const { wrapper, toast } = mountToast('First action.', first)
    toast.dispatchEvent(new MouseEvent('mouseenter'))
    expect(first.hold).toHaveBeenCalledTimes(1)

    // Replace with a non-action toast (pointer-events becomes none, so mouseleave never fires).
    await wrapper.setProps({ message: 'Plain notice.', action: null })
    await nextTick()

    // Later action toast must NOT inherit the stale hovered state.
    await wrapper.setProps({ message: 'Second action.', action: second })
    await nextTick()
    expect(second.hold).not.toHaveBeenCalled()

    // Clicking the action button invokes run().
    document.body.querySelector<HTMLButtonElement>('.toast-action')!.click()
    expect(second.run).toHaveBeenCalledTimes(1)
  })

  it('syncs hover hold on in-place update under a stationary cursor and releases when an overlay opens', async () => {
    const action = makeAction()
    const { wrapper, toast } = mountToast('Plain notice.', null)
    const matchesSpy = vi.spyOn(toast, 'matches').mockReturnValue(true)

    await wrapper.setProps({ message: 'Archived.', action })
    await nextTick()
    expect(action.hold).toHaveBeenCalledTimes(1)

    matchesSpy.mockReturnValue(false)
    const overlayActive = ref(false)
    mount({
      setup() {
        const container = ref<HTMLElement | null>(null)
        useOverlayFocus({ active: overlayActive, container, onClose: () => {} })
        return { container }
      },
      template: '<div ref="container" tabindex="-1" />',
    })
    overlayActive.value = true
    await flushPromises()
    expect(action.release).toHaveBeenCalledTimes(1)

    // An action toast updated while an overlay is already open must not start a new hover hold.
    const nextAction = makeAction()
    matchesSpy.mockReturnValue(true)
    await wrapper.setProps({ message: 'Updated behind modal.', action: nextAction })
    await nextTick()
    expect(nextAction.hold).not.toHaveBeenCalled()
  })
})

describe('useToast', () => {
  it('ignores events from a replaced action and runs the current action only once', () => {
    const { result } = withSetup(useToast)
    const old = makeAction()
    const current = makeAction()
    result.showToast('First', old)
    const previous = result.toastAction.value
    result.showToast('Second', current)
    const next = result.toastAction.value
    previous?.run()
    expect(old.run).not.toHaveBeenCalled()
    expect(result.toast.value).toBe('Second')
    next?.run()
    next?.run()
    expect(current.run).toHaveBeenCalledOnce()
    expect(result.toast.value).toBeNull()
  })

  it('dismisses an undo from a previous sign-in without running it', () => {
    const { result } = withSetup(useToast)
    const action = makeAction()
    result.showToast('Published', action)
    setAccessToken('another-session')
    try {
      result.toastAction.value!.run()
      expect(action.run).not.toHaveBeenCalled()
      expect(result.toast.value).toBeNull()
    } finally {
      setAccessToken(null)
    }
  })

  it('leaves a keyboard the time to reach the action', () => {
    vi.useFakeTimers()
    const { result } = withSetup(useToast)
    result.showToast('Deleted', makeAction())
    vi.advanceTimersByTime(9_999)
    expect(result.toast.value).toBe('Deleted')
    vi.advanceTimersByTime(1)
    expect(result.toast.value).toBeNull()
    result.showToast('Saved')
    vi.advanceTimersByTime(4000)
    expect(result.toast.value).toBeNull()
  })

  it('only lets the current toast control its timer', () => {
    vi.useFakeTimers()
    const { result } = withSetup(useToast)
    result.showToast('Before', makeAction())
    const old = result.toastAction.value
    result.showToast('After', makeAction())
    old?.hold()
    vi.advanceTimersByTime(10_000)
    expect(result.toast.value).toBeNull()
    result.showToast('Held', makeAction())
    result.toastAction.value?.hold()
    old?.release()
    vi.advanceTimersByTime(10_000)
    expect(result.toast.value).toBe('Held')
    result.toastAction.value?.release()
    vi.advanceTimersByTime(10_000)
    expect(result.toast.value).toBeNull()
  })
})
