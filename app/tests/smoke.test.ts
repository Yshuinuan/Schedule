import { describe, expect, it } from 'vitest'

import { ALL_CHANNELS } from '../src/shared/channels'
import { addDays, isValidDay, todayOf } from '../src/shared/date'
import { daySchema, parseInput } from '../src/shared/validation'

describe('shared/date 纯函数', () => {
  it('isValidDay 只接受本地有效日期', () => {
    expect(isValidDay('2026-12-10')).toBe(true)
    expect(isValidDay('2024-02-29')).toBe(true)
    expect(isValidDay('2026-02-29')).toBe(false)
    expect(isValidDay('2026-02-30')).toBe(false)
    expect(isValidDay('2026-2-3')).toBe(false)
    expect(isValidDay('2026-12-10T00:00:00Z')).toBe(false)
    expect(isValidDay(20261210)).toBe(false)
    expect(isValidDay(null)).toBe(false)
  })

  it('todayOf 使用本地日历日，不因 UTC 偏移串日', () => {
    expect(todayOf(new Date(2026, 0, 1, 0, 30, 0))).toBe('2026-01-01')
    expect(todayOf(new Date(2026, 11, 31, 23, 30, 0))).toBe('2026-12-31')
  })

  it('addDays 跨月、跨年、闰年正确', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDays('2026-01-01', 0)).toBe('2026-01-01')
  })
})

describe('IPC 通道', () => {
  it('通道名唯一且与 AppApi 的 16 个方法一一对应、顺序一致', () => {
    expect(ALL_CHANNELS).toHaveLength(16)
    expect(new Set(ALL_CHANNELS).size).toBe(ALL_CHANNELS.length)
    expect(ALL_CHANNELS).toEqual([
      'app.today',
      'item.createPlainNote',
      'item.createTask',
      'item.listTray',
      'item.transition',
      'item.record',
      'item.detail',
      'board.get',
      'board.place',
      'board.move',
      'board.remove',
      'book.create',
      'book.addChild',
      'book.listTray',
      'book.detail',
      'book.confirmDone',
    ])
  })
})

describe('统一入参校验', () => {
  it('合法日期通过 daySchema', () => {
    expect(parseInput(daySchema, '2026-12-10')).toEqual({ ok: true, data: '2026-12-10' })
  })

  it('非法入参规范化为 INVALID_INPUT', () => {
    const result = parseInput(daySchema, '2026-13-40')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_INPUT')
      expect(result.error.message.length).toBeGreaterThan(0)
    }
  })
})
