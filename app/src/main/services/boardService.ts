import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  BoardCardDto,
  BoardItemDto,
  BoardSnapshotDto,
  Day,
  MoveCardInput,
  PlaceCardInput,
  RemoveCardInput,
} from '../../shared/api'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import {
  deleteCardByDayAndItem,
  ensureBoardRow,
  findCardByDayAndItem,
  findCardById,
  insertCard,
  listCards,
  nextZOrder,
  updateCardPosition,
} from '../db/repositories/boardRepository'
import {
  listBaselineFromStateForBoardDay,
  listStatusFoldsForBoardDay,
} from '../db/repositories/changeRepository'
import { findItemById, listItemsOnBoard, listParentTitlesForBoardDay, nextTrayOrder, updateTrayOrder } from '../db/repositories/itemRepository'
import { listRepeatLabelsForBoardDay } from '../db/repositories/seriesRepository'
import type { Clock } from './clock'
import { clampCardRect } from './cardGeometry'
import { materializeRepeatTasksForDay } from './seriesMaterializer'
import { settleOverdueBoards } from './settleService'

/**
 * 白板领域服务：按日读模型（board.get）与取放/移动/收纳写命令。
 *
 * 规则来源：数据库规范「board / board_card」、系统功能设计「取放」、
 * 策划案 R02/R11/R20/R21。坐标是固定逻辑画布的相对值：
 * - x, y ∈ [0,1] 表示卡片左上角；w, h > 0 表示相对宽高；
 * - 超界值不报错，写入前夹紧（先定位、后按剩余空间收缩宽高），返回最终坐标；
 * - 同日同一事项最多一张卡（place 重复命中原卡）；
 * - move 用 `WHERE id=? AND version=?` 做乐观并发，版本过期返回 STALE_VERSION，
 *   conflict 带最新卡片；
 * - remove 只删该日摆放，事项本身与其它日期布局保留；收纳后重新排到框末。
 */

export { clampCardRect, MIN_CARD_H, MIN_CARD_W } from './cardGeometry'
export type { CardRect } from './cardGeometry'

/** 白板服务对外接口。 */
export interface BoardService {
  /** 读某日白板：首访幂等建 board 行；卡片按 z_order,id 稳定排序。 */
  get(day: Day): BoardSnapshotDto
  /** 放置：同日同事项重复摆放命中原卡（不新增行），否则夹紧坐标后新增。 */
  place(input: PlaceCardInput): BoardCardDto
  /** 移动：只改位置（尺寸沿用原卡），版本过期返回 STALE_VERSION。 */
  move(input: MoveCardInput): BoardCardDto
  /** 收纳：删除该日摆放，事项保留并排回便签框末；无摆放时幂等成功。 */
  remove(input: RemoveCardInput): void
}

export interface BoardServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createBoardService({ db, clock }: BoardServiceDeps): BoardService {
  return {
    get(day) {
      return withImmediateTransaction(db, () => {
        // 跨日整理：只有访问「今天」时触发一次（幂等：已整理板有 closed_at）。
        // 历史/未来板不触发整理，只读自己的快照。
        if (day === clock.today()) {
          settleOverdueBoards(db, clock)
        }
        ensureBoardRow(db, day, clock.now().toISOString())
        // 重复任务物化：与「首访建板」同一事务；幂等（已生成/被跳过的不再生成）。
        materializeRepeatTasksForDay(db, day, clock.now().toISOString())
        // 一次查出卡片与卡片对应事项；items 与 cards 同序，只含当日已上板事项。
        const cards = listCards(db, day)
        const items = listItemsOnBoard(db, day)
        // 按日生效状态：一次批量折叠 effective_day <= day 的 task_change（无 N+1）。
        // - 有该日及以前的变更：取 (effective_day DESC, seq DESC) 最后一条的 to_state；
        // - 变更全部晚于该日（例如任务今天才完成）：回退到最早一条事件的 from_state，
        //   不能把「现在已完成」倒推画到更早的历史板上；
        // - 从未变更：回退当前 item.status 且 statusChangeDay=null。
        const foldByItemId = new Map(
          listStatusFoldsForBoardDay(db, day).map((fold) => [fold.itemId, fold]),
        )
        const baselineByItemId = new Map(
          listBaselineFromStateForBoardDay(db, day).map((row) => [
            row.itemId,
            row.baselineState,
          ]),
        )
        // parentTitle：仅 child 有值，取所属便签本标题（批量一次查询，无 N+1）。
        const parentTitleByChildId = new Map(
          listParentTitlesForBoardDay(db, day).map((row) => [row.itemId, row.title]),
        )
        // repeatLabel：仅 repeat 有值，规则标签唯一来源是 shared/repeat.ts 的纯函数
        // （批量一次查询 series，与本日卡片数无关，无 N+1）。
        const repeatLabelByItemId = listRepeatLabelsForBoardDay(db, day)
        const itemsWithDayStatus: BoardItemDto[] = items.map((item) => {
          const parentTitle =
            item.kind === 'child' ? (parentTitleByChildId.get(item.id) ?? null) : null
          const repeatLabel =
            item.kind === 'repeat' ? (repeatLabelByItemId.get(item.id) ?? null) : null
          const fold = foldByItemId.get(item.id)
          if (fold !== undefined) {
            return {
              ...item,
              statusOnDay: fold.toState,
              statusChangeDay: fold.effectiveDay,
              parentTitle,
              repeatLabel,
            }
          }
          return {
            ...item,
            statusOnDay: baselineByItemId.get(item.id) ?? item.status,
            statusChangeDay: null,
            parentTitle,
            repeatLabel,
          }
        })
        return { day, cards, items: itemsWithDayStatus }
      })
    },

    place(input) {
      return withImmediateTransaction(db, () => {
        const item = findItemById(db, input.itemId)
        if (item === null) {
          throwAppError('INVALID_INPUT', '要放置的事项不存在，可能已被删除，请刷新便签框后重试')
        }
        if (item.kind === 'book') {
          throwAppError('INVALID_INPUT', '便签本不能整体放到白板上，只能从本中单独取出子任务')
        }

        // 同日同事项去重：重复摆放直接返回原卡，不新增行、不改坐标。
        const existing = findCardByDayAndItem(db, input.day, input.itemId)
        if (existing !== null) return existing

        ensureBoardRow(db, input.day, clock.now().toISOString())
        const rect = clampCardRect({ x: input.x, y: input.y, w: input.w, h: input.h })
        return insertCard(db, {
          id: randomUUID(),
          day: input.day,
          itemId: input.itemId,
          x: rect.x,
          y: rect.y,
          w: rect.w,
          h: rect.h,
          zOrder: nextZOrder(db, input.day),
        })
      })
    },

    move(input) {
      return withImmediateTransaction(db, () => {
        const current = findCardById(db, input.cardId)
        if (current === null) {
          throwAppError('STALE_VERSION', '要移动的卡片不存在，可能已被移除，请刷新白板后重试')
        }
        if (current.version !== input.expectedVersion) {
          throwAppError(
            'STALE_VERSION',
            '卡片已被其他操作修改，请刷新白板后重试',
            false,
            current,
          )
        }

        const rect = clampCardRect({
          x: input.x,
          y: input.y,
          w: current.w,
          h: current.h,
        })
        const changes = updateCardPosition(db, {
          cardId: input.cardId,
          x: rect.x,
          y: rect.y,
          w: rect.w,
          h: rect.h,
          expectedVersion: input.expectedVersion,
        })
        if (changes === 0) {
          const latest = findCardById(db, input.cardId)
          throwAppError(
            'STALE_VERSION',
            '卡片已被其他操作修改，请刷新白板后重试',
            false,
            latest ?? undefined,
          )
        }

        const updated = findCardById(db, input.cardId)
        if (updated === null) {
          throw new Error('移动卡片后未能读回，数据库状态异常')
        }
        return updated
      })
    },

    remove(input) {
      withImmediateTransaction(db, () => {
        const changes = deleteCardByDayAndItem(db, input.day, input.itemId)
        if (changes > 0) {
          // R20：收纳后重新排到便签框末。子任务属于本、不进框，不做框内排序。
          const item = findItemById(db, input.itemId)
          if (item !== null && item.kind !== 'child') {
            updateTrayOrder(db, input.itemId, nextTrayOrder(db))
          }
        }
      })
    },
  }
}
