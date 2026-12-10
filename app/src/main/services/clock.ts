import type { Day } from '../../shared/api'
import { todayOf } from '../../shared/date'

/**
 * 时钟接口：日界与「今天」必须可注入，测试用固定时钟，生产用系统时钟。
 * 禁止业务代码直接 `new Date()` 取今天；统一从注入的 Clock 读取。
 */
export interface Clock {
  /** 当前时刻。 */
  now(): Date
  /** 当前本地日历日（YYYY-MM-DD，禁止 UTC 偏移）。 */
  today(): Day
}

/** 系统时钟：读取真实时间，today 用本地年月日字段。 */
export function createSystemClock(): Clock {
  return {
    now: () => new Date(),
    today: () => todayOf(new Date()),
  }
}

/** 可读写的固定时钟；测试可 `setInstant` 推进日期，不依赖真实时间。 */
export interface FixedClock extends Clock {
  /** 设定当前时刻（副本，外部修改不影响内部状态）。 */
  setInstant(instant: Date): void
}

/** 固定时钟：now/today 始终返回设定时刻。 */
export function createFixedClock(instant: Date | string | number): FixedClock {
  let current = toDate(instant)
  return {
    now: () => new Date(current.getTime()),
    today: () => todayOf(current),
    setInstant: (next: Date) => {
      current = toDate(next)
    },
  }
}

function toDate(instant: Date | string | number): Date {
  const date = instant instanceof Date ? new Date(instant.getTime()) : new Date(instant)
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`固定时钟收到非法时刻：${String(instant)}`)
  }
  return date
}
