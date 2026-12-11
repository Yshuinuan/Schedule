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

const TASK: ItemDto = {
  ...ITEM,
  id: 'task-1',
  kind: 'task',
  title: '整理 Java 错题',
  bodyMd: '复习第一章\n- 第二章习题',
  dueDay: '2026-12-15',
  priority: 3,
  estimateMin: 120,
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

describe('StickyNoteCard：独立任务纸面（视觉 4.3）', () => {
  it('任务纸面使用浅蓝 class，显示任务名、正文与两行属性', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: TASK } })
    const note = wrapper.find('.note')
    expect(note.classes()).toContain('note--task')
    expect(note.classes()).toContain('note--board')
    expect(note.attributes('data-item-kind')).toBe('task')
    expect(wrapper.find('[data-note-title]').text()).toBe('整理 Java 错题')
    expect(wrapper.find('.note__body').text()).toContain('复习第一章')

    const attributes = wrapper.find('[data-task-attrs]').text()
    expect(attributes).toContain('截止日期 · 12 月 15 日')
    expect(attributes).toContain('预计工作量 · 2 小时')
    expect(attributes).toContain('优先级 · 高')
    expect(attributes).toContain('关联资源 · 0')
  })

  it('普通便签使用浅黄 class 且不显示属性行', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: ITEM } })
    const note = wrapper.find('.note')
    expect(note.classes()).toContain('note--plain')
    expect(note.classes()).not.toContain('note--task')
    expect(note.attributes('data-item-kind')).toBe('plain')
    expect(wrapper.find('[data-task-attrs]').exists()).toBe(false)
    expect(wrapper.find('[data-task-expand]').exists()).toBe(false)
  })

  it('未填的截止/预计/优先级显示未设置', () => {
    const wrapper = mount(StickyNoteCard, {
      props: { item: { ...TASK, dueDay: null, estimateMin: null, priority: 0 } },
    })
    const attributes = wrapper.find('[data-task-attrs]').text()
    expect(attributes).toContain('截止日期 · 未设置')
    expect(attributes).toContain('预计工作量 · 未设置')
    expect(attributes).toContain('优先级 · 未设置')
  })

  it('预计工作量 30 分钟按分钟显示', () => {
    const wrapper = mount(StickyNoteCard, {
      props: { item: { ...TASK, estimateMin: 30 } },
    })
    expect(wrapper.find('[data-task-attrs]').text()).toContain('预计工作量 · 30 分钟')
  })

  it('展开三角本轮不展开，点击就地提示后续版本提供', async () => {
    const wrapper = mount(StickyNoteCard, { props: { item: TASK } })
    expect(wrapper.find('[data-task-detail-hint]').exists()).toBe(false)
    await wrapper.find('[data-task-expand]').trigger('click')
    expect(wrapper.find('[data-task-detail-hint]').text()).toContain('详情将在后续版本提供')
    await wrapper.find('[data-task-expand]').trigger('click')
    expect(wrapper.find('[data-task-detail-hint]').exists()).toBe(false)
  })

  it('任务正文为空时不显示“空白便签”占位', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: { ...TASK, bodyMd: '   ' } } })
    expect(wrapper.text()).not.toContain('空白便签')
    expect(wrapper.find('[data-task-attrs]').exists()).toBe(true)
  })
})
