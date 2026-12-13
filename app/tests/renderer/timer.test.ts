import { describe, expect, it } from 'vitest'

import {
  TIMER_FOCUS_MAX,
  TIMER_FOCUS_MIN,
  TIMER_REST_MAX,
  TIMER_REST_MIN,
  canEndFocus,
  canSkipBreak,
  clampDuration,
  formatClock,
  formatFocusDuration,
  parseDurationInput,
  primaryAction,
  progressRatio,
  remainingMsAt,
  timerPhaseLabel,
  timerStatusLabel,
} from '../../src/renderer/lib/timer'
import { makeTimerSnapshot } from './testDoubles'

describe('计时字幕纯函数：格式化与插值', () => {
  it('formatClock 向上取整、归零不为负、分钟不截断', () => {
    expect(formatClock(25 * 60 * 1000)).toBe('25:00')
    expect(formatClock(65_000)).toBe('01:05')
    expect(formatClock(1)).toBe('00:01')
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(-500)).toBe('00:00')
    expect(formatClock(180 * 60 * 1000)).toBe('180:00')
  })

  it('running 本地插值；暂停/待开始不随时间变化；不为负', () => {
    const running = makeTimerSnapshot({
      state: 'running',
      remainingMs: 10_000,
      serverNowMs: 1_000,
    })
    expect(remainingMsAt(running, 1_000)).toBe(10_000)
    expect(remainingMsAt(running, 4_000)).toBe(7_000)
    expect(remainingMsAt(running, 99_000)).toBe(0)
    expect(remainingMsAt(running, 500)).toBe(10_000)

    const paused = makeTimerSnapshot({ state: 'paused', remainingMs: 7_000, serverNowMs: 1_000 })
    expect(remainingMsAt(paused, 99_000)).toBe(7_000)
    const idle = makeTimerSnapshot({ state: 'idle', remainingMs: 25 * 60 * 1000 })
    expect(remainingMsAt(idle, 99_000)).toBe(25 * 60 * 1000)
  })

  it('今日累计格式：分、小时、小时+分钟', () => {
    expect(formatFocusDuration(0)).toBe('0 分钟')
    expect(formatFocusDuration(18 * 60_000 + 59_000)).toBe('18 分钟')
    expect(formatFocusDuration(65 * 60_000)).toBe('1 小时 5 分钟')
    expect(formatFocusDuration(60 * 60_000)).toBe('1 小时')
    expect(formatFocusDuration(-1)).toBe('0 分钟')
  })

  it('进度比例按冻结时长计算并夹在 0–1', () => {
    const snapshot = makeTimerSnapshot({ durationMs: 10_000 })
    expect(progressRatio(snapshot, 10_000)).toBe(0)
    expect(progressRatio(snapshot, 5_000)).toBe(0.5)
    expect(progressRatio(snapshot, 0)).toBe(1)
    expect(progressRatio(snapshot, 20_000)).toBe(0)
    expect(progressRatio(makeTimerSnapshot({ durationMs: 0 }), 0)).toBe(0)
  })

  it('阶段/状态文案与可用操作', () => {
    expect(timerPhaseLabel('focus')).toBe('专注')
    expect(timerPhaseLabel('shortBreak')).toBe('短休息')
    expect(timerStatusLabel('focus', 'idle')).toBe('专注待开始')
    expect(timerStatusLabel('shortBreak', 'running')).toBe('短休息进行中')

    expect(primaryAction('idle')).toBe('start')
    expect(primaryAction('running')).toBe('pause')
    expect(primaryAction('paused')).toBe('resume')

    expect(canEndFocus('focus', 'running')).toBe(true)
    expect(canEndFocus('focus', 'paused')).toBe(true)
    expect(canEndFocus('focus', 'idle')).toBe(false)
    expect(canEndFocus('shortBreak', 'running')).toBe(false)

    expect(canSkipBreak('shortBreak')).toBe(true)
    expect(canSkipBreak('focus')).toBe(false)
  })

  it('时长输入解析/夹取边界', () => {
    expect(parseDurationInput('1', TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)).toBe(1)
    expect(parseDurationInput('180', TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)).toBe(180)
    expect(parseDurationInput('0', TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)).toBeNull()
    expect(parseDurationInput('181', TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)).toBeNull()
    expect(parseDurationInput('1.5', TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)).toBeNull()
    expect(parseDurationInput('abc', TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)).toBeNull()
    expect(parseDurationInput('60', TIMER_REST_MIN, TIMER_REST_MAX)).toBe(60)
    expect(parseDurationInput('61', TIMER_REST_MIN, TIMER_REST_MAX)).toBeNull()
    expect(clampDuration(-3, 1, 180)).toBe(1)
    expect(clampDuration(999, 1, 180)).toBe(180)
    expect(clampDuration(12, 1, 180)).toBe(12)
  })
})
