import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import DataNotice from './DataNotice.vue'

function mountNotice(props: { error?: string | null; errorTitle?: string; onRetry?: () => void }) {
  return mount(DataNotice, { props })
}

describe('DataNotice', () => {
  it('titles a refusal of the server neutrally, not as a connection problem', () => {
    const notice = mountNotice({ error: 'This support request is already solved.' })

    expect(notice.attributes('role')).toBe('alert')
    expect(notice.get('strong').text()).toBe('Something went wrong')
    expect(notice.text()).not.toMatch(/connection/i)
    expect(notice.find('button').exists()).toBe(false)
  })

  it('takes the page’s own title, and a retry button from a page that can try again', async () => {
    const onRetry = vi.fn()
    const titled = mountNotice({ error: 'Not saved.', errorTitle: 'Your message was not sent.', onRetry })
    expect(titled.get('strong').text()).toBe('Your message was not sent.')
    expect(titled.text()).toContain('Not saved.')

    await titled.get('button').trigger('click')
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows nothing without an error', () => {
    expect(mountNotice({}).find('*').exists()).toBe(false)
  })
})
