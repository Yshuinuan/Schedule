import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../../src/shared/api'
import { TEST_DAY } from '../../helpers/database'
import { AppErrorException } from '../../../../src/shared/validation'
import { createKeywordMockAdapter } from '../../../../src/main/services/ai/mockAdapter'
import { createMockAdapter } from '../../../../src/main/services/ai/mockAdapter'
import { createAiHarness, type AiHarness } from './testHarness'

/** AI send：查询工具直接执行 vs 写操作只出计划；模型/Key 失败语义。 */

let h: AiHarness

beforeEach(async () => {
  h = await createAiHarness()
})

afterEach(() => {
  h.cleanup()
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

function count(table: string): number {
  return (h.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
}

describe('ai.send：查询直接执行', () => {
  it('「今天板上有什么」→ 调 board.get → 助手回复含事项标题，不产生计划/步骤', async () => {
    const task = h.items.createTask({ title: '复习第三章' })
    h.boards.place({ day: TEST_DAY, itemId: task.id, x: 1, y: 1, w: 2, h: 2 })

    h.pushReply('我先看看今天的白板。', [{ name: 'board.get', arguments: { day: TEST_DAY } }])
    h.pushReply('今天先看「复习第三章」。')
    const result = await h.service.send({ text: '今天板上有什么' })

    expect(result.plan).toBeNull()
    expect(result.userMessage.requestState).toBe('done')
    expect(result.replies).toHaveLength(1)
    expect(result.replies[0].role).toBe('assistant')
    expect(result.replies[0].body).toContain('复习第三章')
    expect(result.replies[0].body).toContain('今天板上有 1 张卡')
    expect(result.replies[0].body).toContain('今天先看「复习第三章」。')
    expect(count('ai_step')).toBe(0)
    expect(count('ai_plan')).toBe(0)
    expect(count('ai_step_op')).toBe(0)
    // 模型拿到的工具定义。
    // 工具面：17 个 + 本批新补 7 个（item.updateDeadline / block.delete / item.detail / calendar.free /
    // document.save / document.archive / resource.addUrl）= 24 个（6 查询 + 18 写）。
    expect(h.adapterInputs[0].tools).toHaveLength(24)
    expect(h.adapterInputs[0].tools.map((tool) => tool.name)).toContain('item.transition')
    expect(h.adapterInputs[0].tools.map((tool) => tool.name)).not.toContain('resource.delete')
  })
})

describe('ai.send：写操作只出计划', () => {
  it('写工具不写业务表，只生成 pending 计划；preview 捕获目标 expectedVersion', async () => {
    const existing = h.items.createTask({ title: '原任务' })
    const itemCountBefore = count('item')

    h.pushReply('我来安排。', [
      { name: 'item.createTask', arguments: { title: 'AI 新任务' } },
      {
        name: 'item.transition',
        arguments: { itemId: existing.id, target: 'done', effectiveDay: TEST_DAY },
      },
    ])
    const result = await h.service.send({ text: '把原任务完成，再新建一个任务' })

    expect(result.plan).not.toBeNull()
    expect(result.plan?.state).toBe('pending')
    expect(result.plan?.steps).toHaveLength(2)
    expect(result.plan?.steps.map((step) => step.state)).toEqual(['pending', 'pending'])
    // 业务表零变化（confirm 前不写）。
    expect(count('item')).toBe(itemCountBefore)
    expect((existing && (h.db.prepare('SELECT status FROM item WHERE id = ?').get(existing.id) as { status: string }).status)).toBe('pending')

    const createStep = result.plan?.steps[0]
    expect(createStep?.tool).toBe('item.createTask')
    expect(createStep?.argsPreview).toContain('AI 新任务')
    expect((createStep?.preview as { expectedVersion: number | null }).expectedVersion).toBeNull()
    expect(createStep?.preview).toMatchObject({ after: { title: 'AI 新任务' } })

    const transitionStep = result.plan?.steps[1]
    expect((transitionStep?.preview as { expectedVersion: number }).expectedVersion).toBe(existing.version)
    expect((transitionStep?.preview as { before: { status: string } }).before.status).toBe('pending')
    expect(transitionStep?.argsPreview).toContain('原任务')

    const state = h.service.state()
    expect(state.plan?.id).toBe(result.plan?.id)
    expect(state.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
  })
})

describe('连续创建任务', () => {
  it('清理旧提示，按实际计划展示，下一轮不重复上次的确认提示', async () => {
    const copied = '此前的工具调用格式异常，未执行。已生成 2 步待确认操作，确认后才会写库。'
    h.pushReply(copied, [{ name: 'item.createTask', arguments: { title: '报告', dueDay: '2026-12-22' } }])
    const first = await h.service.send({ text: '下周二交报告' })
    h.service.confirm({ planId: first.plan!.id })
    h.pushReply(copied)
    expect((await captureError(() => h.service.send({ text: '下周五答辩' }))).message).toContain('未写入')
    expect(h.service.state().messages.at(-1)?.requestState).toBe('failed')
    expect(h.service.state().plans).toHaveLength(1)
    h.pushReply('', [{ name: 'item.createTask', arguments: { title: '答辩', dueDay: '2026-12-25' } }])
    await h.service.retryMessage({ messageId: h.service.state().messages.at(-1)!.id })
    const history = JSON.stringify(h.adapterInputs.at(-1)?.messages)
    expect(history).toContain('系统记录')
    expect(history).toContain('已完成')
    expect(history).not.toContain('已执行：')
    expect(history).not.toContain('格式异常')
    expect(history).not.toContain('待确认操作')
    expect(h.service.state().plans?.map(plan => plan.state)).toEqual(['done', 'pending'])
    expect(count('item')).toBe(1)
  })

  it('历史中只有文字的伪预览可手动重发，不进入下一轮上下文', async () => {
    h.pushReply('普通回答')
    await h.service.send({ text: '下周五答辩' })
    h.db.prepare("UPDATE ai_message SET body=? WHERE role='assistant'").run('已生成 2 步待确认操作，确认后才会写库。')
    expect(h.service.state().messages.at(-1)?.retryText).toBe('下周五答辩')
    h.pushReply('好的')
    await h.service.send({ text: '你好' })
    expect(h.adapterInputs.at(-1)?.messages).toEqual([{ role: 'user', content: '你好' }])
  })
})

describe('ai.send：失败语义', () => {
  it('模型失败 → API_FAILED，用户消息标记 failed 且保留', async () => {
    h.pushError('模型网络异常')
    const error = await captureError(() => h.service.send({ text: '你会做什么' }))
    expect(error.code).toBe('API_FAILED')
    expect(error.message).toContain('模型网络异常')

    const state = h.service.state()
    expect(state.messages).toHaveLength(1)
    expect(state.messages[0].role).toBe('user')
    expect(state.messages[0].requestState).toBe('failed')
    expect(count('ai_plan')).toBe(0)
  })

  it('工具参数非法 → API_FAILED（不产生计划）', async () => {
    h.pushReply('查一下。', [{ name: 'board.get', arguments: { day: 'not-a-day' } }])
    const error = await captureError(() => h.service.send({ text: '查日期' }))
    expect(error.code).toBe('API_FAILED')
    expect(error.message).toContain('参数不合法')
    expect(count('ai_step')).toBe(0)
  })

  it('未配置 Key 且 requireApiKey=true → API_FAILED 提示去配置，不写入用户消息', async () => {
    const keyed = await createAiHarness({ requireApiKey: true })
    try {
      const error = await captureError(() => keyed.service.send({ text: '你好' }))
      expect(error.code).toBe('API_FAILED')
      expect(error.message).toContain('API Key')
      expect(keyed.service.state().messages).toHaveLength(0)
    } finally {
      keyed.cleanup()
    }
  })
})

describe('mockAdapter 确定性', () => {
  it('同一输入重复调用返回同一剧本（离线、不联网）', async () => {
    const adapter = createKeywordMockAdapter([
      { keywords: ['板上'], reply: { text: '看板如下', toolCalls: [{ name: 'board.get', arguments: {} }] } },
    ])
    const input = {
      messages: [{ role: 'user' as const, content: '今天板上有什么' }],
      tools: [],
      systemPrompt: 'x',
    }
    const first = await adapter.complete(input)
    const second = await adapter.complete(input)
    expect(second.text).toBe(first.text)
    expect(second.toolCalls.map((call) => call.name)).toEqual(first.toolCalls.map((call) => call.name))
  })

  it('createMockAdapter 按剧本生成稳定 toolCall', async () => {
    const adapter = createMockAdapter(() => ({
      text: '固定回复',
      toolCalls: [{ name: 'board.get', arguments: { day: TEST_DAY } }],
    }))
    const result = await adapter.complete({ messages: [], tools: [], systemPrompt: '' })
    expect(result.text).toBe('固定回复')
    expect(result.toolCalls[0].name).toBe('board.get')
  })
})
