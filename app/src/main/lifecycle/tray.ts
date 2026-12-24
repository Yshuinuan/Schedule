import { existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, Menu, nativeImage, Tray, type BrowserWindow } from 'electron'

/** 托盘沿用侧栏的两条斜线和黄色三角，深色底在浅色任务栏上也清晰。 */
function trayIcon() {
  const size = 32
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x + y * 0.65
      const stripe = y >= 6 && y < 25 && ((u >= 18 && u < 23) || (u >= 26 && u < 31))
      const signal = y >= 16 && y < 25 && x >= 26 - (y-16)*0.6 && x <= 26 + (y-16)*0.52
      const color = signal ? 0xffffe324 : stripe ? 0xfffafafa : 0xff202427
      pixels.writeUInt32LE(color, (y * size + x) * 4)
    }
  }
  return nativeImage.createFromBitmap(pixels, { width:size, height:size })
}

export function installTray(window: BrowserWindow, userDataPath: string, show: () => void) {
  // 本机窗口偏好独立于日程数据库。仅在托盘图标成功创建后拦截关闭。
  const flag = join(userDataPath, 'close-to-tray.enabled')
  let icon: Tray | undefined
  let quitting = false
  function createIcon() {
    const next = new Tray(trayIcon())
    try {
      next.setToolTip('日程记录')
      next.setContextMenu(Menu.buildFromTemplate([
        { label:'打开日程记录', click:show },
        { type:'separator' },
        { label:'退出日程记录', click:() => app.quit() },
      ]))
      next.on('click', show)
      return next
    } catch (error) {
      next.destroy()
      throw error
    }
  }
  if (existsSync(flag)) {
    try { icon = createIcon() }
    catch (error) { console.warn('托盘不可用，关闭窗口时直接退出', error) }
  }
  function beginQuit() { quitting = true }
  app.on('before-quit', beginQuit)
  window.on('session-end', beginQuit)
  window.on('close', event => {
    if (quitting || !icon || icon.isDestroyed()) return
    event.preventDefault()
    window.hide()
  })
  window.once('closed', () => {
    app.off('before-quit', beginQuit)
    icon?.destroy()
    icon = undefined
  })
  return {
    get enabled() { return !!icon && !icon.isDestroyed() },
    setEnabled(enabled: boolean) {
      if (enabled === this.enabled) return
      if (enabled) {
        const next = createIcon()
        try { writeFileSync(flag, '1') }
        catch (error) { next.destroy(); throw error }
        icon = next
      } else {
        if (existsSync(flag)) unlinkSync(flag)
        if (!window.isVisible()) show()
        icon?.destroy()
        icon = undefined
      }
    },
  }
}

export type TrayPreference = ReturnType<typeof installTray>
