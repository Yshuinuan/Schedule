import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day } from '../../../shared/api'
import type { TimerSettings } from '../../services/timerService'

/**
 * 番茄钟持久化仓储：
 * - `timer_daily_focus(day, focus_ms)` 只存**绝对毫秒**（覆盖式 upsert，重复写同一检查点不会累加）；
 * - `app_settings(id=1)` 单行设置（迁移已插入默认行）。
 */

export const DEFAULT_TIMER_SETTINGS: TimerSettings = {
  focusMin: 25,
  restMin: 5,
  soundEnabled: true,
  animationEnabled: true,
}

interface SettingsRow {
  readonly focus_min: number
  readonly rest_min: number
  readonly sound_enabled: number
  readonly animation_enabled: number
}

function isIntInRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

/** 读取设置；行缺失或数据异常时逐项回退默认值（路由层仍会校验写入值）。 */
export function loadTimerSettings(db: SqliteDatabase): TimerSettings {
  const row = db
    .prepare('SELECT focus_min, rest_min, sound_enabled, animation_enabled FROM app_settings WHERE id = 1')
    .get() as SettingsRow | undefined
  if (row === undefined) return { ...DEFAULT_TIMER_SETTINGS }
  return {
    focusMin: isIntInRange(row.focus_min, 1, 180) ? row.focus_min : DEFAULT_TIMER_SETTINGS.focusMin,
    restMin: isIntInRange(row.rest_min, 1, 60) ? row.rest_min : DEFAULT_TIMER_SETTINGS.restMin,
    soundEnabled: row.sound_enabled === 1,
    animationEnabled: row.animation_enabled === 1,
  }
}

/** 覆盖式写入设置单行（id=1 固定行）。 */
export function saveTimerSettings(db: SqliteDatabase, settings: TimerSettings): void {
  db.prepare(
    `INSERT INTO app_settings (id, focus_min, rest_min, sound_enabled, animation_enabled)
     VALUES (1, @focusMin, @restMin, @soundEnabled, @animationEnabled)
     ON CONFLICT (id) DO UPDATE
       SET focus_min = excluded.focus_min,
           rest_min = excluded.rest_min,
           sound_enabled = excluded.sound_enabled,
           animation_enabled = excluded.animation_enabled`,
  ).run({
    focusMin: settings.focusMin,
    restMin: settings.restMin,
    soundEnabled: settings.soundEnabled ? 1 : 0,
    animationEnabled: settings.animationEnabled ? 1 : 0,
  })
}

/** 读取某日已落库的累计专注毫秒；无记录返回 0。 */
export function loadDayFocusMs(db: SqliteDatabase, day: Day): number {
  const row = db
    .prepare('SELECT focus_ms FROM timer_daily_focus WHERE day = ?')
    .get(day) as { readonly focus_ms: number } | undefined
  return row?.focus_ms ?? 0
}

/**
 * 写入某日**绝对**累计专注毫秒（覆盖式，不清零其它日期）。
 * 参数必须是「已落库 + 本阶段已运行」的绝对量——重复写同一检查点幂等。
 */
export function saveDayFocusMs(db: SqliteDatabase, day: Day, focusMs: number): void {
  if (!Number.isInteger(focusMs) || focusMs < 0) {
    throw new RangeError(`累计专注毫秒必须是非负整数：${String(focusMs)}`)
  }
  db.prepare(
    `INSERT INTO timer_daily_focus (day, focus_ms) VALUES (@day, @focusMs)
     ON CONFLICT (day) DO UPDATE SET focus_ms = excluded.focus_ms`,
  ).run({ day, focusMs })
}
