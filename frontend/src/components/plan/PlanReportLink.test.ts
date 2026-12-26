import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/plugins/i18n'
import { learningPlan } from '@/test/planFixtures'
import type { LearningPlan } from '@/types/plan'

import PlanReportLink from './PlanReportLink.vue'

async function openReport(plan: LearningPlan) {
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
  return { wrapper, payload: wrapper.getComponent({ name: 'AiReportDialog' }).props('payload') }
}

describe('PlanReportLink', () => {
  it('attaches the learner’s goal and every text SparkBot wrote, a line each', async () => {
    const plan = learningPlan()
    const { payload } = await openReport(plan)
    expect(payload).toEqual({
      featureKey: 'LEARNING_PLAN',
      learningPlanId: plan.id,
      promptSnapshot: [
        'Main reason: Travel',
        'What you want to do: Order food, Ask for directions, Have short chats',
        'I am going to Shanghai with friends.',
        'Target date: 2026-07-18',
        'Time I can give each day: 1–2 hours',
        'Focus (up to 2, or none for a balanced plan): Listening, Speaking',
      ].join('\n'),
      aiResponseSnapshot: [
        'Travel to Shanghai',
        'You want enough Mandarin for your trip: order food and ask for directions.',
        'Listening',
        'Food words',
        'Say hello: You know the greetings already, so finish numbers and polite phrases.',
        'Mandarin for Campus Life: You already have this class.',
        'Travel Mandarin: Practice for short chats on a trip.',
        'Order food and drinks',
        'Ask for directions',
      ].join('\n'),
    })
  })

  it('leaves out what the learner did not choose and what SparkBot did not write', async () => {
    const plan = learningPlan()
    const { payload } = await openReport({
      ...plan,
      goal: {
        ...plan.goal,
        reason: 'OTHER',
        reasonText: ' My grandmother ',
        title: null,
        summary: ' ',
        goals: [],
        ownWords: null,
        deadline: null,
        focus: [],
        workOn: [],
      },
      steps: plan.steps.map((step) => ({ ...step, reason: null })),
      outcomes: [],
    })
    expect(payload).toMatchObject({
      promptSnapshot:
        'Main reason: Something else\nMy grandmother\nTarget date: No date\nTime I can give each day: 1–2 hours',
      aiResponseSnapshot: 'Something else',
    })
  })

  it('stays reported across class picks and locale switches, and starts over once rebuilt', async () => {
    const plan = learningPlan()
    const { wrapper } = await openReport(plan)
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
