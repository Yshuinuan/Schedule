import { describe, expect, it } from 'vitest'

import {
  defaultEventSeriesFormValues,
  validateEventSeriesForm,
  type EventSeriesFormValues,
} from '../../src/renderer/lib/eventSeries'
import { formatRepeatRule } from '../../src/shared/repeat'

const BASE: EventSeriesFormValues = {
  title: '每周组会',
  description: '例会',
  allDay: false,
  startTime: '09:00',
  endTime: '10:00',
  frequency: 'weekly',
  intervalN: '1',
  weekdays: [1],
  startDay: '2026-12-07',
  untilDay: '',
}

describe('重复日程表单：校验与 payload', () => {
  it('每周一 09:00–10:00 → CreateEventSeriesInput；预览与 formatRepeatRule 一致', () => {
    const result = validateEventSeriesForm(BASE)
    expect(result.canCreate).toBe(true)
    expect(result.input).toEqual({
      title: '每周组会',
      description: '例会',
      allDay: false,
      startLocalTime: '09:00',
      endLocalTime: '10:00',
      rule: {
        startDay: '2026-12-07',
        untilDay: null,
        frequency: 'weekly',
        intervalN: 1,
        weekdays: [1],
      },
    })
    expect(result.preview).toBe(formatRepeatRule(result.rule))
    expect(result.preview).toBe('每周一')
  })

  it('全天重复日程：payload 起止时刻为 null', () => {
    const result = validateEventSeriesForm({
      ...BASE,
      allDay: true,
      startTime: '',
      endTime: '',
      frequency: 'daily',
      weekdays: [],
    })
    expect(result.canCreate).toBe(true)
    expect(result.input).toMatchObject({
      allDay: true,
      startLocalTime: null,
      endLocalTime: null,
    })
    expect(result.preview).toBe('每日')
  })

  it('非全天必填时刻；结束必须晚于开始（跨午夜被拒）', () => {
    const missing = validateEventSeriesForm({ ...BASE, startTime: '' })
    expect(missing.startTimeError).toBe('开始时刻格式应为 HH:mm')
    expect(missing.canCreate).toBe(false)

    const equal = validateEventSeriesForm({ ...BASE, endTime: '09:00' })
    expect(equal.endTimeError).toBe('结束时刻必须晚于开始时刻（暂不支持跨午夜）')
    expect(equal.canCreate).toBe(false)

    const crossMidnight = validateEventSeriesForm({
      ...BASE,
      startTime: '22:00',
      endTime: '01:00',
    })
    expect(crossMidnight.endTimeError).toContain('暂不支持跨午夜')
    expect(crossMidnight.canCreate).toBe(false)
  })

  it('名称空/超长、每周未选星期、间隔非法、结束日早于起始日 → 禁用', () => {
    expect(validateEventSeriesForm({ ...BASE, title: '  ' }).titleError).toBe('日程名称不能为空')
    expect(
      validateEventSeriesForm({ ...BASE, title: '字'.repeat(201) }).titleError,
    ).toContain('200')
    expect(
      validateEventSeriesForm({ ...BASE, weekdays: [] }).weekdaysError,
    ).toBe('至少选择一个星期')
    expect(validateEventSeriesForm({ ...BASE, intervalN: '0' }).intervalError).toContain('1–30')
    expect(
      validateEventSeriesForm({ ...BASE, untilDay: '2026-12-01' }).untilDayError,
    ).toBe('结束日期不能早于起始日')
    expect(validateEventSeriesForm({ ...BASE, startDay: '' }).startDayError).toBe(
      '起始日不能为空',
    )
  })

  it('默认值：定时、每周、09:00–10:00、起始日=给定日', () => {
    expect(defaultEventSeriesFormValues('2026-12-10')).toMatchObject({
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      frequency: 'weekly',
      startDay: '2026-12-10',
    })
  })
})
