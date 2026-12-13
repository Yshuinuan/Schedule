import { mkdirSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { safeStorage } from 'electron'

import type { SecretStore } from './secretStore'

/**
 * safeStorage 实现：`safeStorage.encryptStringAsync(key)` 后的二进制写
 * `userData/secrets/deepseek.bin`；**明文只在本进程内存里短暂存在**，
 * 不进日志、不进 DTO、不进数据库。
 *
 * Electron 45 起必须用异步 API（同步 `encryptString/decryptString` 已废弃，
 * 且 Windows 上同步解密重启后会失败）。`decryptStringAsync` 返回
 * `shouldReEncrypt=true` 时按提示重新加密写回（密钥轮换/安全级别变化）。
 *
 * `isAsyncEncryptionAvailable() === false` 时（部分 Linux/无密钥环环境）：
 * 不写文件，只在本次进程内存使用，并 `console.warn` 明确告知（不打印 Key）。
 */
export function createSafeStorageSecretStore(userDataPath: string): SecretStore {
  const secretDir = join(userDataPath, 'secrets')
  const secretFile = join(secretDir, 'deepseek.bin')
  let memoryKey: string | null = null
  let warnedNoEncryption = false

  async function encryptionAvailable(): Promise<boolean> {
    try {
      return await safeStorage.isAsyncEncryptionAvailable()
    } catch {
      return false
    }
  }

  async function writeEncrypted(apiKey: string): Promise<boolean> {
    if (!(await encryptionAvailable())) {
      if (!warnedNoEncryption) {
        warnedNoEncryption = true
        console.warn(
          '[ai] safeStorage 不可用：API Key 仅在本次进程内存中使用，退出后不保留（不会以明文落盘）',
        )
      }
      return false
    }
    mkdirSync(secretDir, { recursive: true })
    await writeFile(secretFile, await safeStorage.encryptStringAsync(apiKey))
    return true
  }

  return {
    async loadApiKey() {
      if (memoryKey !== null) return memoryKey
      if (!(await encryptionAvailable())) return null
      try {
        const encrypted = await readFile(secretFile)
        const decrypted = await safeStorage.decryptStringAsync(encrypted)
        if (decrypted.result.length === 0) return null
        if (decrypted.shouldReEncrypt) {
          // 密钥轮换/安全级别变化：按官方建议重新加密写回。
          await writeFile(secretFile, await safeStorage.encryptStringAsync(decrypted.result))
        }
        return decrypted.result
      } catch (error) {
        // 文件不存在/解密失败：视为未配置（不把内容写进错误信息）。
        console.warn(
          '[ai] 读取已保存的 API Key 失败，将按未配置处理：',
          error instanceof Error ? error.message : '未知错误',
        )
        return null
      }
    },

    async saveApiKey(apiKey) {
      memoryKey = apiKey
      return { persistent: await writeEncrypted(apiKey) }
    },

    async clearApiKey() {
      memoryKey = null
      if (await encryptionAvailable()) {
        try {
          rmSync(secretFile, { force: true })
        } catch {
          // 忽略：文件本就不存在或已被删除。
        }
      }
    },

    async isPersistent() {
      return encryptionAvailable()
    },
  }
}
