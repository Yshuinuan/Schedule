import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import { daySchema } from '../../../shared/validation'
import type { ArchiveService } from '../../services/archiveService'
import type { ItemActivityService } from '../../services/transitionService'
import type { ItemService } from '../../services/itemService'
import { registerHandler } from '../router'
import {
  archiveItemCommandSchema,
  createPlainNoteSchema,
  createTaskSchema,
  itemIdSchema,
  recordSchema,
  transitionSchema,
  updateContentSchema,
  updateDeadlineSchema,
} from './inputSchemas'

/** `item.*` 通道：事项读写、状态变更、执行记录与归档读模型。 */
export function registerItemHandlers(
  itemService: ItemService,
  activityService: ItemActivityService,
  archiveService: ArchiveService,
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
  registerHandler(CHANNELS.item.listArchived, z.void(), () => archiveService.listArchived())
  registerHandler(CHANNELS.item.restore, archiveItemCommandSchema, (input) =>
    archiveService.restore(input),
  )
  registerHandler(CHANNELS.item.delete, archiveItemCommandSchema.extend({
    trayDay: daySchema.optional(),
    activeBookChildCount: z.number().int().nonnegative().optional(),
  }), (input) =>
    archiveService.delete(input),
  )
  registerHandler(CHANNELS.item.updateContent, updateContentSchema, (input) =>
    itemService.updateContent(input),
  )
  registerHandler(CHANNELS.item.updateDeadline, updateDeadlineSchema, (input) =>
    itemService.updateDeadline(input),
  )
}
