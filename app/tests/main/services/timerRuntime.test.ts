import { describe, expect, it } from 'vitest'

import type { Day } from '../../../src/shared/api'
import { createTimerRuntime } from '../../../src/main/services/timerRuntime'
import {
  createTimerService,
  type TimerLocalDay,
  type TimerPersistence,
  type TimerService,
  type TimerSettings,
} from '../../../src/main/services/timerService'

/** 计时宿主运行时：tick 定时器生命周期、挂起/恢复、退出结算（不依赖 Electron）。 */

const DAY: Day = '2026-12-10'

class FakePersistence implements TimerPersistence {
  settings: TimerSettings = {
    focusMin: 25,
    restMin: 5,
    soundEnabled: true,
    animationEnabled: true,
  }
  readonly dayFocus = new Map<Day, number>()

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
  }
}

function createHarness() {
  let monoMs = 0
  const localDay: TimerLocalDay = {
    today: () => DAY,
    startOfDayMonotonicMs: () => 0,
  }
  const persistence = new FakePersistence()
  const service: TimerService = createTimerService({
    monotonic: { nowMs: () => monoMs },
    localDay,
    persistence,
  })
  const handlers: Array<() => void> = []
  const cleared: unknown[] = []
  const runtime = createTimerRuntime({
    service,
    setIntervalFn: (handler, ms) => {
      handlers.push(handler)
      return { handler, ms }
    },
    clearIntervalFn: (handle) => {
      cleared.push(handle)
    },
  })
  return {
    runtime,
    service,
    persistence,
    handlers,
    cleared,
    advance(ms: number) {
      monoMs += ms
    },
  }
}

describe('timerRuntime', () => {
  it('start 起单个周期定时器（幂等），tick 推进计时；stop 清理定时器', () => {
    const harness = createHarness()
    expect(harness.runtime.isRunning()).toBe(false)
    harness.runtime.start()
    harness.runtime.start()
    expect(harness.runtime.isRunning()).toBe(true)
    expect(harness.handlers).toHaveLength(1)

    harness.service.start()
    harness.advance(1000)
    harness.handlers[0]()
    expect(harness.persistence.dayFocus.get(DAY)).toBe(1000)

    harness.runtime.stop()
    expect(harness.runtime.isRunning()).toBe(false)
    expect(harness.cleared).toHaveLength(1)
  })

  it('suspend/resume/settleAndStop 直接委托服务：睡眠不补算、退出结算落库', () => {
    const harness = createHarness()
    harness.service.start()
    harness.advance(3000)
    expect(harness.runtime.suspend()).toMatchObject({ phase: 'focus', state: 'idle', todayFocusMs: 3000 })
    expect(harness.runtime.resume()).toMatchObject({ phase: 'focus', state: 'idle' })
    expect(harness.runtime.tick().todayFocusMs).toBe(3000)

    harness.service.start()
    harness.advance(2000)
    harness.runtime.settleAndStop()
    expect(harness.persistence.dayFocus.get(DAY)).toBe(5000)
    expect(harness.service.get()).toMatchObject({ state: 'idle' })
  })
})
