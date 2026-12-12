import { describe, expect, it } from 'vitest'

import {
  canBoardStep,
  canStep,
  dayRange,
  normalizeCurrentDay,
  stepBoardDay,
  stepDay,
} from '../../src/renderer/lib/dateNav'
import { formatBoardDate, weekdayLabel } from '../../src/renderer/lib/dateFormat'

const TODAY = '2026-12-10'
const YESTERDAY = '2026-12-09'
const TOMORROW = '2026-12-11'

describe('日期三角只在昨天/今天/明天之间（R11）', () => {
  it('今天 → 左 = 昨天；昨天再往左不变', () => {
    expect(stepDay(TODAY, TODAY, -1)).toBe(YESTERDAY)
    expect(stepDay(YESTERDAY, TODAY, -1)).toBe(YESTERDAY)
  })

  it('今天 → 右 = 明天；明天再往右不变', () => {
    expect(stepDay(TODAY, TODAY, 1)).toBe(TOMORROW)
    expect(stepDay(TOMORROW, TODAY, 1)).toBe(TOMORROW)
  })

  it('昨天 → 右 = 今天；明天 → 左 = 今天', () => {
    expect(stepDay(YESTERDAY, TODAY, 1)).toBe(TODAY)
    expect(stepDay(TOMORROW, TODAY, -1)).toBe(TODAY)
  })

  it('canStep 在边界上禁用对应三角', () => {
    expect(canStep(TODAY, TODAY, -1)).toBe(true)
    expect(canStep(TODAY, TODAY, 1)).toBe(true)
    expect(canStep(YESTERDAY, TODAY, -1)).toBe(false)
    expect(canStep(YESTERDAY, TODAY, 1)).toBe(true)
    expect(canStep(TOMORROW, TODAY, 1)).toBe(false)
    expect(canStep(TOMORROW, TODAY, -1)).toBe(true)
  })

  it('范围外日期收进今天，不出现第四个日期', () => {
    expect(normalizeCurrentDay('2026-01-01', TODAY)).toBe(TODAY)
    expect(normalizeCurrentDay(TOMORROW, TODAY)).toBe(TOMORROW)
    expect(stepDay('2026-01-01', TODAY, -1)).toBe(YESTERDAY)
    expect(stepDay('2027-01-01', TODAY, 1)).toBe(TOMORROW)
  })

  it('跨月、跨年边界', () => {
    expect(stepDay('2027-01-01', '2027-01-01', -1)).toBe('2026-12-31')
    expect(stepDay('2026-12-31', '2026-12-31', 1)).toBe('2027-01-01')
    expect(stepDay('2026-03-01', '2026-03-01', -1)).toBe('2026-02-28')
  })

  it('dayRange 给出三个相邻日期', () => {
    expect(dayRange(TODAY)).toEqual({ yesterday: YESTERDAY, today: TODAY, tomorrow: TOMORROW })
  })
})

describe('白板顶部日期格式', () => {
  it('按任务书示例排版', () => {
    expect(formatBoardDate('2026-12-10')).toBe('12 月 10 日 · 周四')
  })
  it('星期按本地日历计算，不补零', () => {
    expect(weekdayLabel('2026-12-13')).toBe('周日')
    expect(formatBoardDate('2026-01-05')).toBe('1 月 5 日 · 周一')
  })

  it('非法日期返回空串', () => {
    expect(weekdayLabel('2026-02-30')).toBe('')
    expect(formatBoardDate('')).toBe('')
    expect(formatBoardDate('not-a-day')).toBe('')
  })
})

describe('日历跳转后的白板日期导航（窗口外自由前后翻）', () => {
  it('窗口外按 ±1 自由翻动，仍可跨月/跨年', () => {
    expect(stepBoardDay('2026-01-01', TODAY, -1)).toBe('2025-12-31')
    expect(stepBoardDay('2026-01-31', TODAY, 1)).toBe('2026-02-01')
    expect(stepBoardDay('2027-01-01', TODAY, 1)).toBe('2027-01-02')
  })

  it('窗口外两个方向都可点；窗口内保持原边界语义', () => {
    expect(canBoardStep('2026-01-01', TODAY, -1)).toBe(true)
    expect(canBoardStep('2026-01-01', TODAY, 1)).toBe(true)
    expect(canBoardStep(YESTERDAY, TODAY, -1)).toBe(false)
    expect(canBoardStep(TOMORROW, TODAY, 1)).toBe(false)
    expect(stepBoardDay(YESTERDAY, TODAY, -1)).toBe(YESTERDAY)
    expect(stepBoardDay(TOMORROW, TODAY, 1)).toBe(TOMORROW)
  })
})
