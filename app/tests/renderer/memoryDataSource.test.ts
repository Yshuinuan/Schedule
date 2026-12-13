import { describe, expect, it } from 'vitest'

import type { Day, ItemDto, RepeatRuleDto } from '../../src/shared/api'
import { createMemoryDataSource } from '../../src/renderer/data/memoryDataSource'

const TODAY: Day = '2026-12-10'
const YESTERDAY: Day = '2026-12-09'

function makeSource() {
  return createMemoryDataSource({ storage: null, today: () => TODAY })
}

describe('memoryDataSource：today / createPlainNote / listTray', () => {
  it('today 返回注入的本地日期', async () => {
    expect(await makeSource().today()).toBe(TODAY)
  })

  it('新建普通便签：kind、正文、标题、框顺序、来源日', async () => {
    const source = makeSource()
    const item = await source.createPlainNote({ bodyMd: '第一行\n第二行' })
    expect(item.kind).toBe('plain')
    expect(item.bodyMd).toBe('第一行\n第二行')
    expect(item.title).toBe('第一行')
    expect(item.originDay).toBe(TODAY)
    expect(item.trayOrder).toBe(1)
    expect(item.version).toBe(1)

    const tray = await source.listTray(TODAY)
    expect(tray.map((entry) => entry.id)).toEqual([item.id])
  })

  it('空正文拒绝创建', async () => {
    await expect(makeSource().createPlainNote({ bodyMd: '  \n ' })).rejects.toThrow('正文不能为空')
  })

  it('普通便签标题取正文首行并去掉标记', async () => {
    const source = makeSource()
    const item = await source.createPlainNote({ bodyMd: '# **期末复习**\n正文' })
    expect(item.title).toBe('期末复习')
  })
})

describe('memoryDataSource：createTask（独立任务）', () => {
  it('任务字段完整落库：kind/title/body/due/priority/estimate/trayOrder', async () => {
    const source = makeSource()
    const item = await source.createTask({
      title: '  整理 Java 错题  ',
      bodyMd: '# 第一章',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })
    expect(item.kind).toBe('task')
    expect(item.title).toBe('整理 Java 错题')
    expect(item.bodyMd).toBe('# 第一章')
    expect(item.dueDay).toBe('2026-12-15')
    expect(item.priority).toBe(3)
    expect(item.estimateMin).toBe(120)
    expect(item.status).toBe('pending')
    expect(item.archived).toBe(false)
    expect(item.originDay).toBe(TODAY)
    expect(item.trayOrder).toBe(1)

    const tray = await source.listTray(TODAY)
    expect(tray.map((entry) => entry.id)).toEqual([item.id])
  })

  it('可选字段缺省：body 空串、dueDay null、priority 0、estimateMin null', async () => {
    const source = makeSource()
    const item = await source.createTask({ title: '只填任务名' })
    expect(item.bodyMd).toBe('')
    expect(item.dueDay).toBeNull()
    expect(item.priority).toBe(0)
    expect(item.estimateMin).toBeNull()
  })

  it('任务与普通便签混排时按 trayOrder 递增', async () => {
    const source = makeSource()
    const plain = await source.createPlainNote({ bodyMd: '普通' })
    const task = await source.createTask({ title: '任务' })
    expect(plain.trayOrder).toBe(1)
    expect(task.trayOrder).toBe(2)
    expect((await source.listTray(TODAY)).map((entry) => entry.id)).toEqual([plain.id, task.id])
  })

  it('任务上板后从框消失，getBoard 带回 estimateMin 等属性', async () => {
    const source = makeSource()
    const task = await source.createTask({
      title: '上板任务',
      dueDay: '2026-12-20',
      priority: 2,
      estimateMin: 30,
    })
    await source.place({ day: TODAY, itemId: task.id, x: 0.2, y: 0.2, w: 0.24, h: 0.28 })
    expect(await source.listTray(TODAY)).toHaveLength(0)
    const view = await source.getBoard(TODAY)
    expect(view.itemsById[task.id]).toMatchObject({
      kind: 'task',
      title: '上板任务',
      dueDay: '2026-12-20',
      priority: 2,
      estimateMin: 30,
    })
  })

  it('任务名空/超 200 字拒绝', async () => {
    const source = makeSource()
    await expect(source.createTask({ title: '   ' })).rejects.toThrow('任务名不能为空')
    await expect(source.createTask({ title: '字'.repeat(201) })).rejects.toThrow('任务名最多 200 字')
  })

  it('截止/优先级/预计非法值拒绝', async () => {
    const source = makeSource()
    await expect(source.createTask({ title: 'a', dueDay: '2026-02-30' })).rejects.toThrow(
      '截止日期不合法',
    )
    await expect(source.createTask({ title: 'a', priority: 4 })).rejects.toThrow('优先级取值不合法')
    await expect(source.createTask({ title: 'a', estimateMin: 0 })).rejects.toThrow('预计工作量')
    await expect(source.createTask({ title: 'a', estimateMin: 1.5 })).rejects.toThrow('预计工作量')
    await expect(source.createTask({ title: 'a', estimateMin: -5 })).rejects.toThrow('预计工作量')
  })
})

describe('memoryDataSource：place / move / remove', () => {
  it('放置后从框消失、进入板面；重复放置命中原卡', async () => {
    const source = makeSource()
    const item = await source.createPlainNote({ bodyMd: '放置' })
    const first = await source.place({ day: TODAY, itemId: item.id, x: 0.2, y: 0.3, w: 0.24, h: 0.28 })
    const again = await source.place({ day: TODAY, itemId: item.id, x: 0.5, y: 0.5, w: 0.24, h: 0.28 })
    expect(again.id).toBe(first.id)
    expect((await source.getBoard(TODAY)).cards).toHaveLength(1)
    expect(await source.listTray(TODAY)).toHaveLength(0)
  })

  it('后放置的卡 zOrder 更大（重叠时在上）', async () => {
    const source = makeSource()
    const a = await source.createPlainNote({ bodyMd: 'A' })
    const b = await source.createPlainNote({ bodyMd: 'B' })
    const cardA = await source.place({ day: TODAY, itemId: a.id, x: 0, y: 0, w: 0.2, h: 0.2 })
    const cardB = await source.place({ day: TODAY, itemId: b.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    expect(cardB.zOrder).toBeGreaterThan(cardA.zOrder)
    expect((await source.getBoard(TODAY)).cards.map((card) => card.id)).toEqual([cardA.id, cardB.id])
  })

  it('getBoard 返回卡片对应正文（视图模型 itemsById）', async () => {
    const source = makeSource()
    const item = await source.createPlainNote({ bodyMd: '# 板上正文' })
    await source.place({ day: TODAY, itemId: item.id, x: 0.2, y: 0.2, w: 0.24, h: 0.28 })
    const view = await source.getBoard(TODAY)
    expect(view.day).toBe(TODAY)
    expect(view.cards).toHaveLength(1)
    expect(view.itemsById[item.id]?.bodyMd).toBe('# 板上正文')
  })

  it('写入时夹紧坐标，卡边不出板', async () => {
    const source = makeSource()
    const item = await source.createPlainNote({ bodyMd: '夹紧' })
    const card = await source.place({ day: TODAY, itemId: item.id, x: -0.5, y: 2, w: 0.9, h: 0.5 })
    expect(card.x).toBe(0)
    expect(card.y).toBe(0.5)
  })

  it('move 更新坐标与版本；旧版本拒绝', async () => {
    const source = makeSource()
    const item = await source.createPlainNote({ bodyMd: '移动' })
    const card = await source.place({ day: TODAY, itemId: item.id, x: 0.2, y: 0.2, w: 0.24, h: 0.28 })
    const moved = await source.move({ cardId: card.id, x: 0.5, y: 0.1, expectedVersion: card.version })
    expect(moved.x).toBe(0.5)
    expect(moved.y).toBe(0.1)
    expect(moved.version).toBe(card.version + 1)
    await expect(
      source.move({ cardId: card.id, x: 0, y: 0, expectedVersion: card.version }),
    ).rejects.toThrow('已在别处更新')
  })

  it('move 夹紧到卡边', async () => {
    const source = makeSource()
    const item = await source.createPlainNote({ bodyMd: '夹紧移动' })
    const card = await source.place({ day: TODAY, itemId: item.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })
    const moved = await source.move({ cardId: card.id, x: -1, y: 2, expectedVersion: card.version })
    expect(moved.x).toBe(0)
    expect(moved.y).toBe(0.8)
  })

  it('收纳后事项回框末位', async () => {
    const source = makeSource()
    const a = await source.createPlainNote({ bodyMd: 'A' })
    const b = await source.createPlainNote({ bodyMd: 'B' })
    await source.place({ day: TODAY, itemId: a.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await source.remove({ day: TODAY, itemId: a.id })
    const tray = await source.listTray(TODAY)
    expect(tray.map((item) => item.id)).toEqual([b.id, a.id])
  })

  it('不同日期的板面互相独立', async () => {
    const source = makeSource()
    const item = await source.createPlainNote({ bodyMd: '跨日' })
    await source.place({ day: TODAY, itemId: item.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })
    expect((await source.getBoard(YESTERDAY)).cards).toHaveLength(0)
    expect((await source.listTray(YESTERDAY)).map((entry) => entry.id)).toEqual([item.id])
    expect((await source.getBoard(TODAY)).cards).toHaveLength(1)
  })
})

describe('memoryDataSource：localStorage 持久化（刷新恢复）', () => {
  it('新实例读回同一板面、坐标与版本', async () => {
    const storageKey = 'test.board.stage1.persist'
    localStorage.removeItem(storageKey)
    const first = createMemoryDataSource({ storageKey, today: () => TODAY })
    const item = await first.createPlainNote({ bodyMd: '刷新后仍在' })
    const placed = await first.place({
      day: TODAY,
      itemId: item.id,
      x: 0.2,
      y: 0.3,
      w: 0.24,
      h: 0.28,
    })
    await first.move({ cardId: placed.id, x: 0.5, y: 0.4, expectedVersion: placed.version })

    // 模拟刷新页面：同一 localStorage 键上新建一个数据源实例。
    const second = createMemoryDataSource({ storageKey, today: () => TODAY })
    const view = await second.getBoard(TODAY)
    expect(view.cards).toHaveLength(1)
    expect(view.cards[0].x).toBe(0.5)
    expect(view.cards[0].y).toBe(0.4)
    expect(view.cards[0].version).toBe(2)
    expect(view.itemsById[item.id]?.bodyMd).toBe('刷新后仍在')
    expect(await second.listTray(TODAY)).toHaveLength(0)

    localStorage.removeItem(storageKey)
  })

  it('独立任务的属性与正文在新实例中读回一致', async () => {
    const storageKey = 'test.board.stage1.persist-task'
    localStorage.removeItem(storageKey)
    const first = createMemoryDataSource({ storageKey, today: () => TODAY })
    const task = await first.createTask({
      title: '重启后仍在',
      bodyMd: '任务正文',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })
    await first.place({ day: TODAY, itemId: task.id, x: 0.3, y: 0.3, w: 0.2, h: 0.25 })

    const second = createMemoryDataSource({ storageKey, today: () => TODAY })
    const view = await second.getBoard(TODAY)
    expect(view.cards).toHaveLength(1)
    expect(view.itemsById[task.id]).toMatchObject({
      kind: 'task',
      title: '重启后仍在',
      bodyMd: '任务正文',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })

    localStorage.removeItem(storageKey)
  })
})

describe('memoryDataSource：按日状态 / transition / record / detail', () => {
  const TOMORROW: Day = '2026-12-11'

  it('完成后按日状态：今天 done、昨天 pending；statusChangeDay 为发生日', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '跨日任务' })
    await source.place({ day: TODAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await source.place({ day: YESTERDAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    const result = await source.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: task.version,
    })
    expect(result.change).toMatchObject({
      fromState: 'pending',
      toState: 'done',
      effectiveDay: TODAY,
    })
    expect(result.item).toMatchObject({ status: 'done', archived: true, version: 2 })

    const todayView = await source.getBoard(TODAY)
    const yesterdayView = await source.getBoard(YESTERDAY)
    expect(todayView.itemsById[task.id]).toMatchObject({
      statusOnDay: 'done',
      statusChangeDay: TODAY,
    })
    expect(yesterdayView.itemsById[task.id]).toMatchObject({
      statusOnDay: 'pending',
      statusChangeDay: null,
    })
    // 完成后归档，便签框里不再出现。
    expect(await source.listTray(TODAY)).toHaveLength(0)
  })

  it('记录投入：汇总为分钟和、次数正确；0 与 null 可区分；detail 按发生日升序', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '记投入' })
    await source.record({ itemId: task.id, workDay: YESTERDAY, minutes: 60, outcome: '昨天做的' })
    await source.record({ itemId: task.id, workDay: TODAY, minutes: 45, outcome: '今天做的' })
    const third = await source.record({
      itemId: task.id,
      workDay: TODAY,
      minutes: null,
      outcome: '只写复盘',
    })
    expect(third.totals).toEqual({ actualMin: 105, workLogCount: 3, plannedMin: 0 })

    const detail = await source.detail(task.id)
    expect(detail.totals).toEqual({ actualMin: 105, workLogCount: 3, plannedMin: 0 })
    expect(detail.workLogs.map((workLog) => workLog.workDay)).toEqual([YESTERDAY, TODAY, TODAY])
    expect(detail.workLogs[1]?.minutes).toBe(45)
    expect(detail.workLogs[2]?.minutes).toBeNull()

    const zero = await source.record({ itemId: task.id, workDay: TODAY, minutes: 0 })
    expect(zero.workLog.minutes).toBe(0)
    expect(zero.totals.actualMin).toBe(105)
  })

  it('撤销完成：回 pending、取消归档、投入保留；reversesId 指向前一条变更', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '撤销' })
    await source.place({ day: TODAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await source.record({ itemId: task.id, workDay: TODAY, minutes: 60 })
    const done = await source.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: task.version,
    })
    const undone = await source.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TODAY,
      expectedVersion: done.item.version,
    })
    expect(undone.change.reversesId).toBe(done.change.id)
    expect(undone.item).toMatchObject({ status: 'pending', archived: false })

    const detail = await source.detail(task.id)
    expect(detail.item.status).toBe('pending')
    expect(detail.totals).toEqual({ actualMin: 60, workLogCount: 1, plannedMin: 0 })
    expect(detail.changes.map((change) => change.toState)).toEqual(['done', 'pending'])
    const view = await source.getBoard(TODAY)
    expect(view.itemsById[task.id]?.statusOnDay).toBe('pending')
  })

  it('取消任务 → 当日 cancelled；恢复后回 pending', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '取消' })
    await source.place({ day: TODAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    const cancelled = await source.transition({
      itemId: task.id,
      target: 'cancelled',
      effectiveDay: TODAY,
      expectedVersion: task.version,
    })
    let view = await source.getBoard(TODAY)
    expect(view.itemsById[task.id]?.statusOnDay).toBe('cancelled')
    const restored = await source.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TODAY,
      expectedVersion: cancelled.item.version,
    })
    expect(restored.item.status).toBe('pending')
    view = await source.getBoard(TODAY)
    expect(view.itemsById[task.id]?.statusOnDay).toBe('pending')
  })

  it('校验：未来发生日 / 状态未变化 / 版本过期 / 普通便签 / 记录全空或分钟非法', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '校验' })
    await expect(
      source.transition({
        itemId: task.id,
        target: 'done',
        effectiveDay: TOMORROW,
        expectedVersion: 1,
      }),
    ).rejects.toThrow('未来')
    await expect(
      source.transition({
        itemId: task.id,
        target: 'pending',
        effectiveDay: TODAY,
        expectedVersion: 1,
      }),
    ).rejects.toThrow('状态未变化')
    await expect(
      source.transition({
        itemId: task.id,
        target: 'done',
        effectiveDay: TODAY,
        expectedVersion: 99,
      }),
    ).rejects.toThrow('已在别处更新')

    const plain = await source.createPlainNote({ bodyMd: '普通' })
    await expect(
      source.transition({
        itemId: plain.id,
        target: 'done',
        effectiveDay: TODAY,
        expectedVersion: 1,
      }),
    ).rejects.toThrow('独立任务')

    await expect(
      source.record({ itemId: task.id, workDay: TODAY, minutes: null, outcome: '   ' }),
    ).rejects.toThrow('至少填写')
    await expect(source.record({ itemId: task.id, workDay: TODAY, minutes: -1 })).rejects.toThrow(
      '分钟',
    )
    await expect(source.record({ itemId: task.id, workDay: TOMORROW, minutes: 10 })).rejects.toThrow(
      '未来',
    )
  })

  it('历史补记 done：昨天与今天都是 done，statusChangeDay 都是昨天（P1d 折叠语义）', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '补记' })
    await source.place({ day: TODAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await source.place({ day: YESTERDAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await source.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: YESTERDAY,
      expectedVersion: task.version,
    })
    const todayView = await source.getBoard(TODAY)
    const yesterdayView = await source.getBoard(YESTERDAY)
    expect(yesterdayView.itemsById[task.id]).toMatchObject({
      statusOnDay: 'done',
      statusChangeDay: YESTERDAY,
    })
    // 折叠 effective_day <= 当日：昨天补记完成后，今天同样是 done。
    expect(todayView.itemsById[task.id]).toMatchObject({
      statusOnDay: 'done',
      statusChangeDay: YESTERDAY,
    })
  })

  it('事件全部晚于某日时回退到最早一条的 from_state（今天完成不倒推历史）', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '不倒推' })
    await source.place({ day: YESTERDAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await source.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: task.version,
    })
    const yesterdayView = await source.getBoard(YESTERDAY)
    expect(yesterdayView.itemsById[task.id]).toMatchObject({
      statusOnDay: 'pending',
      statusChangeDay: null,
    })
  })

  it('取消不改 archived：取消后仍在便签框；恢复后回 pending', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '不归档取消' })
    const cancelled = await source.transition({
      itemId: task.id,
      target: 'cancelled',
      effectiveDay: TODAY,
      expectedVersion: task.version,
    })
    expect(cancelled.item).toMatchObject({ status: 'cancelled', archived: false })
    // 未归档 → 未上板时仍会出现在便签框（与 P1d 字面语义一致）。
    expect((await source.listTray(TODAY)).map((item) => item.id)).toContain(task.id)

    await source.place({ day: TODAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    const restored = await source.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TODAY,
      expectedVersion: cancelled.item.version,
    })
    expect(restored.item).toMatchObject({ status: 'pending', archived: false })
    expect((await source.getBoard(TODAY)).itemsById[task.id]?.statusOnDay).toBe('pending')
  })

  it('detail 读模型失败：事项不存在时 reject', async () => {
    const source = makeSource()
    await expect(source.detail('missing-item')).rejects.toThrow('事项不存在')
  })
})

describe('memoryDataSource：便签本与子任务', () => {
  it('建本：快速列表 3 项 → 计数/汇总正确，子任务不进平铺区，本在框列表', async () => {
    const source = makeSource()
    const book = await source.createBook({
      title: '数学复习',
      bodyMd: '期末',
      dueDay: '2026-12-15',
      priority: 3,
      children: ['第一章', '第二章', '第三章'],
    })
    expect(book).toMatchObject({
      title: '数学复习',
      dueDay: '2026-12-15',
      priority: 3,
      childCount: 3,
      doneCount: 0,
      cancelledCount: 0,
      remainingCount: 3,
      estimateMinTotal: null,
      actualMinTotal: 0,
      archived: false,
    })

    const trayBooks = await source.listBookTray()
    expect(trayBooks.map((item) => item.id)).toEqual([book.id])
    // 子任务与本都不出现在单张便签的平铺列表。
    expect(await source.listTray(TODAY)).toHaveLength(0)

    const detail = await source.bookDetail(book.id)
    expect(detail.children.map((child) => child.title)).toEqual(['第一章', '第二章', '第三章'])
    expect(detail.children.every((child) => child.kind === 'child' && child.parentId === book.id)).toBe(true)
    expect(detail.book.childCount).toBe(3)
  })

  it('计数口径：done/cancelled/remaining，取消不计入 remaining；投入合计先按子任务聚合', async () => {
    const source = makeSource()
    const book = await source.createBook({ title: '数学复习', children: ['A', 'B', 'C'] })
    const detail = await source.bookDetail(book.id)
    const [a, b] = detail.children
    if (!a || !b) throw new Error('缺少子任务')

    await source.transition({
      itemId: a.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: a.version,
    })
    await source.transition({
      itemId: b.id,
      target: 'cancelled',
      effectiveDay: TODAY,
      expectedVersion: b.version,
    })
    // A 两条投入 30+45，B 一条 20：合计 95，不能乘成 140/190。
    await source.record({ itemId: a.id, workDay: TODAY, minutes: 30 })
    await source.record({ itemId: a.id, workDay: TODAY, minutes: 45 })
    await source.record({ itemId: b.id, workDay: TODAY, minutes: 20 })

    const summary = (await source.listBookTray())[0]
    expect(summary).toMatchObject({
      childCount: 3,
      doneCount: 1,
      cancelledCount: 1,
      remainingCount: 1,
      actualMinTotal: 95,
    })
  })

  it('子任务上板：getBoard 带真实本名 parentTitle；子任务不回平铺区；remove 后本详情仍保留', async () => {
    const source = makeSource()
    const book = await source.createBook({ title: '数学复习', children: ['第一章'] })
    const child = (await source.bookDetail(book.id)).children[0]
    if (!child) throw new Error('缺少子任务')

    await source.place({ day: TODAY, itemId: child.id, x: 0.2, y: 0.2, w: 0.2, h: 0.25 })
    const view = await source.getBoard(TODAY)
    expect(view.itemsById[child.id]).toMatchObject({
      kind: 'child',
      title: '第一章',
      parentTitle: '数学复习',
    })
    expect(await source.listTray(TODAY)).toHaveLength(0)

    await source.remove({ day: TODAY, itemId: child.id })
    expect((await source.bookDetail(book.id)).children).toHaveLength(1)
    expect(await source.listTray(TODAY)).toHaveLength(0)
  })

  it('追加子任务：详情尾部追加、计数增加；归档后拒绝追加', async () => {
    const source = makeSource()
    const book = await source.createBook({ title: '数学复习', children: ['第一章'] })
    const added = await source.addBookChild({ bookId: book.id, title: '  第二章  ' })
    expect(added).toMatchObject({ kind: 'child', title: '第二章', parentId: book.id })
    const detail = await source.bookDetail(book.id)
    expect(detail.children.map((child) => child.title)).toEqual(['第一章', '第二章'])
    expect(detail.book.childCount).toBe(2)
    expect(detail.book.remainingCount).toBe(2)
  })

  it('整本确认：remaining 对账不一致拒绝；一致则归档（本从框消失、子任务仍在详情）', async () => {
    const source = makeSource()
    const book = await source.createBook({ title: '数学复习', children: ['A', 'B'] })
    const detail = await source.bookDetail(book.id)

    await expect(
      source.confirmBookDone({
        bookId: book.id,
        expectedVersion: detail.book.version,
        confirmedRemaining: 1,
      }),
    ).rejects.toThrow('已变化')
    expect((await source.listBookTray()).map((item) => item.id)).toEqual([book.id])

    const archived = await source.confirmBookDone({
      bookId: book.id,
      expectedVersion: detail.book.version,
      confirmedRemaining: 2,
    })
    expect(archived.archived).toBe(true)
    expect(await source.listBookTray()).toHaveLength(0)
    expect((await source.bookDetail(book.id)).children).toHaveLength(2)
    await expect(source.addBookChild({ bookId: book.id, title: 'C' })).rejects.toThrow('已归档')
  })

  it('book 不能上板、不能单独改状态；child 可以完成/取消/撤销', async () => {
    const source = makeSource()
    const book = await source.createBook({ title: '数学复习', children: ['A'] })
    const child = (await source.bookDetail(book.id)).children[0]
    if (!child) throw new Error('缺少子任务')
    const bookItem = (await source.listBookTray())[0]
    if (!bookItem) throw new Error('缺少本')
    const bookVersion = bookItem.version

    await expect(
      source.place({ day: TODAY, itemId: book.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
    ).rejects.toThrow('不能整体')
    await expect(
      source.transition({
        itemId: book.id,
        target: 'done',
        effectiveDay: TODAY,
        expectedVersion: bookVersion,
      }),
    ).rejects.toThrow('只能整本确认')

    const done = await source.transition({
      itemId: child.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: child.version,
    })
    expect(done.item.status).toBe('done')
    const undone = await source.transition({
      itemId: child.id,
      target: 'pending',
      effectiveDay: TODAY,
      expectedVersion: done.item.version,
    })
    expect(undone.item.status).toBe('pending')
  })

  it('子任务名与快速列表校验：空名/超长/超 50 项拒绝', async () => {
    const source = makeSource()
    await expect(source.createBook({ title: '数学复习', children: ['  '] })).rejects.toThrow('不能为空')
    await expect(source.createBook({ title: '数学复习', children: ['字'.repeat(201)] })).rejects.toThrow(
      '200',
    )
    await expect(
      source.createBook({
        title: '数学复习',
        children: Array.from({ length: 51 }, (_, index) => `子${index}`),
      }),
    ).rejects.toThrow('50')
    const book = await source.createBook({ title: '数学复习' })
    await expect(source.addBookChild({ bookId: book.id, title: ' ' })).rejects.toThrow('不能为空')
  })
})

describe('memoryDataSource：重复任务（物化 / skip）', () => {
  function dailyRule(overrides: Partial<RepeatRuleDto> = {}): RepeatRuleDto {
    return {
      startDay: TODAY,
      untilDay: null,
      frequency: 'daily',
      intervalN: 1,
      weekdays: [],
      ...overrides,
    }
  }

  it('建每日规则：立刻物化起始日实例，getBoard 带 repeatLabel；不重复生成', async () => {
    const source = makeSource()
    const series = await source.createRepeat({
      title: '整理错题',
      bodyMd: '每天 10 分钟',
      priority: 2,
      estimateMin: 15,
      rule: dailyRule(),
    })
    expect(series).toMatchObject({ kind: 'task', ruleLabel: '每日', version: 1 })
    expect(series.rule).toMatchObject({ frequency: 'daily', intervalN: 1, weekdays: [] })

    const first = await source.getBoard(TODAY)
    const instances = Object.values(first.itemsById).filter((item) => item.kind === 'repeat')
    expect(instances).toHaveLength(1)
    expect(instances[0]).toMatchObject({
      title: '整理错题',
      seriesId: series.id,
      originDay: TODAY,
      repeatLabel: '每日',
      priority: 2,
      estimateMin: 15,
    })
    expect(first.cards).toHaveLength(1)

    // 幂等：再访问三次仍只有一条实例。
    await source.getBoard(TODAY)
    await source.getBoard(TODAY)
    const third = await source.getBoard(TODAY)
    expect(Object.values(third.itemsById).filter((item) => item.kind === 'repeat')).toHaveLength(1)
    expect(third.cards).toHaveLength(1)
    // 重复实例不进便签框。
    expect(await source.listTray(TODAY)).toHaveLength(0)
  })

  it('每 2 天：只在起始日、+2 天生成', async () => {
    const source = makeSource()
    await source.createRepeat({ title: '隔天', rule: dailyRule({ intervalN: 2 }) })
    expect((await source.getBoard(TODAY)).cards).toHaveLength(1)
    expect((await source.getBoard('2026-12-11')).cards).toHaveLength(0)
    expect((await source.getBoard('2026-12-12')).cards).toHaveLength(1)
    expect((await source.getBoard('2026-12-13')).cards).toHaveLength(0)
  })

  it('每周一、三：只在对应星期生成，规则标签为「每周一、三」', async () => {
    const source = makeSource()
    await source.createRepeat({
      title: '周报',
      rule: {
        startDay: '2026-12-14',
        untilDay: null,
        frequency: 'weekly',
        intervalN: 1,
        weekdays: [1, 3],
      },
    })
    // 起始日 12-14 是周一 → 当天到期；周二不到期；周三到期；下一周周一、周三仍到期。
    const monday = await source.getBoard('2026-12-14')
    expect(Object.values(monday.itemsById)[0]).toMatchObject({ repeatLabel: '每周一、三' })
    expect((await source.getBoard('2026-12-15')).cards).toHaveLength(0)
    expect((await source.getBoard('2026-12-16')).cards).toHaveLength(1)
    expect((await source.getBoard('2026-12-21')).cards).toHaveLength(1)
    expect((await source.getBoard('2026-12-23')).cards).toHaveLength(1)
  })

  it('skip：删除当天实例且不再生成；其它日期不受影响；重复 skip 幂等', async () => {
    const source = makeSource()
    const series = await source.createRepeat({ title: '每日', rule: dailyRule() })
    const todayView = await source.getBoard(TODAY)
    const instance = Object.values(todayView.itemsById)[0]
    if (!instance) throw new Error('缺少实例')

    await source.skipRepeat({ seriesId: series.id, originDay: TODAY })
    expect((await source.getBoard(TODAY)).cards).toHaveLength(0)
    expect((await source.getBoard('2026-12-11')).cards).toHaveLength(1)

    // 幂等：再次跳过同一天仍成功。
    await expect(
      source.skipRepeat({ seriesId: series.id, originDay: TODAY }),
    ).resolves.toBeUndefined()
    expect((await source.getBoard(TODAY)).cards).toHaveLength(0)
  })

  it('untilDay 边界：结束日含、之后不再生成', async () => {
    const source = makeSource()
    await source.createRepeat({ title: '限时', rule: dailyRule({ untilDay: '2026-12-11' }) })
    expect((await source.getBoard(TODAY)).cards).toHaveLength(1)
    expect((await source.getBoard('2026-12-11')).cards).toHaveLength(1)
    expect((await source.getBoard('2026-12-12')).cards).toHaveLength(0)
  })

  it('重复实例可完成：今天完成不影响明天另一条实例（archived 恒 false）', async () => {
    const source = makeSource()
    await source.createRepeat({ title: '每日', rule: dailyRule() })
    const todayView = await source.getBoard(TODAY)
    const todayInstance = Object.values(todayView.itemsById).find((item) => item.originDay === TODAY)
    if (!todayInstance) throw new Error('缺少今天的实例')
    const tomorrowView = await source.getBoard('2026-12-11')
    const tomorrowInstance = Object.values(tomorrowView.itemsById).find(
      (item) => item.originDay === '2026-12-11',
    )
    if (!tomorrowInstance) throw new Error('缺少明天的实例')

    const done = await source.transition({
      itemId: todayInstance.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: todayInstance.version,
    })
    expect(done.item.status).toBe('done')
    expect(done.item.archived).toBe(false)

    const todayAfter = await source.getBoard(TODAY)
    expect(todayAfter.itemsById[todayInstance.id]?.statusOnDay).toBe('done')
    // 明天那条实例互不影响。
    const tomorrowAfter = await source.getBoard('2026-12-11')
    expect(tomorrowAfter.itemsById[tomorrowInstance.id]?.statusOnDay).toBe('pending')
    expect(tomorrowAfter.itemsById[tomorrowInstance.id]?.status).toBe('pending')
  })

  it('规则校验：间隔 0 / daily 带星期 / weekly 空星期 / 结束日早于起始日 / 星期越界或重复', async () => {
    const source = makeSource()
    await expect(
      source.createRepeat({ title: 'x', rule: dailyRule({ intervalN: 0 }) }),
    ).rejects.toThrow('间隔')
    await expect(
      source.createRepeat({ title: 'x', rule: dailyRule({ weekdays: [1] }) }),
    ).rejects.toThrow('不能指定星期')
    await expect(
      source.createRepeat({
        title: 'x',
        rule: { ...dailyRule(), frequency: 'weekly', weekdays: [] },
      }),
    ).rejects.toThrow('至少选择')
    await expect(
      source.createRepeat({
        title: 'x',
        rule: { ...dailyRule(), untilDay: '2026-12-09' },
      }),
    ).rejects.toThrow('结束日期')
    await expect(
      source.createRepeat({
        title: 'x',
        rule: { ...dailyRule(), frequency: 'weekly', weekdays: [1, 1] },
      }),
    ).rejects.toThrow('重复')
    await expect(
      source.createRepeat({
        title: 'x',
        rule: { ...dailyRule(), frequency: 'weekly', weekdays: [7] },
      }),
    ).rejects.toThrow('0–6')
    await expect(
      source.createRepeat({ title: '   ', rule: dailyRule() }),
    ).rejects.toThrow('任务名')
  })
})

describe('memoryDataSource：归档列表（只读）', () => {
  it('初始为空；完成的任务进 items，整本归档进 books，普通便签与重复实例不进', async () => {
    const source = makeSource()
    expect(await source.listArchived()).toEqual({ items: [], books: [] })

    const task = await source.createTask({ title: '完成任务' })
    await source.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: task.version,
    })
    await source.createPlainNote({ bodyMd: '普通便签' })
    await source.createRepeat({
      title: '每日',
      rule: { startDay: TODAY, untilDay: null, frequency: 'daily', intervalN: 1, weekdays: [] },
    })
    await source.getBoard(TODAY)

    const book = await source.createBook({ title: '归档本', children: ['子任务'] })
    const detail = await source.bookDetail(book.id)
    await source.confirmBookDone({
      bookId: book.id,
      expectedVersion: detail.book.version,
      confirmedRemaining: detail.book.remainingCount,
    })

    const archived = await source.listArchived()
    expect(archived.items.map((item) => item.title)).toEqual(['完成任务'])
    expect(archived.books.map((summary) => summary.title)).toEqual(['归档本'])
    expect(archived.items.every((item) => item.archived)).toBe(true)
    expect(archived.books[0]?.archived).toBe(true)
  })

  it('items/books 均按 version 倒序', async () => {
    const source = makeSource()
    const a = await source.createTask({ title: 'A' })
    const b = await source.createTask({ title: 'B' })
    // A 完成（v2），B 完成→撤销→再完成（v4），B 更新更晚。
    await source.transition({
      itemId: a.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: a.version,
    })
    const bDone = await source.transition({
      itemId: b.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: b.version,
    })
    const bUndone = await source.transition({
      itemId: b.id,
      target: 'pending',
      effectiveDay: TODAY,
      expectedVersion: bDone.item.version,
    })
    await source.transition({
      itemId: b.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: bUndone.item.version,
    })

    const archived = await source.listArchived()
    expect(archived.items.map((item) => item.title)).toEqual(['B', 'A'])
    expect(archived.items[0]?.version ?? 0).toBeGreaterThan(archived.items[1]?.version ?? 0)
  })
})

describe('memoryDataSource：归档恢复与删除', () => {
  async function archivedTask(source: ReturnType<typeof makeSource>): Promise<ItemDto> {
    const task = await source.createTask({ title: '归档任务' })
    await source.record({ itemId: task.id, workDay: TODAY, minutes: 45, outcome: '做了一半' })
    await source.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: task.version,
    })
    const detail = await source.detail(task.id)
    return detail.item
  }

  it('恢复已完成任务：archived=false、状态回 pending、change 记从归档恢复；投入保留且回框', async () => {
    const source = makeSource()
    const archived = await archivedTask(source)
    const restored = await source.restore({
      itemId: archived.id,
      expectedVersion: archived.version,
    })

    expect(restored.item).toMatchObject({
      archived: false,
      status: 'pending',
      version: archived.version + 1,
    })
    expect(restored.change).toMatchObject({
      fromState: 'done',
      toState: 'pending',
      effectiveDay: TODAY,
      reason: '从归档恢复',
      reversesId: null,
    })

    const detail = await source.detail(archived.id)
    expect(detail.item.status).toBe('pending')
    expect(detail.totals.actualMin).toBe(45)
    expect(detail.workLogs).toHaveLength(1)
    expect(await source.listArchived()).toEqual({ items: [], books: [] })
    expect((await source.listTray(TODAY)).map((item) => item.id)).toContain(archived.id)
  })

  it('恢复未归档项/版本过期都拒绝且不改库', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '活动任务' })
    await expect(
      source.restore({ itemId: task.id, expectedVersion: task.version }),
    ).rejects.toThrow('只有已归档')
    const archived = await archivedTask(source)
    await expect(
      source.restore({ itemId: archived.id, expectedVersion: archived.version + 99 }),
    ).rejects.toThrow('别处更新')
    expect((await source.listArchived()).items).toHaveLength(1)
  })

  it('删除已归档任务：卡片（多日）/状态变更/投入全部级联消失', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '待删任务' })
    await source.place({ day: TODAY, itemId: task.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })
    await source.place({ day: YESTERDAY, itemId: task.id, x: 0.3, y: 0.3, w: 0.2, h: 0.2 })
    await source.record({ itemId: task.id, workDay: TODAY, minutes: 30 })
    await source.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TODAY,
      expectedVersion: task.version,
    })
    const detail = await source.detail(task.id)

    await source.delete({ itemId: task.id, expectedVersion: detail.item.version })
    await expect(source.detail(task.id)).rejects.toThrow('不存在')
    expect((await source.getBoard(TODAY)).cards).toHaveLength(0)
    expect((await source.getBoard(YESTERDAY)).cards).toHaveLength(0)
    expect(await source.listArchived()).toEqual({ items: [], books: [] })
  })

  it('恢复/删除归档本：恢复回框；删除连同子任务一起消失', async () => {
    const source = makeSource()
    const book = await source.createBook({ title: '归档本', children: ['子一', '子二'] })
    const before = await source.bookDetail(book.id)
    await source.confirmBookDone({
      bookId: book.id,
      expectedVersion: before.book.version,
      confirmedRemaining: before.book.remainingCount,
    })

    const restored = await source.restore({
      itemId: book.id,
      expectedVersion: (await source.bookDetail(book.id)).book.version,
    })
    expect(restored.item.archived).toBe(false)
    expect(restored.change).toBeNull()
    expect((await source.listBookTray()).map((summary) => summary.id)).toContain(book.id)

    // 再归档后删除本：本与两个子任务都不在。
    const again = await source.bookDetail(book.id)
    await source.confirmBookDone({
      bookId: book.id,
      expectedVersion: again.book.version,
      confirmedRemaining: again.book.remainingCount,
    })
    await source.delete({ itemId: book.id, expectedVersion: again.book.version + 1 })
    await expect(source.bookDetail(book.id)).rejects.toThrow('不存在')
    expect(await source.listArchived()).toEqual({ items: [], books: [] })
  })

  it('删除未归档项/版本过期拒绝；重复删除报不存在', async () => {
    const source = makeSource()
    const task = await source.createTask({ title: '活动任务' })
    await expect(
      source.delete({ itemId: task.id, expectedVersion: task.version }),
    ).rejects.toThrow('只有已归档')
    const archived = await archivedTask(source)
    await expect(
      source.delete({ itemId: archived.id, expectedVersion: archived.version + 1 }),
    ).rejects.toThrow('别处更新')
    await source.delete({ itemId: archived.id, expectedVersion: archived.version })
    await expect(
      source.delete({ itemId: archived.id, expectedVersion: archived.version }),
    ).rejects.toThrow('不存在')
  })
})
