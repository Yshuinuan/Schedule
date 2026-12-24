import { createHash } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'
import { z } from 'zod'

import type {
  AiToolName,
  BoardSnapshotDto,
  CalendarRangeDto,
  Day,
  FixedEventDto,
  ItemDto,
  ResourceDto,
  SaveBlockInput,
  SaveDocumentInput,
  SaveEventInput,
} from '../../../shared/api'
import { throwAppError } from '../../../shared/validation'
import { findFixedEventById } from '../../db/repositories/eventRepository'
import { findItemById } from '../../db/repositories/itemRepository'
import { findPlanBlockById } from '../../db/repositories/planBlockRepository'
import { findResourceById } from '../../db/repositories/resourceRepository'
import { listCardDaysByItem } from '../../db/repositories/boardRepository'
import type { ArchiveService } from '../archiveService'
import type { BoardService } from '../boardService'
import { isValidDay } from '../../../shared/date'
import { normalizeEventTimes, type CalendarService } from '../calendarService'
import type { DocumentService } from '../documentService'
import type { EventNoteService } from '../eventNoteService'
import type { ItemService } from '../itemService'
import type { ResourceService } from '../resourceService'
import type { SchedulingService } from '../schedulingService'
import type { ItemActivityService } from '../transitionService'
import type { AiToolCall, AiToolDefinition, WritePreview } from './types'

/**
 * AI 工具注册（**共契约里的 17 个工具**）：
 * - 查询类（board.get / calendar.range / item.listTray / resource.search）可直接执行；
 * - 写类（item.createPlainNote / item.createTask / item.transition / item.record / item.rename /
 *   item.delete / block.save / document.create / calendar.saveEvent / calendar.deleteEvent /
 *   event.createLinkedNote / resource.link / resource.unlink）只生成 `pending` 步骤，preview 里
 *   必须带目标当前 `expectedVersion`（新建类为 null），confirm 时按该版本校验后再调用**既有业务服务**
 *   （不新写 SQL）。
 * - `calendar.deleteEvent` 的 preview 额外带真实 `linkedNoteCount`（R23 影响面），且删除不级联删便签。
 * - `item.delete`：未归档的事项先逐日 `board.remove` 移出白板（回便签框）再走 `item.delete(trayDay)`；
 *   已归档的直接永久删除；只对独立任务/普通便签开放（便签本/子任务/重复实例不支持）。
 * - **不提供 `resource.delete`**（破坏性，未进契约）。
 */

export interface AiToolContext {
  readonly today: Day
  readonly db: SqliteDatabase
  readonly services: {
    readonly items: ItemService
    readonly activity: ItemActivityService
    readonly boards: BoardService
    readonly archives: ArchiveService
    readonly calendar: CalendarService
    readonly blocks: SchedulingService
    readonly documents: DocumentService
    readonly resources: ResourceService
    readonly eventNotes: EventNoteService
  }
}

const daySchema = z.string().refine(isValidDay, '日期必须是合法的 YYYY-MM-DD')

const boardGetArgs = z.object({ day: daySchema.optional() })
const calendarRangeArgs = z.object({ startDay: daySchema.optional(), endDay: daySchema.optional() })
const listTrayArgs = z.object({ day: daySchema.optional() })
const searchArgs = z.object({
  query: z.string().min(1),
  filter: z.enum(['all', 'file', 'url', 'markdown', 'unlinked']).optional(),
})
const createPlainNoteArgs = z.object({ bodyMd: z.string().min(1) })
const createTaskArgs = z.object({
  title: z.string().min(1),
  bodyMd: z.string().optional(),
  dueDay: daySchema.nullable().optional(),
  dueTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  priority: z.number().int().min(0).max(3).optional(),
  estimateMin: z.number().int().min(0).nullable().optional(),
}).refine(input => !input.dueTime || !!input.dueDay, { message: '指定截止时刻时需要截止日期' })
const transitionArgs = z.object({
  itemId: z.string().min(1),
  target: z.enum(['done', 'cancelled', 'pending']),
  effectiveDay: daySchema.optional(),
  reason: z.string().optional(),
})
const recordArgs = z.object({
  itemId: z.string().min(1),
  workDay: daySchema.optional(),
  minutes: z.number().int().min(0).max(1440).nullable().optional(),
  activity: z.string().optional(),
  outcome: z.string().optional(),
  difficulty: z.string().optional(),
  nextStep: z.string().optional(),
})
const renameArgs = z.object({ itemId: z.string().min(1), title: z.string().trim().min(1).max(200) })
const deleteArgs = z.object({ itemId: z.string().min(1) })
const blockSaveArgs = z.object({
  id: z.string().min(1).optional(),
  itemId: z.string().min(1),
  startLocal: z.string().min(1),
  endLocal: z.string().min(1),
  expectedVersion: z.number().int().min(1).optional(),
})
const documentCreateArgs = z.object({
  homeDay: daySchema.optional(),
  title: z.string().optional(),
  bodyMd: z.string().optional(),
})
const calendarSaveEventArgs = z.object({
  id: z.string().min(1).optional(),
  eventDay: daySchema,
  title: z.string().min(1),
  description: z.string().optional(),
  allDay: z.boolean(),
  startLocal: z.string().min(1).nullable().optional(),
  endLocal: z.string().min(1).nullable().optional(),
  expectedVersion: z.number().int().min(1).optional(),
})
const calendarDeleteEventArgs = z.object({
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1).optional(),
})
const eventCreateLinkedNoteArgs = z.object({
  eventId: z.string().min(1),
  kind: z.enum(['plain', 'task']),
  title: z.string().optional(),
  bodyMd: z.string().optional(),
})
const resourceLinkArgs = z.object({
  resourceId: z.string().min(1),
  itemId: z.string().min(1),
})

export const QUERY_TOOL_NAMES: ReadonlySet<AiToolName> = new Set([
  'board.get',
  'calendar.range',
  'item.listTray',
  'resource.search',
])

export const WRITE_TOOL_NAMES: ReadonlySet<AiToolName> = new Set([
  'item.createPlainNote',
  'item.createTask',
  'item.transition',
  'item.record',
  'item.rename',
  'item.delete',
  'block.save',
  'document.create',
  'calendar.saveEvent',
  'calendar.deleteEvent',
  'event.createLinkedNote',
  'resource.link',
  'resource.unlink',
])

/** 传给模型的工具定义（JSON Schema，手写精简版；真正校验用下方 Zod）。 */
export const AI_TOOL_DEFINITIONS: readonly AiToolDefinition[] = [
  {
    name: 'board.get',
    description: '读取某日本地板（事项卡与文档卡）。day 省略=今天。',
    parameters: { type: 'object', properties: { day: { type: 'string' } } },
  },
  {
    name: 'calendar.range',
    description: '读取日历区间（含固定日程、截止、弹性块）。startDay/endDay 省略=今天。',
    parameters: {
      type: 'object',
      properties: { startDay: { type: 'string' }, endDay: { type: 'string' } },
    },
  },
  {
    name: 'item.listTray',
    description: '读取便签框（未上板事项）。day 省略=今天。',
    parameters: { type: 'object', properties: { day: { type: 'string' } } },
  },
  {
    name: 'resource.search',
    description: '检索资源库（名称 + 正文，中文可用）。',
    parameters: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string' }, filter: { type: 'string' } },
    },
  },
  {
    name: 'item.createPlainNote',
    description: '新建普通便签（需确认）。',
    parameters: { type: 'object', required: ['bodyMd'], properties: { bodyMd: { type: 'string' } } },
  },
  {
    name: 'item.createTask',
    description: '新建独立任务（需确认）。',
    parameters: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        bodyMd: { type: 'string' },
        dueDay: { type: 'string' },
        dueTime: { type: 'string', description: '截止时刻 HH:mm，必须同时提供 dueDay。未指定时刻则省略。' },
        priority: { type: 'number' },
        estimateMin: { type: 'number' },
      },
    },
  },
  {
    name: 'item.transition',
    description: '改变任务状态（done/cancelled/pending，需确认）。',
    parameters: {
      type: 'object',
      required: ['itemId', 'target'],
      properties: {
        itemId: { type: 'string' },
        target: { type: 'string' },
        effectiveDay: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'item.record',
    description: '记录一次实际投入与复盘（需确认）。',
    parameters: {
      type: 'object',
      required: ['itemId'],
      properties: {
        itemId: { type: 'string' },
        workDay: { type: 'string' },
        minutes: { type: 'number' },
        activity: { type: 'string' },
        outcome: { type: 'string' },
        difficulty: { type: 'string' },
        nextStep: { type: 'string' },
      },
    },
  },
  {
    name: 'item.rename',
    description: '重命名任务（只改标题，不改正文与状态；需确认）。',
    parameters: {
      type: 'object',
      required: ['itemId', 'title'],
      properties: { itemId: { type: 'string' }, title: { type: 'string' } },
    },
  },
  {
    name: 'item.delete',
    description: '删除独立任务或普通便签（需确认；永久删除，会同时移除它在各日期的白板卡片、时间块与投入记录；先查 board.get 或 item.listTray 拿 itemId）。',
    parameters: {
      type: 'object',
      required: ['itemId'],
      properties: { itemId: { type: 'string' } },
    },
  },
  {
    name: 'block.save',
    description: '新建/修改弹性时间块（需确认）。',
    parameters: {
      type: 'object',
      required: ['itemId', 'startLocal', 'endLocal'],
      properties: {
        itemId: { type: 'string' },
        startLocal: { type: 'string' },
        endLocal: { type: 'string' },
      },
    },
  },
  {
    name: 'document.create',
    description: '新建白板文档（需确认）。',
    parameters: {
      type: 'object',
      properties: { homeDay: { type: 'string' }, title: { type: 'string' }, bodyMd: { type: 'string' } },
    },
  },
  {
    name: 'calendar.saveEvent',
    description: '新建固定日程或修改已有日程，需用户确认。eventDay 格式 YYYY-MM-DD。定时日程必须提供 startLocal 和 endLocal，格式 YYYY-MM-DDTHH:mm。全天日程省略这两个字段。',
    parameters: {
      type: 'object',
      required: ['eventDay', 'title', 'allDay'],
      properties: {
        id: { type: 'string' },
        eventDay: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        allDay: { type: 'boolean' },
        startLocal: { type: 'string' },
        endLocal: { type: 'string' },
        expectedVersion: { type: 'number' },
      },
    },
  },
  {
    name: 'calendar.deleteEvent',
    description: '删除单个固定日程（需确认；不删除联建便签）。',
    parameters: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string' }, expectedVersion: { type: 'number' } },
    },
  },
  {
    name: 'event.createLinkedNote',
    description: '给固定日程联建便签（plain/task，需确认；收入便签框不上板）。',
    parameters: {
      type: 'object',
      required: ['eventId', 'kind'],
      properties: {
        eventId: { type: 'string' },
        kind: { type: 'string' },
        title: { type: 'string' },
        bodyMd: { type: 'string' },
      },
    },
  },
  {
    name: 'resource.link',
    description: '把资源关联到事项（需确认）。',
    parameters: {
      type: 'object',
      required: ['resourceId', 'itemId'],
      properties: { resourceId: { type: 'string' }, itemId: { type: 'string' } },
    },
  },
  {
    name: 'resource.unlink',
    description: '解除资源与事项的关联（需确认；不删除资源）。',
    parameters: {
      type: 'object',
      required: ['resourceId', 'itemId'],
      properties: { resourceId: { type: 'string' }, itemId: { type: 'string' } },
    },
  },
]

function argsSchemaOf(name: AiToolName): z.ZodTypeAny {
  switch (name) {
    case 'board.get':
      return boardGetArgs
    case 'calendar.range':
      return calendarRangeArgs
    case 'item.listTray':
      return listTrayArgs
    case 'resource.search':
      return searchArgs
    case 'item.createPlainNote':
      return createPlainNoteArgs
    case 'item.createTask':
      return createTaskArgs
    case 'item.transition':
      return transitionArgs
    case 'item.record':
      return recordArgs
    case 'item.rename':
      return renameArgs
    case 'item.delete':
      return deleteArgs
    case 'block.save':
      return blockSaveArgs
    case 'document.create':
      return documentCreateArgs
    case 'calendar.saveEvent':
      return calendarSaveEventArgs
    case 'calendar.deleteEvent':
      return calendarDeleteEventArgs
    case 'event.createLinkedNote':
      return eventCreateLinkedNoteArgs
    case 'resource.link':
    case 'resource.unlink':
      return resourceLinkArgs
    default:
      throwAppError('INVALID_INPUT', `不支持的 AI 工具：${String(name)}`, false)
  }
}

/** 把工具调用的原始参数按各工具 Zod schema 校验并归一化。 */
export function validateToolCall(call: AiToolCall): AiToolCall {
  const schema = argsSchemaOf(call.name)
  const parsed = schema.safeParse(call.arguments ?? {})
  if (!parsed.success) {
    throwAppError(
      'INVALID_INPUT',
      `工具 ${call.name} 参数不合法：${parsed.error.issues[0]?.message ?? '未知原因'}`,
      false,
    )
  }
  const args = parsed.data as Record<string, unknown>
  if (call.name === 'calendar.saveEvent') {
    const event = args as unknown as SaveEventInput
    const local = (value?: string | null) =>
      value && /^\d{2}:\d{2}$/.test(value) ? event.eventDay + 'T' + value : value
    const times = normalizeEventTimes(event.allDay, local(event.startLocal), local(event.endLocal), event.eventDay)
    return { ...call, arguments: { ...args, ...times } }
  }
  return { ...call, arguments: args }
}

/** 稳定序列化（键排序）——用于 args_json 与幂等载荷哈希，同一调用永远得到同一哈希。 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}

/** 工具调用载荷哈希（sha256(稳定 JSON)）——幂等判定用。 */
export function payloadHashOf(args: Record<string, unknown>): string {
  return createHash('sha256').update(stableStringify(args), 'utf8').digest('hex')
}

function requireItem(ctx: AiToolContext, itemId: string): ItemDto {
  const item = findItemById(ctx.db, itemId)
  if (item === null) {
    throwAppError('INVALID_INPUT', '工具涉及的事项不存在，可能已被删除，请重新生成计划', false)
  }
  return item
}

function requireEvent(ctx: AiToolContext, eventId: string): FixedEventDto {
  const event = findFixedEventById(ctx.db, eventId)
  if (event === null) {
    throwAppError('INVALID_INPUT', '工具涉及的日程不存在，可能已被删除，请重新生成计划', false)
  }
  return event
}

function requireResource(ctx: AiToolContext, resourceId: string): ResourceDto {
  const resource = findResourceById(ctx.db, resourceId)
  if (resource === null) {
    throwAppError('INVALID_INPUT', '工具涉及的资源不存在，可能已被删除，请重新生成计划', false)
  }
  return resource
}

function summarizeText(text: string): string {
  const single = text.replace(/\s+/g, ' ').trim()
  return single.length > 40 ? `${single.slice(0, 40)}…` : single
}

/** 写操作的人类可读摘要 + 预览（含目标当前 expectedVersion）。 */
export function buildWritePreview(
  name: AiToolName,
  args: Record<string, unknown>,
  ctx: AiToolContext,
): { argsPreview: string; preview: WritePreview } {
  switch (name) {
    case 'item.createPlainNote': {
      const bodyMd = String(args.bodyMd ?? '')
      return {
        argsPreview: `新建便签：${summarizeText(bodyMd)}`,
        preview: {
          tool: name,
          targetItemId: null,
          docId: null,
          blockId: null,
          targetEventId: null,
          expectedVersion: null,
          before: null,
          after: { bodyMd },
        },
      }
    }
    case 'item.createTask': {
      const title = String(args.title ?? '')
      return {
        argsPreview: `新建任务「${title}」`,
        preview: {
          tool: name,
          targetItemId: null,
          docId: null,
          blockId: null,
          targetEventId: null,
          expectedVersion: null,
          before: null,
          after: { ...args },
        },
      }
    }
    case 'item.transition': {
      const item = requireItem(ctx, String(args.itemId))
      const effectiveDay = (args.effectiveDay as Day | undefined) ?? ctx.today
      return {
        argsPreview: `把「${item.title}」标记为 ${String(args.target)}（${effectiveDay}）`,
        preview: {
          tool: name,
          targetItemId: item.id,
          docId: null,
          blockId: null,
          targetEventId: null,
          expectedVersion: item.version,
          before: { status: item.status, archived: item.archived, version: item.version },
          after: { target: args.target, effectiveDay, reason: args.reason ?? null },
        },
      }
    }
    case 'item.record': {
      const item = requireItem(ctx, String(args.itemId))
      const workDay = (args.workDay as Day | undefined) ?? ctx.today
      return {
        argsPreview: `记录「${item.title}」在 ${workDay} 的投入`,
        preview: {
          tool: name,
          targetItemId: item.id,
          docId: null,
          blockId: null,
          targetEventId: null,
          expectedVersion: item.version,
          before: { version: item.version },
          after: { ...args, workDay },
        },
      }
    }
    case 'item.rename': {
      const item = requireItem(ctx, String(args.itemId))
      if (item.kind !== 'task') {
        throwAppError('INVALID_INPUT', '只能重命名任务（普通便签、子任务与便签本暂不支持改名）', false)
      }
      if (item.archived) {
        throwAppError('INVALID_INPUT', '已归档的任务不能重命名，请先恢复', false)
      }
      const title = String(args.title)
      if (title === item.title) {
        throwAppError('INVALID_INPUT', '新标题与当前标题相同，无需修改', false)
      }
      return {
        argsPreview: `把「${item.title}」重命名为「${title}」`,
        preview: {
          tool: name,
          targetItemId: item.id,
          docId: null,
          blockId: null,
          targetEventId: null,
          expectedVersion: item.version,
          before: { title: item.title },
          after: { title },
        },
      }
    }
    case 'item.delete': {
      const item = requireItem(ctx, String(args.itemId))
      if (item.kind !== 'task' && item.kind !== 'plain') {
        throwAppError('INVALID_INPUT', '只支持删除独立任务或普通便签（子任务、便签本、重复实例不在支持范围）', false)
      }
      const cardDays = listCardDaysByItem(ctx.db, item.id)
      return {
        argsPreview: `删除${item.kind === 'task' ? '任务' : '便签'}「${item.title}」`,
        preview: {
          tool: name,
          targetItemId: item.id,
          docId: null,
          blockId: null,
          targetEventId: null,
          expectedVersion: item.version,
          before: {
            id: item.id,
            title: item.title,
            kind: item.kind,
            status: item.status,
            archived: item.archived,
            cardDays,
          },
          after: { deleted: true, id: item.id },
        },
      }
    }
    case 'block.save': {
      const item = requireItem(ctx, String(args.itemId))
      const blockId = typeof args.id === 'string' ? args.id : null
      const existingBlock = blockId === null ? null : findPlanBlockById(ctx.db, blockId)
      return {
        argsPreview: `为「${item.title}」安排 ${String(args.startLocal)}–${String(args.endLocal)}`,
        preview: {
          tool: name,
          targetItemId: item.id,
          docId: null,
          blockId,
          targetEventId: null,
          expectedVersion: existingBlock?.version ?? item.version,
          before: existingBlock === null ? null : { ...existingBlock },
          after: { ...args },
        },
      }
    }
    case 'document.create': {
      const homeDay = (args.homeDay as Day | undefined) ?? ctx.today
      return {
        argsPreview: `新建文档「${String(args.title ?? '未命名文档')}」`,
        preview: {
          tool: name,
          targetItemId: null,
          docId: null,
          blockId: null,
          targetEventId: null,
          expectedVersion: null,
          before: null,
          after: { ...args, homeDay },
        },
      }
    }
    case 'calendar.saveEvent': {
      const eventId = typeof args.id === 'string' ? args.id : null
      const existing = eventId === null ? null : requireEvent(ctx, eventId)
      const when = args.allDay
        ? String(args.eventDay) + ' 全天'
        : String(args.startLocal).replace('T', ' ') + ' 至 ' + String(args.endLocal).replace('T', ' ')
      return {
        argsPreview:
          existing === null
            ? `新建日程「${String(args.title)}」（${when}）`
            : `修改日程「${existing.title}」→「${String(args.title)}」（${when}）`,
        preview: {
          tool: name,
          targetItemId: null,
          docId: null,
          blockId: null,
          targetEventId: eventId,
          expectedVersion: existing?.version ?? null,
          before:
            existing === null
              ? null
              : {
                  id: existing.id,
                  title: existing.title,
                  eventDay: existing.eventDay,
                  allDay: existing.allDay,
                  startLocal: existing.startLocal,
                  endLocal: existing.endLocal,
                  version: existing.version,
                },
          after: {
            id: eventId,
            eventDay: args.eventDay,
            title: args.title,
            description: args.description ?? '',
            allDay: args.allDay,
            startLocal: args.startLocal ?? null,
            endLocal: args.endLocal ?? null,
          },
        },
      }
    }
    case 'calendar.deleteEvent': {
      const event = requireEvent(ctx, String(args.id))
      // R23：删除前先给出真实联建便签数（复用既有读模型 event.linkedNotes，不新写 SQL）。
      const linkedNoteCount = ctx.services.eventNotes.linkedNotes({ eventId: event.id }).notes.length
      return {
        argsPreview: `删除日程「${event.title}」（${event.eventDay}；关联便签 ${String(linkedNoteCount)} 张）`,
        preview: {
          tool: name,
          targetItemId: null,
          docId: null,
          blockId: null,
          targetEventId: event.id,
          expectedVersion: event.version,
          before: {
            id: event.id,
            title: event.title,
            eventDay: event.eventDay,
            allDay: event.allDay,
            version: event.version,
            linkedNoteCount,
          },
          after: { deleted: true, id: event.id },
          linkedNoteCount,
        },
      }
    }
    case 'event.createLinkedNote': {
      const event = requireEvent(ctx, String(args.eventId))
      return {
        argsPreview: `给日程「${event.title}」联建${String(args.kind) === 'task' ? '任务' : '便签'}`,
        preview: {
          tool: name,
          targetItemId: null,
          docId: null,
          blockId: null,
          targetEventId: event.id,
          expectedVersion: null, // 新建事项，无既有版本可锁
          before: null,
          after: { ...args },
        },
      }
    }
    case 'resource.link':
    case 'resource.unlink': {
      const resource = requireResource(ctx, String(args.resourceId))
      const item = requireItem(ctx, String(args.itemId))
      const linked = ctx.services.resources
        .listForItem({ itemId: item.id })
        .some((row) => row.id === resource.id)
      return {
        argsPreview:
          name === 'resource.link'
            ? `把资源「${resource.name}」关联到「${item.title}」`
            : `解除资源「${resource.name}」与「${item.title}」的关联`,
        preview: {
          tool: name,
          targetItemId: item.id,
          docId: null,
          blockId: null,
          targetEventId: null,
          expectedVersion: item.version,
          before: { resourceId: resource.id, itemId: item.id, linked },
          after: { resourceId: resource.id, itemId: item.id, linked: name === 'resource.link' },
        },
      }
    }
    default:
      throwAppError('INVALID_INPUT', `工具 ${name} 不是写操作`, false)
  }
}

/** 查询类工具直接执行（同步调用既有服务读模型）。 */
export function executeQueryTool(
  name: AiToolName,
  args: Record<string, unknown>,
  ctx: AiToolContext,
): unknown {
  switch (name) {
    case 'board.get':
      return ctx.services.boards.get((args.day as Day | undefined) ?? ctx.today)
    case 'calendar.range': {
      const startDay = (args.startDay as Day | undefined) ?? ctx.today
      const endDay = (args.endDay as Day | undefined) ?? startDay
      return ctx.services.calendar.range({ startDay, endDay })
    }
    case 'item.listTray':
      return ctx.services.items.listTray((args.day as Day | undefined) ?? ctx.today)
    case 'resource.search':
      return ctx.services.resources.search({
        query: String(args.query),
        filter:
          (args.filter as 'all' | 'file' | 'url' | 'markdown' | 'unlinked' | undefined) ?? 'all',
      })
    default:
      throwAppError('INVALID_INPUT', `工具 ${name} 不是查询操作`, false)
  }
}

/** 写操作执行：**只调用既有业务服务**（不新写 SQL）；版本已由 confirm 按 preview 校验。 */
export function executeWriteTool(
  name: AiToolName,
  preview: WritePreview,
  ctx: AiToolContext,
): unknown {
  switch (name) {
    case 'item.createPlainNote':
      return ctx.services.items.createPlainNote({ bodyMd: String(preview.after.bodyMd) })
    case 'item.createTask':
      return ctx.services.items.createTask({
        title: String(preview.after.title),
        bodyMd: preview.after.bodyMd as string | undefined,
        dueDay: (preview.after.dueDay as Day | null | undefined) ?? null,
        ...(preview.after.dueTime ? { dueTime: String(preview.after.dueTime) } : {}),
        priority: preview.after.priority as number | undefined,
        estimateMin: preview.after.estimateMin as number | null | undefined,
      })
    case 'item.transition':
      return ctx.services.activity.transition({
        itemId: String(preview.targetItemId),
        target: preview.after.target as 'done' | 'cancelled' | 'pending',
        effectiveDay: preview.after.effectiveDay as Day,
        expectedVersion: preview.expectedVersion as number,
        reason: (preview.after.reason as string | null | undefined) ?? undefined,
      })
    case 'item.record':
      return ctx.services.activity.record({
        itemId: String(preview.targetItemId),
        workDay: preview.after.workDay as Day,
        minutes: preview.after.minutes as number | null | undefined,
        activity: preview.after.activity as string | undefined,
        outcome: preview.after.outcome as string | undefined,
        difficulty: preview.after.difficulty as string | undefined,
        nextStep: preview.after.nextStep as string | undefined,
      })
    case 'item.rename': {
      const item = findItemById(ctx.db, String(preview.targetItemId))
      if (item === null) throwAppError('INVALID_INPUT', '要重命名的事项不存在，可能已被删除，请重新生成计划', false)
      return ctx.services.items.updateContent({
        itemId: item.id,
        title: String(preview.after.title),
        bodyMd: item.bodyMd,
        expectedVersion: preview.expectedVersion as number,
      })
    }
    case 'item.delete': {
      const itemId = String(preview.targetItemId)
      const item = findItemById(ctx.db, itemId)
      if (item === null) throwAppError('INVALID_INPUT', '要删除的事项不存在，可能已被删除，请重新生成计划', false)
      if (item.archived) {
        ctx.services.archives.delete({ itemId, expectedVersion: preview.expectedVersion as number })
        return { deleted: true, id: itemId }
      }
      // 未归档：先逐日把卡片移出白板（回便签框；不移任务版本），再从便签框永久删除。
      for (const day of listCardDaysByItem(ctx.db, itemId)) {
        ctx.services.boards.remove({ day, itemId })
      }
      const latest = findItemById(ctx.db, itemId) ?? item
      ctx.services.archives.delete({ itemId, expectedVersion: latest.version, trayDay: ctx.today })
      return { deleted: true, id: itemId }
    }
    case 'block.save': {
      const input: SaveBlockInput = {
        id: preview.blockId ?? undefined,
        itemId: String(preview.targetItemId),
        startLocal: String(preview.after.startLocal),
        endLocal: String(preview.after.endLocal),
        expectedVersion: preview.blockId === null ? undefined : (preview.expectedVersion as number),
      }
      return ctx.services.blocks.save(input)
    }
    case 'document.create': {
      const input: SaveDocumentInput = {
        homeDay: preview.after.homeDay as Day,
        title: (preview.after.title as string | undefined) ?? '',
        bodyMd: (preview.after.bodyMd as string | undefined) ?? '',
      }
      return ctx.services.documents.create(input)
    }
    case 'calendar.saveEvent': {
      const input: SaveEventInput = {
        id: preview.targetEventId ?? undefined,
        eventDay: preview.after.eventDay as Day,
        title: String(preview.after.title),
        description: (preview.after.description as string | undefined) ?? undefined,
        allDay: preview.after.allDay as boolean,
        startLocal: (preview.after.startLocal as string | null | undefined) ?? null,
        endLocal: (preview.after.endLocal as string | null | undefined) ?? null,
        expectedVersion:
          preview.targetEventId === null ? undefined : (preview.expectedVersion as number),
      }
      return ctx.services.calendar.saveEvent(input)
    }
    case 'calendar.deleteEvent':
      // R23：只删日程自身（event_note 关联行由迁移层级联清理），**不删联建便签**。
      return ctx.services.calendar.deleteEvent({
        id: String(preview.targetEventId),
        expectedVersion: preview.expectedVersion as number,
      })
    case 'event.createLinkedNote':
      return ctx.services.eventNotes.createLinkedNote({
        eventId: String(preview.targetEventId),
        kind: preview.after.kind as 'plain' | 'task',
        title: preview.after.title as string | undefined,
        bodyMd: preview.after.bodyMd as string | undefined,
      })
    case 'resource.link':
      return ctx.services.resources.link({
        resourceId: String(preview.after.resourceId),
        itemId: String(preview.after.itemId),
      })
    case 'resource.unlink':
      return ctx.services.resources.unlink({
        resourceId: String(preview.after.resourceId),
        itemId: String(preview.after.itemId),
      })
    default:
      throwAppError('INVALID_INPUT', `工具 ${name} 不是写操作`, false)
  }
}

/** 把查询结果压缩成一段人类可读回填文本（附在助手回复后）。 */
export function summarizeToolResult(name: AiToolName, result: unknown, today: Day): string {
  if (name === 'board.get') {
    const snapshot = result as BoardSnapshotDto
    const label = snapshot.day === today ? '今天' : snapshot.day + ' '
    const titles = (snapshot.items ?? []).map((item) => item.title ?? '未命名')
    return `${label}板上有 ${snapshot.cards?.length ?? 0} 张卡${titles.length > 0 ? `：${titles.join('、')}` : ''}。`
  }
  if (name === 'item.listTray') {
    const items = result as Array<{ title?: string }>
    return `便签框里有 ${items.length} 项${items.length > 0 ? `：${items.map((item) => item.title ?? '未命名').join('、')}` : ''}。`
  }
  if (name === 'calendar.range') {
    const range = result as CalendarRangeDto
    const period = range.startDay === range.endDay ? range.startDay : range.startDay + ' 至 ' + range.endDay
    const events = range.events.filter(event => !event.cancelled)
    return `${period} 有 ${events.length} 个日程、${range.deadlines.length} 个截止、${range.blocks.length} 个时间块。`
  }
  if (name === 'resource.search') {
    const hits = result as Array<{ resource?: { name?: string } }>
    return `搜索到 ${hits.length} 条资源${hits.length > 0 ? `：${hits.map((hit) => hit.resource?.name ?? '未命名').join('、')}` : ''}。`
  }
  return JSON.stringify(result)
}
