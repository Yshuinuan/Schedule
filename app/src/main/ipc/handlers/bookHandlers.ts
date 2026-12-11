import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import type { BookService } from '../../services/bookService'
import { registerHandler } from '../router'
import {
  addChildSchema,
  bookIdSchema,
  confirmBookDoneSchema,
  createBookSchema,
} from './inputSchemas'

/** `book.*` 通道：便签本与子任务。 */
export function registerBookHandlers(bookService: BookService): void {
  registerHandler(CHANNELS.book.create, createBookSchema, (input) =>
    bookService.create(input),
  )
  registerHandler(CHANNELS.book.addChild, addChildSchema, (input) =>
    bookService.addChild(input),
  )
  registerHandler(CHANNELS.book.listTray, z.void(), () => bookService.listTray())
  registerHandler(CHANNELS.book.detail, bookIdSchema, (bookId) => bookService.detail(bookId))
  registerHandler(CHANNELS.book.confirmDone, confirmBookDoneSchema, (input) =>
    bookService.confirmDone(input),
  )
}
