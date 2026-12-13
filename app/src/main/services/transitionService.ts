import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  Day,
  ItemDetailDto,
  ItemDto,
  RecordResult,
  TaskStatus,
  TransitionInput,
  TransitionResult,
  WorkLogInput,
} from '../../shared/api'
import { isValidDay } from '../../shared/date'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import {
  findLastChangeByItem,
  insertTaskChange,
  listChangesByItem,
  nextChangeSeq,
} from '../db/repositories/changeRepository'
import { findItemById, updateItemState } from '../db/repositories/itemRepository'
import { listPlanBlocksByItem } from '../db/repositories/planBlockRepository'
import {
  getWorkTotals,
  insertWorkLog,
  listWorkLogsByItem,
} from '../db/repositories/workLogRepository'
import type { Clock } from './clock'

/**
 * 任务状态与执行记录服务（阶段 2 子波 5）。
 *
 * 三条命令各有单一实现：
 * - `transition`：按发生日完成 / 取消 / 撤销（可补记历史），写 task_change 并同步
 *   item.status / archived / version；
 * - `record`：记一次实际投入 + 成果·困难·下一步，返回按任务聚合的 totals；
 * - `detail`：事项详情读模型（item + changes + workLogs + totals）。
 *
 * 约定：写命令在 `BEGIN IMMEDIATE` 短事务内完成；日期使用本地 YYYY-MM-DD；
 * `effectiveDay` / `workDay` 不能晚于注入时钟的今天；业务错误统一
 * `throwAppError('INVALID_INPUT' | 'STALE_VERSION', …, false)`。
 */

/** 一次投入的分钟上限（一天）。 */
export const MAX_WORK_LOG_MINUTES = 1440

/** 执行记录里各文本字段（trim 后）的长度上限。 */
export const MAX_WORK_LOG_TEXT_LENGTH = 2000

/** 状态变更原因（trim 后）的长度上限。 */
export const MAX_CHANGE_REASON_LENGTH = 2000

const TASK_STATUSES: readonly TaskStatus[] = ['pending', 'in_progress', 'done', 'cancelled']

function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value)
}

/** 校验「发生日」：合法本地日期且不晚于今天。 */
function assertEffectiveDay(day: Day, today: Day, label: string): void {
  if (!isValidDay(day)) {
    throwAppError('INVALID_INPUT', `${label}必须是合法的本地日期（YYYY-MM-DD）`, false)
  }
  if (day > today) {
    throwAppError('INVALID_INPUT', `${label}不能晚于今天`, false)
  }
}

function normalizeText(
  value: string | undefined,
  label: string,
  maxLength: number,
): string {
  const text = (value ?? '').trim()
  if (text.length > maxLength) {
    throwAppError('INVALID_INPUT', `${label}不能超过 ${maxLength} 个字符`, false)
  }
  return text
}

/** 事项不存在时的统一语义（与 board.place 一致：INVALID_INPUT + 可展示原因）。 */
function requireItem(db: SqliteDatabase, itemId: string): ItemDto {
  const item = findItemById(db, itemId)
  if (item === null) {
    throwAppError('INVALID_INPUT', '要操作的事项不存在，可能已被删除，请刷新后重试', false)
  }
  return item
}

/** 任务状态与执行记录服务接口（IPC handler 消费）。 */
export interface ItemActivityService {
  /** 完成 / 取消 / 撤销（target='pending'），可补记历史；返回更新后事项与新事件。 */
  transition(input: TransitionInput): TransitionResult
  /** 记一次实际投入与复盘，返回记录与按任务聚合的汇总。 */
  record(input: WorkLogInput): RecordResult
  /** 事项详情读模型：状态事件、执行记录、实际投入汇总。 */
  detail(itemId: string): ItemDetailDto
}

export interface ItemActivityServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createItemActivityService({
  db,
  clock,
}: ItemActivityServiceDeps): ItemActivityService {
  return {
    transition(input) {
      return withImmediateTransaction(db, () => {
        const item = requireItem(db, input.itemId)
        const today = clock.today()
        assertEffectiveDay(input.effectiveDay, today, '发生日')

        if (!isTaskStatus(input.target)) {
          throwAppError('INVALID_INPUT', '目标状态不合法', false)
        }
        if (item.kind !== 'task' && item.kind !== 'child' && item.kind !== 'repeat') {
          throwAppError(
            'INVALID_INPUT',
            item.kind === 'plain'
              ? '普通便签没有任务状态，不能完成或取消'
              : item.kind === 'book'
                ? '便签本请用整本确认完成，不能单独切换状态'
                : '当前阶段只支持独立任务、子任务与重复实例的状态变更',
            false,
          )
        }
        if (item.version !== input.expectedVersion) {
          throwAppError('STALE_VERSION', '事项已被其他操作修改，请刷新后重试', false, item)
        }
        if (item.status === input.target) {
          throwAppError('INVALID_INPUT', '状态未变化，无需重复提交', false)
        }

        const reasonText = normalizeText(input.reason, '状态变更原因', MAX_CHANGE_REASON_LENGTH)
        const reason = reasonText.length > 0 ? reasonText : null

        // 撤销（target='pending'）指回被撤销的那条事件（最近登记的一条）。
        // 归档规则：
        // - 独立任务 task：完成后自动归档，撤销回 pending 时回活动集；
        // - 子任务 child：留在本内，不参与归档（整本归档只走 book.confirmDone）；
        // - 重复实例 repeat：R15 —— 实例留在当次板上只划线，archived 恒为 0。
        const lastChange = findLastChangeByItem(db, item.id)
        const reversesId = input.target === 'pending' ? (lastChange?.id ?? null) : null
        const archived =
          item.kind === 'task'
            ? input.target === 'done'
              ? true
              : input.target === 'pending'
                ? false
                : item.archived
            : item.kind === 'repeat'
              ? false
              : item.archived

        const updatedRows = updateItemState(db, {
          itemId: item.id,
          status: input.target,
          archived,
          expectedVersion: input.expectedVersion,
        })
        if (updatedRows === 0) {
          const latest = findItemById(db, item.id)
          throwAppError(
            'STALE_VERSION',
            '事项已被其他操作修改，请刷新后重试',
            false,
            latest ?? undefined,
          )
        }

        const change = insertTaskChange(db, {
          id: randomUUID(),
          itemId: item.id,
          effectiveDay: input.effectiveDay,
          recordedAt: clock.now().toISOString(),
          seq: nextChangeSeq(db),
          fromState: item.status,
          toState: input.target,
          reason,
          reversesId,
        })

        const updatedItem = findItemById(db, item.id)
        if (updatedItem === null) {
          throw new Error('更新任务状态后未能读回，数据库状态异常')
        }
        return { item: updatedItem, change }
      })
    },

    record(input) {
      return withImmediateTransaction(db, () => {
        const item = requireItem(db, input.itemId)
        if (item.kind === 'book') {
          throwAppError('INVALID_INPUT', '便签本不直接记投入，请记在具体子任务上', false)
        }
        const today = clock.today()
        assertEffectiveDay(input.workDay, today, '发生日')

        const minutes = input.minutes ?? null
        if (minutes !== null) {
          if (!Number.isInteger(minutes)) {
            throwAppError('INVALID_INPUT', '实际投入分钟必须是整数', false)
          }
          if (minutes < 0 || minutes > MAX_WORK_LOG_MINUTES) {
            throwAppError(
              'INVALID_INPUT',
              `实际投入分钟必须在 0–${MAX_WORK_LOG_MINUTES} 之间`,
              false,
            )
          }
        }

        const activity = normalizeText(input.activity, '实际内容', MAX_WORK_LOG_TEXT_LENGTH)
        const outcome = normalizeText(input.outcome, '成果', MAX_WORK_LOG_TEXT_LENGTH)
        const difficulty = normalizeText(input.difficulty, '困难', MAX_WORK_LOG_TEXT_LENGTH)
        const nextStep = normalizeText(input.nextStep, '下一步', MAX_WORK_LOG_TEXT_LENGTH)

        // minutes=null 表示“未填”；minutes=0 表示“明确填了零分钟”，单独也算有效内容。
        const hasContent =
          minutes !== null ||
          activity.length > 0 ||
          outcome.length > 0 ||
          difficulty.length > 0 ||
          nextStep.length > 0
        if (!hasContent) {
          throwAppError('INVALID_INPUT', '执行记录至少填写一项内容（分钟或文字）', false)
        }

        const workLog = insertWorkLog(db, {
          id: randomUUID(),
          itemId: item.id,
          workDay: input.workDay,
          minutes,
          activity,
          outcome,
          difficulty,
          nextStep,
          createdAt: clock.now().toISOString(),
        })

        return { workLog, totals: getWorkTotals(db, item.id) }
      })
    },

    detail(itemId) {
      const item = requireItem(db, itemId)
      return {
        item,
        changes: listChangesByItem(db, item.id),
        workLogs: listWorkLogsByItem(db, item.id),
        totals: getWorkTotals(db, item.id),
        // 该事项全部弹性块，按 startLocal, id 升序（与 calendar.range 的块排序口径一致）。
        plannedBlocks: listPlanBlocksByItem(db, item.id),
      }
    },
  }
}
