import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../../src/shared/api'
import { AppErrorException } from '../../../../src/shared/validation'
import { TEST_DAY, TEST_DAY_NEXT } from '../../helpers/database'
import { createAiHarness, type AiHarness } from './testHarness'

/**
 * 第二批新增工具：item.updateDeadline / block.delete / document.save / document.archive /
 * resource.addUrl（写）与 item.detail / calendar.free（查询）。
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

function itemRow(itemId: string): { due_day: string | null; due_time: string | null; priority: number; version: number } {
  return h.db.prepare('SELECT due_day, due_time, priority, version FROM item WHERE id = ?').get(itemId) as {
    due_day: string | null
    due_time: string | null
    priority: number
    version: number
  }
}

describe('item.updateDeadline（改截止/优先级）', () => {
  it('生成 pending 计划并锁定版本；confirm 后截止日期、时刻与优先级一起更新', async () => {
    const task = h.items.createTask({ title: '答辩', dueDay: TEST_DAY, dueTime: '10:00', priority: 1 })
    h.pushReply('', [
      {
        name: 'item.updateDeadline',
        arguments: { itemId: task.id, dueDay: TEST_DAY_NEXT, dueTime: '18:30', priority: 3 },
      },
    ])

    const sent = await h.service.send({ text: '答辩改到明天 18:30，优先级高' })
    const step = sent.plan!.steps[0]
    expect(step.tool).toBe('item.updateDeadline')
    const preview = step.preview as {
      expectedVersion: number
      before: { dueDay: string; dueTime: string; priority: number }
      after: { dueDay: string; dueTime: string; priority: number }
    }
    expect(preview.expectedVersion).toBe(task.version)
    expect(preview.before).toMatchObject({ dueDay: TEST_DAY, dueTime: '10:00', priority: 1 })
    expect(preview.after).toMatchObject({ dueDay: TEST_DAY_NEXT, dueTime: '18:30', priority: 3 })
    expect(itemRow(task.id).due_day).toBe(TEST_DAY)

    h.service.confirm({ planId: sent.plan!.id })
    expect(itemRow(task.id)).toMatchObject({
      due_day: TEST_DAY_NEXT,
      due_time: '18:30',
      priority: 3,
      version: task.version + 1,
    })
  })

  it('只给 dueDay 时保留原截止时刻；dueDay=null 清除截止', async () => {
    const task = h.items.createTask({ title: '只改日期', dueDay: TEST_DAY, dueTime: '09:00' })
    h.pushReply('', [{ name: 'item.updateDeadline', arguments: { itemId: task.id, dueDay: TEST_DAY_NEXT } }])
    const first = await h.service.send({ text: '改到明天' })
    expect((first.plan!.steps[0].preview as { after: { dueTime: string } }).after.dueTime).toBe('09:00')
    h.service.confirm({ planId: first.plan!.id })
    expect(itemRow(task.id)).toMatchObject({ due_day: TEST_DAY_NEXT, due_time: '09:00' })

    h.pushReply('', [{ name: 'item.updateDeadline', arguments: { itemId: task.id, dueDay: null } }])
    const second = await h.service.send({ text: '去掉截止' })
    h.service.confirm({ planId: second.plan!.id })
    expect(itemRow(task.id)).toMatchObject({ due_day: null, due_time: null })
  })

  it('预览后被改过 → STALE_VERSION', async () => {
    const task = h.items.createTask({ title: '冲突任务', dueDay: TEST_DAY })
    h.pushReply('', [{ name: 'item.updateDeadline', arguments: { itemId: task.id, dueDay: TEST_DAY_NEXT } }])
    const sent = await h.service.send({ text: '改期' })
    h.items.updateDeadline({ itemId: task.id, dueDay: TEST_DAY, expectedVersion: task.version })
    expect(captureError(() => h.service.confirm({ planId: sent.plan!.id })).code).toBe('STALE_VERSION')
  })
})

describe('block.delete（删时间块）', () => {
  it('生成 pending 计划并锁定块版本；confirm 后只删块，任务与投入不动', async () => {
    const task = h.items.createTask({ title: '自习' })
    h.activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 20 })
    const saved = h.blocks.save({ itemId: task.id, startLocal: `${TEST_DAY}T09:00`, endLocal: `${TEST_DAY}T10:00` })
    h.pushReply('', [{ name: 'block.delete', arguments: { id: saved.block.id } }])

    const sent = await h.service.send({ text: '取消今天早上的自习' })
    const step = sent.plan!.steps[0]
    expect(step.tool).toBe('block.delete')
    const preview = step.preview as { expectedVersion: number; blockId: string | null; before: { title: string }; after: { deleted: boolean } }
    expect(preview.expectedVersion).toBe(saved.block.version)
    expect(preview.blockId).toBe(saved.block.id)
    expect(preview.before.title).toBe('自习')
    expect(preview.after.deleted).toBe(true)

    h.service.confirm({ planId: sent.plan!.id })
    const detail = h.activity.detail(task.id)
    expect(detail.plannedBlocks).toHaveLength(0)
    expect(detail.totals.actualMin).toBe(20)
    expect((h.db.prepare('SELECT status, version FROM item WHERE id = ?').get(task.id) as { status: string }).status).toBe('pending')
  })

  it('预览后块被删/改 → STALE_VERSION', async () => {
    const task = h.items.createTask({ title: '自习2' })
    const saved = h.blocks.save({ itemId: task.id, startLocal: `${TEST_DAY}T09:00`, endLocal: `${TEST_DAY}T10:00` })
    h.pushReply('', [{ name: 'block.delete', arguments: { id: saved.block.id } }])
    const sent = await h.service.send({ text: '删块' })
    h.blocks.delete({ id: saved.block.id, expectedVersion: saved.block.version })
    expect(captureError(() => h.service.confirm({ planId: sent.plan!.id })).code).toBe('STALE_VERSION')
  })
})

describe('document.save / document.archive（文档）', () => {
  it('只改正文时标题保持；confirm 后版本 +1、正文更新', async () => {
    const doc = h.documents.create({ homeDay: TEST_DAY, title: '提纲', bodyMd: '旧正文' })
    h.pushReply('', [{ name: 'document.save', arguments: { id: doc.id, bodyMd: '新正文' } }])

    const sent = await h.service.send({ text: '把提纲正文改成新正文' })
    const preview = sent.plan!.steps[0].preview as { expectedVersion: number; docId: string; after: { title: string } }
    expect(preview.docId).toBe(doc.id)
    expect(preview.expectedVersion).toBe(doc.version)
    expect(preview.after.title).toBe('提纲')

    h.service.confirm({ planId: sent.plan!.id })
    const detail = h.documents.detail(doc.id)
    expect(detail.doc).toMatchObject({ title: '提纲', bodyMd: '新正文', version: doc.version + 1 })
    expect(detail.revisions).toHaveLength(1)
  })

  it('预览后文档被改 → STALE_VERSION；不改写手动保存的内容', async () => {
    const doc = h.documents.create({ homeDay: TEST_DAY, title: '提纲', bodyMd: '旧正文' })
    h.pushReply('', [{ name: 'document.save', arguments: { id: doc.id, bodyMd: 'AI 正文' } }])
    const sent = await h.service.send({ text: '改正文' })
    h.documents.save({ id: doc.id, homeDay: TEST_DAY, title: '提纲', bodyMd: '手动正文', expectedVersion: doc.version })

    expect(captureError(() => h.service.confirm({ planId: sent.plan!.id })).code).toBe('STALE_VERSION')
    expect(h.documents.detail(doc.id).doc.bodyMd).toBe('手动正文')
  })

  it('document.archive 存入资源库；重复归档在预览前就被拒绝', async () => {
    const doc = h.documents.create({ homeDay: TEST_DAY, title: '共享提纲', bodyMd: '正文' })
    h.pushReply('', [{ name: 'document.archive', arguments: { id: doc.id } }])
    const sent = await h.service.send({ text: '把提纲存入资源库' })
    expect((sent.plan!.steps[0].preview as { after: { archived: boolean } }).after.archived).toBe(true)
    h.service.confirm({ planId: sent.plan!.id })
    expect(h.documents.detail(doc.id).doc.archived).toBe(true)

    h.pushReply('', [{ name: 'document.archive', arguments: { id: doc.id } }])
    await expect(h.service.send({ text: '再存一次' })).rejects.toMatchObject({
      appError: { message: expect.stringContaining('已经在资源库') },
    })
  })
})

describe('resource.addUrl（网址存资源库）', () => {
  it('生成 pending 计划；confirm 后资源库出现网址，名称缺省用网址', async () => {
    h.pushReply('', [{ name: 'resource.addUrl', arguments: { url: 'https://example.com/guide' } }])
    const sent = await h.service.send({ text: '把 https://example.com/guide 存进资源库' })
    const preview = sent.plan!.steps[0].preview as { after: { name: string; url: string } }
    expect(preview.after).toEqual({ name: 'https://example.com/guide', url: 'https://example.com/guide' })

    h.service.confirm({ planId: sent.plan!.id })
    const rows = h.resources.list({ filter: 'url' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'url', name: 'https://example.com/guide', canonicalUrl: 'https://example.com/guide' })
  })

  it('只接受 http/https', async () => {
    h.pushReply('', [{ name: 'resource.addUrl', arguments: { url: 'ftp://example.com/x' } }])
    await expect(h.service.send({ text: '存 ftp 地址' })).rejects.toMatchObject({
      appError: { message: expect.stringContaining('仅支持 http') },
    })
  })
})

describe('查询：item.detail 与 calendar.free', () => {
  it('item.detail 摘要含状态、截止、已安排与实际投入', async () => {
    const task = h.items.createTask({ title: '答辩', dueDay: TEST_DAY_NEXT })
    h.activity.record({ itemId: task.id, workDay: TEST_DAY, minutes: 30 })
    h.blocks.save({ itemId: task.id, startLocal: `${TEST_DAY}T09:00`, endLocal: `${TEST_DAY}T10:00` })
    h.pushReply('', [{ name: 'item.detail', arguments: { itemId: task.id } }])
    h.pushReply('答辩这周已投入半小时。')

    const sent = await h.service.send({ text: '我在答辩上花了多久？' })
    expect(sent.plan).toBeNull()
    const body = sent.replies[0].body
    expect(body).toContain('答辩这周已投入半小时。')
    expect(body).toContain('已安排 60 分钟')
    expect(body).toContain('实际投入 30 分钟')
    expect(body).toContain(`截止 ${TEST_DAY_NEXT}`)
  })

  it('calendar.free 列出扣除日程与时间块后的空闲时段', async () => {
    const task = h.items.createTask({ title: '自习' })
    h.calendar.saveEvent({
      eventDay: TEST_DAY,
      title: '课',
      allDay: false,
      startLocal: `${TEST_DAY}T09:00`,
      endLocal: `${TEST_DAY}T10:00`,
    })
    h.blocks.save({ itemId: task.id, startLocal: `${TEST_DAY}T12:00`, endLocal: `${TEST_DAY}T13:00` })
    h.pushReply('', [{ name: 'calendar.free', arguments: { day: TEST_DAY } }])
    h.pushReply('上午 10–12 点、下午 13 点后都空着。')

    const sent = await h.service.send({ text: '今天什么时候空着？' })
    const body = sent.replies[0].body
    expect(body).toContain('上午 10–12 点、下午 13 点后都空着。')
    expect(body).toContain('00:00–09:00')
    expect(body).toContain('10:00–12:00')
    expect(body).toContain('13:00–24:00')
    expect(body).toContain('共 3 段')
  })
})
