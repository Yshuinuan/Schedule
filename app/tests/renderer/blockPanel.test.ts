import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BlockPanel from '../../src/renderer/components/BlockPanel.vue'
import { makePlanBlock } from './testDoubles'

const BLOCK = makePlanBlock({
  id: 'block-1',
  itemId: 'task-1',
  startLocal: '2026-12-10T14:00',
  endLocal: '2026-12-10T15:30',
  version: 2,
})

function mountPanel(overrides: { saving?: boolean; error?: string | null } = {}) {
  return mount(BlockPanel, {
    props: {
      block: BLOCK,
      title: '复习',
      saving: overrides.saving ?? false,
      error: overrides.error ?? null,
    },
  })
}

describe('BlockPanel：时段与「删除这一段」', () => {
  it('显示标题与时段；跨日块有说明', () => {
    expect(mountPanel().find('[data-block-panel-title]').text()).toBe('复习')
    const wrapper = mountPanel()
    expect(wrapper.find('[data-block-panel-time]').text()).toBe('12-10 14:00 – 15:30')
    wrapper.unmount()

    const cross = mount(BlockPanel, {
      props: {
        block: makePlanBlock({
          id: 'b-cross',
          itemId: 'task-1',
          startLocal: '2026-12-10T22:00',
          endLocal: '2026-12-11T01:00',
        }),
        title: '复习',
        saving: false,
        error: null,
      },
    })
    expect(cross.find('[data-block-panel-time]').text()).toBe('12-10 22:00 – 12-11 01:00')
    expect(cross.text()).toContain('跨日时间块')
    cross.unmount()
  })

  it('删除二次确认：取消不调用 delete，确认才发出', async () => {
    const wrapper = mountPanel()
    expect(wrapper.find('[data-block-delete-confirm]').exists()).toBe(false)
    await wrapper.find('[data-block-delete]').trigger('click')
    const confirmText = wrapper.find('[data-block-delete-confirm-text]').text()
    expect(confirmText).toContain('任务本身与投入不会删除')
    await wrapper.find('[data-block-delete-cancel]').trigger('click')
    expect(wrapper.emitted('delete')).toBeUndefined()
    await wrapper.find('[data-block-delete]').trigger('click')
    await wrapper.find('[data-block-delete-confirm-yes]').trigger('click')
    expect(wrapper.emitted('delete')).toHaveLength(1)
    wrapper.unmount()
  })

  it('保存中禁用删除；外部错误就地显示；关闭按钮发 close', async () => {
    const wrapper = mountPanel({ saving: true, error: '时间块已在别处更新，已刷新' })
    expect(wrapper.find('[data-block-delete]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-block-panel-error]').text()).toBe('时间块已在别处更新，已刷新')
    await wrapper.find('[data-block-panel-close]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('「查看原任务」发出 itemId；注明块只改计划', async () => {
    const wrapper = mountPanel()
    expect(wrapper.find('[data-block-panel-note]').text()).toContain('块只改计划')
    await wrapper.find('[data-block-open-task]').trigger('click')
    expect(wrapper.emitted('openItem')?.[0]?.[0]).toBe('task-1')
    wrapper.unmount()
  })
})
