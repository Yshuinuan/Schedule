import { describe, expect, it } from 'vitest'

import {
  MINUTES_MAX,
  TEXT_MAX,
  formatDuration,
  formatWorkDayLabel,
  validateRecordForm,
} from '../../src/renderer/lib/workLog'

const TODAY = '2026-12-12'

describe('实际投入文案 formatDuration', () => {
  it('105 → 1 小时 45 分钟；30 → 30 分钟；0 → 0 分钟', () => {
    expect(formatDuration(105)).toBe('1 小时 45 分钟')
    expect(formatDuration(30)).toBe('30 分钟')
    expect(formatDuration(0)).toBe('0 分钟')
  })

  it('整小时、非整小时与非法值', () => {
    expect(formatDuration(60)).toBe('1 小时')
    expect(formatDuration(120)).toBe('2 小时')
    expect(formatDuration(61)).toBe('1 小时 1 分钟')
    expect(formatDuration(-5)).toBe('0 分钟')
    expect(formatDuration(Number.NaN)).toBe('0 分钟')
  })
})

describe('发生日文案 formatWorkDayLabel', () => {
  it('中文月日，非法值原样返回', () => {
    expect(formatWorkDayLabel('2026-12-11')).toBe('12 月 11 日')
    expect(formatWorkDayLabel('2026-01-05')).toBe('1 月 5 日')
    expect(formatWorkDayLabel('bad-day')).toBe('bad-day')
  })
})

describe('记录投入表单校验', () => {
  const base = {
    workDay: TODAY,
    minutes: '45',
    outcome: '完成了第一章',
    difficulty: '',
    nextStep: '',
  }

  it('合法输入给出可提交 payload（文本 trim）', () => {
    const result = validateRecordForm('item-1', { ...base, outcome: '  完成了第一章  ' }, TODAY)
    expect(result.canSubmit).toBe(true)
    expect(result.input).toEqual({
      itemId: 'item-1',
      workDay: TODAY,
      minutes: 45,
      outcome: '完成了第一章',
      difficulty: '',
      nextStep: '',
    })
  })

  it('分钟可空（null），文本至少一项即可提交', () => {
    const result = validateRecordForm(
      'item-1',
      { workDay: TODAY, minutes: '', outcome: '', difficulty: '卡在环境', nextStep: '' },
      TODAY,
    )
    expect(result.canSubmit).toBe(true)
    expect(result.input).toEqual({
      itemId: 'item-1',
      workDay: TODAY,
      minutes: null,
      outcome: '',
      difficulty: '卡在环境',
      nextStep: '',
    })
  })

  it('全空时禁用并给原因', () => {
    const result = validateRecordForm(
      'item-1',
      { workDay: TODAY, minutes: '', outcome: ' ', difficulty: '', nextStep: '' },
      TODAY,
    )
    expect(result.canSubmit).toBe(false)
    expect(result.input).toBeNull()
    expect(result.contentError).toContain('至少填写')
  })

  it('发生日必须合法且不得超过今天', () => {
    expect(
      validateRecordForm('item-1', { ...base, workDay: '' }, TODAY).workDayError,
    ).toContain('请选择')
    expect(
      validateRecordForm('item-1', { ...base, workDay: '2026-02-30' }, TODAY).workDayError,
    ).toContain('请选择')
    const future = validateRecordForm('item-1', { ...base, workDay: '2026-12-13' }, TODAY)
    expect(future.canSubmit).toBe(false)
    expect(future.workDayError).toBe('发生日不能晚于今天')
  })

  it('分钟需为 0–1440 的整数（0 允许、负数/小数/超限拒绝）', () => {
    for (const [value, expected] of [
      ['-1', '之间'],
      ['1.5', '整数'],
      [String(MINUTES_MAX + 1), '之间'],
      ['abc', '整数'],
    ] as const) {
      const result = validateRecordForm('item-1', { ...base, minutes: value }, TODAY)
      expect(result.canSubmit).toBe(false)
      expect(result.minutesError).toContain(expected)
    }
    const zero = validateRecordForm('item-1', { ...base, minutes: '0' }, TODAY)
    expect(zero.canSubmit).toBe(true)
    expect(zero.input?.minutes).toBe(0)
  })

  it(`文本超过 ${TEXT_MAX} 字给出原因`, () => {
    const result = validateRecordForm(
      'item-1',
      { ...base, outcome: '字'.repeat(TEXT_MAX + 1) },
      TODAY,
    )
    expect(result.canSubmit).toBe(false)
    expect(result.contentError).toContain(String(TEXT_MAX))
  })
})
