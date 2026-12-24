import { describe, expect, it } from 'vitest'
import { calendarHint, solarTerms } from '../../src/renderer/lib/calendarHints'

describe('日历节日提示', () => {
  it('按北京时间定位节气，跨年后仍有完整的二十四节气', () => {
    for (const year of [2025, 2026, 2027, 2028, 2030]) expect(solarTerms(year).size).toBe(24)
    expect(calendarHint('2026-12-22')).toBe('冬至')
    expect(calendarHint('2026-12-21')).toBe('')
    expect(calendarHint('2026-04-05')).toBe('清明')
  })
  it('公历与农历节日可以重叠，按北京时间朔日校准', () => {
    expect(calendarHint('2026-02-16')).toBe('除夕')
    expect(calendarHint('2026-02-17')).toBe('春节')
    expect(calendarHint('2027-02-06')).toBe('春节')
    expect(calendarHint('2026-09-25')).toBe('中秋节')
    expect(calendarHint('2020-10-01')).toBe('国庆节 · 中秋节')
    expect(calendarHint('2028-01-01')).toBe('元旦')
  })
  it('只提示节日和节气，普通日期不标注休息或上班', () => {
    expect(calendarHint('2027-01-01')).toBe('元旦')
    expect(calendarHint('2027-01-03')).toBe('')
    expect(calendarHint('2027-01-31')).toBe('')
    expect(calendarHint('2027-02-05')).toBe('除夕')
    expect(calendarHint('2027-02-07')).toBe('')
    expect(calendarHint('2027-02-20')).toBe('元宵节')
    expect(calendarHint('2027-02-21')).toBe('')
  })
})
