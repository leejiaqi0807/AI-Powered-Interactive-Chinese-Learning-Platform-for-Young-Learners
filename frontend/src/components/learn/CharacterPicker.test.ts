import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import CharacterPicker from './CharacterPicker.vue'

it('composes characters one at a time, without submitting the answer', async () => {
  const wrapper = mount(CharacterPicker, { props: { modelValue: '我', limit: 2, disabled: false } })
  await wrapper.get('button').trigger('click')
  await wrapper.get('input').setValue('hē')
  const choose = wrapper.findAll('button').find((button) => button.text() === '喝')!
  expect(choose.attributes('type')).toBe('button')
  await choose.trigger('click')
  expect(wrapper.emitted('update:modelValue')).toEqual([['我喝']])
  await wrapper.setProps({ modelValue: '我喝' })
  await wrapper.get('input').setValue('cha')
  expect(
    wrapper
      .findAll('button')
      .find((button) => button.text() === '茶')!
      .attributes('disabled'),
  ).toBeDefined()
  await wrapper.get('input').setValue('constructor')
  expect(wrapper.findAll('.character-buttons button')).toHaveLength(0)
})
