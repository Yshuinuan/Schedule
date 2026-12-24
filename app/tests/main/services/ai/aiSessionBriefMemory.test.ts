import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../../src/shared/api'
import { AppErrorException } from '../../../../src/shared/validation'
import { findItemById } from '../../../../src/main/db/repositories/itemRepository'
import { createAiService } from '../../../../src/main/services/aiService'
import { createMockAdapter } from '../../../../src/main/services/ai/mockAdapter'
import { createMemorySecretStore } from '../../../../src/main/services/ai/secretStore'
import { TEST_DAY } from '../../helpers/database'
import { createAiHarness, type AiHarness } from './testHarness'

/** 会话清空边界、简报幂等与失败重试、记忆 CRUD 与候选转正、消息重试。 */

let h: AiHarness

beforeEach(async () => {
  h = await createAiHarness()
})

afterEach(() => {
  h.cleanup()
})

function captureError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

function count(table: string): number {
  return (h.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
}

async function createConfirmedTransition(): Promise<{ itemId: string; stepId: string; planId: string }> {
  const item = h.items.createTask({ title: '要完成的任务' })
  h.pushReply('准备改状态。', [
    { name: 'item.transition', arguments: { itemId: item.id, target: 'done', effectiveDay: TEST_DAY } },
  ])
  const sent = await h.service.send({ text: '完成任务' })
  if (sent.plan === null) throw new Error('期望生成计划')
  h.service.confirm({ planId: sent.plan.id })
  return { itemId: item.id, stepId: sent.plan.steps[0].id, planId: sent.plan.id }
}

describe('ai.clearSession 边界', () => {
  it('清空消息/计划/步骤/操作记录；不碰业务结果、memory、daily_brief', async () => {
    const { itemId } = await createConfirmedTransition()
    const memory = h.service.memoryAdd({ text: '我习惯晚上复习', topic: '习惯' })
    h.pushReply('今天的简报：完成了一项任务。')
    const brief = await h.service.brief()
    expect(brief.state).toBe('done')

    h.service.clearSession()

    const state = h.service.state()
    // P1t：会话消息被清，但当日简报正文那条消息被保留（否则 brief() 会 message=null）。
    expect(state.messages).toHaveLength(1)
    expect(state.messages[0]).toMatchObject({ id: brief.message?.id, body: '今天的简报：完成了一项任务。' })
    expect(state.plan).toBeNull()
    expect(count('ai_message')).toBe(1)
    expect(count('ai_plan')).toBe(0)
    expect(count('ai_step')).toBe(0)
    expect(count('ai_step_op')).toBe(0)

    // 业务结果仍在：事项已 done、状态变更记录仍在。
    expect(findItemById(h.db, itemId)?.status).toBe('done')
    expect(count('task_change')).toBe(1)
    // 记忆与简报标记仍在（简报正文消息也保留，brief() 仍可用）。
    expect(h.service.memoryList()).toEqual([expect.objectContaining({ id: memory.id, text: '我习惯晚上复习' })])
    expect(count('memory')).toBe(1)
    const briefRow = h.db
      .prepare('SELECT day, state FROM daily_brief WHERE day = ?')
      .get(TEST_DAY) as { day: string; state: string } | undefined
    expect(briefRow).toEqual({ day: TEST_DAY, state: 'done' })
    const again = await h.service.brief()
    expect(again.message?.id).toBe(brief.message?.id)
  })

  it('清空会话保留当日简报：普通消息清空、brief() 非空，模拟重启后仍非空', async () => {
    // 普通会话（user + assistant），再生成当日简报（assistant）。
    h.pushReply('普通回复。')
    await h.service.send({ text: '普通问题' })
    h.pushReply('当日简报正文。')
    const generated = await h.service.brief()
    expect(generated.state).toBe('done')
    expect(generated.message).not.toBeNull()
    const briefId = generated.message?.id

    const before = count('ai_message')
    expect(before).toBe(3)

    h.service.clearSession()

    // 普通会话消息确实被清：只剩简报那一条，且内容对得上。
    const after = count('ai_message')
    expect(after).toBe(1)
    expect(after).toBeLessThan(before)
    expect(h.db.prepare('SELECT id, body FROM ai_message ORDER BY seq').all()).toEqual([
      { id: briefId, body: '当日简报正文。' },
    ])
    expect(
      h.db.prepare("SELECT COUNT(*) AS count FROM ai_message WHERE body = '普通回复。'").get(),
    ).toEqual({ count: 0 })
    expect(h.service.state().messages.map((message) => message.body)).not.toContain('普通回复。')

    // 清空后当天仍能取到同一条简报，不重新调模型。
    const again = await h.service.brief()
    expect(again).toMatchObject({ day: TEST_DAY, state: 'done' })
    expect(again.message?.id).toBe(briefId)
    expect(again.message?.body).toBe('当日简报正文。')

    // 模拟重启：同一数据库上新建 service 实例（adapter/store 也是新实例）。
    const restarted = createAiService({
      db: h.db,
      clock: h.clock,
      services: {
        items: h.items,
        activity: h.activity,
        boards: h.boards,
        archives: h.archives,
        calendar: h.calendar,
        blocks: h.blocks,
        documents: h.documents,
        resources: h.resources,
        eventNotes: h.eventNotes,
      },
      secretStore: createMemorySecretStore(),
      getAdapter: () =>
        createMockAdapter(() => {
          throw new Error('简报已生成，重启后不应调用模型')
        }),
      requireApiKey: false,
    })
    const afterRestart = await restarted.brief()
    expect(afterRestart).toMatchObject({ day: TEST_DAY, state: 'done' })
    expect(afterRestart.message?.id).toBe(briefId)
    expect(afterRestart.message?.body).toBe('当日简报正文。')
    expect(restarted.state().messages.map((message) => message.body)).not.toContain('普通回复。')
  })
})

describe('ai.brief', () => {
  it('同一天第二次调用返回同一条简报，不重复生成', async () => {
    h.pushReply('今日简报正文。')
    const first = await h.service.brief()
    expect(first.state).toBe('done')
    expect(first.message?.body).toBe('今日简报正文。')
    const messageCount = count('ai_message')

    const second = await h.service.brief()
    expect(second.state).toBe('done')
    expect(second.message?.id).toBe(first.message?.id)
    expect(count('ai_message')).toBe(messageCount)
    expect(h.adapterInputs).toHaveLength(1)
  })

  it('生成失败 → state=failed；再次调用可重试成功', async () => {
    h.pushError('模型暂时不可用')
    const failed = await h.service.brief()
    expect(failed).toMatchObject({ state: 'failed', message: null })
    expect(h.db.prepare('SELECT state FROM daily_brief WHERE day = ?').get(TEST_DAY)).toEqual({
      state: 'failed',
    })

    h.pushReply('重试后的今日简报。')
    const retried = await h.service.brief()
    expect(retried.state).toBe('done')
    expect(retried.message?.body).toBe('重试后的今日简报。')
    expect(h.db.prepare('SELECT state FROM daily_brief WHERE day = ?').get(TEST_DAY)).toEqual({
      state: 'done',
    })
  })
})

describe('ai.retryMessage', () => {
  it('失败的用户消息可按原文本重新生成，成功后状态回 done', async () => {
    h.pushError('第一次失败')
    await h.service.send({ text: '帮我看看今天' }).catch(() => undefined)
    const failedUser = h.service.state().messages[0]
    expect(failedUser.requestState).toBe('failed')

    h.pushReply('这次成功了。')
    const result = await h.service.retryMessage({ messageId: failedUser.id })
    // 纯文字回复由主进程强制加「未执行任何操作：」前缀（系统事实前缀，模型改不掉）。
    expect(result.replies[0].body).toBe('未执行任何操作：这次成功了。')
    expect(result.replies[0].actions).toBe('none')
    expect(h.service.state().messages[0].requestState).toBe('done')
    expect(h.adapterInputs).toHaveLength(2)

    // 成功的消息不能再重试。
    await expect(h.service.retryMessage({ messageId: failedUser.id })).rejects.toMatchObject({
      appError: { code: 'INVALID_INPUT' },
    })
  })
})

describe('记忆 CRUD 与候选', () => {
  it('新增 trim / 更新 / 删除 / 清空；memoryClear 同时清候选', async () => {
    const memory = h.service.memoryAdd({ text: '  晚上效率高  ', topic: '  习惯  ' })
    expect(memory).toMatchObject({ text: '晚上效率高', topic: '习惯' })
    expect(h.service.memoryList()).toHaveLength(1)

    const updated = h.service.memoryUpdate({ id: memory.id, text: '深夜效率高' })
    expect(updated.text).toBe('深夜效率高')
    expect(h.service.memoryList()[0].text).toBe('深夜效率高')

    h.db
      .prepare(
        `INSERT INTO memory_candidate (id, summary, topic, observation_count, last_seen_at, state)
         VALUES ('c1', '候选一', '习惯', 2, '2026-12-10T02:00:00.000Z', 'pending')`,
      )
      .run()
    h.service.memoryClear()
    expect(h.service.memoryList()).toEqual([])
    expect(count('memory_candidate')).toBe(0)
    expect(captureError(() => h.service.memoryUpdate({ id: memory.id, text: 'x' })).code).toBe(
      'INVALID_INPUT',
    )
  })

  it('候选转正：原子移动（记忆新增、候选移除）', async () => {
    h.db
      .prepare(
        `INSERT INTO memory_candidate (id, summary, topic, observation_count, last_seen_at, state)
         VALUES ('c1', '每周日做周计划', '节奏', 3, '2026-12-10T02:00:00.000Z', 'pending')`,
      )
      .run()
    expect(h.service.state().candidates).toHaveLength(1)

    const memory = h.service.memoryConfirmCandidate({ id: 'c1' })
    expect(memory).toMatchObject({ text: '每周日做周计划', topic: '节奏' })
    expect(count('memory')).toBe(1)
    expect(count('memory_candidate')).toBe(0)

    h.db
      .prepare(
        `INSERT INTO memory_candidate (id, summary, topic, observation_count, last_seen_at, state)
         VALUES ('c2', '跳过我', '', 1, '2026-12-10T02:00:00.000Z', 'pending')`,
      )
      .run()
    h.service.memorySkipCandidate({ id: 'c2' })
    expect(count('memory_candidate')).toBe(0)
    expect(captureError(() => h.service.memorySkipCandidate({ id: 'c2' })).code).toBe('INVALID_INPUT')
    expect(captureError(() => h.service.memoryConfirmCandidate({ id: 'missing' })).code).toBe(
      'INVALID_INPUT',
    )
  })
})
