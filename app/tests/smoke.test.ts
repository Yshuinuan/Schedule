import { describe, expect, it } from 'vitest'

import { ALL_CHANNELS, TIMER_CHANGED } from '../src/shared/channels'
import { addDays, isValidDay, todayOf } from '../src/shared/date'
import { formatRepeatRule } from '../src/shared/repeat'
import type { RepeatRuleDto } from '../src/shared/api'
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
  it('通道名唯一且与 AppApi 的 86 个方法和文件拖入通道一一对应、顺序一致', () => {
    expect(ALL_CHANNELS).toHaveLength(95)
    expect(new Set(ALL_CHANNELS).size).toBe(ALL_CHANNELS.length)
    expect(ALL_CHANNELS).toEqual([
      'app.today',
      'item.createPlainNote',
      'item.createTask',
      'item.listTray',
      'item.transition',
      'item.record',
      'item.detail',
      'item.listArchived',
      'item.restore',
      'item.delete',
      'item.updateDeadline',
      'item.updateContent',
      'board.get',
      'board.place',
      'board.move',
      'board.remove',
      'board.placeDocument',
      'board.removeDocument',
      'board.resizeCard',
      'book.create',
      'book.addChild',
      'book.listTray',
      'book.detail',
      'book.confirmDone',
      'series.create',
      'series.skip',
      'series.updateTaskRule',
      'series.createEvent',
      'calendar.range',
      'calendar.recognizeCourses',
      'calendar.importCourses',
      'calendar.saveEvent',
      'calendar.deleteEvent',
      'calendar.candidates',
      'event.linkCandidates',
      'event.linkNote',
      'event.linkedNotes',
      'event.createLinkedNote',
      'event.unlinkNote',
      'block.save',
      'block.delete',
      'document.create',
      'document.save',
      'document.detail',
      'document.archive',
      'resource.pickAndImport',
      'resource.importDropped',
      'resource.addUrl',
      'resource.list',
      'resource.search',
      'resource.listLinks',
      'resource.listForItem',
      'resource.link',
      'resource.unlink',
      'resource.delete',
      'resource.open',
      'resource.export',
      'timer.get',
      'timer.start',
      'timer.pause',
      'timer.resume',
      'timer.stop',
      'timer.skip',
      'timer.setDurations',
      'timer.setToggles',
      'ai.state',
      'ai.send',
      'ai.confirm',
      'ai.cancelStep',
      'ai.retryStep',
      'ai.clearSession',
      'ai.retryMessage',
      'ai.brief',
      'ai.setApiKey',
      'ai.keyStatus',
      'ai.clearApiKey',
      'ai.memoryList',
      'ai.memoryAdd',
      'ai.memoryUpdate',
      'ai.memoryRemove',
      'ai.memoryClear',
      'ai.memoryConfirmCandidate',
      'ai.memorySkipCandidate',
      'zone.list',
      'zone.replaceDay',
      'preset.list',
      'preset.save',
      'preset.remove',
      'preset.applyToDay',
      'settings.get',
      'settings.setDefaultPreset',
      'settings.setCloseToTray',
      'decor.list',
      'decor.pickImage',
      'decor.saveToday',
    ])
  })

  it('timer.changed 是单向事件通道，不在 invoke 通道表里', () => {
    expect(TIMER_CHANGED).toBe('timer.changed')
    expect(ALL_CHANNELS).not.toContain(TIMER_CHANGED)
    expect(new Set(ALL_CHANNELS).size).toBe(ALL_CHANNELS.length)
  })
})

describe('shared/repeat 规则标签', () => {
  const baseRule: RepeatRuleDto = {
    startDay: '2026-12-01',
    untilDay: null,
    frequency: 'daily',
    intervalN: 1,
    weekdays: [],
  }
  const withRule = (overrides: Partial<RepeatRuleDto>): RepeatRuleDto => ({
    ...baseRule,
    ...overrides,
  })

  it('daily：每日 / 每 N 天', () => {
    expect(formatRepeatRule(baseRule)).toBe('每日')
    expect(formatRepeatRule(withRule({ intervalN: 3 }))).toBe('每 3 天')
  })

  it('weekly：星期短名，0=周日（不是 1=周日）；标签按周一→周日显示（D-018）', () => {
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [1] }))).toBe('每周一')
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [1, 3] }))).toBe(
      '每周一、三',
    )
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [0] }))).toBe('每周日')
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [6] }))).toBe('每周六')
    // D-018：存储是数值升序 [0,6]，显示按周一→周日 → 六、日。
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [0, 6] }))).toBe(
      '每周六、日',
    )
  })

  it('weekly：每 N 周', () => {
    expect(
      formatRepeatRule(withRule({ frequency: 'weekly', intervalN: 2, weekdays: [2] })),
    ).toBe('每 2 周的周二')
    expect(
      formatRepeatRule(withRule({ frequency: 'weekly', intervalN: 2, weekdays: [1, 3] })),
    ).toBe('每 2 周的周一、周三')
  })

  it('非法/无法解释的规则统一显示「自定义」', () => {
    expect(formatRepeatRule(withRule({ intervalN: 0 }))).toBe('自定义')
    expect(formatRepeatRule(withRule({ frequency: 'daily', weekdays: [1] }))).toBe('自定义')
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [] }))).toBe('自定义')
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [3, 1] }))).toBe('自定义')
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [1, 1] }))).toBe('自定义')
    expect(formatRepeatRule(withRule({ frequency: 'weekly', weekdays: [7] }))).toBe('自定义')
    expect(formatRepeatRule(withRule({ untilDay: '2026-11-30' }))).toBe('自定义')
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
