import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import type { CalendarService } from '../../services/calendarService'
import { registerHandler } from '../router'
import {
  calendarRangeSchema,
  deleteEventSchema,
  saveEventSchema,
} from './inputSchemas'

/** `calendar.*` 通道：日历区间读取、单次固定日程写命令与可排期候选。 */
export function registerCalendarHandlers(calendarService: CalendarService): void {
  registerHandler(CHANNELS.calendar.range, calendarRangeSchema, (input) =>
    calendarService.range(input),
  )
  registerHandler(CHANNELS.calendar.saveEvent, saveEventSchema, (input) =>
    calendarService.saveEvent(input),
  )
  registerHandler(CHANNELS.calendar.deleteEvent, deleteEventSchema, (input) =>
    calendarService.deleteEvent(input),
  )
  registerHandler(CHANNELS.calendar.candidates, z.void(), () => calendarService.candidates())
}
