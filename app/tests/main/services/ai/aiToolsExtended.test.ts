import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../../src/shared/api'
import { AppErrorException } from '../../../../src/shared/validation'
import {
  AI_TOOL_DEFINITIONS,
  QUERY_TOOL_NAMES,
  WRITE_TOOL_NAMES,
} from '../../../../src/main/services/ai/tools'
import { TEST_DAY } from '../../helpers/database'
import { createAiHarness, type AiHarness } from './testHarness'

/**
 * E 波：AI 工具面 10→15。
 * 覆盖新增 5 个写工具：生成 pending 计划的 preview 形状、confirm 成功、版本过期 STALE；
 * 以及 deleteEvent 的 linkedNoteCount 真实值、resource.delete 不在工具定义里。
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

async function planFor(
  text: string,
  call: { name: string; arguments?: Record<string, unknown> },
) {
  h.pushReply('我来准备。', [call])
  const sent = await h.service.send({ text })
  if (sent.plan === null) throw new Error('期望生成计划')
  return { planId: sent.plan.id, step: sent.plan.steps[0], sent }
}

function previewOf(step: { preview: Record<string, unknown> }): Record<string, unknown> {
  return step.preview
}

describe('工具面契约：24 个、无 resource.delete', () => {
  it('定义 24 个；查询 6、写 18；resource.delete 不是合法工具', () => {
    expect(AI_TOOL_DEFINITIONS).toHaveLength(24)
    expect(new Set(AI_TOOL_DEFINITIONS.map((tool) => tool.name)).size).toBe(24)
    expect(AI_TOOL_DEFINITIONS.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        'calendar.saveEvent',
        'calendar.deleteEvent',
        'event.createLinkedNote',
        'resource.link',
        'resource.unlink',
        'resource.search',
        'item.updateDeadline',
        'block.delete',
        'item.detail',
        'calendar.free',
        'document.save',
        'document.archive',
        'resource.addUrl',
      ]),
    )
    expect(AI_TOOL_DEFINITIONS.map((tool) => tool.name)).not.toContain('resource.delete')
    expect(QUERY_TOOL_NAMES.size).toBe(6)
    expect(WRITE_TOOL_NAMES.size).toBe(18)
    expect(WRITE_TOOL_NAMES.has('item.rename')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('item.delete')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('item.updateDeadline')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('block.delete')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('document.save')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('document.archive')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('resource.addUrl')).toBe(true)
    expect(QUERY_TOOL_NAMES.has('calendar.free')).toBe(true)
    expect(QUERY_TOOL_NAMES.has('item.detail')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('calendar.saveEvent')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('calendar.deleteEvent')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('event.createLinkedNote')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('resource.link')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('resource.unlink')).toBe(true)
    expect(WRITE_TOOL_NAMES.has('resource.delete' as never)).toBe(false)
  })
})

describe('calendar.saveEvent（新建 / 改期）', () => {
  it('新建：pending 计划 + preview expectedVersion=null；confirm 后日历真的出现该日程', async () => {
    const { planId, step } = await planFor('帮我建个日程', {
      name: 'calendar.saveEvent',
      arguments: { eventDay: TEST_DAY, title: 'AI 新建日程', allDay: true },
    })
    expect(step.state).toBe('pending')
    expect(step.tool).toBe('calendar.saveEvent')
    expect(previewOf(step)).toMatchObject({
      targetEventId: null,
      expectedVersion: null,
      before: null,
      after: {
        eventDay: TEST_DAY,
        title: 'AI 新建日程',
        allDay: true,
        startLocal: null,
        endLocal: null,
      },
    })

    const confirmed = h.service.confirm({ planId })
    expect(confirmed.state).toBe('done')
    const events = h.calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).events
    expect(events.map((event) => event.title)).toContain('AI 新建日程')
  })

  it('改期：preview 带目标当前版本；版本过期 → STALE 且业务未变', async () => {
    const event = h.calendar.saveEvent({ eventDay: TEST_DAY, title: '原日程', allDay: true })
    const { planId, step } = await planFor('改个日程名', {
      name: 'calendar.saveEvent',
      arguments: { id: event.id, eventDay: TEST_DAY, title: 'AI 改名', allDay: true },
    })
    expect(previewOf(step)).toMatchObject({
      targetEventId: event.id,
      expectedVersion: event.version,
      before: expect.objectContaining({ title: '原日程', version: event.version }),
    })

    // 预览后被手动改过一次 → 版本 +1。
    h.calendar.saveEvent({
      id: event.id,
      eventDay: TEST_DAY,
      title: '手动改名',
      allDay: true,
      expectedVersion: event.version,
    })
    const error = captureError(() => h.service.confirm({ planId }))
    expect(error.code).toBe('STALE_VERSION')
    // 业务未变：仍是手动改名，不是 AI 的「AI 改名」。
    const eventNow = h.calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).events.find((row) => row.id === event.id)
    expect(eventNow?.title).toBe('手动改名')
  })
})

describe('calendar.deleteEvent（带真实 linkedNoteCount）', () => {
  it('preview 的 linkedNoteCount 与真实联建数一致；confirm 删日程但不删便签', async () => {
    const event = h.calendar.saveEvent({ eventDay: TEST_DAY, title: '联建日程', allDay: true })
    const note = h.eventNotes.createLinkedNote({
      eventId: event.id,
      kind: 'plain',
      bodyMd: '联建正文',
    })
    expect(h.eventNotes.linkedNotes({ eventId: event.id }).notes).toHaveLength(1)

    const { planId, step } = await planFor('删掉这个日程', {
      name: 'calendar.deleteEvent',
      arguments: { id: event.id },
    })
    expect(previewOf(step)).toMatchObject({
      targetEventId: event.id,
      expectedVersion: event.version,
      linkedNoteCount: 1,
    })
    // 硬断言：与真实联建数一致（同一条读模型）。
    expect(previewOf(step).linkedNoteCount).toBe(
      h.eventNotes.linkedNotes({ eventId: event.id }).notes.length,
    )

    h.service.confirm({ planId })
    expect(h.calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).events.map((row) => row.id)).not.toContain(
      event.id,
    )
    // R23：便签本体仍在（AI 删除日程不级联删便签）。
    expect(h.items.listTray(TEST_DAY).map((item) => item.id)).toContain(note.id)
  })

  it('版本过期 → STALE 且事件仍在', async () => {
    const event = h.calendar.saveEvent({ eventDay: TEST_DAY, title: '会被改的日程', allDay: true })
    const { planId } = await planFor('删日程', {
      name: 'calendar.deleteEvent',
      arguments: { id: event.id },
    })
    h.calendar.saveEvent({
      id: event.id,
      eventDay: TEST_DAY,
      title: '手动改过',
      allDay: true,
      expectedVersion: event.version,
    })
    expect(captureError(() => h.service.confirm({ planId })).code).toBe('STALE_VERSION')
    expect(
      h.calendar.range({ startDay: TEST_DAY, endDay: TEST_DAY }).events.map((row) => row.id),
    ).toContain(event.id)
  })
})

describe('event.createLinkedNote', () => {
  it('pending 计划 expectedVersion=null；confirm 后便签收入框、不自动上板', async () => {
    const event = h.calendar.saveEvent({ eventDay: TEST_DAY, title: '联建目标', allDay: true })
    const { planId, step } = await planFor('给日程加个便签', {
      name: 'event.createLinkedNote',
      arguments: { eventId: event.id, kind: 'task', title: 'AI 联建任务' },
    })
    expect(previewOf(step)).toMatchObject({
      targetEventId: event.id,
      expectedVersion: null,
      before: null,
      after: { eventId: event.id, kind: 'task', title: 'AI 联建任务' },
    })

    h.service.confirm({ planId })
    const linked = h.eventNotes.linkedNotes({ eventId: event.id }).notes
    expect(linked).toHaveLength(1)
    expect(linked[0]).toMatchObject({ kind: 'task', title: 'AI 联建任务' })
    expect(h.items.listTray(TEST_DAY).map((item) => item.id)).toContain(linked[0].id)
    // 不自动上板。
    expect(h.boards.get(TEST_DAY).cards).toEqual([])
  })
})

describe('resource.link / resource.unlink', () => {
  it('link：preview 带事项版本；confirm 后关联真的建立；unlink 后解除且资源仍在', async () => {
    const item = h.items.createTask({ title: '要关联的任务' })
    const resource = h.resources.addUrl({ name: '关联资源', url: 'https://example.com/link' })

    const linkPlan = await planFor('把资源挂到任务上', {
      name: 'resource.link',
      arguments: { resourceId: resource.id, itemId: item.id },
    })
    expect(previewOf(linkPlan.step)).toMatchObject({
      targetItemId: item.id,
      expectedVersion: item.version,
      before: expect.objectContaining({ linked: false }),
      after: expect.objectContaining({ resourceId: resource.id, itemId: item.id, linked: true }),
    })
    h.service.confirm({ planId: linkPlan.planId })
    expect(h.resources.listForItem({ itemId: item.id }).map((row) => row.id)).toContain(resource.id)

    const unlinkPlan = await planFor('解除资源关联', {
      name: 'resource.unlink',
      arguments: { resourceId: resource.id, itemId: item.id },
    })
    expect(previewOf(unlinkPlan.step)).toMatchObject({
      targetItemId: item.id,
      after: expect.objectContaining({ linked: false }),
    })
    h.service.confirm({ planId: unlinkPlan.planId })
    expect(h.resources.listForItem({ itemId: item.id })).toEqual([])
    // 解除关联不删资源本体。
    expect(h.resources.list({}).map((row) => row.id)).toContain(resource.id)
  })

  it('link 版本过期 → STALE 且未建立关联', async () => {
    const item = h.items.createTask({ title: '会被改的任务' })
    const resource = h.resources.addUrl({ name: '过期资源', url: 'https://example.com/stale' })
    const { planId } = await planFor('关联资源', {
      name: 'resource.link',
      arguments: { resourceId: resource.id, itemId: item.id },
    })
    // 预览后事项被改过（version + 1）。
    h.items.updateDeadline({ itemId: item.id, dueDay: null, expectedVersion: item.version })
    expect(captureError(() => h.service.confirm({ planId })).code).toBe('STALE_VERSION')
    expect(h.resources.listForItem({ itemId: item.id })).toEqual([])
  })
})
