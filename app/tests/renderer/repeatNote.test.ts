import { describe, expect, it } from 'vitest'

import {
  REPEAT_INTERVAL_MAX,
  WEEKDAY_OPTIONS,
  buildRepeatRule,
  formatRepeatPreview,
  validateRepeatForm,
  weekdayOf,
  type RepeatFormValues,
} from '../../src/renderer/lib/repeatNote'
import { formatRepeatRule } from '../../src/shared/repeat'

function baseValues(overrides: Partial<RepeatFormValues> = {}): RepeatFormValues {
  return {
    title: '整理错题',
    bodyMd: '每天 10 分钟',
    priority: 2,
    estimateMin: 15,
    frequency: 'daily',
    intervalN: 1,
    weekdays: [],
    startDay: '2026-12-10',
    untilDay: '',
    ...overrides,
  }
}

describe('repeatNote：星期与规则构造', () => {
  it('星期按钮顺序为「一 二 三 四 五 六 日」，值仍是 0=周日', () => {
    expect(WEEKDAY_OPTIONS.map((option) => option.label)).toEqual(['一', '二', '三', '四', '五', '六', '日'])
    expect(WEEKDAY_OPTIONS.map((option) => option.value)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(WEEKDAY_OPTIONS[WEEKDAY_OPTIONS.length - 1]?.value).toBe(0)
  })

  it('weekdayOf：2026-12-10 是周四、2026-12-13 是周日', () => {
    expect(weekdayOf('2026-12-10')).toBe(4)
    expect(weekdayOf('2026-12-13')).toBe(0)
    expect(weekdayOf('2026-12-14')).toBe(1)
  })

  it('每日规则 weekdays 强制为空数组；每周规则去重并升序（0 在最前）', () => {
    expect(buildRepeatRule(baseValues({ weekdays: [1, 3] }))).toMatchObject({
      frequency: 'daily',
      weekdays: [],
    })
    expect(
      buildRepeatRule(baseValues({ frequency: 'weekly', weekdays: [0, 5, 3, 3] })).weekdays,
    ).toEqual([0, 3, 5])
  })
})

describe('repeatNote：预览文案与 shared 纯函数一致', () => {
  it.each([
    { label: '每日', values: baseValues() },
    { label: '每 2 天', values: baseValues({ intervalN: 2 }) },
    { label: '每周一', values: baseValues({ frequency: 'weekly', weekdays: [1] }) },
    { label: '每周一、三', values: baseValues({ frequency: 'weekly', weekdays: [1, 3] }) },
    {
      label: '每 2 周的周一、周三',
      values: baseValues({ frequency: 'weekly', intervalN: 2, weekdays: [1, 3] }),
    },
  ])('$label', ({ values }) => {
    expect(formatRepeatPreview(values)).toBe(formatRepeatRule(buildRepeatRule(values)))
  })
})

describe('repeatNote：表单校验', () => {
  it('合法每日输入给出 payload（weekdays 为 []、estimateMin 数字）', () => {
    const result = validateRepeatForm(
      baseValues({ title: '  整理错题  ', intervalN: '2', estimateMin: '30' }),
    )
    expect(result.canCreate).toBe(true)
    expect(result.input).toEqual({
      title: '整理错题',
      bodyMd: '每天 10 分钟',
      priority: 2,
      estimateMin: 30,
      rule: {
        startDay: '2026-12-10',
        untilDay: null,
        frequency: 'daily',
        intervalN: 2,
        weekdays: [],
      },
    })
  })

  it('合法每周输入：weekdays 升序（0=周日排最前）', () => {
    const result = validateRepeatForm(
      baseValues({ frequency: 'weekly', intervalN: 1, weekdays: [3, 1, 1] }),
    )
    expect(result.canCreate).toBe(true)
    expect(result.input?.rule.weekdays).toEqual([1, 3])
    expect(result.input?.rule.frequency).toBe('weekly')
  })

  it('任务名为空/纯空格给原因', () => {
    for (const title of ['', '   ', '\n']) {
      const result = validateRepeatForm(baseValues({ title }))
      expect(result.canCreate).toBe(false)
      expect(result.titleError).toBe('任务名不能为空')
      expect(result.input).toBeNull()
    }
  })

  it('每周未选星期给原因', () => {
    const result = validateRepeatForm(baseValues({ frequency: 'weekly', weekdays: [] }))
    expect(result.canCreate).toBe(false)
    expect(result.weekdaysError).toBe('至少选择一个星期')
  })

  it('间隔 0 / 31 越界给原因', () => {
    for (const intervalN of [0, -1, REPEAT_INTERVAL_MAX + 1, 1.5]) {
      const result = validateRepeatForm(baseValues({ intervalN }))
      expect(result.canCreate).toBe(false)
      expect(result.intervalError).toContain('1–30')
    }
    expect(validateRepeatForm(baseValues({ intervalN: '30' })).canCreate).toBe(true)
  })

  it('结束日期早于起始日给原因；同日允许', () => {
    const early = validateRepeatForm(
      baseValues({ startDay: '2026-12-10', untilDay: '2026-12-09' }),
    )
    expect(early.canCreate).toBe(false)
    expect(early.untilDayError).toBe('结束日期不能早于起始日')

    const same = validateRepeatForm(baseValues({ startDay: '2026-12-10', untilDay: '2026-12-10' }))
    expect(same.canCreate).toBe(true)
    expect(same.input?.rule.untilDay).toBe('2026-12-10')
  })

  it('起始日格式非法/为空给原因', () => {
    expect(validateRepeatForm(baseValues({ startDay: '2026-02-30' })).startDayError).toBe(
      '起始日格式不正确',
    )
    expect(validateRepeatForm(baseValues({ startDay: '' })).startDayError).toBe('起始日不能为空')
  })
})
