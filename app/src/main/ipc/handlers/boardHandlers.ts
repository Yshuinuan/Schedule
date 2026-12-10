import { CHANNELS } from '../../../shared/channels'
import { daySchema } from '../../../shared/validation'
import type { BoardService } from '../../services/boardService'
import { registerHandler } from '../router'
import { moveCardSchema, placeCardSchema, removeCardSchema } from './inputSchemas'

/** `board.*` 通道：按日白板读写。 */
export function registerBoardHandlers(boardService: BoardService): void {
  registerHandler(CHANNELS.board.get, daySchema, (day) => boardService.get(day))
  registerHandler(CHANNELS.board.place, placeCardSchema, (input) => boardService.place(input))
  registerHandler(CHANNELS.board.move, moveCardSchema, (input) => boardService.move(input))
  registerHandler(CHANNELS.board.remove, removeCardSchema, (input) => boardService.remove(input))
}
