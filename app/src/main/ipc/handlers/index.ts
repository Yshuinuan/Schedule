/**
 * IPC handler 登记点（阶段 0 空实现）。
 *
 * P1 在这里登记业务 handler，例如：
 *
 *   import { z } from 'zod'
 *   import { CHANNELS } from '../../../shared/channels'
 *   import { registerHandler } from '../router'
 *   import { createPlainNote } from '../../services/item'
 *
 *   export const registerAllHandlers = (): void => {
 *     registerHandler(CHANNELS.app.today, z.void(), () => today())
 *     registerHandler(CHANNELS.item.createPlainNote, createPlainNoteSchema, createPlainNote)
 *     // board.get / board.place / board.move / board.remove 同理
 *   }
 *
 * 约定：handler 只做「校验后的业务流程」，错误用 shared/validation.ts 的
 * `throwAppError(code, message, retryable, conflict?)` 抛出；返回的业务数据由
 * router 包装成 `Result<T>`。本文件登记权在阶段 0 交付后归 P1。
 */
export const registerAllHandlers = (): void => {
  // 阶段 0：无业务 handler；board.* / item.* 由 P1 在此登记。
}
