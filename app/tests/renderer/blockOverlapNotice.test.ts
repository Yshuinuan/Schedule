import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BlockOverlapNotice from '../../src/renderer/components/BlockOverlapNotice.vue'
import type { BlockOverlapDto } from '../../src/shared/api'

const OVERLAPS: BlockOverlapDto[] = [
  {
    kind: 'event',
    id: 'event-1',
    title: '课程',
    itemId: null,
    startLocal: '2026-12-10T14:00',
    endLocal: '2026-12-10T15:00',
    overlapStartLocal: '2026-12-10T14:00',
    overlapEndLocal: '2026-12-10T15:00',
  },
  {
    kind: 'block',
    id: 'block-2',
    title: '复习',
    itemId: 'item-2',
    startLocal: '2026-12-10T14:30',
    endLocal: '2026-12-10T16:00',
    overlapStartLocal: '2026-12-10T14:30',
    overlapEndLocal: '2026-12-10T15:00',
  },
]

describe('BlockOverlapNotice：冲突只提示，不阻止保存', () => {
  it('两种类型文案分开；显示「已保存」', () => {
    const wrapper = mount(BlockOverlapNotice, { props: { overlaps: OVERLAPS } })
    expect(wrapper.find('[data-overlap-saved]').text()).toBe('已保存')
    const lines = wrapper.findAll('[data-overlap-line]').map((line) => line.text())
    expect(lines).toEqual([
      '与「课程」重叠 14:00–15:00',
      '与「复习」的时间块重叠 14:30–15:00',
    ])
    wrapper.unmount()
  })

  it('「知道了」收起；没有“取消保存”入口', async () => {
    const wrapper = mount(BlockOverlapNotice, { props: { overlaps: OVERLAPS } })
    const text = wrapper.text()
    expect(text).not.toContain('取消保存')
    expect(text).not.toContain('取消')
    const buttons = wrapper.findAll('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]?.text()).toBe('知道了')
    await buttons[0]?.trigger('click')
    expect(wrapper.emitted('dismiss')).toHaveLength(1)
    wrapper.unmount()
  })
})
