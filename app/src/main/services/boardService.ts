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
  deleteCardByDayAndDoc,
  deleteCardByDayAndItem,
  ensureBoardRow,
  findCardByDayAndDoc,
  findCardByDayAndItem,
  findCardById,
  insertCard,
  listCards,
  nextZOrder,
  updateCardPosition,
  updateCardSize,
} from '../db/repositories/boardRepository'
import { listChangesForItems } from '../db/repositories/changeRepository'
import { loadAppSettings } from '../db/repositories/settingsRepository'
import { deleteZonesForDay, findPresetById, insertZone } from '../db/repositories/zoneRepository'
import { findDocumentById } from '../db/repositories/documentRepository'
import { findItemById, listItemsOnBoard, listParentTitlesForBoardDay, nextTrayOrder, updateTrayOrder } from '../db/repositories/itemRepository'
import { listRepeatSeriesForBoardDay } from '../db/repositories/seriesRepository'
import type { Clock } from './clock'
import { clampCardRect } from './cardGeometry'
import { MIN_CARD_H, MIN_CARD_W } from './cardGeometry'
import { materializeRepeatTasksForDay } from './seriesMaterializer'
import { settleOverdueBoards } from './settleService'
import { foldStatusesOnDay, groupChangesByItem } from './statusFold'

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

/** 相对坐标保留 6 位小数（与 cardGeometry.clampCardRect 同精度，避免浮点尾巴）。 */
function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

/**
 * 首次建板时的默认预设初始化（调用方已在 board.get 事务内、并确认 board 行是本次插入的）。
 * 复制预设分区为当日 zone 行（新 id、zOrder=index）；不触碰便签/卡片/其它日期。
 */
function applyDefaultPresetOnFirstBuild(db: SqliteDatabase, day: Day): void {
  const { defaultPresetId } = loadAppSettings(db)
  if (defaultPresetId === null) return
  const preset = findPresetById(db, defaultPresetId)
  // FK 保证默认预设存在；防御性处理已被外部改动的情况。
  if (preset === null) return
  deleteZonesForDay(db, day)
  preset.zones.forEach((zone, index) => {
    insertZone(db, { id: randomUUID(), day, ...zone, zOrder: index })
  })
}

/** 白板服务对外接口。 */
export interface BoardService {
  /** 读某日白板：首访幂等建 board 行；卡片按 z_order,id 稳定排序。 */
  get(day: Day): BoardSnapshotDto
  /** 放置：同日同事项重复摆放命中原卡（不新增行），否则夹紧坐标后新增。 */
  place(input: PlaceCardInput): BoardCardDto
  /** 移动：只改位置（尺寸沿用原卡），版本过期返回 STALE_VERSION。 */
  move(input: MoveCardInput): BoardCardDto
  /**
   * 改尺寸：只改 `w/h` 并 `version+1`（`x/y`、目标、zOrder 不动）；
   * `w/h` 超界夹紧到板内（保证 `x+w<=1`、`y+h<=1`），版本不符 → STALE_VERSION。
   */
  resize(input: { cardId: string; w: number; h: number; expectedVersion: number }): BoardCardDto
  /** 收纳：删除该日摆放，事项保留并排回便签框末；无摆放时幂等成功。 */
  remove(input: RemoveCardInput): void
  /** 放文档卡：未归档文档只能放 homeDay 那天；已归档可跨日；同日同文档幂等。 */
  placeDocument(input: PlaceDocumentInput): BoardCardDto
  /** 移除某日的文档卡：只删卡，不动文档与版本历史；无卡时幂等成功（R26）。 */
  removeDocument(input: RemoveDocumentInput): void
}

export interface BoardServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

/** 放文档卡入参（契约里的 `board.placeDocument` 内联类型在此命名）。 */
export interface PlaceDocumentInput {
  readonly day: Day
  readonly docId: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** 移除文档卡入参（契约里的 `board.removeDocument` 内联类型在此命名）。 */
export interface RemoveDocumentInput {
  readonly day: Day
  readonly docId: string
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
        const boardInserted = ensureBoardRow(db, day, clock.now().toISOString())
        if (boardInserted) {
          // 边界 ④：默认预设**只决定尚未建立的白板初始化**。
          // 仅当本次 get 首次插入 board 行时复制；已有板（含用户手改过的分区）一律不重应用。
          applyDefaultPresetOnFirstBuild(db, day)
        }
        // 重复任务物化：与「首访建板」同一事务；幂等（已生成/被跳过的不再生成）。
        materializeRepeatTasksForDay(db, day, clock.now().toISOString())
        // 一次查出卡片与卡片对应事项；items 与 cards 同序，只含当日已上板事项。
        const cards = listCards(db, day)
        const items = listItemsOnBoard(db, day)
        // 按日生效状态：唯一实现见 services/statusFold.ts（批量版，无 N+1）。
        // 规则：effective_day <= day 的最后一条 (effective_day, seq)；若事件全部晚于该日，
        // 回退最早一条事件的 from_state（不把“现在已完成”倒推给历史板）；无事件用当前 status。
        const changesByItemId = groupChangesByItem(
          listChangesForItems(
            db,
            items.map((item) => item.id),
          ),
        )
        const statusByItemId = foldStatusesOnDay(
          day,
          items.map((item) => ({ itemId: item.id, currentStatus: item.status })),
          changesByItemId,
        )
        // parentTitle：仅 child 有值，取所属便签本标题（批量一次查询，无 N+1）。
        const parentTitleByChildId = new Map(
          listParentTitlesForBoardDay(db, day).map((row) => [row.itemId, row.title]),
        )
        // repeatLabel：仅 repeat 有值，规则标签唯一来源是 shared/repeat.ts 的纯函数
        // （批量一次查询 series，与本日卡片数无关，无 N+1）。
        const seriesByItemId = listRepeatSeriesForBoardDay(db, day)
        const totals = db.prepare(`SELECT item_id, COALESCE(SUM(minutes), 0) actualMin, COUNT(*) workLogCount,
          COALESCE(SUM(CASE WHEN work_day = ? THEN minutes END), 0) dayMin
          FROM work_log WHERE item_id IN (SELECT item_id FROM board_card WHERE board_day = ?)
          GROUP BY item_id`).all(day, day) as { item_id: string; actualMin: number; workLogCount: number; dayMin: number }[]
        const summaries = new Map(totals.map(({ item_id, ...rest }) => [item_id, rest]))
        const itemsWithDayStatus: BoardItemDto[] = items.map((item) => {
          const parentTitle =
            item.kind === 'child' ? (parentTitleByChildId.get(item.id) ?? null) : null
          const repeatSeries = seriesByItemId.get(item.id)
          const status = statusByItemId.get(item.id)
          if (status === undefined) {
            throw new Error('按日状态折叠缺少事项，数据库状态异常')
          }
          return {
            ...item,
            workSummary: summaries.get(item.id),
            statusOnDay: status.statusOnDay,
            statusChangeDay: status.statusChangeDay,
            parentTitle,
            ...(repeatSeries ? { repeatSeries } : {}),
            repeatLabel: repeatSeries?.ruleLabel ?? null,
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
          docId: null,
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

    resize(input) {
      return withImmediateTransaction(db, () => {
        if (
          !Number.isFinite(input.w) ||
          !Number.isFinite(input.h) ||
          input.w <= 0 ||
          input.h <= 0
        ) {
          throwAppError('INVALID_INPUT', '卡片宽高必须是大于 0 的数字', false)
        }
        const current = findCardById(db, input.cardId)
        if (current === null) {
          throwAppError('INVALID_INPUT', '要调整的卡片不存在，可能已被移除，请刷新白板后重试', false)
        }
        if (current.version !== input.expectedVersion) {
          throwAppError('STALE_VERSION', '卡片已被其他操作修改，请刷新白板后重试', false, current)
        }

        // 只改尺寸：先按「剩余板面」夹紧（x+w<=1、y+h<=1），x/y 原样保留。
        const maxW = Math.max(MIN_CARD_W, 1 - current.x)
        const maxH = Math.max(MIN_CARD_H, 1 - current.y)
        const w = round6(Math.min(Math.max(input.w, MIN_CARD_W), maxW))
        const h = round6(Math.min(Math.max(input.h, MIN_CARD_H), maxH))

        const changes = updateCardSize(db, {
          cardId: current.id,
          w,
          h,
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
          throw new Error('调整卡片尺寸后未能读回，数据库状态异常')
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

    placeDocument(input) {
      return withImmediateTransaction(db, () => {
        const doc = findDocumentById(db, input.docId)
        if (doc === null) {
          throwAppError('INVALID_INPUT', '要放置的文档不存在，可能已被删除，请刷新后重试')
        }
        // R26：未归档文档只能放在创建它的那块白板（homeDay）；归档后才允许跨日引用。
        if (!doc.archived && input.day !== doc.homeDay) {
          throwAppError(
            'INVALID_INPUT',
            '未归档文档只能放在它所属白板的那天；请先归档再加入其它日期',
          )
        }

        // 同日同文档去重：重复摆放直接返回原卡，不新增行、不改坐标。
        const existing = findCardByDayAndDoc(db, input.day, input.docId)
        if (existing !== null) return existing

        ensureBoardRow(db, input.day, clock.now().toISOString())
        const rect = clampCardRect({ x: input.x, y: input.y, w: input.w, h: input.h })
        return insertCard(db, {
          id: randomUUID(),
          day: input.day,
          itemId: null,
          docId: input.docId,
          x: rect.x,
          y: rect.y,
          w: rect.w,
          h: rect.h,
          zOrder: nextZOrder(db, input.day),
        })
      })
    },

    removeDocument(input) {
      withImmediateTransaction(db, () => {
        // 只移除该日那张文档卡；文档与版本历史不动；0 行也成功（幂等）。
        deleteCardByDayAndDoc(db, input.day, input.docId)
      })
    },
  }
}
