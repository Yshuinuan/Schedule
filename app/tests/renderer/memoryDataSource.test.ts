import { describe, expect, it } from 'vitest'

import type { Day } from '../../src/shared/api'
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
    expect(third.totals).toEqual({ actualMin: 105, workLogCount: 3 })

    const detail = await source.detail(task.id)
    expect(detail.totals).toEqual({ actualMin: 105, workLogCount: 3 })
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
    expect(detail.totals).toEqual({ actualMin: 60, workLogCount: 1 })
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
