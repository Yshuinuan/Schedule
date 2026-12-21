import { describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { useBoardStore } from '../../src/renderer/stores/board'
import { useCalendarStore } from '../../src/renderer/stores/calendar'
import { usePageStore } from '../../src/renderer/stores/page'
import { useAiStore } from '../../src/renderer/stores/ai'
import {
  FakeAiSource,
  makeAiPlan,
  makeAiState,
  makeAiStep,
  makeChatMessage,
  makeDailyBrief,
  makeMemory,
  makeMemoryCandidate,
} from './testDoubles'

function setup() {
  setActivePinia(createPinia())
  const store = useAiStore()
  const source = new FakeAiSource()
  store.setSource(source)
  return { store, source }
}

describe('ai store：加载/发送/重试', () => {
  it('load 拉会话状态 + 简报 + Key 状态', async () => {
    const { store, source } = setup()
    source.stateResult = makeAiState({
      messages: [
        makeChatMessage({ id: 'm1', seq: 2, role: 'user', body: '你好' }),
        makeChatMessage({ id: 'm2', seq: 1, role: 'assistant', body: '在' }),
      ],
      memories: [makeMemory()],
      candidates: [makeMemoryCandidate()],
    })
    await store.load()
    expect(source.calls.state).toBe(1)
    expect(source.calls.brief).toBe(1)
    expect(source.calls.keyStatus).toBe(1)
    expect(store.messages).toHaveLength(2)
    expect(store.memories).toHaveLength(1)
    expect(store.candidates).toHaveLength(1)
    expect(store.brief?.message?.body).toContain('今天先完成复习')
    expect(store.keyStatus?.model).toBe('deepseek-chat')
  })

  it('发送：记录最后输入；成功后刷新出用户消息与回复', async () => {
    const { store, source } = setup()
    source.sendResult = {
      userMessage: makeChatMessage({ id: 'u1', seq: 1, role: 'user', body: '你好' }),
      replies: [makeChatMessage({ id: 'a1', seq: 2, role: 'assistant', body: '收到。' })],
      plan: null,
    }
    expect(await store.sendMessage('  你好  ')).toBe(true)
    expect(source.lastSendInput).toEqual({ text: '你好' })
    expect(store.lastSentText).toBe('你好')
    expect(store.messages.map((message) => message.id)).toEqual(['u1', 'a1'])
    expect(store.sending).toBe(false)
  })

  it('发送失败：保留错误并重拉状态（失败用户消息可见）', async () => {
    const { store, source } = setup()
    source.stateResult = makeAiState({
      messages: [makeChatMessage({ id: 'u1', seq: 1, role: 'user', requestState: 'failed' })],
    })
    source.sendImpl = async () => {
      throw new BoardDataError({ code: 'API_FAILED', message: '网络不可用', retryable: true })
    }
    expect(await store.sendMessage('你好')).toBe(false)
    expect(store.error).toBe('网络不可用')
    expect(store.messages[0]?.requestState).toBe('failed')
    expect(store.sending).toBe(false)
  })

  it('重试失败消息并刷新状态', async () => {
    const { store, source } = setup()
    source.stateResult = makeAiState({
      messages: [makeChatMessage({ id: 'a1', seq: 1, requestState: 'failed' })],
    })
    await store.retryMessage('a1')
    expect(source.lastRetryMessageInput).toEqual({ messageId: 'a1' })
    expect(store.messages.some((message) => message.id === 'assistant-retry')).toBe(true)
    expect(store.messages.find((message) => message.id === 'a1')?.requestState).toBe('done')
  })
})

describe('ai store：计划确认/取消/STALE', () => {
  it('确认后同步白板、当日日程和已打开的周历', async () => {
    const { store, source } = setup()
    source.stateResult = makeAiState({ plan: makeAiPlan() })
    const board = useBoardStore()
    const calendar = useCalendarStore()
    board.currentDay = '2026-12-30'
    usePageStore().goCalendar()
    const day = vi.spyOn(calendar, 'loadBoardDay').mockResolvedValue()
    const week = vi.spyOn(calendar, 'load').mockResolvedValue()
    const snapshot = vi.spyOn(board, 'refreshBoardSnapshot').mockResolvedValue()
    await store.load()
    expect(day).not.toHaveBeenCalled()
    expect(await store.confirmPlan()).toBe(true)
    expect(day).toHaveBeenCalledWith('2026-12-30')
    expect(week).toHaveBeenCalledOnce()
    expect(snapshot).toHaveBeenCalledOnce()
  })

  it('整体确认只传依赖已完成的 pending 步骤', async () => {
    const { store, source } = setup()
    const plan = makeAiPlan({
      steps: [
        makeAiStep({ id: 'step-1', ordinal: 1 }),
        makeAiStep({
          id: 'step-2',
          ordinal: 2,
          preview: { dependsOn: 'step-1' },
        }),
      ],
    })
    source.stateResult = makeAiState({ plan })
    await store.load()
    expect(store.readyIds).toEqual(['step-1'])
    expect(await store.confirmPlan()).toBe(true)
    expect(source.lastConfirmInput).toEqual({ planId: 'plan-1', stepIds: ['step-1'] })
    expect(store.plan?.state).toBe('done')
  })

  it('STALE_VERSION：保留旧计划、标记待重新预览、不自动重试', async () => {
    const { store, source } = setup()
    source.stateResult = makeAiState({ plan: makeAiPlan() })
    await store.load()
    source.confirmImpl = async () => {
      throw new BoardDataError({
        code: 'STALE_VERSION',
        message: '目标已被改动，请重新预览',
        retryable: false,
      })
    }
    expect(await store.confirmPlan()).toBe(false)
    expect(store.planStale).toBe(true)
    expect(store.planStaleMessage).toContain('目标已被改动')
    expect(store.plan?.id).toBe('plan-1')
    expect(source.calls.confirm).toBe(1)
    expect(source.calls.retryStep).toBe(0)
  })

  it('逐项取消/重试更新计划；重新发送用最近输入', async () => {
    const { store, source } = setup()
    source.stateResult = makeAiState({ plan: makeAiPlan() })
    await store.load()
    await store.cancelStep('step-1')
    expect(source.lastCancelStepInput).toEqual({ stepId: 'step-1' })
    expect(store.plan?.state).toBe('cancelled')

    await store.sendMessage('给复习打卡')
    await store.cancelStep('step-1')
    expect(store.lastSentText).toBe('给复习打卡')
    await store.resendLastMessage()
    expect(source.lastSendInput).toEqual({ text: '给复习打卡' })
  })

  it('清空会话：消息/计划清空，简报与记忆保留', async () => {
    const { store, source } = setup()
    source.stateResult = makeAiState({
      messages: [makeChatMessage()],
      plan: makeAiPlan(),
      memories: [makeMemory()],
    })
    source.briefResult = makeDailyBrief({ message: makeChatMessage({ body: '简报仍在' }) })
    await store.load()
    expect(await store.clearSession()).toBe(true)
    expect(store.messages).toHaveLength(0)
    expect(store.plan).toBeNull()
    expect(store.memories).toHaveLength(1)
    expect(store.brief?.message?.body).toBe('简报仍在')
    expect(source.calls.clearSession).toBe(1)
  })
})

describe('ai store：Key 与记忆', () => {
  it('Key 只转发给数据源，不进 store 状态/localStorage', async () => {
    const { store, source } = setup()
    const secret = 'sk-very-secret-should-not-leak'
    expect(await store.setApiKey(secret)).toBe(true)
    expect(source.lastApiKeyInput).toEqual({ key: secret })
    expect(source.calls.setApiKey).toBe(1)
    expect(source.calls.keyStatus).toBe(1)
    expect(store.keyStatus?.configured).toBe(true)
    expect(JSON.stringify(store.$state)).not.toContain(secret)
    expect(window.localStorage.getItem('schedule.aiApiKey')).toBeNull()
  })

  it('清除 Key 重拉状态', async () => {
    const { store, source } = setup()
    source.keyStatusResult = { configured: true, model: 'deepseek-chat' }
    await store.load()
    await store.clearApiKey()
    expect(source.calls.clearApiKey).toBe(1)
    expect(store.keyStatus?.configured).toBe(false)
  })

  it('记忆 CRUD、清空、候选确认/跳过', async () => {
    const { store, source } = setup()
    source.stateResult = makeAiState({
      memories: [makeMemory({ id: 'm1' })],
      candidates: [makeMemoryCandidate({ id: 'c1' })],
    })
    await store.load()
    expect(await store.addMemory(' 新习惯 ', ' 生活 ')).toBe(true)
    expect(source.lastMemoryAddInput).toEqual({ text: '新习惯', topic: '生活' })
    expect(store.memories.some((memory) => memory.text === '新习惯')).toBe(true)

    expect(await store.updateMemory('m1', '改过的内容')).toBe(true)
    expect(source.lastMemoryUpdateInput).toEqual({ id: 'm1', text: '改过的内容' })

    await store.removeMemory('m1')
    expect(source.lastMemoryRemoveInput).toEqual({ id: 'm1' })
    expect(store.memories.some((memory) => memory.id === 'm1')).toBe(false)

    await store.confirmCandidate('c1')
    expect(source.lastCandidateInput).toEqual({ id: 'c1' })
    expect(store.candidates).toHaveLength(0)

    source.stateResult = makeAiState({
      memories: [makeMemory({ id: 'm2' })],
      candidates: [makeMemoryCandidate({ id: 'c2' })],
    })
    await store.skipCandidate('c2')
    expect(source.calls.memorySkipCandidate).toBe(1)

    store.candidates = [makeMemoryCandidate({ id: 'c3' })]
    await store.clearMemories()
    expect(source.calls.memoryClear).toBe(1)
    expect(store.memories).toHaveLength(0)
    expect(store.candidates).toHaveLength(0)
  })
})
