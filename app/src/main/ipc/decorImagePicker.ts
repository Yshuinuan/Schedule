import { dialog, type OpenDialogOptions } from 'electron'

import { getMainWindow } from '../lifecycle/window'

/**
 * 装饰图片选择器：主进程弹系统选择器（图片过滤），只取第一张。
 * renderer 不传路径；取消返回空数组（由 decorService 转 INVALID_INPUT「未选择图片」）。
 */
export async function pickDecorImageFiles(): Promise<readonly string[]> {
  const options: OpenDialogOptions = {
    title: '选择装饰图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
  }
  const window = getMainWindow()
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? [] : result.filePaths.slice(0, 1)
}
