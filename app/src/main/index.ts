import { app } from 'electron'

import { bootstrap } from './lifecycle'

// 单实例锁必须在 ready 之前取得：拿不到锁说明已有实例在跑，本次启动直接退出，
// 由已有实例的 second-instance 事件激活其主窗口。
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  console.warn('[lifecycle] 已有实例在运行，本次启动退出')
  app.quit()
} else {
  bootstrap()
}
