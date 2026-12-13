import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import AiPlanCard from '../../src/renderer/components/AiPlanCard.vue'
import type { AiPlanDto } from '../../src/shared/api'
import { makeAiPlan, makeAiStep } from './testDoubles'

function mountCard(plan: AiPlanDto, overrides: Partial<{
  busy: boolean
  stale: boolean
  staleMessage: string | null
  error: string | null
}> = {}) {
  return mount(AiPlanCard, {
    props: {
      plan,
      busy: overrides.busy ?? false,
      stale: overrides.stale ?? false,
      staleMessage: overrides.staleMessage ?? null,
      error: overrides.error ?? null,
    },
  })
}

const TRANSITION_PLAN = makeAiPlan({
  steps: [
    makeAiStep({
      id: 'step-1',
      ordinal: 1,
      tool: 'item.transition',
      argsPreview: '把『复习』标记完成于 2026-12-13',
      preview: {
        itemId: 'item-1',
        title: '复习',
        expectedVersion: 3,
        before: { status: 'pending' },
        after: { status: 'done' },
      },
    }),
  ],
})

describe('AiPlanCard：预览前后值与操作', () => {
  it('显示 argsPreview、目标、前后值；整体确认与逐项按钮', async () => {
    const wrapper = mountCard(TRANSITION_PLAN)
    const step = wrapper.find('[data-ai-step]')
    expect(step.find('.ai-step__args').text()).toContain('把『复习』标记完成')
    expect(step.find('[data-ai-step-target]').text()).toContain('复习')
    const change = step.find('[data-ai-step-change]')
    expect(change.text()).toContain('状态')
    expect(change.text()).toContain('待处理')
    expect(change.text()).toContain('已完成')
    expect(step.find('[data-ai-step-confirm]').attributes('disabled')).toBeUndefined()
    expect(step.find('[data-ai-step-cancel]').exists()).toBe(true)

    await wrapper.find('[data-ai-plan-confirm]').trigger('click')
    expect(wrapper.emitted('confirmAll')).toHaveLength(1)
    await step.find('[data-ai-step-confirm]').trigger('click')
    expect(wrapper.emitted('confirmStep')?.[0]?.[0]).toMatchObject({ id: 'step-1' })
    await step.find('[data-ai-step-cancel]').trigger('click')
    expect(wrapper.emitted('cancelStep')?.[0]?.[0]).toMatchObject({ id: 'step-1' })
    wrapper.unmount()
  })

  it('依赖未完成项：确认禁用并写明原因，整体确认只包含就绪步骤', () => {
    const plan = makeAiPlan({
      steps: [
        makeAiStep({ id: 'step-1', ordinal: 1, state: 'pending' }),
        makeAiStep({
          id: 'step-2',
          ordinal: 2,
          state: 'pending',
          preview: { dependsOn: 'step-1', title: '复习' },
        }),
      ],
    })
    const wrapper = mountCard(plan)
    const steps = wrapper.findAll('[data-ai-step]')
    expect(steps[1]?.find('[data-ai-step-disabled-reason]').text()).toBe('等待前置操作完成')
    expect(steps[1]?.find('[data-ai-step-confirm]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-ai-plan-confirm]').text()).toContain('确认全部（1）')
    wrapper.unmount()
  })

  it('已处理行禁用并写原因；失败行只给重试', async () => {
    const plan = makeAiPlan({
      state: 'partial',
      steps: [
        makeAiStep({ id: 'step-1', ordinal: 1, state: 'done' }),
        makeAiStep({
          id: 'step-2',
          ordinal: 2,
          state: 'failed',
          errorMessage: '目标已被改动',
        }),
        makeAiStep({ id: 'step-3', ordinal: 3, state: 'cancelled' }),
      ],
    })
    const wrapper = mountCard(plan)
    const steps = wrapper.findAll('[data-ai-step]')
    expect(steps[0]?.find('[data-ai-step-done-note]').text()).toBe('已完成')
    expect(steps[1]?.find('[data-ai-step-retry]').exists()).toBe(true)
    expect(steps[1]?.find('[data-ai-step-error]').text()).toBe('目标已被改动')
    expect(steps[2]?.find('[data-ai-step-done-note]').text()).toBe('已取消')
    expect(wrapper.find('[data-ai-plan-confirm]').attributes('disabled')).toBeDefined()
    await steps[1]?.find('[data-ai-step-retry]').trigger('click')
    expect(wrapper.emitted('retryStep')?.[0]?.[0]).toMatchObject({ id: 'step-2' })
    wrapper.unmount()
  })

  it('STALE：提示重新预览并给重新发送，不自动执行', async () => {
    const wrapper = mountCard(TRANSITION_PLAN, {
      stale: true,
      staleMessage: '目标已被改动，请重新预览',
    })
    expect(wrapper.find('[data-ai-plan-stale]').text()).toContain('未执行任何写入')
    await wrapper.find('[data-ai-stale-resend]').trigger('click')
    expect(wrapper.emitted('resend')).toHaveLength(1)
    expect(wrapper.emitted('confirmAll')).toBeUndefined()
    // STALE 后旧预览的确认入口禁用，只能重新发送生成新预览。
    expect(wrapper.find('[data-ai-plan-confirm]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-ai-step-confirm]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('busy 时确认/取消/重试禁用；计划错误就地显示', () => {
    const plan = makeAiPlan({ steps: [makeAiStep({ state: 'failed', errorMessage: 'x' })] })
    const wrapper = mountCard(plan, { busy: true, error: '网络错误' })
    expect(wrapper.find('[data-ai-plan-error]').text()).toBe('网络错误')
    expect(wrapper.find('[data-ai-step-retry]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-ai-plan-confirm]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
