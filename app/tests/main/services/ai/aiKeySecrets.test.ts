import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppError } from '../../../../src/shared/api'
import { AppErrorException } from '../../../../src/shared/validation'
import {
  createMemorySecretStore,
  normalizeApiKey,
} from '../../../../src/main/services/ai/secretStore'
import { createAiHarness, type AiHarness } from './testHarness'

/**
 * Key 安全（最高优先级）：
 * - Key 明文只存在于入参 / SecretStore；`keyStatus` 只回 `{configured, model}`；
 * - 任何日志、错误 message、会话 DTO 都不出现 Key 字符串；
 * - safeStorage 不可用时仅内存（memory store 即该降级语义的替身）。
 */

let h: AiHarness

beforeEach(async () => {
  h = await createAiHarness({ requireApiKey: true })
})

afterEach(() => {
  h.cleanup()
  vi.restoreAllMocks()
})

function captureError(call: () => Promise<unknown>): Promise<AppError> {
  return call().then(
    () => {
      throw new Error('期望抛出 AppErrorException，但调用成功')
    },
    (error: unknown) => {
      if (error instanceof AppErrorException) return error.appError
      throw error
    },
  )
}

const KEY = 'sk-secret-key-abc123456789'

describe('API Key 存储与状态', () => {
  it('setApiKey trim 后保存；keyStatus 只回 configured/model，绝不含 Key', async () => {
    expect(await h.service.setApiKey({ key: `  ${KEY}  ` })).toEqual({ configured: true })
    expect(await h.secrets.loadApiKey()).toBe(KEY)

    const status = await h.service.keyStatus()
    expect(status).toEqual({ configured: true, model: 'deepseek-chat' })
    expect(Object.keys(status).sort()).toEqual(['configured', 'model'])
    expect(JSON.stringify(status)).not.toContain(KEY)

    await h.service.clearApiKey()
    expect(await h.secrets.loadApiKey()).toBeNull()
    expect(await h.service.keyStatus()).toEqual({ configured: false, model: 'deepseek-chat' })
  })

  it('空 Key → INVALID_INPUT；memory SecretStore 明确非持久（safeStorage 不可用时的降级语义）', async () => {
    await expect(h.service.setApiKey({ key: '   ' })).rejects.toMatchObject({
      appError: { code: 'INVALID_INPUT' },
    })
    expect(normalizeApiKey('  sk-x  ')).toBe('sk-x')
    expect(() => normalizeApiKey('  ')).toThrow(AppErrorException)
    const store = createMemorySecretStore()
    expect(await store.isPersistent()).toBe(false)
    expect(await store.saveApiKey('sk-y')).toEqual({ persistent: false })
    expect(await store.loadApiKey()).toBe('sk-y')
  })
})

describe('错误 message / 日志不含 Key', () => {
  it('适配器抛出的错误里带 Key 时，API_FAILED message 与日志都要脱敏', async () => {
    await h.service.setApiKey({ key: KEY })
    // 模拟底层把 Key 拼进了异常文本（真实适配器也会走到同一 sanitation）。
    h.pushError(`Invalid API key: ${KEY}`)

    const logSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
    ]
    const error = await captureError(() => h.service.send({ text: '你好' }))

    expect(error.code).toBe('API_FAILED')
    expect(error.message).not.toContain(KEY)
    expect(error.message).toContain('***')
    for (const spy of logSpies) {
      for (const call of spy.mock.calls) {
        expect(call.map((part) => String(part)).join(' ')).not.toContain(KEY)
      }
    }
    // 会话 DTO / 状态里也没有 Key。
    expect(JSON.stringify(h.service.state())).not.toContain(KEY)
    expect(JSON.stringify(await h.service.keyStatus())).not.toContain(KEY)
    expect(JSON.stringify(h.service.state().messages)).not.toContain(KEY)
  })
})
