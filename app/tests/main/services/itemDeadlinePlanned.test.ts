import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { boardScheduleRows } from '../../../src/renderer/lib/boardSchedule'
import { allDayRowEntries, weekDeadlines } from '../../../src/renderer/lib/calendar'
import type { AppError, ItemDto } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import {
  createCalendarService,
  type CalendarService,
} from '../../../src/main/services/calendarService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createSchedulingService,
  type SchedulingService,
} from '../../../src/main/services/schedulingService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import { createTempDatabase, TEST_DAY, TEST_DAY_NEXT, TEST_DAY_PREV, type TempDatabase } from '../helpers/database'

/**
 * P1x：`item.updateDeadline` + `detail.plannedBlocks` / `totals.plannedMin`
 * - 改/清期限只写 due_day + version+1，不碰状态/归档/卡片/块/系列；
 * - 清截止后 calendar.range 该日不再出现该截止；
 * - plannedBlocks 按 startLocal,id 升序；plannedMin = Σ(end-start)（跨午夜按实际时长），
 *   与 actualMin 两条独立口径：块增删只改 plannedMin，actualMin 不变。
 */

let temp: TempDatabase
let items: ItemService
let activity: ItemActivityService
let boards: BoardService
let scheduling: SchedulingService
let calendar: CalendarService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  scheduling = createSchedulingService({ db: temp.db })
  calendar = createCalendarService({ db: temp.db })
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

function createTask(title = '期限测试任务', dueDay: string | null = null): ItemDto {
  return items.createTask({ title, dueDay: dueDay as ItemDto['dueDay'] })
}

function count(table: string): number {
  return (temp.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
}

describe('item.updateContent', () => {
  it('只改文字与版本，旧版提交不会覆盖新正文', () => {
    const item = createTask('原名', TEST_DAY)
    const input = { itemId: item.id, title: ' 修改后 ', bodyMd: '第一行\n第二行', expectedVersion: item.version }
    const updated = items.updateContent(input)
    expect(updated).toEqual({ ...item, title: '修改后', bodyMd: input.bodyMd, version: item.version + 1 })
    expect(captureAppError(() => items.updateContent(input)).code).toBe('STALE_VERSION')
  })
  it('普通便签可改正文，拒绝空内容和归档修改', () => {
    const item = items.createPlainNote({ bodyMd: '原文' })
    const input = { itemId: item.id, title: '', bodyMd: ' ', expectedVersion: item.version }
    expect(captureAppError(() => items.updateContent(input)).code).toBe('INVALID_INPUT')
    const updated = items.updateContent({ ...input, bodyMd: '新内容' })
    expect(updated.bodyMd).toBe('新内容')
    temp.db.prepare('UPDATE item SET archived = 1 WHERE id = ?').run(item.id)
    expect(captureAppError(() => items.updateContent({ ...input, bodyMd: '不能改', expectedVersion: updated.version })).code).toBe('INVALID_INPUT')
  })
})

describe('item.updateDeadline：改 / 清期限', () => {
  it('设置期限：只改 due_day 且 version+1，不动状态/归档/其它字段', () => {
    const task = createTask('设置期限')
    const before = temp.db
      .prepare('SELECT status, archived, title, origin_day, tray_order, priority FROM item WHERE id = ?')
      .get(task.id)

    const updated = items.updateDeadline({
      itemId: task.id,
      dueDay: TEST_DAY as ItemDto['dueDay'],
      expectedVersion: task.version,
    })

    expect(updated).toMatchObject({ id: task.id, dueDay: TEST_DAY, version: task.version + 1 })
    expect(updated.status).toBe('pending')
    expect(updated.archived).toBe(false)
    expect(
      temp.db
        .prepare('SELECT status, archived, title, origin_day, tray_order, priority FROM item WHERE id = ?')
        .get(task.id),
    ).toEqual(before)
    expect(count('task_change')).toBe(0)
  })

  it('改期后旧日期不再投影、新日期出现；清截止后该日不再出现该截止（硬断言）', () => {
    const task = createTask('改期任务', TEST_DAY)
    const moved = items.updateDeadline({
      itemId: task.id,
      dueDay: TEST_DAY_NEXT as ItemDto['dueDay'],
      expectedVersion: task.version,
    })

    expect(calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).deadlines).toEqual([])
    expect(
      calendar
        .range({ startDay: TEST_DAY_NEXT, endDay: TEST_DAY_NEXT })
        .deadlines.map((deadline) => deadline.itemId),
    ).toEqual([task.id])

    // 清除期限：null = 无期限。
    const cleared = items.updateDeadline({
      itemId: task.id,
      dueDay: null,
      expectedVersion: moved.version,
    })
    expect(cleared.dueDay).toBeNull()
    expect(cleared.version).toBe(moved.version + 1)
    expect(calendar.range({ startDay: TEST_DAY_NEXT, endDay: TEST_DAY_NEXT }).deadlines).toEqual([])
    // 事项本身仍在、状态未变。
    expect(activity.detail(task.id).item).toMatchObject({ id: task.id, status: 'pending', archived: false })
  })

  it('允许补记过去日期；非法日期 → INVALID_INPUT', () => {
    const task = createTask('补记过去')
    const past = items.updateDeadline({
      itemId: task.id,
      dueDay: TEST_DAY_PREV as ItemDto['dueDay'],
      expectedVersion: task.version,
    })
    expect(past.dueDay).toBe(TEST_DAY_PREV)

    expect(
      captureAppError(() =>
        items.updateDeadline({
          itemId: task.id,
          dueDay: '2026-02-30' as ItemDto['dueDay'],
          expectedVersion: past.version,
        }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        items.updateDeadline({
          itemId: task.id,
          dueDay: 'not-a-day' as ItemDto['dueDay'],
          expectedVersion: past.version,
        }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('版本过期 → STALE_VERSION + conflict 最新事项，库未变', () => {
    const task = createTask('版本过期', TEST_DAY)
    const error = captureAppError(() =>
      items.updateDeadline({
        itemId: task.id,
        dueDay: TEST_DAY_NEXT as ItemDto['dueDay'],
        expectedVersion: task.version + 99,
      }),
    )
    expect(error.code).toBe('STALE_VERSION')
    expect(error.conflict).toMatchObject({ id: task.id, version: task.version, dueDay: TEST_DAY })
    expect(activity.detail(task.id).item.dueDay).toBe(TEST_DAY)
    expect(activity.detail(task.id).item.version).toBe(task.version)
  })

  it('事项不存在 → INVALID_INPUT', () => {
    expect(
      captureAppError(() =>
        items.updateDeadline({ itemId: 'missing', dueDay: TEST_DAY as ItemDto['dueDay'], expectedVersion: 1 }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('不影响排期与关联：板上卡片、弹性块、执行记录、状态均不变', () => {
    const task = createTask('不动排期', TEST_DAY)
    boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    const block = scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T09:00',
      endLocal: '2026-12-10T10:30',
    }).block
    activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 30 })

    const snapshot = {
      card: temp.db.prepare('SELECT * FROM board_card').all(),
      boardCount: count('board'),
      block: temp.db.prepare('SELECT * FROM plan_block').all(),
      works: temp.db.prepare('SELECT minutes FROM work_log').all(),
      changeCount: count('task_change'),
    }

    items.updateDeadline({
      itemId: task.id,
      dueDay: TEST_DAY_NEXT as ItemDto['dueDay'],
      expectedVersion: task.version,
    })
    const afterClear = items.updateDeadline({ itemId: task.id, dueDay: null, expectedVersion: task.version + 1 })

    expect(temp.db.prepare('SELECT * FROM board_card').all()).toEqual(snapshot.card)
    expect(count('board')).toBe(snapshot.boardCount)
    expect(temp.db.prepare('SELECT * FROM plan_block').all()).toEqual(snapshot.block)
    expect(temp.db.prepare('SELECT minutes FROM work_log').all()).toEqual(snapshot.works)
    expect(count('task_change')).toBe(snapshot.changeCount)
    expect(afterClear).toMatchObject({ status: 'pending', archived: false, dueDay: null })
    expect(block.version).toBe(1)
  })
})

describe('detail.plannedBlocks / totals.plannedMin', () => {
  it('plannedBlocks 按 start_local, id 升序；plannedMin = Σ(end-start)', () => {
    const task = createTask('块排序')
    const later = scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T15:30',
    }).block
    const earlier = scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T09:00',
      endLocal: '2026-12-10T10:00',
    }).block
    const sameStart = scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T14:00',
      endLocal: '2026-12-10T14:30',
    }).block

    const detail = activity.detail(task.id)
    const expectedOrder = [earlier, later, sameStart].sort((left, right) => {
      if (left.startLocal !== right.startLocal) return left.startLocal < right.startLocal ? -1 : 1
      return left.id < right.id ? -1 : 1
    })
    expect(detail.plannedBlocks.map((block) => block.id)).toEqual(
      expectedOrder.map((block) => block.id),
    )
    expect(detail.totals.plannedMin).toBe(60 + 90 + 30)
  })

  it('跨午夜块按实际时长计入 plannedMin（23:00→次日 01:30 = 150）', () => {
    const task = createTask('跨午夜块')
    scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T23:00',
      endLocal: '2026-12-11T01:30',
    })
    expect(activity.detail(task.id).totals.plannedMin).toBe(150)
  })

  it('块增删只改 plannedMin，actualMin 不变（两条独立口径）', () => {
    const task = createTask('独立口径')
    const first = activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 30 })
    expect(first.totals).toEqual({ actualMin: 30, workLogCount: 1, plannedMin: 0 })

    const block = scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T09:00',
      endLocal: '2026-12-10T10:30',
    }).block
    expect(activity.detail(task.id).totals).toEqual({
      actualMin: 30,
      workLogCount: 1,
      plannedMin: 90,
    })

    // 记录一次新的实际投入：actualMin 涨、plannedMin 不变；RecordResult.totals 与 detail 同口径。
    const second = activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 15 })
    expect(second.totals).toEqual({ actualMin: 45, workLogCount: 2, plannedMin: 90 })
    expect(activity.detail(task.id).totals).toEqual(second.totals)

    // 删块：plannedMin 减少，actualMin 不变。
    scheduling.delete({ id: block.id, expectedVersion: block.version })
    const afterDelete = activity.detail(task.id).totals
    expect(afterDelete).toEqual({ actualMin: 45, workLogCount: 2, plannedMin: 0 })
    expect(afterDelete.actualMin).toBe(second.totals.actualMin)
    expect(afterDelete.plannedMin).toBeLessThan(second.totals.plannedMin)
  })

  it('多块删除一块：plannedMin 只减少该块时长，actualMin 仍不变', () => {
    const task = createTask('多块删一块')
    activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 25 })
    const a = scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T09:00',
      endLocal: '2026-12-10T09:45',
    }).block
    scheduling.save({
      itemId: task.id,
      startLocal: '2026-12-10T11:00',
      endLocal: '2026-12-10T12:00',
    })
    expect(activity.detail(task.id).totals).toEqual({
      actualMin: 25,
      workLogCount: 1,
      plannedMin: 105,
    })

    scheduling.delete({ id: a.id, expectedVersion: a.version })
    expect(activity.detail(task.id).totals).toEqual({
      actualMin: 25,
      workLogCount: 1,
      plannedMin: 60,
    })
  })
})

describe('精确截止与白板计划', () => {
  it('截止时刻保留至分钟，不创建日程，改优先级保留时钟，清除可回全天', () => {
    const task = items.createTask({title:'交报告',dueDay:TEST_DAY,dueTime:'17:30'})
    const range = () => calendar.range({startDay:TEST_DAY,endDay:TEST_DAY})
    expect(range().events).toEqual([])
    expect(range().deadlines).toMatchObject([{itemId:task.id,dueTime:'17:30'}])
    expect(allDayRowEntries([],range().deadlines)).toHaveLength(0)
    expect(weekDeadlines(range().deadlines)).toHaveLength(1)
    const changed = items.updateDeadline({itemId:task.id,expectedVersion:task.version,dueDay:TEST_DAY,priority:3})
    expect(changed.dueTime).toBe('17:30')
    const all = items.updateDeadline({itemId:task.id,expectedVersion:changed.version,dueDay:TEST_DAY,dueTime:null})
    expect(allDayRowEntries([],range().deadlines)).toHaveLength(1)
    expect(weekDeadlines(range().deadlines)).toHaveLength(0)
    items.updateDeadline({itemId:task.id,expectedVersion:all.version,dueDay:null})
    expect(range().deadlines).toHaveLength(0)
    expect(()=>items.createTask({title:'无日期',dueTime:'08:10'})).toThrow()
    expect(()=>items.createTask({title:'无效',dueDay:TEST_DAY,dueTime:'24:00'})).toThrow()
  })
  it('跨午夜计划分日，按分钟排序，实际投入按查看日汇总', () => {
    const task=items.createTask({title:'课程作业',dueDay:TEST_DAY,dueTime:'00:30'})
    scheduling.save({itemId:task.id,startLocal:TEST_DAY_PREV+'T23:15',endLocal:TEST_DAY+'T01:00'})
    activity.record({itemId:task.id,workDay:TEST_DAY_PREV,minutes:25})
    activity.record({itemId:task.id,workDay:TEST_DAY,minutes:30})
    for(const day of [TEST_DAY_PREV,TEST_DAY]) boards.place({day,itemId:task.id,x:.4,y:.3,w:.3,h:.3})
    const range=calendar.range({startDay:TEST_DAY_PREV,endDay:TEST_DAY})
    expect(boardScheduleRows(range,TEST_DAY_PREV)).toMatchObject([{title:task.title,timeLabel:'23:15 – 24:00'}])
    expect(boardScheduleRows(range,TEST_DAY)).toMatchObject([
      {kind:'plan',planItemId:task.id,timeLabel:'00:00 – 01:00'},
      {kind:'deadline',timeLabel:'00:30',allDay:false},
    ])
    expect(boards.get(TEST_DAY).items[0].workSummary).toMatchObject({actualMin:55,dayMin:30})
    expect(boards.get(TEST_DAY_PREV).items[0].workSummary).toMatchObject({actualMin:55,dayMin:25})
  })
})
