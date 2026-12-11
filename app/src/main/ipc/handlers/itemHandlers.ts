import { CHANNELS } from '../../../shared/channels'
import { daySchema } from '../../../shared/validation'
import type { ItemService } from '../../services/itemService'
import { registerHandler } from '../router'
import { createPlainNoteSchema, createTaskSchema } from './inputSchemas'

/** `item.*` 通道：事项读写。 */
export function registerItemHandlers(itemService: ItemService): void {
  registerHandler(CHANNELS.item.createPlainNote, createPlainNoteSchema, (input) =>
    itemService.createPlainNote(input),
  )
  registerHandler(CHANNELS.item.createTask, createTaskSchema, (input) =>
    itemService.createTask(input),
  )
  registerHandler(CHANNELS.item.listTray, daySchema, (day) => itemService.listTray(day))
}
