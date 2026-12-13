/**
 * 浏览器预览/单测兜底：内存 AI 数据源。
 * 不调用模型；只维持空会话/空记忆与 Key 状态，保证面板可挂载。
 */
import type { AiDataSource } from './AiDataSource'
import { BoardDataError } from './errors'

export function createMemoryAiDataSource(): AiDataSource {
  let keyConfigured = false
  const memories: import('../../shared/api').MemoryDto[] = []
  let seq = 0

  return {
    async state() {
      return { messages: [], plan: null, memories: [...memories], candidates: [] }
    },
    async send() {
      seq += 1
      const message = {
        id: `memory-msg-${seq}`,
        seq,
        role: 'assistant' as const,
        body: '内存预览模式：请接入主进程后使用 AI 助手。',
        requestState: 'done' as const,
        createdAt: new Date().toISOString(),
        planId: null,
      }
      return {
        userMessage: { ...message, id: `memory-user-${seq}`, role: 'user' as const, body: '' },
        replies: [message],
        plan: null,
      }
    },
    async confirm() {
      throw new BoardDataError({
        code: 'NOT_IMPLEMENTED',
        message: '内存预览模式不支持执行计划',
        retryable: false,
      })
    },
    async cancelStep() {
      throw new BoardDataError({
        code: 'NOT_IMPLEMENTED',
        message: '内存预览模式不支持取消计划',
        retryable: false,
      })
    },
    async retryStep() {
      throw new BoardDataError({
        code: 'NOT_IMPLEMENTED',
        message: '内存预览模式不支持重试计划',
        retryable: false,
      })
    },
    async clearSession() {
      return undefined
    },
    async retryMessage() {
      throw new BoardDataError({
        code: 'NOT_IMPLEMENTED',
        message: '内存预览模式不支持重试消息',
        retryable: false,
      })
    },
    async brief() {
      return { day: '', state: 'failed', message: null }
    },
    async setApiKey(input) {
      keyConfigured = input.key.trim() !== ''
      return { configured: keyConfigured }
    },
    async keyStatus() {
      return { configured: keyConfigured, model: keyConfigured ? 'memory-preview' : null }
    },
    async clearApiKey() {
      keyConfigured = false
    },
    async memoryList() {
      return [...memories]
    },
    async memoryAdd(input) {
      const memory = {
        id: `memory-${memories.length + 1}`,
        text: input.text,
        topic: input.topic,
        updatedAt: new Date().toISOString(),
      }
      memories.push(memory)
      return { ...memory }
    },
    async memoryUpdate(input) {
      const index = memories.findIndex((memory) => memory.id === input.id)
      if (index < 0) throw new Error('记忆不存在')
      memories[index] = { ...memories[index]!, text: input.text, updatedAt: new Date().toISOString() }
      return { ...memories[index]! }
    },
    async memoryRemove(input) {
      const index = memories.findIndex((memory) => memory.id === input.id)
      if (index >= 0) memories.splice(index, 1)
    },
    async memoryClear() {
      memories.length = 0
    },
    async memoryConfirmCandidate() {
      throw new BoardDataError({
        code: 'NOT_IMPLEMENTED',
        message: '内存预览模式没有候选记忆',
        retryable: false,
      })
    },
    async memorySkipCandidate() {
      return undefined
    },
  }
}
