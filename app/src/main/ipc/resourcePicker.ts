import { dialog, type OpenDialogOptions, type SaveDialogOptions } from 'electron'

import { getMainWindow } from '../lifecycle/window'

/** 只有主进程能拿到用户在系统另存为窗口选定的路径。 */
export async function pickResourceDestination(name: string): Promise<string | null> {
  const options: SaveDialogOptions = {
    title: '导出资源',
    defaultPath: name,
    properties: ['showOverwriteConfirmation'],
  }
  const window = getMainWindow()
  const result = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options)
  return result.canceled ? null : result.filePath || null
}

/**
 * 主进程文件选择器（`resource.pickAndImport` 用）。
 * 挂在主窗口上（有窗口时作为 modal parent），多选；取消返回空数组。
 * renderer 不传路径，避免渲染进程接触任意文件系统路径。
 */
export async function pickResourceFiles(): Promise<readonly string[]> {
  const options: OpenDialogOptions = {
    title: '选择要导入资源库的文件',
    properties: ['openFile', 'multiSelections'],
  }
  const window = getMainWindow()
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? [] : result.filePaths
}
