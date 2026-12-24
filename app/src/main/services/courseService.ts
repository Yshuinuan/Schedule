import { randomUUID } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import { expandCourse, type CourseImport, type CourseResult } from '../../shared/courses'
import { throwAppError } from '../../shared/validation'
import { insertFixedEvent } from '../db/repositories/eventRepository'
import { withImmediateTransaction } from '../db/connection'

export function importCourses(db: Database, input: CourseImport): CourseResult {
  const slots = input.rows.flatMap((row, i) => {
    const list = expandCourse(input.monday, row)
    if (!list.length) throwAppError('INVALID_INPUT', `第 ${i + 1} 行的周次或上课时间无效`)
    return list
  })
  if (!slots.length || slots.length > 1500) throwAppError('INVALID_INPUT', '一次可导入 1 至 1500 个课次')
  return withImmediateTransaction(db, () => {
    const duplicate = db.prepare(`SELECT 1 FROM fixed_event WHERE course_week IS NOT NULL AND cancelled = 0
      AND event_day = ? AND start_local = ? AND end_local = ? AND title = ? LIMIT 1`)
    let inserted = 0
    for (const slot of slots) {
      if (duplicate.get(slot.eventDay, slot.startLocal, slot.endLocal, slot.title)) continue
      insertFixedEvent(db, {
        ...slot, id: randomUUID(), originDay: slot.eventDay, seriesId: null,
        description: '', allDay: false, cancelled: false, version: 1,
      })
      inserted++
    }
    return { inserted, skipped: slots.length - inserted, firstDay: slots.map(s => s.eventDay).sort()[0] }
  })
}
