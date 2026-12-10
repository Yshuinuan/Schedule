import { app } from 'electron'

import { registerAllHandlers } from '../ipc/handlers'
import { setTrustedWindow } from '../ipc/router'
import { runLifecycleSteps } from './steps'
import { activateMainWindow, createMainWindow } from './window'

/**
 * 宿主启动编排（单实例锁在 src/main/index.ts 取得后调用这里）：
 * 1. 监听 second-instance → 激活已有窗口；
 * 2. whenReady 后按 steps 顺序准备数据目录，再建主窗口；
 * 3. 注册 IPC handler 并锁定可信任发送窗口；
 * 4. before-quit / window-all-closed 保留退出钩子（计时结算在后续阶段实现）。
 */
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
    // 退出前置钩子：阶段 5 在此结算番茄钟并落盘，本轮不实现。
  })

  app.on('activate', () => {
    if (app.isReady()) activateMainWindow()
  })

  app
    .whenReady()
    .then(async () => {
      const userDataPath = app.getPath('userData')
      await runLifecycleSteps({ userDataPath })
      const window = createMainWindow()
      setTrustedWindow(window)
      registerAllHandlers()
      console.log(`[lifecycle] 宿主就绪，userData=${userDataPath}`)
    })
    .catch((error: unknown) => {
      // 阶段 0：启动失败直接暴露；数据库不可用时的「显示路径并允许重试」由 P1 接管。
      console.error('[lifecycle] 启动失败', error)
      app.exit(1)
    })
}
