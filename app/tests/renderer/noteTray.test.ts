import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import NoteTray from '../../src/renderer/components/NoteTray.vue'
import { mergeTrayEntries } from '../../src/renderer/lib/book'
import type { BookDetailDto, BookSummaryDto, ItemDto } from '../../src/shared/api'
import { makeBookSummary, makeItem } from './testDoubles'

interface TrayOptions {
  items?: ItemDto[]
  books?: BookSummaryDto[]
  bookOpen?: boolean
  bookDetail?: BookDetailDto | null
  bookChildren?: ItemDto[]
  bookLoading?: boolean
  bookSaving?: boolean
  bookError?: string | null
}

function mountTray(options: TrayOptions = {}) {
  return mount(NoteTray, {
    props: {
      entries: mergeTrayEntries(options.items ?? [], options.books ?? []),
      visible: true,
      bookOpen: options.bookOpen ?? false,
      bookDetail: options.bookDetail ?? null,
      bookChildren: options.bookChildren ?? options.bookDetail?.children ?? [],
      bookLoading: options.bookLoading ?? false,
      bookSaving: options.bookSaving ?? false,
      bookError: options.bookError ?? null,
    },
  })
}

function pointerEvent(type: string, x: number, y: number): PointerEvent {
  return new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    bubbles: true,
  }) as unknown as PointerEvent
}

describe('NoteTray：框内条目标题与摘要（平铺区）', () => {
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
    const wrapper = mountTray({ items: [plain, task] })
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
    const wrapper = mountTray({ items: [plain, task] })
    const items = wrapper.findAll('.note-tray__item')
    expect(items[0].find('[data-note-summary]').text()).toBe('（空白便签）')
    expect(items[1].find('[data-note-summary]').text()).toBe('（无正文）')
  })

  it('空框显示空状态提示', () => {
    const wrapper = mountTray()
    expect(wrapper.text()).toContain('框里还没有便签')
    wrapper.unmount()
  })

  it('单张便签与本按 trayOrder 合并排序', () => {
    const first = makeItem({ id: 'plain-1', kind: 'plain', trayOrder: 1 })
    const last = makeItem({ id: 'task-1', kind: 'task', title: '任务', trayOrder: 3 })
    const book = makeBookSummary({ title: '中间的本', trayOrder: 2 })
    const wrapper = mountTray({ items: [first, last], books: [book] })
    const rows = wrapper.findAll('.note-tray__item')
    expect(rows).toHaveLength(3)
    expect(rows[0].find('.note').exists()).toBe(true)
    expect(rows[1].find('[data-book-title]').text()).toBe('中间的本')
    expect(rows[2].find('[data-note-title]').text()).toBe('任务')
  })
})

describe('NoteTray：本封面', () => {
  it('封面显示本名与完成数/总数，点按发出 openBook', async () => {
    const book = makeBookSummary({
      title: '数学复习',
      childCount: 5,
      doneCount: 2,
      remainingCount: 3,
      dueDay: '2026-12-15',
      priority: 3,
    })
    const wrapper = mountTray({ books: [book] })
    const cover = wrapper.find('[data-book-cover]')
    expect(cover.find('[data-book-title]').text()).toBe('数学复习')
    expect(cover.find('[data-book-progress]').text()).toBe('2/5')
    expect(cover.text()).toContain('截止 12 月 15 日')
    expect(cover.text()).toContain('优先级 高')

    await cover.trigger('click')
    expect(wrapper.emitted('openBook')?.[0]?.[0]).toBe('book-1')
  })

  it('从封面拖动不产生 startDrag，只给一次轻提示', async () => {
    const wrapper = mountTray({ books: [makeBookSummary({ title: '数学复习' })] })
    const cover = wrapper.find('[data-book-cover]')
    cover.element.dispatchEvent(pointerEvent('pointerdown', 100, 100))
    window.dispatchEvent(pointerEvent('pointermove', 140, 130))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('startDrag')).toBeUndefined()
    expect(wrapper.find('[data-book-drag-hint]').text()).toBe('本只能从里面取出子任务')
    window.dispatchEvent(pointerEvent('pointerup', 140, 130))
  })

  it('单张便签按下会发出 startDrag', () => {
    const item = makeItem({ id: 'plain-1', kind: 'plain', trayOrder: 1 })
    const wrapper = mountTray({ items: [item] })
    wrapper.find('.note-tray__item .note').element.dispatchEvent(pointerEvent('pointerdown', 50, 50))
    expect(wrapper.emitted('startDrag')?.[0]?.[0]).toMatchObject({ id: 'plain-1' })
  })
})

describe('NoteTray：本内视图挂载', () => {
  it('bookOpen + detail 时渲染本内视图；loading 时显示读取提示', () => {
    const detail: BookDetailDto = {
      book: makeBookSummary({ title: '数学复习', childCount: 2, remainingCount: 2 }),
      children: [
        makeItem({ id: 'c1', kind: 'child', title: '第一章', parentId: 'book-1' }),
        makeItem({ id: 'c2', kind: 'child', title: '第二章', parentId: 'book-1' }),
      ],
    }
    const withDetail = mountTray({ bookOpen: true, bookDetail: detail })
    expect(withDetail.find('[data-book-view]').exists()).toBe(true)
    withDetail.unmount()

    const loading = mountTray({ bookOpen: true, bookDetail: null, bookLoading: true })
    expect(loading.text()).toContain('正在读取本内子任务')
    loading.unmount()
  })
})
