import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'
import { learningPlan } from '@/test/planFixtures'

import PlanReportLink from './PlanReportLink.vue'

describe('PlanReportLink', () => {
  it('names the plan it reports, stays reported across class picks and locale switches, and starts over once rebuilt', async () => {
    const plan = learningPlan()
    const wrapper = mount(PlanReportLink, {
      props: { plan },
      global: {
        stubs: {
          IconGlyph: true,
          AiReportDialog: {
            name: 'AiReportDialog',
            props: ['payload'],
            template: '<button data-testid="fake-send" @click="$emit(\'sent\')" />',
          },
        },
      },
    })

    await wrapper.get('[data-testid="plan-report"]').trigger('click')
    expect(wrapper.getComponent({ name: 'AiReportDialog' }).props('payload')).toMatchObject({
      featureKey: 'LEARNING_PLAN',
      learningPlanId: plan.id,
    })
    await wrapper.get('[data-testid="fake-send"]').trigger('click')
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(true)

    // Picking an optional class replaces props.plan without changing any reportable goal/AI text.
    await wrapper.setProps({ plan: { ...plan, pickedClassId: 42 } })
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(true)

    // Switching interface language re-renders translated labels for the same unchanged plan.
    i18n.global.locale.value = 'zh-CN'
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(true)

    // A rebuilt plan has texts of its own, so the learner can report those.
    await wrapper.setProps({ plan: { ...plan, id: 2 } })
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="plan-report"]').exists()).toBe(true)

    // After a reload the plan itself says that it was reported.
    await wrapper.setProps({ plan: { ...plan, id: 2, reported: true } })
    expect(wrapper.find('[data-testid="plan-reported"]').exists()).toBe(true)
  })
})
