import { describe, expect, it } from 'vitest'

import type { AppError, Day, TimerSnapshotDto } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import {
  createTimerService,
  type MonotonicClock,
  type TimerLocalDay,
  type TimerPersistence,
  type TimerService,
  type TimerSettings,
} from '../../../src/main/services/timerService'

/**
 * 番茄钟计时服务（可注入时钟，不依赖真实等待）：
 * - 状态机、时长冻结、stop 只计实际运行、自然结束封顶、suspend/退出不补算；
 * - 跨午夜按本地日期拆分；检查点绝对毫秒幂等；重启回 idle 且当天累计保留。
 */

const DAY_1: Day = '2026-12-10'
const DAY_2: Day = '2026-12-11'
const FOCUS_25_MS = 25 * 60_000
const REST_5_MS = 5 * 60_000

function captureError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

class FakePersistence implements TimerPersistence {
  settings: TimerSettings = {
    focusMin: 25,
    restMin: 5,
    soundEnabled: true,
    animationEnabled: true,
  }
  readonly dayFocus = new Map<Day, number>()
  readonly saveCalls: Array<{ readonly day: Day; readonly focusMs: number }> = []

  loadSettings(): TimerSettings {
    return { ...this.settings }
  }

  saveSettings(settings: TimerSettings): void {
    this.settings = { ...settings }
  }

  loadDayFocusMs(day: Day): number {
    return this.dayFocus.get(day) ?? 0
  }

  saveDayFocusMs(day: Day, focusMs: number): void {
    this.dayFocus.set(day, focusMs)
    this.saveCalls.push({ day, focusMs })
  }
}

interface FakeClocks {
  readonly monotonic: MonotonicClock
  readonly localDay: TimerLocalDay
  advance(ms: number): void
  now(): number
  /** 本地日期前进到 nextDay，且该日 00:00 对应 mono 为 midnightMono。 */
  crossMidnight(nextDay: Day, midnightMono: number): void
}

function createFakeClocks(startDay: Day = DAY_1): FakeClocks {
  let monoMs = 0
  let day: Day = startDay
  const dayStarts = new Map<Day, number>([[startDay, 0]])
  return {
    monotonic: { nowMs: () => monoMs },
    localDay: {
      today: () => day,
      startOfDayMonotonicMs: (target: Day) => dayStarts.get(target) ?? 0,
    },
    advance(ms: number) {
      monoMs += ms
    },
    now() {
      return monoMs
    },
    crossMidnight(nextDay: Day, midnightMono: number) {
      dayStarts.set(nextDay, midnightMono)
      day = nextDay
    },
  }
}

interface Harness {
  readonly service: TimerService
  readonly clocks: FakeClocks
  readonly persistence: FakePersistence
  readonly changes: Array<{ snapshot: TimerSnapshotDto; reason: string }>
}

function createHarness(options: { persistence?: FakePersistence; clocks?: FakeClocks } = {}): Harness {
  const clocks = options.clocks ?? createFakeClocks()
  const persistence = options.persistence ?? new FakePersistence()
  const changes: Array<{ snapshot: TimerSnapshotDto; reason: string }> = []
  const service = createTimerService({
    monotonic: clocks.monotonic,
    localDay: clocks.localDay,
    persistence,
    onChanged: (snapshot, reason) => changes.push({ snapshot, reason }),
  })
  return { service, clocks, persistence, changes }
}

describe('初始状态与状态机（8 条命令）', () => {
  it('启动即 focus/idle：durationMs/remainingMs=专注设置值、todayFocusMs 读回当天累计', () => {
    const persistence = new FakePersistence()
    persistence.dayFocus.set(DAY_1, 12_345)
    const { service } = createHarness({ persistence })

    const snapshot = service.get()
    expect(snapshot).toMatchObject({
      phase: 'focus',
      state: 'idle',
      durationMs: FOCUS_25_MS,
      remainingMs: FOCUS_25_MS,
      focusMin: 25,
      restMin: 5,
      soundEnabled: true,
      animationEnabled: true,
      todayFocusMs: 12_345,
    })
    expect(snapshot.serverNowMs).toBe(0)
  })

  it('起始/非法转换：start 仅 idle；pause/resume/stop 按状态；专注 skip 被拒', () => {
    const { service, clocks } = createHarness()
    expect(captureError(() => service.pause()).code).toBe('INVALID_INPUT')
    expect(captureError(() => service.resume()).code).toBe('INVALID_INPUT')
    expect(captureError(() => service.stop()).code).toBe('INVALID_INPUT')
    expect(captureError(() => service.skip()).code).toBe('INVALID_INPUT')

    service.start()
    expect(service.get().state).toBe('running')
    expect(captureError(() => service.start()).code).toBe('INVALID_INPUT')
    expect(captureError(() => service.resume()).code).toBe('INVALID_INPUT')
    expect(captureError(() => service.skip()).code).toBe('INVALID_INPUT')

    clocks.advance(1000)
    service.pause()
    expect(service.get().state).toBe('paused')
    expect(captureError(() => service.pause()).code).toBe('INVALID_INPUT')
    service.resume()
    expect(service.get().state).toBe('running')
    service.stop()
    expect(service.get()).toMatchObject({ phase: 'focus', state: 'idle', todayFocusMs: 1000 })
  })

  it('短休息阶段：可 skip（任意状态），专注结束时 stop 被拒', () => {
    const { service, clocks } = createHarness()
    service.start()
    clocks.advance(FOCUS_25_MS)
    service.tick()
    expect(service.get()).toMatchObject({ phase: 'shortBreak', state: 'idle', durationMs: REST_5_MS })
    expect(captureError(() => service.stop()).code).toBe('INVALID_INPUT')
    // 短休息 idle 可 skip 回专注 idle；运行中的短休息也可 skip。
    service.start()
    expect(service.get().state).toBe('running')
    expect(service.skip()).toMatchObject({ phase: 'focus', state: 'idle', durationMs: FOCUS_25_MS })
    // 短休息自然结束 → 专注 idle，不累计专注（只算两次专注）。
    service.start()
    clocks.advance(FOCUS_25_MS)
    service.tick()
    service.start()
    expect(service.get()).toMatchObject({ phase: 'shortBreak', state: 'running' })
    clocks.advance(REST_5_MS)
    service.tick()
    expect(service.get()).toMatchObject({
      phase: 'focus',
      state: 'idle',
      todayFocusMs: 2 * FOCUS_25_MS,
    })
  })
})

describe('时长冻结与设置', () => {
  it('start 冻结时长；运行中改设置不影响本阶段；暂停继续不重算；下一次 start 用新值', () => {
    const { service, clocks } = createHarness()
    service.start()
    expect(service.get().durationMs).toBe(FOCUS_25_MS)

    clocks.advance(1000)
    const afterSettings = service.setDurations({ focusMin: 10, restMin: 1 })
    expect(afterSettings).toMatchObject({
      focusMin: 10,
      restMin: 1,
      durationMs: FOCUS_25_MS, // 铁律 3：运行中冻结
      remainingMs: FOCUS_25_MS - 1000,
    })
    service.pause()
    clocks.advance(5000)
    service.resume()
    expect(service.get().durationMs).toBe(FOCUS_25_MS)

    service.stop()
    expect(service.get()).toMatchObject({ phase: 'focus', state: 'idle', durationMs: 10 * 60_000 })
    service.start()
    expect(service.get().durationMs).toBe(10 * 60_000)
  })

  it('idle 时改设置立即反映到显示时长；setToggles 持久化', () => {
    const { service, persistence } = createHarness()
    expect(service.setDurations({ focusMin: 30, restMin: 10 })).toMatchObject({
      durationMs: 30 * 60_000,
      remainingMs: 30 * 60_000,
    })
    expect(service.setToggles({ soundEnabled: false })).toMatchObject({
      soundEnabled: false,
      animationEnabled: true,
    })
    expect(persistence.settings).toMatchObject({ focusMin: 30, restMin: 10, soundEnabled: false })
  })

  it('设置校验：0/181/非整数分钟、非法开关 → INVALID_INPUT', () => {
    const { service } = createHarness()
    for (const input of [
      { focusMin: 0, restMin: 5 },
      { focusMin: 181, restMin: 5 },
      { focusMin: 25.5, restMin: 5 },
      { focusMin: 25, restMin: 0 },
      { focusMin: 25, restMin: 61 },
      { focusMin: 25, restMin: 5.5 },
    ]) {
      expect(captureError(() => service.setDurations(input)).code).toBe('INVALID_INPUT')
    }
    expect(
      captureError(() => service.setToggles({ soundEnabled: 1 as unknown as boolean })).code,
    ).toBe('INVALID_INPUT')
  })
})

describe('记账：只计专注实际运行', () => {
  it('stop 只计实际运行（暂停段不计）', () => {
    const { service, clocks, persistence } = createHarness()
    service.start()
    clocks.advance(5000)
    service.pause() // 已运行 5s
    clocks.advance(3000) // 暂停段不计
    service.resume()
    clocks.advance(2000) // 再运行 2s
    const stopped = service.stop()
    expect(stopped).toMatchObject({
      phase: 'focus',
      state: 'idle',
      todayFocusMs: 7000, // 不是 10000
    })
    expect(persistence.dayFocus.get(DAY_1)).toBe(7000)
  })

  it('get 时按当前单调时刻结算（无需 tick 也能读到最新剩余/累计）', () => {
    const { service, clocks } = createHarness()
    service.start()
    clocks.advance(1500)
    const snapshot = service.get()
    expect(snapshot.todayFocusMs).toBe(1500)
    expect(snapshot.remainingMs).toBe(FOCUS_25_MS - 1500)
  })

  it('自然结束：专注计到 durationMs（不超），切短休息 idle 不自动开始', () => {
    const { service, clocks, persistence } = createHarness()
    service.start()
    clocks.advance(FOCUS_25_MS + 7777) // tick 间隔超出也不多算
    const snapshot = service.tick()
    expect(snapshot).toMatchObject({
      phase: 'shortBreak',
      state: 'idle',
      durationMs: REST_5_MS,
      remainingMs: REST_5_MS,
      todayFocusMs: FOCUS_25_MS,
    })
    expect(persistence.dayFocus.get(DAY_1)).toBe(FOCUS_25_MS)
    // 不自动开始：再推进时间也不会累计。
    clocks.advance(120_000)
    service.tick()
    expect(service.get()).toMatchObject({ phase: 'shortBreak', state: 'idle' })
    expect(persistence.dayFocus.get(DAY_1)).toBe(FOCUS_25_MS)
  })
})

describe('跨午夜拆分与检查点幂等', () => {
  it('跨午夜按实际日期拆分：前一天 10s、当天 10s，当日快照只含当天', () => {
    const { service, clocks, persistence } = createHarness()
    service.start()
    clocks.advance(10_000) // 23:59:50 → 00:00:00（DAY_2 午夜对应 mono=10000）
    clocks.crossMidnight(DAY_2, 10_000)
    service.tick()
    clocks.advance(10_000)
    const snapshot = service.tick()

    expect(persistence.dayFocus.get(DAY_1)).toBe(10_000)
    expect(persistence.dayFocus.get(DAY_2)).toBe(10_000)
    expect(snapshot).toMatchObject({ todayFocusMs: 10_000, remainingMs: FOCUS_25_MS - 20_000 })
  })

  it('检查点写绝对毫秒：同一时刻重复落库不重复累加', () => {
    const { service, clocks, persistence } = createHarness()
    service.start()
    clocks.advance(1000)
    service.tick()
    const callsAfterFirst = persistence.saveCalls.length
    expect(persistence.dayFocus.get(DAY_1)).toBe(1000)

    // 同一单调时刻重复 tick / pause：不重复累加。
    service.tick()
    service.pause()
    expect(persistence.saveCalls.length).toBe(callsAfterFirst)
    expect(persistence.dayFocus.get(DAY_1)).toBe(1000)

    // 继续运行后 tick：绝对值 = 已落库 + 新增。
    service.resume()
    clocks.advance(500)
    service.tick()
    expect(persistence.dayFocus.get(DAY_1)).toBe(1500)
  })
})

describe('睡眠/退出/重启语义', () => {
  it('suspend 结算并停表；resume 回专注待开始且不补算睡眠时长', () => {
    const { service, clocks, persistence } = createHarness()
    service.start()
    clocks.advance(5000)
    const suspended = service.suspend()
    expect(suspended).toMatchObject({ phase: 'focus', state: 'idle', todayFocusMs: 5000 })
    expect(persistence.dayFocus.get(DAY_1)).toBe(5000)

    clocks.advance(3_600_000) // 睡眠一小时
    service.tick()
    expect(service.get().todayFocusMs).toBe(5000)
    expect(service.resumeFromSuspend()).toMatchObject({ phase: 'focus', state: 'idle' })
    expect(service.get().todayFocusMs).toBe(5000)
  })

  it('settleAndStop（before-quit/session-end 共用）：停表 + 结算 + 落库', () => {
    const { service, clocks, persistence } = createHarness()
    service.start()
    clocks.advance(4321)
    service.settleAndStop()
    expect(persistence.dayFocus.get(DAY_1)).toBe(4321)
    expect(service.get()).toMatchObject({ phase: 'focus', state: 'idle' })
    // 再调用一次幂等。
    service.settleAndStop()
    expect(persistence.dayFocus.get(DAY_1)).toBe(4321)
  })

  it('重启后一律 focus/idle，当天已落库累计保留', () => {
    const persistence = new FakePersistence()
    const clocks = createFakeClocks()
    const first = createTimerService({
      monotonic: clocks.monotonic,
      localDay: clocks.localDay,
      persistence,
    })
    first.start()
    clocks.advance(6000)
    first.stop()
    expect(persistence.dayFocus.get(DAY_1)).toBe(6000)

    // 模拟进程重启：同一持久化、新服务实例。
    const restarted = createTimerService({
      monotonic: clocks.monotonic,
      localDay: clocks.localDay,
      persistence,
    })
    expect(restarted.get()).toMatchObject({
      phase: 'focus',
      state: 'idle',
      durationMs: FOCUS_25_MS,
      todayFocusMs: 6000,
    })
  })
})
