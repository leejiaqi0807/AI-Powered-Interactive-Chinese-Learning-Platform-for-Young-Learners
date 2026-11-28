import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'
import { learningPlan } from '@/test/planFixtures'

import PlanReportLink from './PlanReportLink.vue'

describe('PlanReportLink', () => {
  it('keeps reported state across class picks and locale switches, and resets when reportable plan text changes', async () => {
    const plan = learningPlan()
    const wrapper = mount(PlanReportLink, {
      props: { plan },
      global: {
        stubs: {
          IconGlyph: true,
          AiReportDialog: { template: '<button data-testid="fake-send" @click="$emit(\'sent\')" />' },
        },
      },
    })

    await wrapper.get('[data-testid="plan-report"]').trigger('click')
    await wrapper.get('[data-testid="fake-send"]').trigger('click')
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(true)

    // Picking an optional class replaces props.plan without changing any reportable goal/AI text.
    await wrapper.setProps({ plan: { ...plan, pickedClassId: 42 } })
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(true)

    // Switching interface language re-renders translated labels for the same unchanged plan.
    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(true)

    // Rebuilding the plan with new SparkBot text resets reported so the learner can report the new text.
    await wrapper.setProps({
      plan: { ...plan, goal: { ...plan.goal, summary: 'Updated focus for business Mandarin.' } },
    })
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="plan-report"]').exists()).toBe(true)
  })
})
