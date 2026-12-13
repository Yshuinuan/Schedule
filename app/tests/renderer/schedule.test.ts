import { describe, expect, it } from 'vitest'

import {
  blockCrossDay,
  blockDurationMinutes,
  defaultScheduleDay,
  formatBlockTimeLabel,
  validateScheduleForm,
} from '../../src/renderer/lib/schedule'
import { makePlanBlock } from './testDoubles'

describe('排期块展示：时段/跨日/时长', () => {
  it('同日与跨日时段标签与跨日标记', () => {
    const same = makePlanBlock({ startLocal: '2026-12-10T14:00', endLocal: '2026-12-10T15:30' })
    expect(formatBlockTimeLabel(same)).toBe('12-10 14:00 – 15:30')
    expect(blockCrossDay(same)).toBe(false)
    expect(blockDurationMinutes(same)).toBe(90)

    const cross = makePlanBlock({ startLocal: '2026-12-10T22:00', endLocal: '2026-12-11T01:00' })
    expect(formatBlockTimeLabel(cross)).toBe('12-10 22:00 – 12-11 01:00')
    expect(blockCrossDay(cross)).toBe(true)
    expect(blockDurationMinutes(cross)).toBe(180)
  })
})

describe('任务端排期表单：精确到分钟', () => {
  it('合法输入返回本地日期时间；结束必须晚于开始', () => {
    expect(
      validateScheduleForm({ day: '2026-12-13', startTime: '08:30', endTime: '10:05' }, 'task-1'),
    ).toEqual({
      canSubmit: true,
      error: null,
      input: { startLocal: '2026-12-13T08:30', endLocal: '2026-12-13T10:05' },
    })
    expect(
      validateScheduleForm({ day: '2026-12-13', startTime: '10:00', endTime: '10:00' }, 'task-1')
        .error,
    ).toBe('结束时间必须晚于开始时间')
    expect(
      validateScheduleForm({ day: '2026-12-13', startTime: '9:00', endTime: '10:00' }, 'task-1')
        .error,
    ).toBe('时间格式应为 HH:mm')
    expect(
      validateScheduleForm({ day: '2026-13-40', startTime: '09:00', endTime: '10:00' }, 'task-1')
        .error,
    ).toBe('日期不合法')
    expect(
      validateScheduleForm({ day: '2026-12-13', startTime: '09:00', endTime: '10:00' }, '').error,
    ).toBe('事项不存在')
  })

  it('默认日期非法时回退今天', () => {
    expect(defaultScheduleDay('bad')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(defaultScheduleDay('2026-12-13')).toBe('2026-12-13')
  })
})
