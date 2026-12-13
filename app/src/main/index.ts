import { app, protocol } from 'electron'

import { bootstrap } from './lifecycle'
import type { AssetSchemeRegistrar } from './protocol/assetProtocol'
import { registerAssetSchemePrivileges } from './protocol/assetProtocol'

// privileged scheme 必须在 app ready 之前注册（Electron 要求）；asset:// 是渲染器显示库内图片的唯一通道。
// Electron 的 Protocol 类型与本体最小接口在参数类型上不完全兼容（Privileges 类型更宽），这里做一次类型收窄。
registerAssetSchemePrivileges(protocol as unknown as AssetSchemeRegistrar)

// 单实例锁必须在 ready 之前取得：拿不到锁说明已有实例在跑，本次启动直接退出，
// 由已有实例的 second-instance 事件激活其主窗口。
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  console.warn('[lifecycle] 已有实例在运行，本次启动退出')
  app.quit()
} else {
  bootstrap()
}
