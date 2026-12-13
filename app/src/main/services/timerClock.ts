import { todayOf } from '../../shared/date'
import { createMonotonicClockFallback } from './timerMonotonic'
import type { MonotonicClock, TimerLocalDay } from './timerService'

/**
 * 生产时钟：计时用**单调时钟**（performance.now），日期判定用 shared/date 的本地日历日。
 *
 * 跨午夜拆分需要「本地某日 00:00 对应的单调时刻」：这里用一次性的
 * `monoNow + (本地午夜墙钟毫秒 - 当前墙钟毫秒)` 映射得到——墙钟只用于**定位日界**，
 * 计时本身（运行/剩余/累计）全部走单调时钟，不受校时/睡眠影响。
 */
export interface ProductionTimerClocks {
  readonly monotonic: MonotonicClock
  readonly localDay: TimerLocalDay
}

export function createProductionTimerClocks(): ProductionTimerClocks {
  const monotonic: MonotonicClock = { nowMs: () => createMonotonicClockFallback() }
  const localDay: TimerLocalDay = {
    today: () => todayOf(new Date()),
    startOfDayMonotonicMs: (day) => {
      const year = Number(day.slice(0, 4))
      const month = Number(day.slice(5, 7))
      const date = Number(day.slice(8, 10))
      const wallMidnight = new Date(year, month - 1, date).getTime()
      const wallNow = Date.now()
      const monoNow = monotonic.nowMs()
      return monoNow + (wallMidnight - wallNow)
    },
  }
  return { monotonic, localDay }
}
