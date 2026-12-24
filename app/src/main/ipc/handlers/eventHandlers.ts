import { z } from 'zod'
import { CHANNELS } from '../../../shared/channels'
import type { EventNoteService } from '../../services/eventNoteService'
import { registerHandler } from '../router'
import {
  createLinkedNoteSchema,
  eventLinkedNotesSchema,
  eventUnlinkNoteSchema,
} from './inputSchemas'

/** `event.*` 通道：固定日程的联建便签（R23）三条命令。 */
export function registerEventHandlers(eventNoteService: EventNoteService): void {
  registerHandler(CHANNELS.event.linkCandidates, z.object({ query: z.string().max(200) }),
    input => eventNoteService.linkCandidates(input))
  registerHandler(CHANNELS.event.linkNote, eventUnlinkNoteSchema, input => eventNoteService.linkNote(input))
  registerHandler(CHANNELS.event.linkedNotes, eventLinkedNotesSchema, (input) =>
    eventNoteService.linkedNotes(input),
  )
  registerHandler(CHANNELS.event.createLinkedNote, createLinkedNoteSchema, (input) =>
    eventNoteService.createLinkedNote(input),
  )
  registerHandler(CHANNELS.event.unlinkNote, eventUnlinkNoteSchema, (input) =>
    eventNoteService.unlinkNote(input),
  )
}
