import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import StickyNoteCard from '../../src/renderer/components/StickyNoteCard.vue'
import type { ItemDto } from '../../src/shared/api'

const ITEM: ItemDto = {
  id: 'item-1',
  kind: 'plain',
  title: '标题',
  bodyMd: '# 标题\n- 事项\n这是**重点**',
  version: 1,
  originDay: '2026-12-10',
  dueDay: null,
  priority: 0,
  estimateMin: null,
  status: 'pending',
  archived: false,
  trayOrder: 1,
  parentId: null,
}

describe('StickyNoteCard', () => {
  it('纸面按 Markdown 子集渲染标题、列表与行内样式', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: ITEM } })
    expect(wrapper.find('h1').text()).toBe('标题')
    expect(wrapper.find('li').text()).toBe('事项')
    expect(wrapper.find('strong').text()).toBe('重点')
  })

  it('正文缺失时画出真实错误态，而不是空纸', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: null } })
    expect(wrapper.text()).toContain('正文缺失')
    expect(wrapper.find('[data-note-missing]').exists()).toBe(true)
  })

  it('空白正文给出提示', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: { ...ITEM, bodyMd: '   ' } } })
    expect(wrapper.text()).toContain('空白便签')
  })
})
