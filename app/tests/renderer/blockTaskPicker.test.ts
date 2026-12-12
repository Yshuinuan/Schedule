import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BlockTaskPicker from '../../src/renderer/components/BlockTaskPicker.vue'
import { makeItem } from './testDoubles'

const CANDIDATES = [
  makeItem({ id: 'task-1', kind: 'task', title: '复习' }),
  makeItem({ id: 'child-1', kind: 'child', title: '子任务甲' }),
  makeItem({ id: 'repeat-1', kind: 'repeat', title: '每日背单词' }),
]

function mountPicker(overrides: {
  start?: string
  end?: string
  saving?: boolean
  error?: string | null
} = {}) {
  return mount(BlockTaskPicker, {
    props: {
      selection: {
        startLocal: overrides.start ?? '2026-12-10T14:00',
        endLocal: overrides.end ?? '2026-12-10T15:30',
      },
      candidates: CANDIDATES,
      loadingCandidates: false,
      saving: overrides.saving ?? false,
      error: overrides.error ?? null,
    },
  })
}

describe('BlockTaskPicker：时段可精确到分钟', () => {
  it('初值来自拖选；只显示传入的候选并标注类型', () => {
    const wrapper = mountPicker()
    expect((wrapper.find('[data-block-start]').element as HTMLInputElement).value).toBe(
      '2026-12-10T14:00',
    )
    expect((wrapper.find('[data-block-end]').element as HTMLInputElement).value).toBe(
      '2026-12-10T15:30',
    )
    expect(wrapper.findAll('[data-block-candidate]')).toHaveLength(3)
    expect(wrapper.find('[data-block-candidate][data-item-kind="child"]').text()).toContain('子任务')
    wrapper.unmount()
  })

  it('08:30–10:05 原样保存 95 分钟（不吸附）', async () => {
    const wrapper = mountPicker()
    await wrapper.find('[data-block-start]').setValue('2026-12-10T08:30')
    await wrapper.find('[data-block-end]').setValue('2026-12-10T10:05')
    expect(wrapper.find('[data-block-duration]').text()).toBe('共 95 分钟')
    await wrapper.find('[data-block-candidate][data-item-id="task-1"]').trigger('click')
    await wrapper.find('[data-block-confirm]').trigger('click')
    expect(wrapper.emitted('confirm')?.[0]?.[0]).toEqual({
      itemId: 'task-1',
      startLocal: '2026-12-10T08:30',
      endLocal: '2026-12-10T10:05',
    })
    wrapper.unmount()
  })

  it('可跨日；结束早于开始 → 禁用并给原因', async () => {
    const wrapper = mountPicker()
    await wrapper.find('[data-block-candidate][data-item-id="task-1"]').trigger('click')
    await wrapper.find('[data-block-start]').setValue('2026-12-10T22:00')
    await wrapper.find('[data-block-end]').setValue('2026-12-11T01:00')
    expect(wrapper.find('[data-block-duration]').text()).toBe('共 180 分钟')
    expect(wrapper.find('[data-block-confirm]').attributes('disabled')).toBeUndefined()

    await wrapper.find('[data-block-end]').setValue('2026-12-10T21:00')
    expect(wrapper.find('[data-block-error="time"]').text()).toBe('结束时间必须晚于开始时间')
    expect(wrapper.find('[data-block-confirm]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('搜索标题；未选任务时不能保存', async () => {
    const wrapper = mountPicker()
    await wrapper.find('[data-block-search]').setValue('单词')
    expect(wrapper.findAll('[data-block-candidate]')).toHaveLength(1)
    expect(wrapper.find('[data-block-candidate]').text()).toContain('每日背单词')
    expect(wrapper.find('[data-block-confirm]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('保存中禁用；外部错误（含冲突不影响保存的 STALE 之外错误）就地显示', () => {
    const wrapper = mountPicker({ saving: true, error: '结束时间必须晚于开始时间' })
    expect(wrapper.find('[data-block-confirm]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-block-error="save"]').text()).toBe('结束时间必须晚于开始时间')
    wrapper.unmount()
  })

  it('取消不发 confirm', async () => {
    const wrapper = mountPicker()
    await wrapper.find('[data-block-cancel]').trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
    wrapper.unmount()
  })
})
