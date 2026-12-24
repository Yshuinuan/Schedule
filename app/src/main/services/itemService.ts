import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  CreatePlainNoteInput,
  CreateTaskInput,
  Day,
  ItemDto,
  UpdateContentInput,
  UpdateDeadlineInput,
} from '../../shared/api'
import { isValidDay } from '../../shared/date'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import {
  findItemById,
  insertPlainNote,
  insertTask,
  listTrayItems,
  nextTrayOrder,
  updateItemContent,
  updateItemDeadline,
} from '../db/repositories/itemRepository'
import type { Clock } from './clock'

/**
 * 事项领域服务（阶段 1：普通便签 + 独立任务的创建，以及便签框读取）。
 *
 * - 写命令在 `BEGIN IMMEDIATE` 短事务内完成，提交后才返回；
 * - snake_case ↔ camelCase 只在仓储边界映射；
 * - 今天从注入的 Clock 读取，测试可控制日界；
 * - 校验在服务层再做一次（IPC schema 先挡明显非法值）；业务错误统一用
 *   `throwAppError('INVALID_INPUT', …, false)`，由 router 包装成 `Result`。
 */

/** 正文上限（字符）：普通便签与独立任务共用；IPC schema 与业务层双重校验。 */
export const MAX_BODY_MD_LENGTH = 200_000

/** 任务标题 trim 后的长度范围。 */
export const MIN_TITLE_LENGTH = 1
export const MAX_TITLE_LENGTH = 200

/** 预计工作量（整数分钟）的合法范围；null 表示未设置（与 0 分钟可区分）。 */
export const MIN_ESTIMATE_MIN = 1
export const MAX_ESTIMATE_MIN = 10_000

/** 优先级取值（D-010）：0=未设置、1=低、2=中、3=高。 */
export const PRIORITY_VALUES = [0, 1, 2, 3] as const
export type PriorityValue = (typeof PRIORITY_VALUES)[number]

function isPriorityValue(value: number): value is PriorityValue {
  return (PRIORITY_VALUES as readonly number[]).includes(value)
}

/** createTask 校验并归一化后的值（写库前形态）。 */
export interface NormalizedTaskInput {
  readonly title: string
  readonly bodyMd: string
  readonly dueDay: Day | null
  readonly dueTime: string | null
  readonly priority: number
  readonly estimateMin: number | null
}

/**
 * 校验并归一化 `item.createTask` 入参。
 *
 * - title：trim 后 1–200 字符，存 trim 后的值；
 * - bodyMd：可选，缺省空串，上限同普通便签；
 * - dueDay：null 或合法本地日期（用 shared/date 的 isValidDay，不自己写正则）；
 * - priority：缺省 0，只收 0/1/2/3（D-010）；
 * - estimateMin：缺省 null；非空时必须是 1–10000 的整数分钟。
 */
export function normalizeCreateTaskInput(input: CreateTaskInput): NormalizedTaskInput {
  const rawTitle = typeof input.title === 'string' ? input.title : ''
  const title = rawTitle.trim()
  if (title.length < MIN_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', '任务标题不能为空', false)
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', `任务标题不能超过 ${MAX_TITLE_LENGTH} 个字符`, false)
  }

  const bodyMd = input.bodyMd ?? ''
  if (typeof bodyMd !== 'string') {
    throwAppError('INVALID_INPUT', '任务正文必须是文本', false)
  }
  if (bodyMd.length > MAX_BODY_MD_LENGTH) {
    throwAppError('INVALID_INPUT', `任务正文不能超过 ${MAX_BODY_MD_LENGTH} 个字符`, false)
  }

  const dueDay = input.dueDay ?? null
  if (dueDay !== null && !isValidDay(dueDay)) {
    throwAppError(
      'INVALID_INPUT',
      '截止日期必须是合法的本地日期（YYYY-MM-DD），例如 2026-02-28',
      false,
    )
  }

  const priority = input.priority ?? 0
  if (!Number.isInteger(priority) || !isPriorityValue(priority)) {
    throwAppError('INVALID_INPUT', '优先级只能是 0（未设置）、1（低）、2（中）、3（高）', false)
  }

  const estimateMin = input.estimateMin ?? null
  if (estimateMin !== null) {
    if (!Number.isInteger(estimateMin)) {
      throwAppError('INVALID_INPUT', '预计工作量必须是整数分钟', false)
    }
    if (estimateMin < MIN_ESTIMATE_MIN || estimateMin > MAX_ESTIMATE_MIN) {
      throwAppError(
        'INVALID_INPUT',
        `预计工作量必须在 ${MIN_ESTIMATE_MIN}–${MAX_ESTIMATE_MIN} 分钟之间`,
        false,
      )
    }
  }

  return { title, bodyMd, dueDay, dueTime: validateTime(dueDay, input.dueTime), priority, estimateMin }
}

function validateTime(day: Day | null, time?: string | null): string | null {
  if (time == null) return null
  if (!day || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throwAppError('INVALID_INPUT', '截止时刻需要日期，时间格式为 HH:mm', false)
  }
  return time
}

/** 事项服务对外接口（IPC handler 与后续 AI 工具共用）。 */
export interface ItemService {
  /** 创建普通便签：kind=plain、origin_day=今天、tray_order 排到框末、单事务提交。 */
  createPlainNote(input: CreatePlainNoteInput): ItemDto
  /**
   * 创建独立任务：kind=task、status=pending、archived=0、origin_day=今天、
   * tray_order 排到框末；可选正文/截止/优先级/预计工作量，单事务提交。
   */
  createTask(input: CreateTaskInput): ItemDto
  /** 便签框按 tray_order,id 排序。已回框的任务可同时保留历史板卡。 */
  listTray(day: Day): ItemDto[]
  /**
   * 任务端改/清期限：`dueDay=null` 清除；只写 `due_day` 并 `version+1`，
   * 不动状态/归档/卡片/弹性块/系列。非法日期 INVALID_INPUT；版本不符 STALE_VERSION。
   */
  updateDeadline(input: UpdateDeadlineInput): ItemDto
  updateContent(input: UpdateContentInput): ItemDto
}

/**
 * 在**调用方已开启的事务内**创建联建便签（不自行 BEGIN；event.createLinkedNote 用）。
 * 复用与 createPlainNote / createTask 相同的校验、insert* 与 trayOrder 逻辑，
 * 因此自然满足：kind 正确、收入便签框（tray_order 排到末位）、不自动上板。
 */
export function createLinkedItemWithinTransaction(
  db: SqliteDatabase,
  clock: Clock,
  input: { readonly kind: 'plain' | 'task'; readonly title?: string; readonly bodyMd?: string },
): ItemDto {
  const originDay = clock.today()
  const trayOrder = nextTrayOrder(db)
  const id = randomUUID()
  if (input.kind === 'plain') {
    insertPlainNote(db, { id, bodyMd: input.bodyMd ?? '', originDay, trayOrder })
  } else {
    const normalized = normalizeCreateTaskInput({ title: input.title ?? '', bodyMd: input.bodyMd })
    insertTask(db, {
      id,
      title: normalized.title,
      bodyMd: normalized.bodyMd,
      originDay,
      dueDay: normalized.dueDay,
      priority: normalized.priority,
      estimateMin: normalized.estimateMin,
      trayOrder,
    })
  }
  const created = findItemById(db, id)
  if (created === null) {
    throw new Error('创建联建便签后未能读回，数据库状态异常')
  }
  return created
}

export interface ItemServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createItemService({ db, clock }: ItemServiceDeps): ItemService {
  return {
    createPlainNote(input) {
      return withImmediateTransaction(db, () => {
        const id = randomUUID()
        insertPlainNote(db, {
          id,
          bodyMd: input.bodyMd,
          originDay: clock.today(),
          trayOrder: nextTrayOrder(db),
        })
        const created = findItemById(db, id)
        if (created === null) {
          throw new Error('创建普通便签后未能读回，数据库状态异常')
        }
        return created
      })
    },

    createTask(input) {
      // 校验在事务外完成：非法入参不开启写事务。
      const normalized = normalizeCreateTaskInput(input)
      return withImmediateTransaction(db, () => {
        const id = randomUUID()
        insertTask(db, {
          id,
          title: normalized.title,
          bodyMd: normalized.bodyMd,
          originDay: clock.today(),
          dueDay: normalized.dueDay,
          dueTime: normalized.dueTime,
          priority: normalized.priority,
          estimateMin: normalized.estimateMin,
          trayOrder: nextTrayOrder(db),
        })
        const created = findItemById(db, id)
        if (created === null) {
          throw new Error('创建独立任务后未能读回，数据库状态异常')
        }
        return created
      })
    },

    listTray() {
      return listTrayItems(db)
    },

    updateContent(input) {
      return withImmediateTransaction(db, () => {
        const item = findItemById(db, input.itemId)
        if (!item || item.archived || (item.parentId && findItemById(db, item.parentId)?.archived)) {
          throwAppError('INVALID_INPUT', '不能修改已删除或归档的便签', false)
        }
        const title = item.kind === 'plain' ? item.title : input.title.trim()
        if (item.kind === 'plain' ? !input.bodyMd.trim() : !title) {
          throwAppError('INVALID_INPUT', item.kind === 'plain' ? '便签内容不能为空' : '名称不能为空', false)
        }
        if (title.length > MAX_TITLE_LENGTH || input.bodyMd.length > MAX_BODY_MD_LENGTH) {
          throwAppError('INVALID_INPUT', '名称或正文过长', false)
        }
        if (!updateItemContent(db, { ...input, title })) {
          throwAppError('STALE_VERSION', '内容已变化，请重新打开后修改', false, item)
        }
        const updated = findItemById(db, input.itemId)
        if (!updated) throw new Error('保存后未能读取便签')
        return updated
      })
    },

    updateDeadline(input) {
      const item = findItemById(db, input.itemId)
      if (item === null) {
        throwAppError('INVALID_INPUT', '要修改期限的事项不存在，可能已被删除，请刷新后重试', false)
      }
      // null = 清除期限；非 null 必须是合法本地日期（允许补记过去日期）。
      if (input.dueDay !== null && !isValidDay(input.dueDay)) {
        throwAppError('INVALID_INPUT', '截止日期不合法（需为本地 YYYY-MM-DD）', false)
      }
      if (item.version !== input.expectedVersion) {
        throwAppError('STALE_VERSION', '事项已被其他操作修改，请刷新后重试', false, item)
      }
      return withImmediateTransaction(db, () => {
        const changes = updateItemDeadline(db, {
          priority: input.priority,
          itemId: input.itemId,
          dueDay: input.dueDay,
          dueTime: validateTime(input.dueDay, input.dueTime === undefined && input.dueDay ? item.dueTime : input.dueTime),
          expectedVersion: input.expectedVersion,
        })
        if (changes === 0) {
          // 读与写之间被并发修改：兜底返回最新事项供刷新。
          const latest = findItemById(db, input.itemId)
          throwAppError('STALE_VERSION', '事项已被其他操作修改，请刷新后重试', false, latest ?? undefined)
        }
        const updated = findItemById(db, input.itemId)
        if (updated === null) {
          throw new Error('修改期限后未能读回，数据库状态异常')
        }
        return updated
      })
    },
  }
}
