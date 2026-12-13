import { throwAppError } from '../../../shared/validation'

/**
 * API Key 存储抽象（真实实现用 Electron safeStorage，见 safeStorageSecretStore.ts；
 * 单测用内存实现，全部不落明文到日志/错误/DTO）。
 *
 * **全部异步**：Electron 45 起同步 `safeStorage.encryptString/decryptString` 已废弃且
 * 在 Windows 上会出现「加密写入、重启后同步解密失败」；必须用
 * `isAsyncEncryptionAvailable / encryptStringAsync / decryptStringAsync`。
 */

export interface SecretStore {
  loadApiKey(): Promise<string | null>
  saveApiKey(apiKey: string): Promise<{ readonly persistent: boolean }>
  clearApiKey(): Promise<void>
  /** 当前存储是否真正持久化（safeStorage 不可用时为 false，仅本次进程内存有效）。 */
  isPersistent(): Promise<boolean>
}

/** 内存实现（测试 + safeStorage 不可用时的降级实现）。 */
export function createMemorySecretStore(initial: string | null = null): SecretStore {
  let apiKey: string | null = initial
  return {
    loadApiKey: async () => apiKey,
    saveApiKey: async (next) => {
      apiKey = next
      return { persistent: false }
    },
    clearApiKey: async () => {
      apiKey = null
    },
    isPersistent: async () => false,
  }
}

/** Key 校验：trim 后非空；返回 trim 结果（不打印/不返回给调用方以外的任何地方）。 */
export function normalizeApiKey(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value.length === 0) {
    throwAppError('INVALID_INPUT', 'API Key 不能为空', false)
  }
  return value
}
