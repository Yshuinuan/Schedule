import type { Database as SqliteDatabase } from 'better-sqlite3'

import {
  loadDayFocusMs,
  loadTimerSettings,
  saveDayFocusMs,
  saveTimerSettings,
} from '../db/repositories/timerRepository'
import type { TimerPersistence } from './timerService'

/** SQLite 持久化实现：设置单行 + 每日绝对累计毫秒。 */
export function createSqliteTimerPersistence(db: SqliteDatabase): TimerPersistence {
  return {
    loadSettings: () => loadTimerSettings(db),
    saveSettings: (settings) => saveTimerSettings(db, settings),
    loadDayFocusMs: (day) => loadDayFocusMs(db, day),
    saveDayFocusMs: (day, focusMs) => saveDayFocusMs(db, day, focusMs),
  }
}
