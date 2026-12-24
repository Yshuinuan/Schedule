import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, CreateRepeatInput, RepeatRuleDto } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import { createItemActivityService } from '../../../src/main/services/transitionService'
import { createSeriesService, type SeriesService } from '../../../src/main/services/seriesService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  type TempDatabase,
} from '../helpers/database'

/** 重复任务：规则创建 / 标签 / 起始日物化 / 跳过这一次（真实临时 SQLite 库）。 */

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

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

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

function createRepeatInput(overrides: Partial<CreateRepeatInput> = {}): CreateRepeatInput {
  return {
    title: '每日复习',
    bodyMd: '重复任务正文',
    priority: 2,
    estimateMin: 30,
    rule: dailyRule(),
    ...overrides,
  }
}

describe('series.updateTaskRule', () => {
  it('跨月改周一，补缺删多，保留日期重叠的原卡和手动跳过的例外', () => {
    const startDay = '2026-12-30'
    const dto = series.create(createRepeatInput({ rule:dailyRule({ startDay }) }))
    const keep = boards.get('2027-01-04').cards[0]
    series.skip({ seriesId:dto.id, originDay:'2027-01-11' })
    const input = { seriesId:dto.id, expectedVersion:1, rule:weeklyRule({startDay, weekdays:[1]}) }
    expect(series.updateTaskRule(input)).toBe('2027-01-04')
    expect(boards.get(startDay).cards).toHaveLength(0)
    expect(boards.get('2027-01-04').cards).toEqual([keep])
    expect(boards.get('2027-01-11').cards).toHaveLength(0)
    expect(boards.get('2027-01-18').items[0]?.repeatSeries?.version).toBe(2)
    expect(captureAppError(() => series.updateTaskRule(input)).code).toBe('STALE_VERSION')
    expect(boards.get('2027-01-18').cards).toHaveLength(1)
  })

  it('向后移动再恢复时，保留投入，同日只补一张', () => {
    const dto = series.create(createRepeatInput())
    const instance = boards.get(TEST_DAY).items[0]!
    const activity = createItemActivityService({ db:temp.db, clock:temp.clock })
    activity.record({ itemId:instance.id, workDay:TEST_DAY, minutes:17 })
    const input = { seriesId:dto.id, expectedVersion:1, rule:dailyRule({startDay:TEST_DAY_NEXT}) }
    expect(series.updateTaskRule(input)).toBe(TEST_DAY_NEXT)
    expect(boards.get(TEST_DAY).items).toHaveLength(0)
    expect(boards.get(TEST_DAY_NEXT).items).toHaveLength(1)
    series.updateTaskRule({ ...input, expectedVersion:2, rule:dailyRule({untilDay:TEST_DAY}) })
    expect(boards.get(TEST_DAY).items).toMatchObject([{ id:instance.id, workSummary:{actualMin:17} }])
    expect(boards.get(TEST_DAY_NEXT).cards).toHaveLength(0)
  })

  it('日期范围没有有效重复日时保留原规则与卡片', () => {
    const dto = series.create(createRepeatInput())
    const before = boards.get(TEST_DAY)
    series.skip({ seriesId:dto.id, originDay:TEST_DAY_NEXT })
    const rule = dailyRule({startDay:TEST_DAY_NEXT,untilDay:TEST_DAY_NEXT})
    expect(captureAppError(() => series.updateTaskRule({seriesId:dto.id,expectedVersion:1,rule})).code).toBe('INVALID_INPUT')
    expect(boards.get(TEST_DAY)).toEqual(before)
  })
})

describe('series.create：规则、标签与起始日物化', () => {
  it('创建每日规则：返回 SeriesDto（每日）并立刻物化起始日实例与卡片', () => {
    const dto = series.create(createRepeatInput())
    expect(dto).toMatchObject({
      kind: 'task',
      rule: {
        startDay: TEST_DAY,
        untilDay: null,
        frequency: 'daily',
        intervalN: 1,
        weekdays: [],
      },
      ruleLabel: '每日',
      version: 1,
    })
    expect(dto.id).toMatch(/^[0-9a-f-]{36}$/)

    const snapshot = boards.get(TEST_DAY)
    expect(snapshot.items).toHaveLength(1)
    const instance = snapshot.items[0]
    expect(instance).toMatchObject({
      kind: 'repeat',
      title: '每日复习',
      bodyMd: '重复任务正文',
      priority: 2,
      estimateMin: 30,
      status: 'pending',
      archived: false,
      originDay: TEST_DAY,
      seriesId: dto.id,
      parentId: null,
      statusOnDay: 'pending',
      statusChangeDay: null,
      repeatLabel: '每日',
    })
    // 默认瀑布位置（空板：第 0 张）：x=0.06、y=0.10、w=0.18、h=0.20。
    expect(snapshot.cards[0]).toMatchObject({
      boardDay: TEST_DAY,
      itemId: instance.id,
      x: 0.06,
      y: 0.1,
      w: 0.18,
      h: 0.2,
      zOrder: 0,
      version: 1,
    })
  })

  it('ruleLabel 文案全部来自 shared/repeat.ts：每日 / 每 2 天 / 每周一 / 每周一、三 / 每 2 周的周一、周三', () => {
    expect(series.create(createRepeatInput()).ruleLabel).toBe('每日')
    expect(
      series.create(createRepeatInput({ rule: dailyRule({ intervalN: 2 }) })).ruleLabel,
    ).toBe('每 2 天')
    expect(
      series.create(createRepeatInput({ rule: weeklyRule({ weekdays: [1] }) })).ruleLabel,
    ).toBe('每周一')
    expect(
      series.create(createRepeatInput({ rule: weeklyRule({ weekdays: [1, 3] }) })).ruleLabel,
    ).toBe('每周一、三')
    expect(
      series.create(
        createRepeatInput({ rule: weeklyRule({ intervalN: 2, weekdays: [1, 3] }) }),
      ).ruleLabel,
    ).toBe('每 2 周的周一、周三')
    // 0 = 周日（不是周一）。
    expect(
      series.create(createRepeatInput({ rule: weeklyRule({ weekdays: [0] }) })).ruleLabel,
    ).toBe('每周日')
  })

  it('每周规则起始日星期不在勾选内时，起始日不物化；同周勾选日仍会物化', () => {
    // 起始日 2026-12-10 周四，只勾周五：起始日不生成，12-11 周五生成。
    const dto = series.create(
      createRepeatInput({ rule: weeklyRule({ weekdays: [5] }) }),
    )
    expect(boards.get(TEST_DAY).items).toHaveLength(0)
    const friday = boards.get(TEST_DAY_NEXT)
    expect(friday.items).toHaveLength(1)
    expect(friday.items[0]).toMatchObject({
      kind: 'repeat',
      seriesId: dto.id,
      originDay: TEST_DAY_NEXT,
      repeatLabel: '每周五',
    })
  })

  it('规则/标题/优先级/预计非法 → INVALID_INPUT，且不写 series', () => {
    const baseline = temp.db.prepare('SELECT COUNT(*) AS count FROM series').get() as {
      readonly count: number
    }
    const cases: Array<() => unknown> = [
      () => series.create(createRepeatInput({ rule: dailyRule({ intervalN: 0 }) })),
      () => series.create(createRepeatInput({ rule: dailyRule({ intervalN: 1.5 }) })),
      () =>
        series.create(
          createRepeatInput({ rule: dailyRule({ weekdays: [1] as unknown as number[] }) }),
        ),
      () => series.create(createRepeatInput({ rule: weeklyRule({ weekdays: [] }) })),
      () => series.create(createRepeatInput({ rule: weeklyRule({ weekdays: [7] }) })),
      () => series.create(createRepeatInput({ rule: weeklyRule({ weekdays: [1, 1] }) })),
      () => series.create(createRepeatInput({ rule: weeklyRule({ weekdays: [3, 1] }) })),
      () =>
        series.create(
          createRepeatInput({ rule: dailyRule({ untilDay: '2026-12-09' }) }),
        ),
      () =>
        series.create(
          createRepeatInput({ rule: dailyRule({ untilDay: '2026-02-30' }) }),
        ),
      () =>
        series.create(
          createRepeatInput({
            rule: { ...dailyRule(), frequency: 'monthly' as unknown as 'daily' },
          }),
        ),
      () => series.create(createRepeatInput({ title: '   ' })),
      () => series.create(createRepeatInput({ title: '任'.repeat(201) })),
      () => series.create(createRepeatInput({ priority: 4 })),
      () => series.create(createRepeatInput({ estimateMin: 0 })),
      () => series.create(createRepeatInput({ estimateMin: 10_001 })),
    ]
    for (const call of cases) {
      const error = captureAppError(call)
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.retryable).toBe(false)
    }
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM series').get()).toEqual(baseline)
    // 非法创建不产生实例。
    expect(boards.get(TEST_DAY).items).toHaveLength(0)
  })
})

describe('series.skip：只跳过当天、幂等、不影响其它日期', () => {
  it('跳过已生成的那一天：实例与卡片删除；其它日期仍生成；重复 skip 幂等', () => {
    const dto = series.create(createRepeatInput())
    expect(boards.get(TEST_DAY).items).toHaveLength(1)
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM board_card').get()).toEqual({ count: 1 })

    series.skip({ seriesId: dto.id, originDay: TEST_DAY })
    // 当天不再出现，卡片也被删除。
    expect(boards.get(TEST_DAY).items).toHaveLength(0)
    expect(boards.get(TEST_DAY).cards).toHaveLength(0)

    // 其它日期仍生成。
    expect(boards.get(TEST_DAY_NEXT).items).toHaveLength(1)
    expect(boards.get(TEST_DAY_NEXT).items[0].originDay).toBe(TEST_DAY_NEXT)

    // 幂等：再次 skip 成功，屏蔽键仍只有一条。
    expect(() => series.skip({ seriesId: dto.id, originDay: TEST_DAY })).not.toThrow()
    expect(
      temp.db
        .prepare('SELECT COUNT(*) AS count FROM series_skip WHERE series_id = ?')
        .get(dto.id),
    ).toEqual({ count: 1 })
    expect(boards.get(TEST_DAY).items).toHaveLength(0)
  })

  it('跳过尚未生成过的未来日期：该日不生成，之后照常生成', () => {
    const dto = series.create(createRepeatInput())
    series.skip({ seriesId: dto.id, originDay: '2026-12-13' })

    expect(boards.get('2026-12-13').items).toHaveLength(0)
    expect(boards.get('2026-12-12').items).toHaveLength(1)
    expect(boards.get('2026-12-14').items).toHaveLength(1)
    // 只屏蔽了那一天。
    expect(
      temp.db.prepare('SELECT origin_day FROM series_skip WHERE series_id = ?').all(dto.id),
    ).toEqual([{ origin_day: '2026-12-13' }])
  })

  it('不存在的规则 / 非法日期 → INVALID_INPUT', () => {
    const dto = series.create(createRepeatInput())
    expect(
      captureAppError(() => series.skip({ seriesId: 'missing-series', originDay: TEST_DAY })).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() => series.skip({ seriesId: dto.id, originDay: '2026-02-30' })).code,
    ).toBe('INVALID_INPUT')
  })
})

describe('读模型排除', () => {
  it('repeat 实例只出现在板上，不进 item.listTray', () => {
    series.create(createRepeatInput())
    const task = items.createTask({ title: '普通独立任务' })
    const tray = items.listTray(TEST_DAY)
    expect(tray.map((item) => item.id)).toEqual([task.id])
    expect(tray.every((item) => item.kind !== 'repeat')).toBe(true)
  })
})
