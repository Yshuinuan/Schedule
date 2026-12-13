import { safeStorage } from 'electron'

import type { SecretStore } from './secretStore'
import { createSecretFileStore, type EncryptionBackend } from './secretFileStore'

/**
 * 生产 Key 存储：密文写 `userData/secrets/deepseek.bin`，明文只在本进程内存里短暂存在，
 * 不进日志、不进 DTO、不进数据库。
 *
 * **刻意使用同步 safeStorage API**（`isEncryptionAvailable` / `encryptString` /
 * `decryptString`）：Electron 45 的异步变体在 Windows（尤其 App-Bound Encryption
 * 相关上下文）有「写入后下次启动解密失败」的差异；同步 API 走 DPAPI，跨重启稳定
 * （P1s 已用两次独立进程启动实测通过）。
 *
 * 注意：同步 API 在 Electron 45 标记 deprecated，Electron 46 移除；升级 Electron 前
 * 需要重新验证异步变体或改回兼容实现。
 *
 * `isEncryptionAvailable() === false` 时（部分 Linux/无密钥环环境）：只在本次进程
 * 内存使用并明确提示（不打印 Key）。
 */

const backend: EncryptionBackend = {
  available: () => {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  },
  encrypt: (plainText) => safeStorage.encryptString(plainText),
  decrypt: (encrypted) => safeStorage.decryptString(encrypted),
}

export function createSafeStorageSecretStore(userDataPath: string): SecretStore {
  return createSecretFileStore({ userDataPath, backend })
}
