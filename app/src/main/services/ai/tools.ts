import { createHash } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'
import { z } from 'zod'

import type {
  AiToolName,
  Day,
  ItemDto,
  SaveBlockInput,
  SaveDocumentInput,
} from '../../../shared/api'
import { throwAppError } from '../../../shared/validation'
import { findItemById } from '../../db/repositories/itemRepository'
import { findPlanBlockById } from '../../db/repositories/planBlockRepository'
import type { BoardService } from '../boardService'
import type { CalendarService } from '../calendarService'
import type { DocumentService } from '../documentService'
import type { ItemService } from '../itemService'
import type { ResourceService } from '../resourceService'
import type { SchedulingService } from '../schedulingService'
import type { ItemActivityService } from '../transitionService'
import type { AiToolCall, AiToolDefinition, WritePreview } from './types'

/**
 * AI 工具注册（**只注册契约里的 10 个工具**）：
 * - 查询类（board.get / calendar.range / item.listTray / resource.search）可直接执行；
 * - 写类（item.createPlainNote / item.createTask / item.transition / item.record / block.save /
 *   document.create）只生成 `pending` 步骤，preview 里必须带目标当前 `expectedVersion`，
 *   confirm 时按该版本校验后再调用**既有业务服务**（不新写 SQL）。
 */

export interface AiToolContext {
  readonly today: Day
  readonly db: SqliteDatabase
  readonly services: {
    readonly items: ItemService
    readonly activity: ItemActivityService
    readonly boards: BoardService
    readonly calendar: CalendarService
    readonly blocks: SchedulingService
    readonly documents: DocumentService
    readonly resources: ResourceService
  }
}

const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期必须是 YYYY-MM-DD')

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
  priority: z.number().int().min(0).max(3).optional(),
  estimateMin: z.number().int().min(0).nullable().optional(),
})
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
  'block.save',
  'document.create',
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
    case 'block.save':
      return blockSaveArgs
    case 'document.create':
      return documentCreateArgs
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
  return { callId: call.callId, name: call.name, arguments: parsed.data as Record<string, unknown> }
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
          expectedVersion: item.version,
          before: { version: item.version },
          after: { ...args, workDay },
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
          expectedVersion: null,
          before: null,
          after: { ...args, homeDay },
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
    default:
      throwAppError('INVALID_INPUT', `工具 ${name} 不是写操作`, false)
  }
}

/** 把查询结果压缩成一段人类可读回填文本（附在助手回复后）。 */
export function summarizeToolResult(name: AiToolName, result: unknown): string {
  if (name === 'board.get') {
    const snapshot = result as { items?: Array<{ title?: string }>; cards?: unknown[] }
    const titles = (snapshot.items ?? []).map((item) => item.title ?? '未命名')
    return `今天板上有 ${snapshot.cards?.length ?? 0} 张卡${titles.length > 0 ? `：${titles.join('、')}` : ''}。`
  }
  if (name === 'item.listTray') {
    const items = result as Array<{ title?: string }>
    return `便签框里有 ${items.length} 项${items.length > 0 ? `：${items.map((item) => item.title ?? '未命名').join('、')}` : ''}。`
  }
  if (name === 'calendar.range') {
    const range = result as { events?: unknown[]; deadlines?: unknown[]; blocks?: unknown[] }
    return `区间内有 ${range.events?.length ?? 0} 个日程、${range.deadlines?.length ?? 0} 个截止、${range.blocks?.length ?? 0} 个时间块。`
  }
  if (name === 'resource.search') {
    const hits = result as Array<{ resource?: { name?: string } }>
    return `搜索到 ${hits.length} 条资源${hits.length > 0 ? `：${hits.map((hit) => hit.resource?.name ?? '未命名').join('、')}` : ''}。`
  }
  return JSON.stringify(result)
}
