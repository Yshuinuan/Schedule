import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { z } from 'zod'

import type { Result } from '../../shared/api'
import { isChannel, type Channel } from '../../shared/channels'
import {
  AppErrorException,
  appError,
  formatValidationMessage,
  isAppError,
  toAppError,
} from '../../shared/validation'

/**
 * 主进程 IPC 路由。
 *
 * 职责（业务实现不在这里）：
 * - 只接受已注册通道（`registerHandler` 时登记，重复注册直接报错）；
 * - 校验发送窗口：只信任主窗口主 frame 的请求；
 * - 用通道自己的 Zod schema 校验入参，失败统一返回 `INVALID_INPUT`；
 * - 任何 throw 都收敛成 `{ ok: false, error }`，不把异常抛给渲染器；
 * - handler 抛出的 `AppError` / `AppErrorException` 原样返回，其余包装成 `API_FAILED`。
 *
 * 行为约定（阶段 0 只做注释，不实现，P1 在 handler/service 中落实）：
 * - `board.get`：首次访问某日时幂等创建该日 `board` 行；
 * - `board.place`：重复摆放同一事项命中原卡并返回原卡；
 * - `board.move`：版本不符返回 `STALE_VERSION`，`conflict` 带最新卡片；
 * - 坐标为相对值，写入前夹紧到 [0,1] 且卡边不出板。
 */

const registeredChannels = new Set<Channel>()

let trustedWindow: BrowserWindow | null = null

/** 主窗口创建后登记为唯一可信来源；窗口销毁时置 null。 */
export function setTrustedWindow(window: BrowserWindow | null): void {
  trustedWindow = window
}

/** 已注册通道（诊断/测试用）。 */
export function getRegisteredChannels(): readonly Channel[] {
  return [...registeredChannels]
}

/** 判断事件是否来自主窗口主 frame。 */
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const window = trustedWindow
  if (!window || window.isDestroyed()) return false
  if (event.sender !== window.webContents) return false
  return event.senderFrame === window.webContents.mainFrame
}

/**
 * 注册一个 IPC handler。
 *
 * @param channel 必须是 `shared/channels.ts` 声明的通道
 * @param schema  入参 Zod schema（无参通道用 `z.void()`）
 * @param handler 收到已校验的入参，返回业务数据；抛错会被统一包装
 */
export function registerHandler<TSchema extends z.ZodType, TData>(
  channel: Channel,
  schema: TSchema,
  handler: (input: z.infer<TSchema>, event: IpcMainInvokeEvent) => TData | Promise<TData>,
): void {
  if (!isChannel(channel)) {
    throw new Error(`未声明的 IPC 通道：${String(channel)}`)
  }
  if (registeredChannels.has(channel)) {
    throw new Error(`IPC 通道重复注册：${channel}`)
  }
  registeredChannels.add(channel)

  ipcMain.handle(channel, async (event, rawInput: unknown): Promise<Result<TData>> => {
    if (!isTrustedSender(event)) {
      return { ok: false, error: appError('INVALID_INPUT', '请求来源不是主窗口，已拒绝', false) }
    }

    const parsed = schema.safeParse(rawInput)
    if (!parsed.success) {
      return { ok: false, error: appError('INVALID_INPUT', formatValidationMessage(parsed.error), false) }
    }

    try {
      const data = await handler(parsed.data, event)
      return { ok: true, data }
    } catch (error: unknown) {
      if (error instanceof AppErrorException) {
        return { ok: false, error: error.appError }
      }
      if (isAppError(error)) {
        return { ok: false, error }
      }
      return { ok: false, error: toAppError(error) }
    }
  })
}
