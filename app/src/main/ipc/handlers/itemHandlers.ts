import { CHANNELS } from '../../../shared/channels'
import { daySchema } from '../../../shared/validation'
import type { ItemActivityService } from '../../services/transitionService'
import type { ItemService } from '../../services/itemService'
import { registerHandler } from '../router'
import {
  createPlainNoteSchema,
  createTaskSchema,
  itemIdSchema,
  recordSchema,
  transitionSchema,
} from './inputSchemas'

/** `item.*` 通道：事项读写、状态变更与执行记录。 */
export function registerItemHandlers(
  itemService: ItemService,
  activityService: ItemActivityService,
): void {
  registerHandler(CHANNELS.item.createPlainNote, createPlainNoteSchema, (input) =>
    itemService.createPlainNote(input),
  )
  registerHandler(CHANNELS.item.createTask, createTaskSchema, (input) =>
    itemService.createTask(input),
  )
  registerHandler(CHANNELS.item.listTray, daySchema, (day) => itemService.listTray(day))
  registerHandler(CHANNELS.item.transition, transitionSchema, (input) =>
    activityService.transition(input),
  )
  registerHandler(CHANNELS.item.record, recordSchema, (input) => activityService.record(input))
  registerHandler(CHANNELS.item.detail, itemIdSchema, (itemId) => activityService.detail(itemId))
}
