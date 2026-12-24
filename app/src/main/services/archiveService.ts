import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  ArchivedItemsDto,
  DeleteInput,
  ItemDto,
  RestoreInput,
  RestoreResult,
  TaskChangeDto,
} from '../../shared/api'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import { deleteChangesForItem, insertTaskChange, nextChangeSeq } from '../db/repositories/changeRepository'
import { deleteCardsByItemId } from '../db/repositories/boardRepository'
import {
  deleteItemRow,
  findItemById,
  listArchivedBooks,
  listArchivedItems,
  listChildItems,
  listTrayItems,
  updateItemState,
} from '../db/repositories/itemRepository'
import { deletePlanBlocksForItem } from '../db/repositories/planBlockRepository'
import { deleteWorkLogsForItem } from '../db/repositories/workLogRepository'
import { summarizeBookRows } from './bookService'
import type { Clock } from './clock'

/**
 * 归档域服务（阶段 2 波 9）：
 * - `listArchived`：归档读模型（items = archived task/plain，books = archived 本）；
 * - `restore`：取消归档；已完成/已取消的事项同时回 `pending` 并写一条
 *   `task_change`（effectiveDay=今天、reason='从归档恢复'、reversesId=null）；
 *   投入与历史记录全部保留。
 * - `delete`：永久级联删除（不可撤销、无回收站）：task_change → work_log →
 *   board_card（所有日期）→ item；`book` 先对每个子任务做同样级联再删本行。
 *
 * 默认只允许归档事项。显式传入 trayDay 时仅可删除当天框内的独立便签或任务，
 * 与 `expectedVersion` 不符的 STALE_VERSION 明确区分。
 */

/** 恢复状态回退时写入的变更原因（契约固定文案）。 */
export const RESTORE_REASON = '从归档恢复'

export interface ArchiveService {
  listArchived(): ArchivedItemsDto
  restore(input: RestoreInput): RestoreResult
  delete(input: DeleteInput): void
}

export interface ArchiveServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

function requireArchivedItem(db: SqliteDatabase, itemId: string): ItemDto {
  const item = findItemById(db, itemId)
  if (item === null) {
    throwAppError('INVALID_INPUT', '要操作的事项不存在，可能已被删除，请刷新后重试', false)
  }
  if (!item.archived) {
    throwAppError('INVALID_INPUT', '只有已归档的事项才能恢复或删除', false)
  }
  return item
}

function assertExpectedVersion(item: ItemDto, expectedVersion: number): void {
  if (item.version !== expectedVersion) {
    throwAppError('STALE_VERSION', '事项已被其他操作修改，请刷新后重试', false, item)
  }
}

/**
 * 级联删除单个事项的全部附属行（按外键安全顺序）：
 * 1. task_change：先解开 `reverses_id` 自引用，再删本事项的全部变更；
 * 2. work_log；
 * 3. board_card（所有日期，不只是某天）；
 * 4. plan_block（阶段 3 波 2：排期块属于该事项，不先删外键会拦住 item 删除）；
 * 5. item 行本身。
 */
function deleteItemGraph(db: SqliteDatabase, itemId: string): void {
  db.prepare('DELETE FROM event_note WHERE item_id = ?').run(itemId)
  deleteChangesForItem(db, itemId)
  deleteWorkLogsForItem(db, itemId)
  deleteCardsByItemId(db, itemId)
  deletePlanBlocksForItem(db, itemId)
  deleteItemRow(db, itemId)
}

export function createArchiveService({ db, clock }: ArchiveServiceDeps): ArchiveService {
  return {
    listArchived() {
      const items = listArchivedItems(db)
      const books = summarizeBookRows(db, listArchivedBooks(db))
      return { items, books }
    },

    restore(input) {
      return withImmediateTransaction(db, () => {
        const item = requireArchivedItem(db, input.itemId)
        assertExpectedVersion(item, input.expectedVersion)

        // 用户已确认语义：恢复 = 取消归档 + 已完成/已取消回「待处理」。
        const rollsBackStatus = item.status === 'done' || item.status === 'cancelled'
        const nextStatus = rollsBackStatus ? 'pending' : item.status

        const updatedRows = updateItemState(db, {
          itemId: item.id,
          status: nextStatus,
          archived: false,
          expectedVersion: item.version,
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

        let change: TaskChangeDto | null = null
        if (rollsBackStatus) {
          change = insertTaskChange(db, {
            id: randomUUID(),
            itemId: item.id,
            effectiveDay: clock.today(),
            recordedAt: clock.now().toISOString(),
            seq: nextChangeSeq(db),
            fromState: item.status,
            toState: 'pending',
            reason: RESTORE_REASON,
            reversesId: null,
          })
        }

        const restored = findItemById(db, item.id)
        if (restored === null) {
          throw new Error('恢复归档事项后未能读回，数据库状态异常')
        }
        return { item: restored, change }
      })
    },

    delete(input) {
      withImmediateTransaction(db, () => {
        const item = input.activeBookChildCount !== undefined
          ? findItemById(db, input.itemId)
          : input.trayDay === undefined
            ? requireArchivedItem(db, input.itemId)
            : listTrayItems(db).find(row => row.id === input.itemId)
        if (input.activeBookChildCount !== undefined && (
          input.trayDay !== undefined || !item || item.kind !== 'book' || item.archived ||
          listChildItems(db, item.id).length !== input.activeBookChildCount
        )) throwAppError('STALE_VERSION', '便签本已变化，请核对后再删除', false)
        if (!item) throwAppError('INVALID_INPUT', '该便签已不在框内，请刷新后重试', false)
        assertExpectedVersion(item, input.expectedVersion)

        // 本：先逐个级联删除子任务（子任务卡片可能分散在多个日期），再删本行。
        if (item.kind === 'book') {
          for (const child of listChildItems(db, item.id)) {
            deleteItemGraph(db, child.id)
          }
        }
        deleteItemGraph(db, item.id)
      })
    },
  }
}
