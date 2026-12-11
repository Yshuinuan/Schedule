import { describe, expect, it } from 'vitest'

import type { RepeatRuleDto } from '../../../src/shared/api'
import { dayDiff, isSeriesDueOnDay, weekdayOf } from '../../../src/main/services/repeatRule'
import { TEST_DAY } from '../helpers/database'

/**
 * 重复规则到期判定纯函数（不碰数据库）。
 * 基准：2026-12-10 是周四（getDay=4）；2026-12-13 是周日（0）；2026-12-14 是周一（1）。
 */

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
    weekdays: [1],
    ...overrides,
  }
}

function dueDays(rule: RepeatRuleDto, days: readonly string[]): string[] {
  return days.filter((day) => isSeriesDueOnDay(rule, day))
}

describe('日历基准与天数差', () => {
  it('weekdayOf 以 0=周日；dayDiff 返回整天数差', () => {
    expect(weekdayOf('2026-12-13')).toBe(0)
    expect(weekdayOf('2026-12-10')).toBe(4)
    expect(weekdayOf('2026-12-14')).toBe(1)
    expect(dayDiff('2026-12-10', '2026-12-14')).toBe(4)
    expect(dayDiff('2026-12-10', '2026-12-10')).toBe(0)
    expect(dayDiff('2026-12-31', '2027-01-01')).toBe(1)
  })
})

describe('daily 到期集合', () => {
  it('每 1 日：从起始日起连续 5 天全部到期', () => {
    const days = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
    expect(dueDays(dailyRule(), days)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ])
  })

  it('每 2 日：起始日、+2、+4…（5 天 = 3 次）', () => {
    const days = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']
    expect(dueDays(dailyRule({ intervalN: 2 }), days)).toEqual([
      '2026-12-10',
      '2026-12-12',
      '2026-12-14',
    ])
  })
})

describe('weekly 到期集合（0=周日、以 startDay 所在周为锚点）', () => {
  it('每周一：跨 4 周命中周一', () => {
    const days = [
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-20',
      '2026-12-21',
      '2026-12-27',
      '2026-12-28',
      '2027-01-03',
      '2027-01-04',
    ]
    expect(dueDays(weeklyRule({ weekdays: [1] }), days)).toEqual([
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
      '2027-01-04',
    ])
  })

  it('每周一、三：跨 4 周命中每周一与周三', () => {
    const days = [
      '2026-12-10',
      '2026-12-13',
      '2026-12-14',
      '2026-12-16',
      '2026-12-21',
      '2026-12-23',
      '2026-12-28',
      '2026-12-30',
      '2027-01-04',
      '2027-01-06',
    ]
    expect(dueDays(weeklyRule({ weekdays: [1, 3] }), days)).toEqual([
      '2026-12-14',
      '2026-12-16',
      '2026-12-21',
      '2026-12-23',
      '2026-12-28',
      '2026-12-30',
      '2027-01-04',
      '2027-01-06',
    ])
  })

  it('每 2 周的周一：锚点周算 0，隔周命中', () => {
    const days = ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04', '2027-01-11']
    expect(dueDays(weeklyRule({ intervalN: 2, weekdays: [1] }), days)).toEqual([
      '2026-12-21',
      '2027-01-04',
    ])
  })

  it('weekdays 含 0 = 周日（不是周一）', () => {
    const days = ['2026-12-13', '2026-12-14', '2026-12-20', '2026-12-21']
    expect(dueDays(weeklyRule({ weekdays: [0] }), days)).toEqual([
      '2026-12-13',
      '2026-12-20',
    ])
  })

  it('起始日星期不在勾选内时，起始日不到期；同周之后的勾选日仍到期', () => {
    // 起始日 2026-12-09（周三），只勾周五：12-09 不到期，同周 12-11（周五）到期。
    const rule = weeklyRule({ startDay: '2026-12-09', weekdays: [5] })
    expect(isSeriesDueOnDay(rule, '2026-12-09')).toBe(false)
    expect(isSeriesDueOnDay(rule, '2026-12-11')).toBe(true)
    expect(isSeriesDueOnDay(rule, '2026-12-18')).toBe(true)
  })
})

describe('untilDay 边界', () => {
  it('untilDay = startDay：只命中起始日', () => {
    const rule = dailyRule({ untilDay: '2026-12-10' })
    expect(dueDays(rule, ['2026-12-10', '2026-12-11', '2026-12-12'])).toEqual(['2026-12-10'])
  })

  it('untilDay 含最后一天，之后不再命中', () => {
    const rule = dailyRule({ untilDay: '2026-12-12' })
    expect(dueDays(rule, ['2026-12-11', '2026-12-12', '2026-12-13'])).toEqual([
      '2026-12-11',
      '2026-12-12',
    ])
  })
})
