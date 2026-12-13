import type { WindowApi } from '../shared/api'

declare global {
  interface Window {
    /** 由 preload 通过 contextBridge 暴露；类型见 shared/api.ts 的 `WindowApi`（AppApi + timer.onChange）。 */
    api: WindowApi
  }
}

export {}
