import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  BlockOverlapDto,
  SaveBlockInput,
  SaveBlockResult,
  PlanBlockDto,
} from '../../shared/api'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import { findItemById } from '../db/repositories/itemRepository'
import {
  deletePlanBlock,
  findPlanBlockById,
  insertPlanBlock,
  listOverlappingBlocks,
  listOverlappingEvents,
  updatePlanBlock,
} from '../db/repositories/planBlockRepository'
import { isValidLocalDateTime } from './localDateTime'

/**
 * 弹性时间块（阶段 3 波 2）。
 *
 * 规则（契约 + 任务书）：
 * - 只有 `task` / `child` / `repeat` 可排期；`plain` / `book` → INVALID_INPUT；
 * - `endLocal > startLocal`（本地 `YYYY-MM-DDTHH:mm`，允许跨午夜）；
 * - 带 `id` 时报块必须存在且 `expectedVersion` 匹配（不符 → STALE_VERSION + 最新块）；
 * - **冲突不阻止保存**：保存后在 `overlaps` 上报与固定日程（`kind='event'`，不含全天日程）
 *   及**其它弹性块**（`kind='block'`，含同一任务的其它段）的重叠；
 * - 重叠 = 实际时间交集**正长度**：`endLocal == 对方 startLocal` 的端点相接不算；
 * - **块只改计划时间**（R04）：本服务从不写 `item`，任务的 title/status/archived/version 不变。
 *
 * `overlaps` 排序：`overlapStartLocal`, `kind`, `id` 升序。
 */

/** 可排期的事项类型（plain/book 不占时间轴，不能变成弹性块）。 */
const SCHEDULABLE_KINDS: ReadonlySet<string> = new Set(['task', 'child', 'repeat'])

function normalizeLocalTime(raw: unknown, label: string): string {
  if (!isValidLocalDateTime(raw)) {
    throwAppError(
      'INVALID_INPUT',
      `${label}必须是合法的本地时间（YYYY-MM-DDTHH:mm，不含秒与时区）`,
      false,
    )
  }
  return raw
}

function normalizeInterval(startRaw: unknown, endRaw: unknown): {
  readonly startLocal: string
  readonly endLocal: string
} {
  const startLocal = normalizeLocalTime(startRaw, '开始时间')
  const endLocal = normalizeLocalTime(endRaw, '结束时间')
  if (endLocal <= startLocal) {
    throwAppError('INVALID_INPUT', '结束时间必须晚于开始时间', false)
  }
  return { startLocal, endLocal }
}

function requireBlock(db: SqliteDatabase, blockId: string): PlanBlockDto {
  const block = findPlanBlockById(db, blockId)
  if (block === null) {
    throwAppError('INVALID_INPUT', '要操作的时间块不存在，可能已被删除，请刷新后重试', false)
  }
  return block
}

function requireExpectedVersion(value: number | undefined): number {
  if (value === undefined || !Number.isInteger(value) || value < 1) {
    throwAppError('INVALID_INPUT', '修改时间块必须提供预期版本', false)
  }
  return value
}

/** 区间交集（半开）；只有在 `leftStart < leftEnd` 时才是正长度重叠。 */
function intersect(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
): { readonly overlapStartLocal: string; readonly overlapEndLocal: string } | null {
  const overlapStartLocal = startA > startB ? startA : startB
  const overlapEndLocal = endA < endB ? endA : endB
  if (overlapStartLocal >= overlapEndLocal) return null
  return { overlapStartLocal, overlapEndLocal }
}

function compareOverlaps(left: BlockOverlapDto, right: BlockOverlapDto): number {
  if (left.overlapStartLocal !== right.overlapStartLocal) {
    return left.overlapStartLocal < right.overlapStartLocal ? -1 : 1
  }
  if (left.kind !== right.kind) {
    return left.kind < right.kind ? -1 : 1
  }
  if (left.id === right.id) return 0
  return left.id < right.id ? -1 : 1
}

/**
 * 计算某块与固定日程/其它块的重叠（与块同事务执行，读到的是刚写入的最新状态）。
 * 全天日程不参与（`all_day = 0` 过滤在仓储层）；端点相接天然被正长度判断排除。
 */
function computeOverlaps(db: SqliteDatabase, block: PlanBlockDto): BlockOverlapDto[] {
  const overlaps: BlockOverlapDto[] = []

  for (const event of listOverlappingEvents(db, block.startLocal, block.endLocal)) {
    const overlap = intersect(
      block.startLocal,
      block.endLocal,
      event.startLocal,
      event.endLocal,
    )
    if (overlap === null) continue
    overlaps.push({
      kind: 'event',
      id: event.id,
      title: event.title,
      itemId: null,
      startLocal: event.startLocal,
      endLocal: event.endLocal,
      overlapStartLocal: overlap.overlapStartLocal,
      overlapEndLocal: overlap.overlapEndLocal,
    })
  }

  for (const other of listOverlappingBlocks(
    db,
    block.startLocal,
    block.endLocal,
    block.id,
  )) {
    const overlap = intersect(
      block.startLocal,
      block.endLocal,
      other.startLocal,
      other.endLocal,
    )
    if (overlap === null) continue
    overlaps.push({
      kind: 'block',
      id: other.id,
      title: other.title,
      itemId: other.itemId,
      startLocal: other.startLocal,
      endLocal: other.endLocal,
      overlapStartLocal: overlap.overlapStartLocal,
      overlapEndLocal: overlap.overlapEndLocal,
    })
  }

  return overlaps.sort(compareOverlaps)
}

/** 弹性块服务对外接口（IPC handler 消费）。 */
export interface SchedulingService {
  save(input: SaveBlockInput): SaveBlockResult
  delete(input: { id: string; expectedVersion: number }): void
}

export interface SchedulingServiceDeps {
  readonly db: SqliteDatabase
}

export function createSchedulingService({ db }: SchedulingServiceDeps): SchedulingService {
  return {
    save(input) {
      const { startLocal, endLocal } = normalizeInterval(input.startLocal, input.endLocal)

      return withImmediateTransaction(db, () => {
        const item = findItemById(db, input.itemId)
        if (item === null) {
          throwAppError('INVALID_INPUT', '要排期的事项不存在，可能已被删除，请刷新后重试', false)
        }
        if (!SCHEDULABLE_KINDS.has(item.kind)) {
          throwAppError(
            'INVALID_INPUT',
            '只有任务、子任务和重复任务可以排期；便签与便签本不占时间轴',
            false,
          )
        }

        let block: PlanBlockDto
        if (input.id === undefined) {
          block = insertPlanBlock(db, {
            id: randomUUID(),
            itemId: item.id,
            startLocal,
            endLocal,
            version: 1,
          })
        } else {
          const expectedVersion = requireExpectedVersion(input.expectedVersion)
          const existing = requireBlock(db, input.id)
          if (existing.version !== expectedVersion) {
            throwAppError('STALE_VERSION', '时间块已被其他操作修改，请刷新后重试', false, existing)
          }
          const updatedRows = updatePlanBlock(db, {
            id: existing.id,
            startLocal,
            endLocal,
            expectedVersion: existing.version,
          })
          if (updatedRows === 0) {
            const latest = findPlanBlockById(db, existing.id)
            throwAppError(
              'STALE_VERSION',
              '时间块已被其他操作修改，请刷新后重试',
              false,
              latest ?? undefined,
            )
          }
          const updated = findPlanBlockById(db, existing.id)
          if (updated === null) {
            throw new Error('更新时间块后未能读回，数据库状态异常')
          }
          block = updated
        }

        // 冲突只上报、不阻止保存；同一事务内基于最新数据计算。
        return { block, overlaps: computeOverlaps(db, block) }
      })
    },

    delete(input) {
      withImmediateTransaction(db, () => {
        const expectedVersion = requireExpectedVersion(input.expectedVersion)
        const existing = requireBlock(db, input.id)
        if (existing.version !== expectedVersion) {
          throwAppError('STALE_VERSION', '时间块已被其他操作修改，请刷新后重试', false, existing)
        }
        const deletedRows = deletePlanBlock(db, existing.id, existing.version)
        if (deletedRows === 0) {
          const latest = findPlanBlockById(db, existing.id)
          throwAppError(
            'STALE_VERSION',
            '时间块已被其他操作修改，请刷新后重试',
            false,
            latest ?? undefined,
          )
        }
      })
    },
  }
}
