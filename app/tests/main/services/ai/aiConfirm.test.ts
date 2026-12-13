import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, ItemDto } from '../../../../src/shared/api'
import { AppErrorException } from '../../../../src/shared/validation'
import { findItemById } from '../../../../src/main/db/repositories/itemRepository'
import { TEST_DAY } from '../../helpers/database'
import { createAiHarness, type AiHarness } from './testHarness'

/**
 * confirm：版本锁（预览后被改 → STALE 且业务不变）、幂等重放、载荷哈希、
 * cancel/retry 状态约束、部分失败后只处理 pending。
 */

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

function readItem(itemId: string): ItemDto {
  const item = findItemById(h.db, itemId)
  if (item === null) throw new Error('事项不存在')
  return item
}

async function createTransitionPlan(target: 'done' | 'cancelled' = 'done') {
  const item = h.items.createTask({ title: '要处理的任务' })
  h.pushReply('准备改状态。', [
    { name: 'item.transition', arguments: { itemId: item.id, target, effectiveDay: TEST_DAY } },
  ])
  const sent = await h.service.send({ text: `把任务标记为 ${target}` })
  if (sent.plan === null) throw new Error('期望生成计划')
  return { item, plan: sent.plan, step: sent.plan.steps[0] }
}

describe('ai.confirm：正常执行', () => {
  it('版本正确 → 调用既有业务服务真的改变业务状态；步骤 done、操作记录 1 行', async () => {
    const { item, plan } = await createTransitionPlan('done')
    const confirmed = h.service.confirm({ planId: plan.id })

    expect(confirmed.state).toBe('done')
    expect(confirmed.steps[0].state).toBe('done')
    expect(confirmed.steps[0].errorMessage).toBeNull()
    expect(readItem(item.id)).toMatchObject({ status: 'done', version: item.version + 1 })
    expect(count('task_change')).toBe(1)
    expect(count('ai_step_op')).toBe(1)
  })
})

describe('ai.confirm：版本锁', () => {
  it('预览后被改过 → STALE_VERSION + conflict 最新对象，业务不变', async () => {
    const { item, plan, step } = await createTransitionPlan('cancelled')

    // 预览之后，用户手动把任务标成 done（版本 +1）。
    h.activity.transition({
      itemId: item.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: item.version,
    })
    const tasksBefore = count('task_change')

    const error = captureError(() => h.service.confirm({ planId: plan.id }))
    expect(error.code).toBe('STALE_VERSION')
    expect(error.conflict).toMatchObject({ id: item.id, status: 'done' })
    // 业务未变：确认没有把状态改成 cancelled；也没有新的状态变更。
    expect(readItem(item.id).status).toBe('done')
    expect(count('task_change')).toBe(tasksBefore)
    expect(count('ai_step_op')).toBe(0)

    const after = h.service.state().plan
    expect(after?.steps[0].state).toBe('failed')
    expect(after?.steps[0].errorMessage).toContain('重新生成计划')
    expect(step.id).toBe(plan.steps[0].id)
  })
})

describe('ai.confirm：幂等', () => {
  it('同一 stepId 重放返回同一结果、业务只发生一次、ai_step_op 只一行', async () => {
    const { item, plan, step } = await createTransitionPlan('done')
    h.service.confirm({ planId: plan.id })
    expect(count('task_change')).toBe(1)
    expect(count('ai_step_op')).toBe(1)

    const replay = h.service.confirm({ planId: plan.id, stepIds: [step.id] })
    expect(replay.state).toBe('done')
    expect(replay.steps[0].state).toBe('done')
    // 业务只发生一次（状态变更仍 1 条、操作记录仍 1 行、版本没有再涨）。
    expect(count('task_change')).toBe(1)
    expect(count('ai_step_op')).toBe(1)
    expect(readItem(item.id).version).toBe(item.version + 1)
  })

  it('不同载荷复用同一 step ID → INVALID_INPUT', async () => {
    const { plan, step } = await createTransitionPlan('done')
    h.service.confirm({ planId: plan.id })

    // 篡改已执行步骤的载荷（模拟复用 ID 换了内容）。
    h.db
      .prepare("UPDATE ai_step SET args_json = '{\"itemId\":\"other\",\"target\":\"done\"}' WHERE id = ?")
      .run(step.id)
    const error = captureError(() => h.service.confirm({ planId: plan.id, stepIds: [step.id] }))
    expect(error.code).toBe('INVALID_INPUT')
    expect(count('ai_step_op')).toBe(1)
  })
})

describe('ai.cancelStep / ai.retryStep 状态约束', () => {
  it('cancelStep 仅 pending；取消后计划 cancelled，confirm 不再执行', async () => {
    const { plan, step } = await createTransitionPlan('done')
    const cancelled = h.service.cancelStep({ stepId: step.id })
    expect(cancelled.state).toBe('cancelled')
    expect(cancelled.steps[0].state).toBe('cancelled')
    expect(captureError(() => h.service.cancelStep({ stepId: step.id })).code).toBe('INVALID_INPUT')

    const confirmed = h.service.confirm({ planId: plan.id })
    expect(confirmed.state).toBe('cancelled')
    expect(count('ai_step_op')).toBe(0)
    expect(count('task_change')).toBe(0)
  })

  it('retryStep 仅 failed：重试成功走原 preview 版本校验与幂等', async () => {
    const { item, plan, step } = await createTransitionPlan('done')
    // 模拟上一次执行失败（例如瞬时错误），业务未变。
    h.db
      .prepare("UPDATE ai_step SET state = 'failed', error_message = '模拟失败' WHERE id = ?")
      .run(step.id)

    const retried = h.service.retryStep({ stepId: step.id })
    expect(retried.state).toBe('done')
    expect(retried.steps[0].state).toBe('done')
    expect(readItem(item.id).status).toBe('done')
    expect(count('ai_step_op')).toBe(1)
    expect(captureError(() => h.service.retryStep({ stepId: step.id })).code).toBe('INVALID_INPUT')
    expect(plan.steps[0].id).toBe(step.id)
  })

  it('部分失败：成功的步骤已执行并落操作记录，失败的标 failed，计划 partial；再次 confirm 只处理 pending', async () => {
    const itemA = h.items.createTask({ title: '任务 A' })
    const itemB = h.items.createTask({ title: '任务 B' })
    h.pushReply('一起改状态。', [
      { name: 'item.transition', arguments: { itemId: itemA.id, target: 'done', effectiveDay: TEST_DAY } },
      { name: 'item.transition', arguments: { itemId: itemB.id, target: 'done', effectiveDay: TEST_DAY } },
    ])
    const sent = await h.service.send({ text: '把 A、B 都完成' })
    if (sent.plan === null) throw new Error('期望生成计划')
    const planId = sent.plan.id

    // 预览后改掉 B（版本 +1）。
    h.activity.transition({
      itemId: itemB.id,
      target: 'cancelled',
      effectiveDay: TEST_DAY,
      expectedVersion: itemB.version,
    })

    const error = captureError(() => h.service.confirm({ planId }))
    expect(error.code).toBe('STALE_VERSION')

    const updated = h.service.state().plan
    expect(updated?.state).toBe('partial')
    expect(updated?.steps.map((step) => step.state)).toEqual(['done', 'failed'])
    expect(readItem(itemA.id).status).toBe('done')
    expect(readItem(itemB.id).status).toBe('cancelled')
    expect(count('ai_step_op')).toBe(1)
    const changesAfterFirst = count('task_change')

    // 再次 confirm：没有 pending 步骤，不重复执行、不报错。
    const second = h.service.confirm({ planId })
    expect(second.state).toBe('partial')
    expect(count('ai_step_op')).toBe(1)
    expect(count('task_change')).toBe(changesAfterFirst)
  })
})
