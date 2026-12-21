import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import NoteTray from '../../src/renderer/components/NoteTray.vue'
import { mergeTrayEntries } from '../../src/renderer/lib/book'
import type { ArchivedItemsDto, BookDetailDto, BookSummaryDto, ItemDto } from '../../src/shared/api'
import { makeBookSummary, makeItem } from './testDoubles'

interface TrayOptions {
  items?: ItemDto[]
  books?: BookSummaryDto[]
  tab?: 'notes' | 'archived'
  archived?: ArchivedItemsDto | null
  archivedLoading?: boolean
  archivedError?: string | null
  bookOpen?: boolean
  bookReadonly?: boolean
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
      tab: options.tab ?? 'notes',
      archived: options.archived ?? null,
      archivedLoading: options.archivedLoading ?? false,
      archivedError: options.archivedError ?? null,
      bookOpen: options.bookOpen ?? false,
      bookReadonly: options.bookReadonly ?? false,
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

  it('展开全文并确认删除，取消不删除且操作不触发拖动', async () => {
    const item = makeItem({ kind: 'task', title: '报告', bodyMd: '第一行\n第二行', dueDay: '2026-12-22' })
    const tray = mountTray({ items: [item] })
    await tray.get('[data-tray-view]').trigger('click')
    expect(tray.get('[data-tray-content]').text()).toContain('第二行')
    expect(tray.get('[data-tray-content]').text()).toContain('2026-12-22')
    await tray.get('[data-tray-delete]').trigger('click')
    await tray.get('[data-tray-cancel]').trigger('click')
    expect(tray.emitted('deleteItem')).toBeUndefined()
    await tray.get('[data-tray-delete]').trigger('click')
    await tray.get('[data-tray-confirm]').trigger('click')
    expect(tray.emitted('deleteItem')).toEqual([[item]])
    expect(tray.emitted('startDrag')).toBeUndefined()
  })

  it('正文为空时给出占位摘要', () => {
    const plain = makeItem({ id: 'plain-2', kind: 'plain', bodyMd: '   ' })
    const task = makeItem({ id: 'task-2', kind: 'task', title: '空正文任务', bodyMd: '' })
    const wrapper = mountTray({ items: [plain, task] })
    const items = wrapper.findAll('.note-tray__item')
    expect(items[0].find('[data-note-summary]').text()).toBe('（空白便签）')
    expect(items[1].find('[data-note-summary]').exists()).toBe(false)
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

describe('NoteTray：来源日标记（仅独立任务）', () => {
  it('returnedFromDay 非空的任务条目显示「来自 12 月 11 日」', () => {
    const task = makeItem({
      id: 'task-returned',
      kind: 'task',
      title: '昨天没做完',
      returnedFromDay: '2026-12-11',
      trayOrder: 1,
    })
    const wrapper = mountTray({ items: [task] })
    expect(wrapper.find('[data-tray-returned]').text()).toBe('来自 12 月 11 日')
    wrapper.unmount()
  })

  it('普通便签即使带 returnedFromDay 也不显示；null 不显示', () => {
    const plain = makeItem({
      id: 'plain-returned',
      kind: 'plain',
      returnedFromDay: '2026-12-11',
    })
    const noSource = makeItem({ id: 'task-2', kind: 'task', returnedFromDay: null })
    const wrapper = mountTray({ items: [plain, noSource] })
    expect(wrapper.find('[data-tray-returned]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('NoteTray：便签 / 归档页签', () => {
  it('默认便签页；点归档发出 switchTab', async () => {
    const wrapper = mountTray({ items: [makeItem({ id: 'plain-1' })] })
    expect(wrapper.find('[data-tray-tab="notes"]').classes()).toContain('is-active')
    await wrapper.find('[data-tray-tab="archived"]').trigger('click')
    expect(wrapper.emitted('switchTab')?.[0]?.[0]).toBe('archived')
    wrapper.unmount()
  })

  it('归档页分组显示事项与本；点击发出打开事件', async () => {
    const archived: ArchivedItemsDto = {
      items: [
        makeItem({ id: 'archived-task', kind: 'task', title: '已归档任务', status: 'done', archived: true }),
        makeItem({ id: 'archived-plain', kind: 'plain', bodyMd: '已归档便签正文', archived: true }),
      ],
      books: [makeBookSummary({ id: 'archived-book', title: '已归档本', archived: true, childCount: 2, doneCount: 2 })],
    }
    const wrapper = mountTray({ tab: 'archived', archived })
    expect(wrapper.find('[data-archived-items]').exists()).toBe(true)
    expect(wrapper.findAll('[data-archived-item]')).toHaveLength(2)
    expect(wrapper.find('[data-archived-items]').text()).toContain('已归档任务')
    expect(wrapper.find('[data-archived-books]').text()).toContain('已归档本')

    await wrapper.find('[data-archived-item]').trigger('click')
    expect(wrapper.emitted('openArchivedItem')?.[0]?.[0]).toBe('archived-task')
    await wrapper.find('[data-archived-books] [data-book-cover]').trigger('click')
    expect(wrapper.emitted('openArchivedBook')?.[0]?.[0]).toBe('archived-book')
    wrapper.unmount()
  })

  it('空归档显示「还没有归档的内容」；加载/错误态优先', () => {
    const empty = mountTray({ tab: 'archived', archived: { items: [], books: [] } })
    expect(empty.find('[data-archived-empty]').text()).toBe('还没有归档的内容')
    empty.unmount()

    const loading = mountTray({ tab: 'archived', archivedLoading: true })
    expect(loading.find('[data-archived-loading]').text()).toBe('正在读取归档…')
    loading.unmount()

    const failed = mountTray({ tab: 'archived', archivedError: '数据库不可用' })
    expect(failed.find('[data-archived-error]').text()).toBe('数据库不可用')
    failed.unmount()
  })

  it('切回便签页平铺区仍在（两个 body 都挂载，v-show 切换）', () => {
    const wrapper = mountTray({ items: [makeItem({ id: 'plain-1' })] })
    expect(wrapper.find('[data-tray-notes]').isVisible()).toBe(true)
    // 归档 body 存在但在 v-show 下隐藏（DOM 保留 → 切回时滚动位置不丢）。
    expect(wrapper.find('[data-tray-archived]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('归档页提示文案与「恢复到活动集 / 删除」功能一致，不得再说“暂不支持恢复”', () => {
    const archivedTray = mountTray({ tab: 'archived' })
    const archivedHint = archivedTray.find('.note-tray__hint').text()
    expect(archivedHint).toBe('归档内容可查看；点开条目可「恢复到活动集」或「删除」')
    expect(archivedHint).not.toContain('暂不支持恢复')
    expect(archivedHint).not.toContain('只读')
    archivedTray.unmount()

    const notesTray = mountTray({ tab: 'notes' })
    expect(notesTray.find('.note-tray__hint').text()).toBe('拖到白板放置 · 拖回图标收纳')
    notesTray.unmount()
  })
})

describe('NoteTray：归档本内视图只读', () => {
  it('bookReadonly 时不显示添加子任务与整本确认，并显示已归档提示', () => {
    const detail: BookDetailDto = {
      book: makeBookSummary({ title: '已归档本', childCount: 1, archived: true }),
      children: [makeItem({ id: 'c1', kind: 'child', title: '唯一子任务', parentId: 'book-1' })],
    }
    const wrapper = mountTray({ tab: 'archived', bookOpen: true, bookReadonly: true, bookDetail: detail })
    expect(wrapper.find('[data-book-readonly]').text()).toBe('已归档 · 只读')
    expect(wrapper.find('[data-book-add-input]').exists()).toBe(false)
    expect(wrapper.find('[data-book-confirm]').exists()).toBe(false)
    wrapper.unmount()
  })
})
