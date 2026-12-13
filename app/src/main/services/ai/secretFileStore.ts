import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { SecretStore } from './secretStore'

/**
 * Key 文件存储核心（不依赖 Electron，便于单测模拟「跨进程重启」）：
 * 密文写 `userData/secrets/deepseek.bin`；加解密后端由调用方注入
 * （生产为 synchronous safeStorage，测试为可控假后端）。
 *
 * 独立进程/首次启动时内存缓存为空，`loadApiKey()` 必须从磁盘解出 Key——
 * 这一路径正是 P1s 要回归的行为（新建另一个 store 实例即可模拟重启）。
 */
export interface EncryptionBackend {
  available(): boolean
  encrypt(plainText: string): Buffer
  decrypt(encrypted: Buffer): string
}

export interface SecretFileStoreOptions {
  readonly userDataPath: string
  readonly backend: EncryptionBackend
  /** 仅测试用于观察告警；不接收 Key 明文。 */
  readonly log?: (message: string) => void
}

export function createSecretFileStore({
  userDataPath,
  backend,
  log = (message) => console.warn(message),
}: SecretFileStoreOptions): SecretStore {
  const secretDir = join(userDataPath, 'secrets')
  const secretFile = join(secretDir, 'deepseek.bin')
  let memoryKey: string | null = null
  let warnedNoEncryption = false

  return {
    async loadApiKey() {
      // 内存优先：本进程内已设置/读取过就不再碰磁盘。
      if (memoryKey !== null) return memoryKey
      if (!backend.available()) return null
      try {
        const decrypted = backend.decrypt(readFileSync(secretFile))
        return decrypted.length === 0 ? null : decrypted
      } catch (error) {
        // 文件不存在/解密失败：视为未配置（不把内容写进错误信息）。
        log(
          '[ai] 读取已保存的 API Key 失败，将按未配置处理：' +
            (error instanceof Error ? error.message : '未知错误'),
        )
        return null
      }
    },

    async saveApiKey(apiKey) {
      memoryKey = apiKey
      if (!backend.available()) {
        if (!warnedNoEncryption) {
          warnedNoEncryption = true
          log('[ai] safeStorage 不可用：API Key 仅在本次进程内存中使用，退出后不保留（不会以明文落盘）')
        }
        return { persistent: false }
      }
      mkdirSync(secretDir, { recursive: true })
      writeFileSync(secretFile, backend.encrypt(apiKey))
      return { persistent: true }
    },

    async clearApiKey() {
      memoryKey = null
      if (!backend.available()) return
      try {
        rmSync(secretFile, { force: true })
      } catch {
        // 忽略：文件本就不存在或已被删除。
      }
    },

    async isPersistent() {
      return backend.available()
    },
  }
}
