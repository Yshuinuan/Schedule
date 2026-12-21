import { join } from 'node:path'

import { BrowserWindow } from 'electron'

/** 窗口底色与视觉稿板底一致（02·视觉 第 08 节）。 */
export const MAIN_WINDOW_BACKGROUND = '#FAF9F4'

let mainWindow: BrowserWindow | null = null

function loadRenderer(window: BrowserWindow): void {
  // electron-vite dev 注入该环境变量；打包后从 out/renderer 读取静态文件。
  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void window.loadURL(devServerUrl)
    return
  }
  void window.loadFile(join(__dirname, '../renderer/index.html'))
}

/** 创建主窗口；已存在时直接返回，保证单窗口。 */
export function createMainWindow(): BrowserWindow {
  const existing = getMainWindow()
  if (existing) return existing

  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { color: '#00000000', symbolColor: '#1a252b', height: 32 },
    } : {}),
    title: '日程记录',
    backgroundColor: MAIN_WINDOW_BACKGROUND,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  })

  window.on('ready-to-show', () => {
    window.show()
  })
  window.on('closed', () => {
    mainWindow = null
  })
  // 页面内不允许开新窗口或任意跳转；外链统一走宿主校验（后续阶段实现）。
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  mainWindow = window
  loadRenderer(window)
  return window
}

/** 当前主窗口；已销毁或不存在时返回 null。 */
export function getMainWindow(): BrowserWindow | null {
  if (!mainWindow || mainWindow.isDestroyed()) return null
  return mainWindow
}

/** 第二次启动 / macOS activate 时激活已有窗口；没有窗口则新建。 */
export function activateMainWindow(): void {
  const window = getMainWindow()
  if (!window) {
    createMainWindow()
    return
  }
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}
