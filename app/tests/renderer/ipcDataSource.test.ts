import { describe, expect, it, vi } from 'vitest'

import type { BoardCardDto, BoardSnapshotDto } from '../../src/shared/api'
import { BoardDataError, isBoardDataError } from '../../src/renderer/data/errors'
import {
  createIpcDataSource,
  toBoardViewData,
  unwrapResult,
} from '../../src/renderer/data/ipcDataSource'
import { TEST_DAY, fail, makeBoardItem, makeCard, makeItem, makeMockApi, makeSnapshot, ok } from './testDoubles'

describe('ipcDataSource.getBoard 映射：items[] → itemsById', () => {
  it('按 itemId 建索引，day/cards 原样透传', async () => {
    const { api } = makeMockApi()
    const card = makeCard({ id: 'card-9', itemId: 'item-9' })
    const item = makeItem({ id: 'item-9', bodyMd: '# 板上正文' })
    api.board.get = async () => ok(makeSnapshot(TEST_DAY, [card], [item]))

    const view = await createIpcDataSource(api).getBoard(TEST_DAY)

    expect(view.day).toBe(TEST_DAY)
    expect(view.cards).toEqual([card])
    // board.get 的 items 是 BoardItemDto；makeSnapshot 未显式传按日状态/parentTitle/repeatLabel 时用默认值。
    // 这里保持精确相等，确认映射没有丢失这些字段之外的字段。
    expect(view.itemsById).toEqual({
      'item-9': {
        ...item,
        statusOnDay: 'pending',
        statusChangeDay: null,
        parentTitle: null,
        repeatLabel: null,
      },
    })
  })

  it('按日状态字段原样保留：statusOnDay / statusChangeDay', async () => {
    const { api } = makeMockApi()
    const card = makeCard({ id: 'card-9', itemId: 'item-9' })
    const boardItem = makeBoardItem({
      id: 'item-9',
      statusOnDay: 'done',
      statusChangeDay: '2026-12-11',
    })
    api.board.get = async () => ok(makeSnapshot(TEST_DAY, [card], [boardItem]))

    const view = await createIpcDataSource(api).getBoard(TEST_DAY)

    // 精确相等（不退化 toMatchObject）：映射必须带上按日状态两个字段。
    expect(view.itemsById).toEqual({ 'item-9': boardItem })
    expect(view.itemsById['item-9']?.statusOnDay).toBe('done')
    expect(view.itemsById['item-9']?.statusChangeDay).toBe('2026-12-11')
  })

  it('空 items 得到空 itemsById（不报错、不画假内容）', async () => {
    const { api } = makeMockApi()
    api.board.get = async () => ok(makeSnapshot(TEST_DAY, [], []))
    const view = await createIpcDataSource(api).getBoard(TEST_DAY)
    expect(view.itemsById).toEqual({})
    expect(view.cards).toEqual([])
  })

  it('重复 itemId 以后出现的为准，并对每个重复 id 记一次 warn', async () => {
    const warnings: string[] = []
    const first = makeItem({ id: 'item-dup', bodyMd: '旧正文' })
    const second = makeItem({ id: 'item-dup', bodyMd: '新正文' })
    const snapshot = makeSnapshot(TEST_DAY, [makeCard({ itemId: 'item-dup' })], [first, second])
    const { api } = makeMockApi()
    api.board.get = async () => ok(snapshot)

    const view = await createIpcDataSource(api, { warn: (message) => warnings.push(message) })
      .getBoard(TEST_DAY)

    expect(view.itemsById['item-dup']?.bodyMd).toBe('新正文')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('item-dup')
  })

  it('toBoardViewData 默认用 console.warn 记录重复键', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const item = makeItem({ id: 'item-dup' })
    const snapshot: BoardSnapshotDto = makeSnapshot(TEST_DAY, [], [item, { ...item, bodyMd: '后' }])
    toBoardViewData(snapshot)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})

describe('Result<T> 解包', () => {
  it('成功取 data', () => {
    expect(unwrapResult(ok(42))).toBe(42)
  })

  it('失败抛 BoardDataError 且不吞错', () => {
    const error = new BoardDataError({ code: 'BUSY', message: '数据库忙', retryable: true })
    expect(isBoardDataError(error)).toBe(true)
    expect(() => unwrapResult(fail<number>('BUSY', '数据库忙', true))).toThrow(BoardDataError)
  })

  it('21 个方法成功时都返回解包后的数据', async () => {
    const { api, calls, state } = makeMockApi()
    const source = createIpcDataSource(api)

    expect(await source.today()).toBe(TEST_DAY)
    expect((await source.createPlainNote({ bodyMd: 'x' })).id).toBe('item-1')
    expect(await source.listTray(TEST_DAY)).toHaveLength(1)
    expect((await source.getBoard(TEST_DAY)).itemsById['item-1']?.bodyMd).toBe('替身正文')
    expect((await source.place({ day: TEST_DAY, itemId: 'item-1', x: 0.1, y: 0.1, w: 0.2, h: 0.2 })).id)
      .toBe('card-1')
    expect((await source.move({ cardId: 'card-1', x: 0.4, y: 0.4, expectedVersion: 1 })).version).toBe(2)
    await source.remove({ day: TEST_DAY, itemId: 'item-1' })

    // createTask 原样透传入参并把任务 DTO 解包回来。
    const createdTask = await source.createTask({
      title: '整理错题',
      bodyMd: '正文',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })
    expect(createdTask.kind).toBe('task')
    expect(state.lastCreateTaskInput).toEqual({
      title: '整理错题',
      bodyMd: '正文',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })

    // transition / record / detail：入参透传、返回值解包。
    const transition = await source.transition({
      itemId: 'item-1',
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: 1,
    })
    expect(state.lastTransitionInput).toEqual({
      itemId: 'item-1',
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: 1,
    })
    expect(transition.change.toState).toBe('done')
    expect(transition.item.status).toBe('done')

    const recorded = await source.record({
      itemId: 'item-1',
      workDay: TEST_DAY,
      minutes: 45,
      outcome: '完成第一章',
    })
    expect(state.lastRecordInput?.outcome).toBe('完成第一章')
    expect(recorded.totals).toEqual({ actualMin: 45, workLogCount: 1, plannedMin: 0 })

    const detail = await source.detail('item-1')
    expect(detail.item.id).toBe('item-1')
    expect(detail.workLogs).toHaveLength(1)
    expect(detail.totals.actualMin).toBe(45)

    const updatedDeadline = await source.updateDeadline({
      itemId: 'item-1',
      dueDay: '2027-01-02',
      expectedVersion: 3,
    })
    expect(state.lastUpdateDeadlineInput).toEqual({
      itemId: 'item-1',
      dueDay: '2027-01-02',
      expectedVersion: 3,
    })
    expect(updatedDeadline.dueDay).toBe('2027-01-02')
    expect(updatedDeadline.version).toBe(4)

    // book 域五个方法：入参透传、返回值解包。
    const createdBook = await source.createBook({
      title: '数学复习',
      bodyMd: '期末',
      dueDay: '2026-12-15',
      priority: 3,
      children: ['第一章', '第二章'],
    })
    expect(state.lastCreateBookInput).toEqual({
      title: '数学复习',
      bodyMd: '期末',
      dueDay: '2026-12-15',
      priority: 3,
      children: ['第一章', '第二章'],
    })
    expect(createdBook).toMatchObject({ title: '数学复习', childCount: 2, remainingCount: 2 })

    const addedChild = await source.addBookChild({ bookId: createdBook.id, title: '第三章' })
    expect(state.lastAddChildInput).toEqual({ bookId: createdBook.id, title: '第三章' })
    expect(addedChild).toMatchObject({ kind: 'child', title: '第三章', parentId: createdBook.id })

    const bookTray = await source.listBookTray()
    expect(bookTray).toHaveLength(1)
    expect(bookTray[0]?.childCount).toBe(3)

    const bookDetail = await source.bookDetail(createdBook.id)
    expect(state.lastBookDetailId).toBe(createdBook.id)
    expect(bookDetail.children.map((child) => child.title)).toEqual(['第一章', '第二章', '第三章'])

    const archivedBook = await source.confirmBookDone({
      bookId: createdBook.id,
      expectedVersion: createdBook.version,
      confirmedRemaining: 3,
    })
    expect(state.lastConfirmBookDoneInput).toEqual({
      bookId: createdBook.id,
      expectedVersion: createdBook.version,
      confirmedRemaining: 3,
    })
    expect(archivedBook.archived).toBe(true)
    expect(await source.listBookTray()).toHaveLength(1) // mock 的 listTray 不联动 archived，这里只验解包

    // series 域两条命令：入参透传、返回值解包。
    const createRepeatInput = {
      title: '整理错题',
      priority: 2,
      estimateMin: 15,
      rule: {
        startDay: TEST_DAY,
        untilDay: null,
        frequency: 'daily' as const,
        intervalN: 2,
        weekdays: [] as number[],
      },
    }
    const series = await source.createRepeat(createRepeatInput)
    expect(state.lastCreateRepeatInput).toEqual(createRepeatInput)
    expect(series).toMatchObject({ id: 'series-1', ruleLabel: '每 2 天' })

    await source.skipRepeat({ seriesId: series.id, originDay: TEST_DAY })
    expect(state.lastSkipSeriesInput).toEqual({ seriesId: 'series-1', originDay: TEST_DAY })

    // 归档列表：mock 返回空 DTO，只验解包与计数。
    const archived = await source.listArchived()
    expect(archived).toEqual({ items: [], books: [] })

    // 恢复/删除归档项：入参透传、返回值解包。
    const restored = await source.restore({ itemId: 'archived-1', expectedVersion: 3 })
    expect(state.lastRestoreInput).toEqual({ itemId: 'archived-1', expectedVersion: 3 })
    expect(restored.item.archived).toBe(false)
    expect(restored.change).toBeNull()

    await source.delete({ itemId: 'archived-1', expectedVersion: 4 })
    expect(state.lastDeleteInput).toEqual({ itemId: 'archived-1', expectedVersion: 4 })

    expect(calls).toMatchObject({
      today: 1,
      createPlainNote: 1,
      createTask: 1,
      listTray: 1,
      transition: 1,
      record: 1,
      detail: 1,
      updateDeadline: 1,
      getBoard: 1,
      place: 1,
      move: 1,
      remove: 1,
      bookCreate: 1,
      bookAddChild: 1,
      bookListTray: 2,
      bookDetail: 1,
      bookConfirmDone: 1,
      seriesCreate: 1,
      seriesSkip: 1,
      listArchived: 1,
      restore: 1,
      delete: 1,
    })
  })

  it('任何方法 ok=false 都转成带 code/message/retryable/conflict 的错误', async () => {
    const { api } = makeMockApi()
    const latest = makeCard({ id: 'card-1', version: 7, x: 0.6, y: 0.7 })
    api.board.move = async () => fail('STALE_VERSION', '卡片已被其他操作修改', false, latest)
    const source = createIpcDataSource(api)

    const caught = await source
      .move({ cardId: 'card-1', x: 0.1, y: 0.1, expectedVersion: 1 })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(caught).toBeInstanceOf(BoardDataError)
    if (!isBoardDataError(caught)) throw new Error('应为 BoardDataError')
    expect(caught.code).toBe('STALE_VERSION')
    expect(caught.message).toBe('卡片已被其他操作修改')
    expect(caught.retryable).toBe(false)
    expect(caught.conflict).toEqual(latest)
  })

  it('21 个方法都不吞错（每个都 reject BoardDataError）', async () => {
    const { api } = makeMockApi()
    api.app.today = async () => fail('IO_FAILED', '读失败')
    api.item.createPlainNote = async () => fail('IO_FAILED', '写失败')
    api.item.createTask = async () => fail('IO_FAILED', '写失败')
    api.item.listTray = async () => fail('IO_FAILED', '读失败')
    api.item.transition = async () => fail('IO_FAILED', '写失败')
    api.item.record = async () => fail('IO_FAILED', '写失败')
    api.item.detail = async () => fail('IO_FAILED', '读失败')
    api.item.updateDeadline = async () => fail('STALE_VERSION', '事项版本已变化')
    api.board.get = async () => fail('IO_FAILED', '读失败')
    api.board.place = async () => fail('IO_FAILED', '写失败')
    api.board.move = async () => fail('IO_FAILED', '写失败')
    api.board.remove = async () => fail('IO_FAILED', '写失败')
    api.book.create = async () => fail('IO_FAILED', '写失败')
    api.book.addChild = async () => fail('IO_FAILED', '写失败')
    api.book.listTray = async () => fail('IO_FAILED', '读失败')
    api.book.detail = async () => fail('IO_FAILED', '读失败')
    api.book.confirmDone = async () => fail('IO_FAILED', '写失败')
    api.series.create = async () => fail('IO_FAILED', '写失败')
    api.series.skip = async () => fail('IO_FAILED', '写失败')
    api.item.listArchived = async () => fail('IO_FAILED', '读失败')
    api.item.restore = async () => fail('IO_FAILED', '写失败')
    api.item.delete = async () => fail('IO_FAILED', '写失败')
    const source = createIpcDataSource(api)

    const failures = [
      source.today(),
      source.createPlainNote({ bodyMd: 'x' }),
      source.createTask({ title: '任务' }),
      source.listTray(TEST_DAY),
      source.getBoard(TEST_DAY),
      source.place({ day: TEST_DAY, itemId: 'item-1', x: 0, y: 0, w: 0.2, h: 0.2 }),
      source.move({ cardId: 'card-1', x: 0, y: 0, expectedVersion: 1 }),
      source.remove({ day: TEST_DAY, itemId: 'item-1' }),
      source.transition({ itemId: 'item-1', target: 'done', effectiveDay: TEST_DAY, expectedVersion: 1 }),
      source.record({ itemId: 'item-1', workDay: TEST_DAY, minutes: 10 }),
      source.detail('item-1'),
      source.updateDeadline({ itemId: 'item-1', dueDay: null, expectedVersion: 1 }),
      source.createBook({ title: '数学复习' }),
      source.addBookChild({ bookId: 'book-1', title: '第一章' }),
      source.listBookTray(),
      source.bookDetail('book-1'),
      source.confirmBookDone({ bookId: 'book-1', expectedVersion: 1, confirmedRemaining: 0 }),
      source.createRepeat({
        title: '重复任务',
        rule: {
          startDay: TEST_DAY,
          untilDay: null,
          frequency: 'daily',
          intervalN: 1,
          weekdays: [],
        },
      }),
      source.skipRepeat({ seriesId: 'series-1', originDay: TEST_DAY }),
      source.listArchived(),
      source.restore({ itemId: 'archived-1', expectedVersion: 1 }),
      source.delete({ itemId: 'archived-1', expectedVersion: 1 }),
    ]
    for (const failure of failures) {
      await expect(failure).rejects.toBeInstanceOf(BoardDataError)
    }
  })

  it('错误里带上接口返回的 conflict（最新卡）供 store 回滚', async () => {
    const { api } = makeMockApi()
    const latest: BoardCardDto = makeCard({ version: 3 })
    api.board.move = async () => fail('STALE_VERSION', '过期', false, latest)
    const source = createIpcDataSource(api)
    await expect(
      source.move({ cardId: 'card-1', x: 0.5, y: 0.5, expectedVersion: 1 }),
    ).rejects.toMatchObject({ code: 'STALE_VERSION', conflict: latest })
  })

  it('resizeCard 透传 w/h/expectedVersion，解包服务端夹紧后的坐标尺寸', async () => {
    const { api, calls, state } = makeMockApi()
    api.board.resizeCard = async (input) => {
      state.lastResizeCardInput = input
      return ok(
        makeCard({
          id: input.cardId,
          x: 0.2,
          y: 0.3,
          w: Math.min(input.w, 0.8),
          h: Math.min(input.h, 0.7),
          version: input.expectedVersion + 1,
        }),
      )
    }
    const source = createIpcDataSource(api)
    const card = await source.resizeCard({
      cardId: 'card-1',
      w: 0.9,
      h: 0.9,
      expectedVersion: 2,
    })
    expect(calls.resizeCard).toBeGreaterThanOrEqual(0)
    expect(state.lastResizeCardInput).toEqual({
      cardId: 'card-1',
      w: 0.9,
      h: 0.9,
      expectedVersion: 2,
    })
    expect(card.x).toBe(0.2)
    expect(card.y).toBe(0.3)
    expect(card.w).toBe(0.8)
    expect(card.h).toBe(0.7)
    expect(card.version).toBe(3)
  })
})
