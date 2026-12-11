import type { Database as SqliteDatabase } from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { RepeatRuleDto } from '../../../src/shared/api'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import { createSeriesService, type SeriesService } from '../../../src/main/services/seriesService'
import {
  createTempDatabase,
  TEST_DAY,
  type TempDatabase,
} from '../helpers/database'

/** 重复任务物化：到期日集合 / 幂等 / 瀑布位置 / 查询次数（真实临时 SQLite 库）。 */

let temp: TempDatabase
let series: SeriesService
let boards: BoardService
let items: ItemService

beforeEach(async () => {
  temp = await createTempDatabase()
  series = createSeriesService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  items = createItemService({ db: temp.db, clock: temp.clock })
})

afterEach(() => {
  temp.cleanup()
})

function dailyRule(overrides: Partial<RepeatRuleDto> = {}): RepeatRuleDto {
  return {
    startDay: TEST_DAY,
    untilDay: null,
    frequency: 'daily',
    intervalN: 1,
    weekdays: [],
    ...overrides,
  }
}

function weeklyRule(overrides: Partial<RepeatRuleDto> = {}): RepeatRuleDto {
  return {
    startDay: TEST_DAY,
    untilDay: null,
    frequency: 'weekly',
    intervalN: 1,
    weekdays: [1, 3],
    ...overrides,
  }
}

const DAYS = [
  '2026-12-10',
  '2026-12-11',
  '2026-12-12',
  '2026-12-13',
  '2026-12-14',
  '2026-12-15',
  '2026-12-16',
  '2026-12-17',
  '2026-12-18',
  '2026-12-19',
  '2026-12-20',
  '2026-12-21',
  '2026-12-22',
  '2026-12-23',
  '2026-12-24',
  '2026-12-25',
  '2026-12-26',
  '2026-12-27',
  '2026-12-28',
  '2026-12-29',
  '2026-12-30',
] as const

/** 依次访问若干天，收集每天生成的 repeat 实例的 originDay。 */
function materializedDays(days: readonly string[]): string[] {
  const generated: string[] = []
  for (const day of days) {
    const snapshot = boards.get(day)
    const repeatItems = snapshot.items.filter((item) => item.kind === 'repeat')
    expect(repeatItems.length).toBeLessThanOrEqual(1)
    for (const item of repeatItems) generated.push(item.originDay)
  }
  return generated
}

describe('到期日集合（access board.get 时物化）', () => {
  it('daily 每 2 日：12-10/12/14/16/18 生成，间隔日不生成', () => {
    series.create({ title: '每两天', rule: dailyRule({ intervalN: 2 }) })
    expect(materializedDays(DAYS.slice(0, 9))).toEqual([
      '2026-12-10',
      '2026-12-12',
      '2026-12-14',
      '2026-12-16',
      '2026-12-18',
    ])
  })

  it('weekly 每周一、三：跨 4 周生成 12-14/16/21/23/28/30', () => {
    const dto = series.create({ title: '每周一三', rule: weeklyRule() })
    expect(materializedDays(DAYS)).toEqual([
      '2026-12-14',
      '2026-12-16',
      '2026-12-21',
      '2026-12-23',
      '2026-12-28',
      '2026-12-30',
    ])
    // 板上标签来自 shared 纯函数（0=周日不混淆）。
    expect(boards.get('2026-12-14').items[0]).toMatchObject({
      kind: 'repeat',
      repeatLabel: '每周一、三',
      seriesId: dto.id,
      originDay: '2026-12-14',
    })
  })

  it('untilDay 边界：含最后一天，之后不再生成', () => {
    series.create({ title: '有截止', rule: dailyRule({ untilDay: '2026-12-12' }) })
    const generated = materializedDays(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
    expect(generated).toEqual(['2026-12-10', '2026-12-11', '2026-12-12'])
    expect(boards.get('2026-12-13').items).toHaveLength(0)
  })
})

describe('幂等', () => {
  it('同一天连续 board.get 三次：只生成 1 条实例、1 张卡，id 稳定', () => {
    series.create({ title: '幂等检查', rule: dailyRule() })

    const first = boards.get(TEST_DAY)
    const second = boards.get(TEST_DAY)
    const third = boards.get(TEST_DAY)

    expect(first.items).toHaveLength(1)
    expect(second.items).toHaveLength(1)
    expect(third.items).toHaveLength(1)
    expect(second.items[0].id).toBe(first.items[0].id)
    expect(third.items[0].id).toBe(first.items[0].id)

    expect(
      temp.db.prepare("SELECT COUNT(*) AS count FROM item WHERE kind = 'repeat'").get(),
    ).toEqual({ count: 1 })
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM board_card').get()).toEqual({
      count: 1,
    })
    expect(boards.get(TEST_DAY).cards[0].zOrder).toBe(0)
  })
})

describe('默认瀑布位置与夹紧', () => {
  it('已有 9 张卡时：x=0.06+1*0.22=0.28、y=0.10+2*0.24=0.58、w=0.18、h=0.20', () => {
    for (let index = 0; index < 9; index += 1) {
      const task = items.createTask({ title: `既有卡片 ${index}` })
      boards.place({ day: TEST_DAY, itemId: task.id, x: 0.05, y: 0.05, w: 0.1, h: 0.1 })
    }
    series.create({ title: '瀑布位置', rule: dailyRule() })

    const snapshot = boards.get(TEST_DAY)
    const repeatItem = snapshot.items.find((item) => item.kind === 'repeat')
    expect(repeatItem).toBeDefined()
    const repeatCard = snapshot.cards.find((card) => card.itemId === repeatItem?.id)
    expect(repeatCard).toBeDefined()
    expect(repeatCard).toMatchObject({ x: 0.28, y: 0.58, w: 0.18, h: 0.2, zOrder: 9 })
  })

  it('卡片很多时 y 越界被夹紧在板内（第 20 张 → y=0.8）', () => {
    for (let index = 0; index < 20; index += 1) {
      const task = items.createTask({ title: `卡片 ${index}` })
      boards.place({ day: TEST_DAY, itemId: task.id, x: 0.02, y: 0.02, w: 0.05, h: 0.05 })
    }
    series.create({ title: '夹紧位置', rule: dailyRule() })

    const snapshot = boards.get(TEST_DAY)
    const repeatItem = snapshot.items.find((item) => item.kind === 'repeat')
    expect(repeatItem).toBeDefined()
    const repeatCard = snapshot.cards.find((card) => card.itemId === repeatItem?.id)
    expect(repeatCard).toMatchObject({ x: 0.06, y: 0.8, w: 0.18, h: 0.2 })
    expect((repeatCard?.x ?? 1) + (repeatCard?.w ?? 1)).toBeLessThanOrEqual(1)
    expect((repeatCard?.y ?? 1) + (repeatCard?.h ?? 1)).toBeLessThanOrEqual(1)
  })
})

describe('查询次数固定', () => {
  it('物化完成后再次 board.get：20 张卡的日与 1 张卡的日查询次数相同', () => {
    // 把「今天」推到 12-15，让被测量的 12-13/12-14 都是历史日：
    // 跨日整理只在访问今天时触发，不会给测量日增加额外查询。
    temp.clock.setInstant(new Date(2026, 11, 15, 10, 0, 0))
    series.create({ title: '查询次数', rule: dailyRule() })

    // 先各访问一次完成物化（预热）。
    boards.get('2026-12-13')
    boards.get('2026-12-14')

    // 12-13 有 1 张 repeat 卡，再放 20 张普通卡；12-14 保持 1 张。
    for (let index = 0; index < 20; index += 1) {
      const task = items.createTask({ title: `历史普通卡 ${index}` })
      boards.place({ day: '2026-12-13', itemId: task.id, x: 0.05, y: 0.05, w: 0.08, h: 0.08 })
    }
    expect(boards.get('2026-12-13').cards).toHaveLength(21)

    const counting = createCountingDatabase(temp.db)
    const countingBoards = createBoardService({ db: counting.db, clock: temp.clock })

    const busyDay = countingBoards.get('2026-12-13')
    const countWith20 = counting.prepareCount()
    const quietDay = countingBoards.get('2026-12-14')
    const countWith1 = counting.prepareCount() - countWith20

    expect(busyDay.cards).toHaveLength(21)
    expect(quietDay.cards).toHaveLength(1)
    expect(countWith20).toBe(countWith1)
    // 固定条数：无到期待生成时不再有写入查询，不随卡片数增长。
    expect(countWith20).toBeLessThanOrEqual(12)
  })
})

/** 统计 `db.prepare` 调用次数的代理（与 P1d 的查询次数测试同一手法）。 */
function createCountingDatabase(target: SqliteDatabase): {
  db: SqliteDatabase
  prepareCount(): number
} {
  let count = 0
  const proxy = new Proxy(target, {
    get(obj, property) {
      const value = Reflect.get(obj, property, obj)
      if (property === 'prepare' && typeof value === 'function') {
        return (...args: unknown[]) => {
          count += 1
          return (value as (...innerArgs: unknown[]) => unknown).apply(obj, args)
        }
      }
      if (typeof value === 'function') {
        return (value as (...innerArgs: unknown[]) => unknown).bind(obj)
      }
      return value
    },
  }) as SqliteDatabase
  return { db: proxy, prepareCount: () => count }
}
