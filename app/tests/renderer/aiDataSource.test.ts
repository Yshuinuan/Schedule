import { describe, expect, it } from 'vitest'

import { createIpcAiDataSource } from '../../src/renderer/data/aiIpcDataSource'
import { createMemoryAiDataSource } from '../../src/renderer/data/aiMemoryDataSource'
import { BoardDataError } from '../../src/renderer/data/errors'
import { fail, makeAiPlan, makeAiState, makeChatMessage, makeMockApi, ok } from './testDoubles'

describe('aiIpcDataSource：18 条命令解包', () => {
  it('state/send/confirm/memory/key 透传并解包', async () => {
    const { api, calls, state } = makeMockApi()
    const source = createIpcAiDataSource(api)
    api.ai.state = async () => ok(makeAiState({ messages: [makeChatMessage()] }))
    api.ai.send = async (input) => {
      state.lastAiSendInput = input
      return ok({
        userMessage: makeChatMessage({ role: 'user', body: input.text }),
        replies: [makeChatMessage({ body: '回复' })],
        plan: makeAiPlan(),
      })
    }
    const loaded = await source.state()
    expect(loaded.messages).toHaveLength(1)
    const sent = await source.send({ text: '你好' })
    expect(state.lastAiSendInput).toEqual({ text: '你好' })
    expect(sent.plan?.id).toBe('plan-1')

    await source.confirm({ planId: 'plan-1', stepIds: ['step-1'] })
    expect(state.lastAiConfirmInput).toEqual({ planId: 'plan-1', stepIds: ['step-1'] })
    await source.cancelStep({ stepId: 'step-1' })
    expect(state.lastAiCancelStepInput).toEqual({ stepId: 'step-1' })
    await source.retryStep({ stepId: 'step-1' })
    expect(state.lastAiRetryStepInput).toEqual({ stepId: 'step-1' })

    await source.setApiKey({ key: 'sk-test' })
    expect(state.lastAiSetApiKeyInput).toEqual({ key: 'sk-test' })
    expect((await source.keyStatus()).configured).toBe(false)
    expect(calls.aiKeyStatus).toBe(1)
    await source.clearApiKey()
    expect(calls.aiClearApiKey).toBe(1)

    await source.memoryAdd({ text: '偏好', topic: '生活' })
    expect(state.lastMemoryAddInput).toEqual({ text: '偏好', topic: '生活' })
    await source.memoryUpdate({ id: 'mem-1', text: '改' })
    expect(state.lastMemoryUpdateInput).toEqual({ id: 'mem-1', text: '改' })
    await source.memoryRemove({ id: 'mem-1' })
    expect(state.lastMemoryRemoveInput).toEqual({ id: 'mem-1' })
    await source.memoryConfirmCandidate({ id: 'cand-1' })
    expect(state.lastMemoryConfirmCandidateInput).toEqual({ id: 'cand-1' })
    await source.memorySkipCandidate({ id: 'cand-1' })
    expect(state.lastMemorySkipCandidateInput).toEqual({ id: 'cand-1' })
  })

  it('错误转 BoardDataError；brief/retryMessage/clearSession', async () => {
    const { api, calls } = makeMockApi()
    const source = createIpcAiDataSource(api)
    await source.brief()
    expect(calls.aiBrief).toBe(1)
    await source.retryMessage({ messageId: 'msg-1' })
    expect(calls.aiRetryMessage).toBe(1)
    await source.clearSession()
    expect(calls.aiClearSession).toBe(1)

    api.ai.state = async () => fail('API_FAILED', '模型暂不可用', true)
    await expect(source.state()).rejects.toBeInstanceOf(BoardDataError)
    await expect(source.state()).rejects.toMatchObject({ code: 'API_FAILED', retryable: true })
  })
})

describe('aiMemoryDataSource：浏览器预览兜底', () => {
  it('空会话、Key 状态、记忆增删改清', async () => {
    const source = createMemoryAiDataSource()
    expect((await source.state()).messages).toEqual([])
    expect((await source.keyStatus()).configured).toBe(false)
    await source.setApiKey({ key: 'sk-x' })
    expect((await source.keyStatus()).configured).toBe(true)

    const memory = await source.memoryAdd({ text: '记忆一', topic: '主题' })
    expect((await source.memoryList()).map((entry) => entry.text)).toEqual(['记忆一'])
    await source.memoryUpdate({ id: memory.id, text: '记忆二' })
    expect((await source.memoryList())[0]?.text).toBe('记忆二')
    await source.memoryRemove({ id: memory.id })
    expect(await source.memoryList()).toEqual([])
    await source.memoryAdd({ text: '记忆三', topic: '' })
    await source.memoryClear()
    expect(await source.memoryList()).toEqual([])
    await source.clearApiKey()
    expect((await source.keyStatus()).configured).toBe(false)
  })
})
