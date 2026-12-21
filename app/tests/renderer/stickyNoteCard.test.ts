import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import StickyNoteCard from '../../src/renderer/components/StickyNoteCard.vue'
import type { BoardItemDto, ItemDto } from '../../src/shared/api'
import { makeBoardItem, makeBoardItemOnDay, makeChild } from './testDoubles'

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
  seriesId: null,
  returnedFromDay: null,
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
    expect(attributes).toContain('截止 · 12/15')
    expect(attributes).toContain('预计 · 2 小时')
    expect(attributes).toContain('优先级 · 高')
    expect(wrapper.find('[data-attr=resources]').exists()).toBe(false)
  })

  it('任务纸面关联资源使用传入的真实计数', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: TASK, resourceCount: 2 } })
    expect(wrapper.find('[data-attr="resources"]').text()).toBe('资源 · 2')
  })

  it('普通便签使用浅黄 class 且不显示属性行', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: ITEM } })
    const note = wrapper.find('.note')
    expect(note.classes()).toContain('note--plain')
    expect(note.classes()).not.toContain('note--task')
    expect(note.attributes('data-item-kind')).toBe('plain')
    expect(wrapper.find('[data-task-attrs]').exists()).toBe(false)
    expect(wrapper.find('[data-task-expand]').exists()).toBe(false)
    expect(wrapper.find('[data-status-circle]').exists()).toBe(false)
    expect(wrapper.find('.paper-progress').exists()).toBe(false)
  })

  it('未填属性时整块隐藏', () => {
    const wrapper = mount(StickyNoteCard, {
      props: { item: { ...TASK, dueDay: null, estimateMin: null, priority: 0 } },
    })
    expect(wrapper.find('[data-task-attrs]').exists()).toBe(false)
  })

  it('只有资源时保留资源格', () => {
    const item = { ...TASK, dueDay: null, priority: 0, estimateMin: null }
    const wrapper = mount(StickyNoteCard, { props: { item, resourceCount: 1 } })
    expect(wrapper.findAll('[data-attr]').map(cell => cell.attributes('data-attr'))).toEqual(['resources'])
    expect(wrapper.get('[data-attr=resources]').text()).toBe('资源 · 1')
  })

  it('预计工作量 30 分钟按分钟显示', () => {
    const wrapper = mount(StickyNoteCard, {
      props: { item: { ...TASK, estimateMin: 30 } },
    })
    expect(wrapper.find('[data-task-attrs]').text()).toContain('预计 · 30 分钟')
  })

  it('三角按钮发出 openDetail（详情面板由页面接线）', async () => {
    const wrapper = mount(StickyNoteCard, { props: { item: TASK } })
    const expand = wrapper.find('[data-task-expand]')
    expect(expand.exists()).toBe(true)
    await expand.trigger('click')
    const emitted = wrapper.emitted('openDetail')
    expect(emitted).toHaveLength(1)
    expect(emitted?.[0]?.[0]).toMatchObject({ id: 'task-1' })
  })

  it('任务正文为空时不显示“空白便签”占位', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: { ...TASK, bodyMd: '   ' } } })
    expect(wrapper.text()).not.toContain('空白便签')
    expect(wrapper.find('[data-task-attrs]').exists()).toBe(true)
  })
})

describe('StickyNoteCard：按日完成/取消状态', () => {
  it('statusOnDay=done：划线 class + 勾，且标题与正文仍在', () => {
    const wrapper = mount(StickyNoteCard, {
      props: { item: makeBoardItemOnDay(TASK, '2026-12-10', 'done') },
    })
    const note = wrapper.find('.note')
    expect(note.classes()).toContain('note--done')
    expect(note.attributes('data-status')).toBe('done')
    expect(wrapper.find('[data-task-check]').exists()).toBe(true)
    expect(wrapper.find('[data-note-title]').text()).toBe('整理 Java 错题')
    expect(wrapper.find('.note__body').exists()).toBe(true)
  })

  it('statusOnDay=cancelled：降透明 class + 「已取消」标签', () => {
    const wrapper = mount(StickyNoteCard, {
      props: { item: makeBoardItemOnDay(TASK, '2026-12-10', 'cancelled') },
    })
    const note = wrapper.find('.note')
    expect(note.classes()).toContain('note--cancelled')
    expect(note.classes()).not.toContain('note--done')
    expect(note.attributes('data-status')).toBe('cancelled')
    expect(wrapper.find('[data-status-label]').text()).toBe('已取消')
    expect(wrapper.find('[data-task-check]').exists()).toBe(false)
  })

  it('statusOnDay=pending：无划线、无勾、无取消标签', () => {
    const wrapper = mount(StickyNoteCard, {
      props: { item: makeBoardItemOnDay(TASK, '2026-12-10', 'pending') },
    })
    const note = wrapper.find('.note')
    expect(note.classes()).not.toContain('note--done')
    expect(note.classes()).not.toContain('note--cancelled')
    expect(note.attributes('data-status')).toBe('pending')
    expect(wrapper.find('[data-task-check]').exists()).toBe(false)
    expect(wrapper.find('[data-status-label]').exists()).toBe(false)
  })

  it('同一事项在两天的按日状态不同时，两天各自渲染正确', () => {
    const yesterday = mount(StickyNoteCard, {
      props: { item: makeBoardItemOnDay(TASK, '2026-12-09', 'pending') },
    })
    const today = mount(StickyNoteCard, {
      props: { item: makeBoardItemOnDay(TASK, '2026-12-10', 'done') },
    })
    expect(yesterday.find('.note').attributes('data-status')).toBe('pending')
    expect(yesterday.find('.note').classes()).not.toContain('note--done')
    expect(today.find('.note').attributes('data-status')).toBe('done')
    expect(today.find('.note').classes()).toContain('note--done')
  })
})

describe('StickyNoteCard：子任务纸面', () => {
  function makeChildCard(overrides: Record<string, unknown> = {}) {
    return makeBoardItem({
      ...makeChild({
        id: 'child-1',
        title: '第一章',
        bodyMd: '做第一章习题',
        parentId: 'book-1',
        dueDay: '2026-12-15',
        priority: 2,
        estimateMin: 30,
      }),
      parentTitle: '数学复习',
      ...overrides,
    })
  }

  it('子任务卡同时显示本名（小字）与子标题，沿用任务纸色', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: makeChildCard() } })
    expect(wrapper.find('.note').classes()).toContain('note--child')
    expect(wrapper.find('.note').classes()).not.toContain('note--plain')
    expect(wrapper.find('[data-note-parent]').text()).toBe('数学复习')
    expect(wrapper.find('[data-note-title]').text()).toBe('第一章')
    expect(wrapper.find('[data-task-attrs]').exists()).toBe(true)
    expect(wrapper.find('[data-task-expand]').exists()).toBe(true)
  })

  it('普通任务/普通便签不显示本名', () => {
    const task = mount(StickyNoteCard, { props: { item: TASK } })
    expect(task.find('[data-note-parent]').exists()).toBe(false)
    const plain = mount(StickyNoteCard, { props: { item: ITEM } })
    expect(plain.find('[data-note-parent]').exists()).toBe(false)
    expect(plain.find('.note').classes()).toContain('note--plain')
  })

  it('子任务完成/取消复用任务纸面状态', () => {
    const done = mount(StickyNoteCard, {
      props: { item: makeChildCard({ status: 'done', statusOnDay: 'done' }) },
    })
    expect(done.find('.note').classes()).toContain('note--done')
    expect(done.find('[data-task-check]').exists()).toBe(true)

    const cancelled = mount(StickyNoteCard, {
      props: { item: makeChildCard({ status: 'cancelled', statusOnDay: 'cancelled' }) },
    })
    expect(cancelled.find('.note').classes()).toContain('note--cancelled')
    expect(cancelled.find('[data-status-label]').text()).toBe('已取消')
  })

  it('本内视图可用 parentTitle 覆盖（详情 DTO 没有本名时）', () => {
    const child = makeChild({ id: 'child-2', title: '第二章', parentId: 'book-1' })
    const wrapper = mount(StickyNoteCard, {
      props: { item: child, mode: 'board', parentTitle: '数学复习' },
    })
    expect(wrapper.find('[data-note-parent]').text()).toBe('数学复习')
  })
})

describe('StickyNoteCard：重复任务纸面', () => {
  function makeRepeatCard(overrides: Partial<BoardItemDto> = {}): BoardItemDto {
    return makeBoardItem({
      id: 'repeat-1',
      kind: 'repeat',
      title: '每日整理错题',
      bodyMd: '每天 10 分钟',
      repeatLabel: '每日',
      seriesId: 'series-1',
      ...overrides,
    })
  }

  it('repeatLabel 存在时左上角渲染规则标签，纸面沿用任务纸色', () => {
    const wrapper = mount(StickyNoteCard, { props: { item: makeRepeatCard() } })
    expect(wrapper.find('.note').classes()).toContain('note--repeat')
    expect(wrapper.find('[data-repeat-label]').text()).toBe('每日')
    // 标签在流内占一行（不是绝对定位），不会覆盖正文首行。
    expect(wrapper.find('[data-repeat-label]').attributes('style') ?? '').not.toContain('absolute')
    // 标签在标题之前（同一列流式排布，不覆盖正文）。
    const label = wrapper.find('[data-repeat-label]').element
    const title = wrapper.find('[data-note-title]').element
    expect(label.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('普通任务/普通便签不显示规则标签', () => {
    const task = mount(StickyNoteCard, { props: { item: TASK } })
    expect(task.find('[data-repeat-label]').exists()).toBe(false)
    const plain = mount(StickyNoteCard, { props: { item: ITEM } })
    expect(plain.find('[data-repeat-label]').exists()).toBe(false)
  })

  it('重复实例可复用完成态（划线 + 勾）与详情入口', () => {
    const wrapper = mount(StickyNoteCard, {
      props: { item: makeRepeatCard({ status: 'done', statusOnDay: 'done' }) },
    })
    expect(wrapper.find('.note').classes()).toContain('note--done')
    expect(wrapper.find('[data-task-check]').exists()).toBe(true)
    expect(wrapper.find('[data-task-expand]').exists()).toBe(true)
  })
})
