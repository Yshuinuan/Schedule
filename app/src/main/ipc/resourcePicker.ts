import { dialog, type OpenDialogOptions } from 'electron'

import { getMainWindow } from '../lifecycle/window'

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
