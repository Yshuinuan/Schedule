import { app, dialog, protocol } from 'electron'

import type { AppError } from '../../shared/api'
import { AppErrorException, appError, isAppError } from '../../shared/validation'
import { databasePath } from '../db/paths'
import { registerAllHandlers } from '../ipc/handlers'
import { setTrustedWindow } from '../ipc/router'
import { registerAssetProtocolHandler } from '../protocol/assetProtocol'
import { runLifecycleSteps } from './steps'
import { initializeTimerHost, disposeTimerHost, settleTimerOnQuit } from './timerHost'
import { installTray } from './tray'
import { activateMainWindow, createMainWindow } from './window'

/**
 * 宿主启动编排（单实例锁在 src/main/index.ts 取得后调用这里）：
 * 1. 监听 second-instance → 激活已有窗口；
 * 2. whenReady 后按 steps 顺序准备数据目录、打开数据库并迁移，再建主窗口；
 * 3. 注册 IPC handler 并锁定可信任发送窗口；
 * 4. before-quit / window-all-closed 保留退出钩子（计时结算在后续阶段实现）。
 *
 * 启动失败（典型为数据库不可用 / 迁移失败）：显示错误码、数据库绝对路径与可展示
 * 原因，提供「重试 / 退出」；重试只重跑启动步骤，不重启进程，不静默建新库覆盖旧库。
 */

/** 打开数据库 + 迁移 + 建窗 + 注册 IPC；可被「重试」重复调用（数据库步骤自身幂等）。 */
async function startApplication(): Promise<void> {
  const userDataPath = app.getPath('userData')
  await runLifecycleSteps({ userDataPath })
  // 数据目录就绪后再注册 asset://（只读 userData/assets/<storage_key>，渲染器显示图片的唯一通道）。
  registerAssetProtocolHandler(protocol, userDataPath)
  const window = createMainWindow()
  setTrustedWindow(window)
  // 计时真源：先初始化计时服务再注册 IPC（handler 从单例取服务）。
  initializeTimerHost(window)
  registerAllHandlers(installTray(window, userDataPath, activateMainWindow))
  console.log(`[lifecycle] 宿主就绪，userData=${userDataPath}`)
}

/** 把任意启动异常收敛成可展示的 AppError（数据库步骤已抛出时原样保留）。 */
function toStartupDisplayError(error: unknown): AppError {
  if (error instanceof AppErrorException) return error.appError
  if (isAppError(error)) return error
  const message = error instanceof Error && error.message.length > 0 ? error.message : String(error)
  return appError('IO_FAILED', message, true)
}

/**
 * 启动失败分支：弹窗显示错误码、数据库绝对路径与原因，允许原地重试或退出。
 * 只处理启动失败，不改变窗口创建、单实例与退出钩子的原有结构。
 */
function reportStartupFailure(error: unknown): void {
  const startupError = toStartupDisplayError(error)
  const databaseFile = databasePath(app.getPath('userData'))
  console.error(`[lifecycle] 启动失败（${startupError.code}）：${startupError.message}`)

  if (app.isReady()) {
    const retryHint = startupError.retryable
      ? '排除原因后可点「重试」，不必重启程序。'
      : '该错误通常需要匹配版本的软件或从 db/backups 恢复备份，重试可能仍然失败。'
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      title: '日程记录 · 启动失败',
      message: `数据库无法使用（错误码 ${startupError.code}）`,
      detail: `数据库位置：${databaseFile}\n\n${startupError.message}\n\n${retryHint}`,
      buttons: ['重试', '退出'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    if (choice === 0) {
      void startApplication().catch(reportStartupFailure)
      return
    }
  }

  app.exit(1)
}

export function bootstrap(): void {
  app.on('second-instance', () => {
    console.log('[lifecycle] 检测到第二次启动，激活已有窗口')
    activateMainWindow()
  })

  app.on('window-all-closed', () => {
    // Windows 正常退出路径；钩子保留，后续阶段可在此弹结算确认。
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    // 阶段 5：退出前沿用与 session-end 相同的结算函数（停表 + 结算 + 落库）。
    settleTimerOnQuit()
  })

  app.on('will-quit', () => {
    // 清掉 tick 定时器与监听，避免退出过程中重复推进。
    disposeTimerHost()
  })

  app.on('activate', () => {
    if (app.isReady()) activateMainWindow()
  })

  app.whenReady().then(() => {
    void startApplication().catch(reportStartupFailure)
  })
}
