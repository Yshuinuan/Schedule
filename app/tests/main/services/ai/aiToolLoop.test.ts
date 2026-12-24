import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../../src/shared/api'
import { AppErrorException } from '../../../../src/shared/validation'
import { TEST_DAY } from '../../helpers/database'
import { createAiHarness, type AiHarness } from './testHarness'

/**
 * 多轮工具循环：查询结果回传模型（含 id），模型可再调用写工具。
 * 回归：单轮时模型拿到查询结果就收尾，之后每句话都只能复读同一份查询摘要。
 */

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

function seedBoard(): string {
  const task = h.items.createTask({ title: '背单词' })
  h.boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
  return task.id
}

describe('AI 多轮工具调用', () => {
  it('查询结果回传模型（含事项 id），下一轮模型可再调写工具并生成计划', async () => {
    const taskId = seedBoard()
    h.pushReply('', [{ name: 'board.get', arguments: { day: TEST_DAY } }])
    h.pushReply('', [
      { name: 'item.transition', arguments: { itemId: taskId, target: 'done', effectiveDay: TEST_DAY } },
    ])

    const result = await h.service.send({ text: '把背单词标记完成' })

    expect(result.plan?.steps).toHaveLength(1)
    expect(result.plan?.steps[0].tool).toBe('item.transition')
    expect(result.plan?.steps[0].argsPreview).toContain('背单词')

    const second = h.adapterInputs[1]?.messages ?? []
    expect(second.map(message => message.role)).toEqual(['user', 'assistant', 'tool'])
    const assistant = second[1]
    expect(assistant.toolCalls?.map(call => call.name)).toEqual(['board_get'])
    const tool = second[2]
    expect(tool.toolCallId).toBe(assistant.toolCalls?.[0]?.id)
    expect(tool.content).toContain(taskId)
  })

  it('查询后模型给出普通回答：回复 = 模型文本 + 摘要，不是复读旧回答', async () => {
    seedBoard()
    h.pushReply('', [{ name: 'board.get', arguments: { day: TEST_DAY } }])
    h.pushReply('今天只有「背单词」一张卡。')

    const result = await h.service.send({ text: '查看今天的任务' })

    expect(result.plan).toBeNull()
    expect(result.replies[0].body).toContain('今天只有「背单词」一张卡。')
    expect(result.replies[0].body).toContain('今天板上有 1 张卡')
    expect(h.adapterInputs).toHaveLength(2)
  })

  it('模型反复只调查询：最多 4 轮后收束，摘要不重复', async () => {
    seedBoard()
    for (let i = 0; i < 6; i += 1) {
      h.pushReply('', [{ name: 'board.get', arguments: { day: TEST_DAY } }])
    }

    const result = await h.service.send({ text: '看板' })

    expect(h.adapterInputs).toHaveLength(4)
    expect(result.plan).toBeNull()
    expect(result.replies[0].body.split('今天板上有')).toHaveLength(2)
    expect(result.replies[0].body).toContain('背单词')
  })

  it('模型只回文字声称已执行：纠正一轮后调用工具，生成待确认计划', async () => {
    h.pushReply('已执行：新建任务「整明白课程设计结构」')
    h.pushReply('', [{ name: 'item.createTask', arguments: { title: '整明白课程设计结构' } }])

    const result = await h.service.send({ text: '给今天加个整明白课程设计结构的任务' })

    expect(result.plan?.steps[0].tool).toBe('item.createTask')
    expect(result.plan?.steps[0].argsPreview).toContain('整明白课程设计结构')
    expect(h.adapterInputs).toHaveLength(2)
    const correction = h.adapterInputs[1]?.messages.at(-1)
    expect(correction?.role).toBe('user')
    expect(correction?.content).toContain('没有调用任何工具')
    // 假成功文字不进会话
    expect(h.service.state().messages.some((m) => m.body.includes('已执行：新建任务'))).toBe(false)
  })

  it('模型坚持只回文字声称已执行 → API_FAILED，不产生计划也不落假成功消息', async () => {
    const before = (h.db.prepare('SELECT COUNT(*) AS c FROM item').get() as { c: number }).c
    h.pushReply('已执行：新建任务「整明白课程设计结构」')
    h.pushReply('好的，已帮你新建任务「整明白课程设计结构」。')

    const error = await captureError(() => h.service.send({ text: '给今天加个整明白课程设计结构的任务' }))

    expect(error.code).toBe('API_FAILED')
    expect(error.message).toContain('没有调用工具')
    expect(h.service.state().plans).toHaveLength(0)
    expect((h.db.prepare('SELECT COUNT(*) AS c FROM item').get() as { c: number }).c).toBe(before)
    const assistantBodies = h.service
      .state()
      .messages.filter((m) => m.role === 'assistant')
      .map((m) => m.body)
    expect(assistantBodies.join(' ')).not.toContain('整明白课程设计结构')
  })

  it('历史里的操作计划以「〔系统记录〕」说明呈现，不再写成「已执行：…」', async () => {
    h.pushReply('', [{ name: 'item.createTask', arguments: { title: '报告' } }])
    const first = await h.service.send({ text: '新建报告任务' })
    h.service.confirm({ planId: first.plan!.id })
    h.pushReply('普通回答')
    await h.service.send({ text: '你好' })

    const history = JSON.stringify(h.adapterInputs.at(-1)?.messages)
    expect(history).toContain('〔系统记录〕')
    expect(history).toContain('已完成')
    expect(history).not.toContain('已执行：')
  })

  it('历史里已有的假成功回复（已执行：…）不再进入模型上下文，也不会原样展示', async () => {
    h.db
      .prepare(
        `INSERT INTO ai_message (id, role, body, request_state, created_at)
         VALUES ('fake-1','assistant','已执行：新建任务「整明白课程设计结构」','done','2026-12-24T02:00:00.000Z')`,
      )
      .run()
    h.pushReply('好的')

    await h.service.send({ text: '你好' })

    expect(JSON.stringify(h.adapterInputs[0].messages)).not.toContain('整明白课程设计结构')
    const fake = h.service.state().messages.find((m) => m.id === 'fake-1')
    expect(fake?.body).toContain('没有生成有效操作')
  })

  it('系统事实标记 actions：纯文字=none 且带系统前缀；只查询=query 无前缀；生成计划=plan', async () => {
    h.pushReply('好的，晚安。')
    const chat = await h.service.send({ text: '我先睡了' })
    expect(chat.replies[0].actions).toBe('none')
    expect(chat.replies[0].body).toBe('未执行任何操作：好的，晚安。')
    expect(h.service.state().messages.find((m) => m.id === chat.replies[0].id)?.actions).toBe('none')

    seedBoard()
    h.pushReply('', [{ name: 'board.get', arguments: { day: TEST_DAY } }])
    h.pushReply('板上有「背单词」。')
    const query = await h.service.send({ text: '今天板上有什么' })
    expect(query.replies[0].actions).toBe('query')
    expect(query.replies[0].body.startsWith('未执行任何操作')).toBe(false)
    expect(query.replies[0].body).toContain('板上有「背单词」。')

    h.pushReply('', [{ name: 'item.createTask', arguments: { title: '新任务' } }])
    const plan = await h.service.send({ text: '新建一个任务' })
    expect(plan.replies[0].actions).toBe('plan')
    expect(plan.replies[0].body).toBe('操作明细见下方卡片。')
  })

  it('旧版「[工具调用]」文本不进模型上下文，也不再当正常回复展示', async () => {
    h.db
      .prepare(
        `INSERT INTO ai_message (id, role, body, request_state, created_at)
         VALUES ('legacy-1', 'assistant', '[工具调用] query_schedule {"date":"2026-12-22"}', 'done', '2026-12-20T00:00:00.000Z')`,
      )
      .run()
    h.pushReply('好的')

    await h.service.send({ text: '你好' })

    expect(JSON.stringify(h.adapterInputs[0].messages)).not.toContain('query_schedule')
    const legacy = h.service.state().messages.find(message => message.id === 'legacy-1')
    expect(legacy?.body).toContain('没有生成有效操作')
  })
})
