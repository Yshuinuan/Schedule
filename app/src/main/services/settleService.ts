import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, TaskStatus } from '../../shared/api'
import {
  deleteCardByDayAndItem,
  listCardItemEntries,
  listUnsettledBoardDays,
  markBoardClosed,
} from '../db/repositories/boardRepository'
import { listChangesForItems } from '../db/repositories/changeRepository'
import { nextTrayOrder, updateReturnedTaskInfo } from '../db/repositories/itemRepository'
import type { Clock } from './clock'
import { foldStatusesOnDay, groupChangesByItem } from './statusFold'

/**
 * 跨日整理（阶段 2 子波 8）。
 *
 * 触发：`board.get(day)` 且 `day === 今天` 时先执行一次；应用启动步骤也执行一次
 * （覆盖「整天没打开白板」）。没有显式整理通道，UI 不触发。
 *
 * 范围：`board.day < 今天 AND closed_at IS NULL` 的板，逐板处理（每板只整理一次）：
 * - `task` 且当日折叠状态**不是** done/cancelled → 删除该日卡片、写
 *   `item.returned_from_day = 该板日期`（已有更近来源日则保留较近）、`tray_order` 排到框末；
 * - `child` → 只删该日卡片（回到本内，不写 returned_from_day）；
 * - `plain` → 保留原位（R02/R03：普通便签保留当日板面）；
 * - `repeat` → 保留（R15：保留当次未完成记录，不重复回收）；
 * - 整理完成后 `board.closed_at = now`。
 *
 * 今天板、未来板不整理；历史日期首次访问不触发（只有「今天」触发）。
 * 本函数不自己开事务：`board.get` 已在外层 `BEGIN IMMEDIATE` 事务内，启动步骤
 * 调用方负责包事务。
 */

/** 整理结果（日志 / 测试断言用）。 */
export interface SettleResult {
  /** 本次被整理（标记 closed_at）的板日期，升序。 */
  readonly closedBoardDays: readonly Day[]
  /** 被放回便签框的独立任务 id。 */
  readonly returnedItemIds: readonly string[]
  /** 被移除当日卡片、回到本内的子任务 id。 */
  readonly returnedChildItemIds: readonly string[]
}

const EMPTY_RESULT: SettleResult = {
  closedBoardDays: [],
  returnedItemIds: [],
  returnedChildItemIds: [],
}

/**
 * 某日卡片的「当日折叠状态」：与 board.get 的 statusOnDay 同一份实现
 * （`services/statusFold.ts`；批量取事件一次、无 N+1）。
 */
function statusOnDayMap(db: SqliteDatabase, day: Day): Map<string, TaskStatus> {
  const entries = listCardItemEntries(db, day)
  const statuses = new Map<string, TaskStatus>()
  if (entries.length === 0) return statuses

  const changesByItemId = groupChangesByItem(
    listChangesForItems(
      db,
      entries.map((entry) => entry.itemId),
    ),
  )
  const folded = foldStatusesOnDay(
    day,
    entries.map((entry) => ({ itemId: entry.itemId, currentStatus: entry.status })),
    changesByItemId,
  )
  for (const [itemId, status] of folded) {
    statuses.set(itemId, status.statusOnDay)
  }
  return statuses
}

/**
 * 执行一次跨日整理（幂等：已 closed 的板不会再处理）。
 * 调用方负责事务边界（`board.get` 事务内或启动步骤的 `BEGIN IMMEDIATE`）。
 */
export function settleOverdueBoards(db: SqliteDatabase, clock: Clock): SettleResult {
  const today = clock.today()
  const nowIso = clock.now().toISOString()
  const days = listUnsettledBoardDays(db, today)
  if (days.length === 0) return EMPTY_RESULT

  const closedBoardDays: Day[] = []
  const returnedItemIds: string[] = []
  const returnedChildItemIds: string[] = []
  // 框末位置从当前最大值起算，逐项递增；多个旧板积压时后处理的板排更后。
  let trayCursor = nextTrayOrder(db)

  for (const day of days) {
    const entries = listCardItemEntries(db, day)
    const statuses = statusOnDayMap(db, day)

    for (const entry of entries) {
      const status = statuses.get(entry.itemId) ?? entry.status
      if (entry.kind === 'task') {
        // 完成/取消的独立任务保留原位（划线展示）；其余回框并带来源日。
        if (status !== 'done' && status !== 'cancelled') {
          deleteCardByDayAndItem(db, day, entry.itemId)
          updateReturnedTaskInfo(db, {
            itemId: entry.itemId,
            returnedFromDay: day,
            trayOrder: trayCursor,
          })
          trayCursor += 1
          returnedItemIds.push(entry.itemId)
        }
        continue
      }
      if (entry.kind === 'child') {
        // 子任务回到本内：只删当日卡片，不写 returned_from_day。
        deleteCardByDayAndItem(db, day, entry.itemId)
        returnedChildItemIds.push(entry.itemId)
      }
      // plain / repeat：保留原位。
    }

    markBoardClosed(db, day, nowIso)
    closedBoardDays.push(day)
  }

  return { closedBoardDays, returnedItemIds, returnedChildItemIds }
}
