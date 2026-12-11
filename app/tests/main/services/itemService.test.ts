import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  type TempDatabase,
} from '../helpers/database'

/** 事项服务：普通便签 / 独立任务创建与便签框读取（真实临时 SQLite 库）。 */

let temp: TempDatabase
let items: ItemService
let boards: BoardService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
})

afterEach(() => {
  temp.cleanup()
})

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

describe('item.createPlainNote', () => {
  it('写入普通便签：kind=plain、origin_day=今天、tray_order 递增、version=1', () => {
    const first = items.createPlainNote({ bodyMd: '今天要复习坐标变换' })
    expect(first).toMatchObject({
      kind: 'plain',
      bodyMd: '今天要复习坐标变换',
      originDay: TEST_DAY,
      dueDay: null,
      priority: 0,
      status: 'pending',
      archived: false,
      trayOrder: 1,
      version: 1,
      parentId: null,
    })
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/)

    const second = items.createPlainNote({ bodyMd: '第二条' })
    expect(second.trayOrder).toBe(2)
  })

  it('origin_day 跟随注入时钟（不依赖真实日期）', () => {
    const note = items.createPlainNote({ bodyMd: '明天的事' })
    expect(note.originDay).toBe(TEST_DAY)

    temp.clock.setInstant(new Date(2026, 11, 11, 0, 30, 0))
    const tomorrowNote = items.createPlainNote({ bodyMd: '跨日后的新便签' })
    expect(tomorrowNote.originDay).toBe(TEST_DAY_NEXT)
  })
})

describe('item.listTray', () => {
  it('按 tray_order, id 排序返回便签', () => {
    const first = items.createPlainNote({ bodyMd: 'A' })
    const second = items.createPlainNote({ bodyMd: 'B' })
    const third = items.createPlainNote({ bodyMd: 'C' })

    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([
      first.id,
      second.id,
      third.id,
    ])
  })

  it('排除便签本、子任务与重复实例（本整本不上板、子任务只属于本内、重复只出现在板上）', () => {
    const note = items.createPlainNote({ bodyMd: '普通便签' })
    temp.db
      .prepare(
        "INSERT INTO item (id, kind, body_md, origin_day) VALUES ('book-1', 'book', '数学复习', ?)",
      )
      .run(TEST_DAY)
    temp.db
      .prepare(
        "INSERT INTO item (id, kind, title, origin_day, parent_id, child_order) VALUES ('child-1', 'child', '第三章习题', ?, 'book-1', 0)",
      )
      .run(TEST_DAY)
    temp.db
      .prepare(
        "INSERT INTO item (id, kind, title, origin_day) VALUES ('repeat-1', 'repeat', '每日复习', ?)",
      )
      .run(TEST_DAY)

    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([note.id])
  })

  it('排除所选日期已在白板上的事项（其它日期不影响）', () => {
    const noteA = items.createPlainNote({ bodyMd: '上板 A' })
    const noteB = items.createPlainNote({ bodyMd: '留在框 B' })
    boards.place({ day: TEST_DAY, itemId: noteA.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([noteB.id])
    // 看明天的框时，今天已上板的 A 仍在（历史布局按日独立）。
    expect(items.listTray(TEST_DAY_NEXT).map((item) => item.id)).toEqual([noteA.id, noteB.id])
  })

  it('收纳后重新出现在框末（新收纳项排末）', () => {
    const noteA = items.createPlainNote({ bodyMd: 'A' })
    const noteB = items.createPlainNote({ bodyMd: 'B' })
    boards.place({ day: TEST_DAY, itemId: noteA.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.remove({ day: TEST_DAY, itemId: noteA.id })

    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([noteB.id, noteA.id])
    expect(items.listTray(TEST_DAY).find((item) => item.id === noteA.id)?.trayOrder).toBe(3)
  })

  it('空库返回空数组', () => {
    expect(items.listTray(TEST_DAY)).toEqual([])
  })
})

describe('item.createTask', () => {
  it('正常创建：字段齐备，listTray 与 board.get 读回同样的值（含 estimateMin）', () => {
    const created = items.createTask({
      title: '  复习第三章  ',
      bodyMd: '矩阵推导与坐标变换',
      dueDay: '2026-02-28',
      priority: 2,
      estimateMin: 60,
    })

    expect(created).toMatchObject({
      kind: 'task',
      title: '复习第三章', // trim 后存储
      bodyMd: '矩阵推导与坐标变换',
      originDay: TEST_DAY,
      dueDay: '2026-02-28',
      priority: 2,
      estimateMin: 60,
      status: 'pending',
      archived: false,
      version: 1,
      trayOrder: 1,
      parentId: null,
    })
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/)

    const tray = items.listTray(TEST_DAY)
    expect(tray).toHaveLength(1)
    expect(tray[0]).toEqual(created)

    // 上板后从 board.get 的 items 读回同一份 DTO（estimateMin 不丢）。
    boards.place({ day: TEST_DAY, itemId: created.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    const snapshot = boards.get(TEST_DAY)
    expect(snapshot.items).toHaveLength(1)
    // board.get 返回 BoardItemDto：parentTitle 由 P1e 填真实值、repeatLabel 由 P1f 填；此处按占位契约精确相等。
    expect(snapshot.items[0]).toEqual({
      ...created,
      statusOnDay: 'pending',
      statusChangeDay: null,
      parentTitle: null,
      repeatLabel: null,
    })
    expect(snapshot.items[0].estimateMin).toBe(60)
  })

  it('estimateMin 三态：缺省 null / 显式 null / 数值；null 保持 null 而不是 0 或 undefined', () => {
    const omitted = items.createTask({ title: '缺省预计' })
    expect(omitted.estimateMin).toBeNull()

    const explicitNull = items.createTask({ title: '显式空预计', estimateMin: null })
    expect(explicitNull.estimateMin).toBeNull()

    const minValue = items.createTask({ title: '下限 1', estimateMin: 1 })
    expect(minValue.estimateMin).toBe(1)

    const normalValue = items.createTask({ title: '正常 60', estimateMin: 60 })
    expect(normalValue.estimateMin).toBe(60)

    const maxValue = items.createTask({ title: '上限 10000', estimateMin: 10_000 })
    expect(maxValue.estimateMin).toBe(10_000)

    // 库里 null 保持 NULL（不是 0）；数值保持整数分钟。
    const nullRows = temp.db
      .prepare(
        'SELECT id, estimate_min FROM item WHERE id IN (?, ?) ORDER BY tray_order ASC',
      )
      .all(omitted.id, explicitNull.id) as Array<{
      readonly id: string
      readonly estimate_min: number | null
    }>
    expect(nullRows).toHaveLength(2)
    for (const row of nullRows) expect(row.estimate_min).toBeNull()
    expect(
      temp.db.prepare('SELECT estimate_min FROM item WHERE id = ?').get(normalValue.id),
    ).toEqual({ estimate_min: 60 })

    // DTO 读回也不把 null 变 0/undefined。
    const tray = items.listTray(TEST_DAY)
    for (const title of ['缺省预计', '显式空预计']) {
      const found = tray.find((item) => item.title === title)
      expect(found).toBeDefined()
      expect(found?.estimateMin).toBeNull()
      expect(found).toHaveProperty('estimateMin')
    }
  })

  it('title 为空/纯空格/超 200 字 → INVALID_INPUT；恰 200 字通过且存 trim 后值', () => {
    for (const title of ['', '   ', '\t\n  ']) {
      const error = captureAppError(() => items.createTask({ title }))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.retryable).toBe(false)
      expect(error.message).toContain('标题')
    }

    const tooLong = captureAppError(() => items.createTask({ title: '任'.repeat(201) }))
    expect(tooLong.code).toBe('INVALID_INPUT')
    expect(tooLong.message).toContain('200')

    const exact = items.createTask({ title: `  ${'任'.repeat(200)}  ` })
    expect(exact.title).toBe('任'.repeat(200))
    expect(exact.title.length).toBe(200)
  })

  it('priority 只收 0/1/2/3；estimateMin 必须是 1–10000 的整数 → 越界 INVALID_INPUT', () => {
    for (const priority of [4, -1]) {
      const error = captureAppError(() => items.createTask({ title: '坏优先级', priority }))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toContain('优先级')
    }
    for (const estimateMin of [0, -5, 1.5, 10_001]) {
      const error = captureAppError(() => items.createTask({ title: '坏预计', estimateMin }))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toContain('预计工作量')
    }

    // 合法档位全部通过；缺省 priority = 0（未设置）。
    for (const priority of [0, 1, 2, 3]) {
      expect(items.createTask({ title: `优先级 ${priority}`, priority }).priority).toBe(priority)
    }
    expect(items.createTask({ title: '缺省优先级' }).priority).toBe(0)
  })

  it('dueDay 只收 null 或合法本地日期：2026-02-30 / 2026-2-3 → INVALID_INPUT，2026-02-28 通过', () => {
    expect(items.createTask({ title: '合法截止', dueDay: '2026-02-28' }).dueDay).toBe('2026-02-28')
    expect(items.createTask({ title: '无截止' }).dueDay).toBeNull()
    expect(items.createTask({ title: '显式无截止', dueDay: null }).dueDay).toBeNull()

    for (const dueDay of ['2026-02-30', '2026-2-3', '2026-13-01', 'not-a-day']) {
      const error = captureAppError(() => items.createTask({ title: '坏截止', dueDay }))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toContain('截止日期')
    }
  })

  it('连续创建两任务 tray_order 递增；普通便签与任务按 tray_order, id 混排', () => {
    const noteA = items.createPlainNote({ bodyMd: '便签 A' })
    const taskB = items.createTask({ title: '任务 B' })
    const noteC = items.createPlainNote({ bodyMd: '便签 C' })
    const taskD = items.createTask({ title: '任务 D' })

    expect([noteA.trayOrder, taskB.trayOrder, noteC.trayOrder, taskD.trayOrder]).toEqual([
      1, 2, 3, 4,
    ])
    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([
      noteA.id,
      taskB.id,
      noteC.id,
      taskD.id,
    ])
    expect(items.listTray(TEST_DAY).map((item) => item.kind)).toEqual([
      'plain',
      'task',
      'plain',
      'task',
    ])
  })

  it('任务上板后 listTray 不出现；remove 后回到框末位且保留 estimateMin', () => {
    const firstTask = items.createTask({ title: '先创建的任务', estimateMin: 30 })
    const task = items.createTask({ title: '上板任务', estimateMin: 45 })

    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    expect(items.listTray(TEST_DAY).map((item) => item.id)).not.toContain(task.id)

    boards.remove({ day: TEST_DAY, itemId: task.id })
    const trayAfterRemove = items.listTray(TEST_DAY)
    const found = trayAfterRemove.find((item) => item.id === task.id)
    expect(found).toBeDefined()
    expect(found?.estimateMin).toBe(45)
    expect(found?.trayOrder).toBeGreaterThan(firstTask.trayOrder)
    expect(trayAfterRemove.at(-1)?.id).toBe(task.id)
  })

  it('落库列值：kind=task、status=pending、archived=0、origin_day=注入今天', () => {
    const task = items.createTask({ title: '库内字段' })
    expect(
      temp.db
        .prepare('SELECT kind, status, archived, origin_day FROM item WHERE id = ?')
        .get(task.id),
    ).toEqual({ kind: 'task', status: 'pending', archived: 0, origin_day: TEST_DAY })
  })
})
