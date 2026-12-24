import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../../src/shared/api'
import { AppErrorException } from '../../../../src/shared/validation'
import { TEST_DAY } from '../../helpers/database'
import { createAiHarness, type AiHarness } from './testHarness'

/**
 * item.rename / item.delete（后补的两个写工具）：
 * 生成 pending 计划的 preview 形状、confirm 后走既有服务、版本过期 STALE、删除边界。
 */

let h: AiHarness

beforeEach(async () => {
  h = await createAiHarness()
})

afterEach(() => {
  h.cleanup()
})

function count(table: string): number {
  return (h.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c
}

function captureError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

describe('item.rename（重命名任务）', () => {
  it('生成 pending 计划（before/after + expectedVersion），confirm 后只改标题、正文与状态不变', async () => {
    const task = h.items.createTask({ title: '旧标题', bodyMd: '正文不动' })
    h.pushReply('', [{ name: 'item.rename', arguments: { itemId: task.id, title: '新标题' } }])

    const sent = await h.service.send({ text: '把任务改名为新标题' })
    expect(sent.plan?.steps[0].tool).toBe('item.rename')
    const preview = sent.plan!.steps[0].preview as {
      expectedVersion: number
      before: { title: string }
      after: { title: string }
    }
    expect(preview.expectedVersion).toBe(task.version)
    expect(preview.before.title).toBe('旧标题')
    expect(preview.after.title).toBe('新标题')
    expect((h.db.prepare('SELECT title FROM item WHERE id = ?').get(task.id) as { title: string }).title).toBe('旧标题')

    h.service.confirm({ planId: sent.plan!.id })
    const row = h.db.prepare('SELECT title, body_md, status, version FROM item WHERE id = ?').get(task.id) as {
      title: string
      body_md: string
      status: string
      version: number
    }
    expect(row.title).toBe('新标题')
    expect(row.body_md).toBe('正文不动')
    expect(row.status).toBe('pending')
    expect(row.version).toBe(task.version + 1)
  })

  it('预览后任务被改名 → STALE_VERSION，不覆盖手动改的标题', async () => {
    const task = h.items.createTask({ title: '旧标题' })
    h.pushReply('', [{ name: 'item.rename', arguments: { itemId: task.id, title: 'AI 标题' } }])
    const sent = await h.service.send({ text: '改名' })
    h.items.updateContent({ itemId: task.id, title: '手动标题', bodyMd: '', expectedVersion: task.version })

    expect(captureError(() => h.service.confirm({ planId: sent.plan!.id })).code).toBe('STALE_VERSION')
    expect((h.db.prepare('SELECT title FROM item WHERE id = ?').get(task.id) as { title: string }).title).toBe('手动标题')
  })

  it('普通便签不能重命名（INVALID_INPUT）', async () => {
    const note = h.items.createPlainNote({ bodyMd: '一段正文' })
    h.pushReply('', [{ name: 'item.rename', arguments: { itemId: note.id, title: '新标题' } }])
    await expect(h.service.send({ text: '给便签改名' })).rejects.toMatchObject({
      appError: { message: expect.stringContaining('只能重命名任务') },
    })
  })
})

describe('item.delete（删除任务/便签）', () => {
  it('未归档任务：预览含所在卡片日期；confirm 后连同白板卡片与投入记录一并永久删除', async () => {
    const task = h.items.createTask({ title: '要删的任务' })
    h.boards.place({ day: TEST_DAY, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    h.activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 30 })
    h.pushReply('', [{ name: 'item.delete', arguments: { itemId: task.id } }])

    const sent = await h.service.send({ text: '删掉要删的任务' })
    const step = sent.plan!.steps[0]
    expect(step.tool).toBe('item.delete')
    const preview = step.preview as {
      expectedVersion: number
      before: { cardDays: string[]; title: string; archived: boolean }
      after: { deleted: boolean }
    }
    expect(preview.before.title).toBe('要删的任务')
    expect(preview.before.archived).toBe(false)
    expect(preview.before.cardDays).toEqual([TEST_DAY])
    expect(preview.expectedVersion).toBe(task.version)
    expect(preview.after.deleted).toBe(true)
    // 确认前一行不动
    expect(count('item')).toBe(1)

    h.service.confirm({ planId: sent.plan!.id })
    expect(count('item')).toBe(0)
    expect(count('board_card')).toBe(0)
    expect(count('work_log')).toBe(0)
  })

  it('已归档任务：直接永久删除', async () => {
    const task = h.items.createTask({ title: '已完成任务' })
    h.activity.transition({ itemId: task.id, target: 'done', effectiveDay: TEST_DAY, expectedVersion: task.version })
    h.pushReply('', [{ name: 'item.delete', arguments: { itemId: task.id } }])

    const sent = await h.service.send({ text: '删掉已完成任务' })
    const preview = sent.plan!.steps[0].preview as { before: { archived: boolean } }
    expect(preview.before.archived).toBe(true)
    h.service.confirm({ planId: sent.plan!.id })

    expect(count('item')).toBe(0)
  })

  it('普通便签同样可删；确认前删除他人改过 → STALE_VERSION', async () => {
    const note = h.items.createPlainNote({ bodyMd: '要删的便签' })
    h.pushReply('', [{ name: 'item.delete', arguments: { itemId: note.id } }])
    const sent = await h.service.send({ text: '删掉这张便签' })
    h.items.updateContent({ itemId: note.id, title: '', bodyMd: '改过了', expectedVersion: note.version })

    expect(captureError(() => h.service.confirm({ planId: sent.plan!.id })).code).toBe('STALE_VERSION')
    expect(count('item')).toBe(1)
  })
})
