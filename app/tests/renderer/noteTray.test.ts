import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import NoteTray from '../../src/renderer/components/NoteTray.vue'
import { makeItem } from './testDoubles'

describe('NoteTray：框内条目标题与摘要', () => {
  it('任务条目显示任务名标题 + 正文首行摘要；普通便签显示正文首行摘要', () => {
    const plain = makeItem({
      id: 'plain-1',
      kind: 'plain',
      title: '第一行',
      bodyMd: '# 第一行\n第二行',
      trayOrder: 1,
    })
    const task = makeItem({
      id: 'task-1',
      kind: 'task',
      title: '整理错题',
      bodyMd: '复习第一章\n第二章',
      trayOrder: 2,
    })
    const wrapper = mount(NoteTray, { props: { items: [plain, task], visible: true } })
    const items = wrapper.findAll('.note-tray__item')
    expect(items).toHaveLength(2)

    // 普通便签：只有摘要，没有任务标题。
    expect(items[0].find('[data-note-title]').exists()).toBe(false)
    expect(items[0].find('[data-note-summary]').text()).toBe('第一行')
    expect(items[0].find('.note').classes()).toContain('note--plain')

    // 独立任务：任务名为标题，正文首行为摘要，纸色 class 区分。
    expect(items[1].find('[data-note-title]').text()).toBe('整理错题')
    expect(items[1].find('[data-note-summary]').text()).toBe('复习第一章')
    expect(items[1].find('.note').classes()).toContain('note--task')
  })

  it('正文为空时给出占位摘要', () => {
    const plain = makeItem({ id: 'plain-2', kind: 'plain', bodyMd: '   ' })
    const task = makeItem({ id: 'task-2', kind: 'task', title: '空正文任务', bodyMd: '' })
    const wrapper = mount(NoteTray, { props: { items: [plain, task], visible: true } })
    const items = wrapper.findAll('.note-tray__item')
    expect(items[0].find('[data-note-summary]').text()).toBe('（空白便签）')
    expect(items[1].find('[data-note-summary]').text()).toBe('（无正文）')
  })

  it('空框显示空状态提示', () => {
    const wrapper = mount(NoteTray, { props: { items: [], visible: true } })
    expect(wrapper.text()).toContain('框里还没有便签')
    wrapper.unmount()
  })
})
