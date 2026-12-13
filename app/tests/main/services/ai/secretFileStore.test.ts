import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createSecretFileStore, type EncryptionBackend } from '../../../../src/main/services/ai/secretFileStore'

/**
 * P1s 回归：Key 跨重启（跨 store 实例）仍能解出原文；
 * 密文文件不含明文；safeStorage 不可用时降级为仅内存并明确提示。
 * 用可控假后端（简单 XOR）验证文件读写与重组逻辑，不依赖 Electron。
 */

const KEY = 'sk-cross-restart-1234567890'

/** 假后端：可用性可控；XOR 保证落盘文件不含明文 Key。 */
function createFakeBackend(options: { available?: boolean } = {}): EncryptionBackend {
  const available = options.available ?? true
  const mask = (input: Buffer): Buffer => Buffer.from(input.map((byte) => byte ^ 0x5a))
  return {
    available: () => available,
    encrypt: (plainText) => mask(Buffer.from(plainText, 'utf8')),
    decrypt: (encrypted) => mask(encrypted).toString('utf8'),
  }
}

const created: string[] = []

function createUserDataRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'p1s-secret-'))
  created.push(root)
  return root
}

afterEach(() => {
  while (created.length > 0) {
    const root = created.pop()
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
  }
})

describe('SecretFileStore：跨重启解密', () => {
  it('第一次实例写入 Key → 文件是密文（不含明文）→ 第二个实例（模拟重启）解出原文', async () => {
    const userDataPath = createUserDataRoot()
    const first = createSecretFileStore({ userDataPath, backend: createFakeBackend(), log: () => {} })
    expect(await first.loadApiKey()).toBeNull()
    expect(await first.saveApiKey(KEY)).toEqual({ persistent: true })

    const secretFile = join(userDataPath, 'secrets', 'deepseek.bin')
    expect(existsSync(secretFile)).toBe(true)
    const onDisk = readFileSync(secretFile)
    expect(onDisk.toString('utf8')).not.toContain(KEY)
    expect(onDisk.toString('hex')).not.toContain(Buffer.from(KEY, 'utf8').toString('hex'))

    // 模拟进程重启：新实例、内存缓存为空，只能从磁盘解出。
    const second = createSecretFileStore({ userDataPath, backend: createFakeBackend(), log: () => {} })
    expect(await second.loadApiKey()).toBe(KEY)
    expect(await second.isPersistent()).toBe(true)
  })

  it('clearApiKey 删除密文；之后新实例读回 null', async () => {
    const userDataPath = createUserDataRoot()
    const store = createSecretFileStore({ userDataPath, backend: createFakeBackend(), log: () => {} })
    await store.saveApiKey(KEY)
    await store.clearApiKey()
    expect(existsSync(join(userDataPath, 'secrets', 'deepseek.bin'))).toBe(false)

    const restarted = createSecretFileStore({ userDataPath, backend: createFakeBackend(), log: () => {} })
    expect(await restarted.loadApiKey()).toBeNull()
  })

  it('密文损坏/后端解密抛错 → 视为未配置并产出脱敏告警（不打印 Key）', async () => {
    const userDataPath = createUserDataRoot()
    mkdirSync(join(userDataPath, 'secrets'), { recursive: true })
    writeFileSync(join(userDataPath, 'secrets', 'deepseek.bin'), Buffer.from([1, 2, 3]))

    const logs: string[] = []
    const broken: EncryptionBackend = {
      available: () => true,
      encrypt: () => Buffer.from([0]),
      decrypt: () => {
        throw new Error('decrypt failed')
      },
    }
    const store = createSecretFileStore({ userDataPath, backend: broken, log: (message) => logs.push(message) })
    expect(await store.loadApiKey()).toBeNull()
    expect(logs.join('\n')).toContain('将按未配置处理')
    expect(logs.join('\n')).not.toContain(KEY)
  })

  it('safeStorage 不可用：仅本次进程内存使用，persistent=false 且明确提示', async () => {
    const userDataPath = createUserDataRoot()
    const logs: string[] = []
    const store = createSecretFileStore({
      userDataPath,
      backend: createFakeBackend({ available: false }),
      log: (message) => logs.push(message),
    })
    expect(await store.saveApiKey(KEY)).toEqual({ persistent: false })
    expect(await store.loadApiKey()).toBe(KEY) // 同进程内存仍可用
    expect(existsSync(join(userDataPath, 'secrets', 'deepseek.bin'))).toBe(false)
    expect(logs.join('\n')).toContain('仅在本次进程内存中使用')
    expect(logs.join('\n')).not.toContain(KEY)

    // 模拟重启：不可用后端下没有持久化，新实例未配置。
    const restarted = createSecretFileStore({
      userDataPath,
      backend: createFakeBackend({ available: false }),
      log: () => {},
    })
    expect(await restarted.loadApiKey()).toBeNull()
  })
})
