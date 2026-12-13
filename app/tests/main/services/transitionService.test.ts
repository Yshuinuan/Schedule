import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  TEST_DAY_PREV,
  type TempDatabase,
} from '../helpers/database'

/** 任务状态变更与执行记录：真实临时 SQLite 库 + 固定时钟（今天=2026-12-10）。 */

let temp: TempDatabase
let items: ItemService
let activity: ItemActivityService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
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

function createTask(title = '复习第三章') {
  return items.createTask({ title })
}

describe('item.transition', () => {
  it('完成独立任务：status=done、archived、version+1，写 task_change（from/to/seq/reason）', () => {
    const task = createTask()
    const result = activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
      reason: '  已能独立解释坐标变换  ',
    })

    expect(result.item).toMatchObject({
      id: task.id,
      status: 'done',
      archived: true,
      version: 2,
    })
    expect(result.change).toMatchObject({
      itemId: task.id,
      effectiveDay: TEST_DAY,
      seq: 1,
      fromState: 'pending',
      toState: 'done',
      reason: '已能独立解释坐标变换',
      reversesId: null,
    })
    expect(result.change.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(Number.isNaN(Date.parse(result.change.recordedAt))).toBe(false)
    expect(result.change.recordedAt.endsWith('Z')).toBe(true)

    // 事项状态已落库，详情可读回同一条事件。
    const detail = activity.detail(task.id)
    expect(detail.item.status).toBe('done')
    expect(detail.item.archived).toBe(true)
    expect(detail.changes).toHaveLength(1)
    expect(detail.changes[0]).toEqual(result.change)
  })

  it('撤销完成：reverses_id 指向被撤销那条、seq 递增、archived 回 false；重复撤销 INVALID_INPUT', () => {
    const task = createTask()
    const done = activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY_PREV,
      expectedVersion: task.version,
    })
    const undone = activity.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TEST_DAY,
      expectedVersion: done.item.version,
    })

    expect(undone.item.status).toBe('pending')
    expect(undone.item.archived).toBe(false)
    expect(undone.item.version).toBe(3)
    expect(undone.change).toMatchObject({
      seq: 2,
      fromState: 'done',
      toState: 'pending',
      reversesId: done.change.id,
    })

    const repeated = captureAppError(() =>
      activity.transition({
        itemId: task.id,
        target: 'pending',
        effectiveDay: TEST_DAY,
        expectedVersion: undone.item.version,
      }),
    )
    expect(repeated.code).toBe('INVALID_INPUT')
    expect(repeated.message).toContain('状态未变化')

    expect(activity.detail(task.id).changes.map((change) => change.seq)).toEqual([1, 2])
  })

  it('两天两条投入 + 撤销：totals=105/2，撤销后状态回 pending、归档回 0、投入不变', () => {
    const task = createTask()
    activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY_PREV,
      expectedVersion: task.version,
    })

    const first = activity.record({
      itemId: task.id,
      workDay: TEST_DAY_PREV,
      minutes: 60,
      activity: '刷题 20 道',
    })
    const second = activity.record({
      itemId: task.id,
      workDay: TEST_DAY,
      minutes: 45,
      outcome: '掌握坐标变换',
    })

    expect(first.totals).toEqual({ actualMin: 60, workLogCount: 1, plannedMin: 0 })
    expect(second.totals).toEqual({ actualMin: 105, workLogCount: 2, plannedMin: 0 })

    const beforeUndo = activity.detail(task.id)
    expect(beforeUndo.item.status).toBe('done')
    expect(beforeUndo.item.archived).toBe(true)
    expect(beforeUndo.totals).toEqual({ actualMin: 105, workLogCount: 2, plannedMin: 0 })

    const undone = activity.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TEST_DAY,
      expectedVersion: beforeUndo.item.version,
    })
    expect(undone.item.status).toBe('pending')
    expect(undone.item.archived).toBe(false)

    // 撤销只改状态，不动已记录的实际投入。
    const afterUndo = activity.detail(task.id)
    expect(afterUndo.totals).toEqual({ actualMin: 105, workLogCount: 2, plannedMin: 0 })
    expect(afterUndo.workLogs.map((log) => log.workDay)).toEqual([TEST_DAY_PREV, TEST_DAY])
    expect(afterUndo.workLogs.map((log) => log.minutes)).toEqual([60, 45])
    expect(afterUndo.changes.map((change) => change.toState)).toEqual(['done', 'pending'])
    expect(afterUndo.changes[1].reversesId).toBe(afterUndo.changes[0].id)
  })

  it('未来发生日 / 非法日期 → INVALID_INPUT', () => {
    const task = createTask()
    const future = captureAppError(() =>
      activity.transition({
        itemId: task.id,
        target: 'done',
        effectiveDay: TEST_DAY_NEXT,
        expectedVersion: task.version,
      }),
    )
    expect(future.code).toBe('INVALID_INPUT')
    expect(future.message).toContain('不能晚于今天')

    const invalid = captureAppError(() =>
      activity.transition({
        itemId: task.id,
        target: 'done',
        effectiveDay: '2026-02-30',
        expectedVersion: task.version,
      }),
    )
    expect(invalid.code).toBe('INVALID_INPUT')
    expect(activity.detail(task.id).changes).toHaveLength(0)
  })

  it('expectedVersion 过期 → STALE_VERSION + conflict 最新事项，且不写事件', () => {
    const task = createTask()
    const error = captureAppError(() =>
      activity.transition({
        itemId: task.id,
        target: 'done',
        effectiveDay: TEST_DAY,
        expectedVersion: 99,
      }),
    )
    expect(error.code).toBe('STALE_VERSION')
    expect(error.retryable).toBe(false)
    expect(error.conflict).toMatchObject({ id: task.id, version: 1, status: 'pending' })
    expect(activity.detail(task.id).changes).toHaveLength(0)
  })

  it('普通便签 transition → INVALID_INPUT', () => {
    const note = items.createPlainNote({ bodyMd: '只是记录' })
    const error = captureAppError(() =>
      activity.transition({
        itemId: note.id,
        target: 'done',
        effectiveDay: TEST_DAY,
        expectedVersion: note.version,
      }),
    )
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toContain('普通便签')
  })

  it('事项不存在 → INVALID_INPUT', () => {
    const error = captureAppError(() =>
      activity.transition({
        itemId: 'missing-item',
        target: 'done',
        effectiveDay: TEST_DAY,
        expectedVersion: 1,
      }),
    )
    expect(error.code).toBe('INVALID_INPUT')
  })

  it('取消任务写入 cancelled 事件；同状态重复提交 → INVALID_INPUT', () => {
    const task = createTask()
    const cancelled = activity.transition({
      itemId: task.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
      reason: '改期',
    })
    expect(cancelled.item.status).toBe('cancelled')
    expect(cancelled.change.toState).toBe('cancelled')
    expect(cancelled.change.reason).toBe('改期')

    const repeated = captureAppError(() =>
      activity.transition({
        itemId: task.id,
        target: 'cancelled',
        effectiveDay: TEST_DAY,
        expectedVersion: cancelled.item.version,
      }),
    )
    expect(repeated.code).toBe('INVALID_INPUT')
  })
})

describe('item.record', () => {
  it('minutes 的 null 与 0 可区分并原样存回', () => {
    const task = createTask()
    // 两条记录时间错开，保证读取顺序确定（详情按 workDay, createdAt 升序）。
    temp.clock.setInstant(new Date(2026, 11, 10, 9, 0, 0))
    const nullLog = activity.record({
      itemId: task.id,
      workDay: TEST_DAY,
      activity: '只写复盘不填分钟',
    })
    expect(nullLog.workLog.minutes).toBeNull()
    expect(nullLog.totals).toEqual({ actualMin: 0, workLogCount: 1, plannedMin: 0 })

    temp.clock.setInstant(new Date(2026, 11, 10, 10, 0, 0))
    const zeroLog = activity.record({
      itemId: task.id,
      workDay: TEST_DAY,
      minutes: 0,
      outcome: '明确记录零分钟',
    })
    expect(zeroLog.workLog.minutes).toBe(0)
    expect(zeroLog.totals).toEqual({ actualMin: 0, workLogCount: 2, plannedMin: 0 })

    // 库里 NULL 与 0 保持不同。
    const rows = temp.db
      .prepare('SELECT minutes FROM work_log WHERE item_id = ? ORDER BY created_at ASC')
      .all(task.id) as Array<{ minutes: number | null }>
    expect(rows.map((row) => row.minutes)).toEqual([null, 0])

    // 读模型同样区分。
    const detail = activity.detail(task.id)
    expect(detail.workLogs.map((log) => log.minutes)).toEqual([null, 0])
  })

  it('totals 按任务聚合：SUM 忽略 null，分钟累加，条数计数', () => {
    const task = createTask()
    activity.record({ itemId: task.id, workDay: TEST_DAY_PREV, minutes: 30 })
    activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: null, activity: '复盘' })
    const third = activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 0 })
    expect(third.totals).toEqual({ actualMin: 30, workLogCount: 3, plannedMin: 0 })
  })

  it('文本字段 trim 后保存；全空记录 → INVALID_INPUT', () => {
    const task = createTask()
    const result = activity.record({
      itemId: task.id,
      workDay: TEST_DAY,
      activity: '  刷题 20 道  ',
      outcome: '   ',
      difficulty: ' 坐标变换  ',
      nextStep: '  下一章  ',
    })
    expect(result.workLog).toMatchObject({
      activity: '刷题 20 道',
      outcome: '',
      difficulty: '坐标变换',
      nextStep: '下一章',
      minutes: null,
    })

    const empty = captureAppError(() =>
      activity.record({ itemId: task.id, workDay: TEST_DAY }),
    )
    expect(empty.code).toBe('INVALID_INPUT')
    expect(empty.message).toContain('至少填写一项内容')

    const blankTexts = captureAppError(() =>
      activity.record({
        itemId: task.id,
        workDay: TEST_DAY,
        activity: '   ',
        outcome: '',
        difficulty: '\t',
        nextStep: '  ',
      }),
    )
    expect(blankTexts.code).toBe('INVALID_INPUT')
  })

  it('未来/非法 workDay、越界/非整数 minutes → INVALID_INPUT', () => {
    const task = createTask()
    for (const workDay of [TEST_DAY_NEXT, '2026-02-30', '2026-2-3']) {
      const error = captureAppError(() =>
        activity.record({ itemId: task.id, workDay, minutes: 10 }),
      )
      expect(error.code).toBe('INVALID_INPUT')
    }
    for (const minutes of [-1, 1441, 1.5]) {
      const error = captureAppError(() =>
        activity.record({ itemId: task.id, workDay: TEST_DAY, minutes }),
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toContain('实际投入分钟')
    }
    // 边界合法值。
    expect(
      activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 1440 }).workLog.minutes,
    ).toBe(1440)
    expect(
      activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 0 }).workLog.minutes,
    ).toBe(0)
  })

  it('事项不存在 → INVALID_INPUT', () => {
    const error = captureAppError(() =>
      activity.record({ itemId: 'missing-item', workDay: TEST_DAY, minutes: 10 }),
    )
    expect(error.code).toBe('INVALID_INPUT')
  })
})

describe('item.detail', () => {
  it('返回 item、changes 按 (effectiveDay, seq) 升序、workLogs 按 (workDay, createdAt) 升序与 totals', () => {
    const task = createTask()
    activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY_PREV,
      expectedVersion: 1,
    })
    activity.transition({
      itemId: task.id,
      target: 'pending',
      effectiveDay: TEST_DAY_PREV,
      expectedVersion: 2,
    })
    activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: 3,
    })

    // 先记今天，再记昨天；详情仍按 work_day 升序。
    temp.clock.setInstant(new Date(2026, 11, 10, 9, 0, 0))
    activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 10 })
    temp.clock.setInstant(new Date(2026, 11, 10, 11, 0, 0))
    activity.record({ itemId: task.id, workDay: TEST_DAY_PREV, minutes: 20 })

    const detail = activity.detail(task.id)
    expect(detail.item.status).toBe('done')
    expect(detail.changes.map((change) => [change.effectiveDay, change.seq])).toEqual([
      [TEST_DAY_PREV, 1],
      [TEST_DAY_PREV, 2],
      [TEST_DAY, 3],
    ])
    expect(detail.workLogs.map((log) => [log.workDay, log.createdAt])).toEqual([
      [TEST_DAY_PREV, '2026-12-10T03:00:00.000Z'],
      [TEST_DAY, '2026-12-10T01:00:00.000Z'],
    ])
    expect(detail.totals).toEqual({ actualMin: 30, workLogCount: 2, plannedMin: 0 })
  })

  it('事项不存在 → INVALID_INPUT', () => {
    const error = captureAppError(() => activity.detail('missing-item'))
    expect(error.code).toBe('INVALID_INPUT')
  })
})
