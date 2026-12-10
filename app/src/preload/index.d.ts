import type { AppApi } from '../shared/api'

declare global {
  interface Window {
    /** 由 preload 通过 contextBridge 暴露；类型与 shared/api.ts 的 AppApi 完全一致。 */
    api: AppApi
  }
}

export {}
