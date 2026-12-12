import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { BUSY_MESSAGE, useBoardStore } from '../../src/renderer/stores/board'
import type { ArchivedItemsDto, ItemDto } from '../../src/shared/api'
import {
  FakeBoardSource,
  TEST_DAY,
  makeBoardItem,
  makeBookSummary,
  makeCard,
  makeDetail,
  makeItem,
} from './testDoubles'

function setup(): { store: ReturnType<typeof useBoardStore>; source: FakeBoardSource } {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  return { store, source }
}

function makeArchived(): ArchivedItemsDto {
  return {
    items: [
      makeItem({ id: 'archived-task', kind: 'task', title: '已归档任务', status: 'done', archived: true }),
      makeItem({ id: 'archived-plain', kind: 'plain', title: '', bodyMd: '已归档便签', archived: true }),
    ],
    books: [makeBookSummary({ id: 'archived-book', title: '已归档本', archived: true })],
  }
}

describe('board store：便签/归档页签', () => {
  it('切到归档拉 listArchived 并保存；切回便签不再重拉，平铺区保持不变', async () => {
    const { store, source } = setup()
    source.tray = [makeItem({ id: 'plain-1', kind: 'plain', trayOrder: 1 })]
    source.archivedResult = makeArchived()
    await store.init(source)
    expect(store.trayTab).toBe('notes')
    const trayBefore = store.trayEntries

    await store.setTrayTab('archived')
    expect(store.trayTab).toBe('archived')
    expect(source.calls.listArchived).toBe(1)
    expect(store.archived?.items).toHaveLength(2)
    expect(store.archived?.books).toHaveLength(1)
    expect(store.archivedError).toBeNull()

    await store.setTrayTab('notes')
    expect(store.trayTab).toBe('notes')
    expect(source.calls.listArchived).toBe(1)
    expect(store.trayEntries).toEqual(trayBefore)
  })

  it('归档加载失败就地显示原因', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.listArchivedImpl = async () => {
      throw new BoardDataError({ code: 'BUSY', message: '数据库忙', retryable: true })
    }
    await store.setTrayTab('archived')
    expect(store.archivedError).toBe(BUSY_MESSAGE)
    expect(store.archived).toBeNull()
  })

  it('切页签会关闭已打开的详情/本内视图，避免只读态残留', async () => {
    const { store, source } = setup()
    source.board = {
      day: TEST_DAY,
      cards: [makeCard({ itemId: 'task-1' })],
      itemsById: { 'task-1': makeBoardItem({ id: 'task-1', kind: 'task' }) },
    }
    source.detailResult = makeDetail(makeItem({ id: 'task-1', kind: 'task' }))
    await store.init(source)
    await store.openDetail('task-1')
    await store.setTrayTab('archived')
    expect(store.detailOpen).toBe(false)

    source.bookDetailResult = { book: makeBookSummary({ id: 'book-1' }), children: [] }
    await store.openBook('book-1')
    await store.setTrayTab('notes')
    expect(store.bookOpen).toBe(false)
  })
})

describe('board store：归档项只读打开', () => {
  it('归档事项详情进入只读态；关闭后恢复可写', async () => {
    const { store, source } = setup()
    const archivedItem = makeItem({
      id: 'archived-task',
      kind: 'task',
      title: '已归档任务',
      status: 'done',
      archived: true,
    })
    source.detailResult = makeDetail(archivedItem)
    await store.init(source)
    source.archivedResult = { items: [archivedItem], books: [] }
    await store.setTrayTab('archived')

    await store.openArchivedItem('archived-task')
    expect(store.detailOpen).toBe(true)
    expect(store.detailReadonly).toBe(true)
    expect(store.detailItem?.title).toBe('已归档任务')
    expect(store.detailItem?.statusOnDay).toBe('done')

    store.closeDetail()
    expect(store.detailReadonly).toBe(false)
  })

  it('归档本内视图只读；关闭后回到归档页签', async () => {
    const { store, source } = setup()
    await store.init(source)
    const book = makeBookSummary({ id: 'archived-book', title: '已归档本', archived: true })
    source.bookDetailResult = {
      book,
      children: [makeItem({ id: 'c1', kind: 'child', title: '子任务一', parentId: book.id })],
    }
    source.archivedResult = { items: [], books: [book] }
    await store.setTrayTab('archived')
    await store.openArchivedBook('archived-book')

    expect(store.bookOpen).toBe(true)
    expect(store.bookReadonly).toBe(true)
    expect(store.bookDetail?.book.title).toBe('已归档本')

    store.closeBook()
    expect(store.bookOpen).toBe(false)
    expect(store.bookReadonly).toBe(false)
    expect(store.trayTab).toBe('archived')
  })

  it('从便签页打开普通本为可写', async () => {
    const { store, source } = setup()
    source.bookDetailResult = { book: makeBookSummary({ id: 'book-1' }), children: [] as ItemDto[] }
    source.bookTray = [makeBookSummary({ id: 'book-1', title: '普通本' })]
    await store.init(source)
    await store.openBook('book-1')
    expect(store.bookReadonly).toBe(false)
    store.closeBook()
    expect(store.trayTab).toBe('notes')
  })
})

describe('board store：归档恢复与删除', () => {
  function archivedTask(): ItemDto {
    return makeItem({
      id: 'archived-task',
      kind: 'task',
      title: '已归档任务',
      status: 'done',
      archived: true,
      version: 1,
    })
  }

  async function openArchiveForItem(
    store: ReturnType<typeof useBoardStore>,
    source: FakeBoardSource,
    item: ItemDto,
  ): Promise<void> {
    source.detailResult = makeDetail(item)
    await store.init(source)
    source.archivedResult = { items: [item], books: [] }
    await store.setTrayTab('archived')
    await store.openArchivedItem(item.id)
  }

  it('恢复归档事项：传 {itemId, expectedVersion}，成功关闭面板并重拉归档与板/框', async () => {
    const { store, source } = setup()
    const item = archivedTask()
    await openArchiveForItem(store, source, item)
    const archivedCallsBefore = source.calls.listArchived
    const boardCallsBefore = source.calls.getBoard

    const restored = await store.restoreArchivedItem()
    expect(restored).toBe(true)
    expect(source.lastRestoreInput).toEqual({ itemId: 'archived-task', expectedVersion: 1 })
    expect(store.detailOpen).toBe(false)
    expect(source.calls.listArchived).toBe(archivedCallsBefore + 1)
    expect(source.calls.getBoard).toBe(boardCallsBefore + 1)
  })

  it('恢复 STALE_VERSION：提示「内容已变化，已刷新」、重拉详情与归档、不关闭面板', async () => {
    const { store, source } = setup()
    const item = archivedTask()
    await openArchiveForItem(store, source, item)
    const detailCallsBefore = source.calls.detail
    const archivedCallsBefore = source.calls.listArchived
    source.restoreImpl = async () => {
      throw new BoardDataError({ code: 'STALE_VERSION', message: '过期', retryable: false })
    }

    const restored = await store.restoreArchivedItem()
    expect(restored).toBe(false)
    expect(store.detailError).toBe('内容已变化，已刷新')
    expect(store.detailOpen).toBe(true)
    expect(source.calls.detail).toBe(detailCallsBefore + 1)
    expect(source.calls.listArchived).toBe(archivedCallsBefore + 1)
  })

  it('删除归档事项：成功后关闭面板并重拉归档；失败就地显示', async () => {
    const { store, source } = setup()
    const item = archivedTask()
    await openArchiveForItem(store, source, item)
    source.deleteImpl = async () => {
      throw new BoardDataError({
        code: 'INVALID_INPUT',
        message: '只有已归档的内容可以删除',
        retryable: false,
      })
    }
    expect(await store.deleteArchivedItem()).toBe(false)
    expect(store.detailError).toBe('只有已归档的内容可以删除')
    expect(store.detailOpen).toBe(true)

    source.deleteImpl = null
    expect(await store.deleteArchivedItem()).toBe(true)
    expect(source.lastDeleteInput).toEqual({ itemId: 'archived-task', expectedVersion: 1 })
    expect(store.detailOpen).toBe(false)
  })

  it('删除 STALE_VERSION：提示并重拉、不关闭面板', async () => {
    const { store, source } = setup()
    const item = archivedTask()
    await openArchiveForItem(store, source, item)
    source.deleteImpl = async () => {
      throw new BoardDataError({ code: 'STALE_VERSION', message: '过期', retryable: false })
    }
    expect(await store.deleteArchivedItem()).toBe(false)
    expect(store.detailError).toBe('内容已变化，已刷新')
    expect(store.detailOpen).toBe(true)
  })

  it('恢复/删除归档本：用本 version；成功后关闭本内视图；STALE 时保留并刷新', async () => {
    const { store, source } = setup()
    const book = makeBookSummary({
      id: 'archived-book',
      title: '已归档本',
      archived: true,
      version: 3,
      childCount: 2,
    })
    source.bookDetailResult = {
      book,
      children: [
        makeItem({ id: 'c1', kind: 'child', title: '一', parentId: book.id }),
        makeItem({ id: 'c2', kind: 'child', title: '二', parentId: book.id }),
      ],
    }
    await store.init(source)
    await store.setTrayTab('archived')
    await store.openArchivedBook('archived-book')

    source.restoreImpl = async () => {
      throw new BoardDataError({ code: 'STALE_VERSION', message: '过期', retryable: false })
    }
    const bookDetailCallsBefore = source.calls.bookDetail
    expect(await store.restoreArchivedBook()).toBe(false)
    expect(store.bookError).toBe('内容已变化，已刷新')
    expect(store.bookOpen).toBe(true)
    expect(source.calls.bookDetail).toBe(bookDetailCallsBefore + 1)

    source.restoreImpl = null
    expect(await store.restoreArchivedBook()).toBe(true)
    expect(source.lastRestoreInput).toEqual({ itemId: 'archived-book', expectedVersion: 3 })
    expect(store.bookOpen).toBe(false)

    await store.openArchivedBook('archived-book')
    expect(await store.deleteArchivedBook()).toBe(true)
    expect(source.lastDeleteInput).toEqual({ itemId: 'archived-book', expectedVersion: 3 })
    expect(store.bookOpen).toBe(false)
  })
})
