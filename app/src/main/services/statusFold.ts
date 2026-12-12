import type { Day, TaskChangeDto, TaskStatus } from '../../shared/api'

/**
 * 按日状态折叠（唯一实现）。
 *
 * 同一份口径同时服务：`board.get` 的 `BoardItemDto.statusOnDay/statusChangeDay`、
 * `calendar.range` 的 `DeadlineDto.statusOnDay`、跨日整理（settleService）的当日报废判断。
 * 这套规则有一个反直觉的回退分支，必须只有一份实现：
 *
 * 折叠规则（给定某事项的全部状态事件与目标日 `day`）：
 * 1. 只看 `effective_day <= day` 的事件（未来/后补变更不得倒推历史板）；
 * 2. 其中按 `(effective_day, seq)` 取**最后一条**，其 `to_state` 即 `statusOnDay`，
 *    其 `effective_day` 即 `statusChangeDay`；
 * 3. 若该事项有事件、但**全部都晚于** `day`：`statusOnDay` 回退到**最早一条事件的
 *    `from_state`**（不是当前 `status`！否则「现在已完成」会污染更早的历史板），
 *    且 `statusChangeDay = null`；
 * 4. 若该事项从未有任何事件：`statusOnDay = 当前 status`、`statusChangeDay = null`。
 *
 * 批量版与单条版语义完全一致：批量版只是对每条事项调用单条版（无 N+1、无第二套规则）。
 */

/** 折叠结果。 */
export interface FoldedStatus {
  readonly statusOnDay: TaskStatus
  readonly statusChangeDay: Day | null
}

/** 批量折叠的输入项：事项 id 与它当前的 `item.status`。 */
export interface StatusFoldEntry {
  readonly itemId: string
  readonly currentStatus: TaskStatus
}

/** 按 (effective_day, seq) 比较两条状态事件。 */
function compareChanges(left: TaskChangeDto, right: TaskChangeDto): number {
  if (left.effectiveDay !== right.effectiveDay) {
    return left.effectiveDay < right.effectiveDay ? -1 : 1
  }
  return left.seq - right.seq
}

/**
 * 单条折叠：给定某事项的**全部**状态事件（顺序不限）与目标日。
 * 日历截止投影（每个截止项的目标日 = 它自己的 dueDay）用这个版本。
 */
export function foldStatusOnDay(
  currentStatus: TaskStatus,
  changes: readonly TaskChangeDto[],
  day: Day,
): FoldedStatus {
  let earliest: TaskChangeDto | null = null
  let lastAtOrBefore: TaskChangeDto | null = null

  for (const change of changes) {
    // 事件按 (effective_day, seq) 全局有序；这里不依赖入参顺序，避免调用方排序差异。
    if (earliest === null || compareChanges(change, earliest) < 0) {
      earliest = change
    }
    if (change.effectiveDay <= day) {
      if (lastAtOrBefore === null || compareChanges(change, lastAtOrBefore) > 0) {
        lastAtOrBefore = change
      }
    }
  }

  if (lastAtOrBefore !== null) {
    return { statusOnDay: lastAtOrBefore.toState, statusChangeDay: lastAtOrBefore.effectiveDay }
  }
  if (earliest !== null) {
    // 全部事件都晚于该日：回退到事件链起点的状态。
    return { statusOnDay: earliest.fromState, statusChangeDay: null }
  }
  return { statusOnDay: currentStatus, statusChangeDay: null }
}

/**
 * 批量折叠：给定目标日、事项列表与「按 itemId 分组的全部状态事件」，
 * 返回 itemId → FoldedStatus（每个 entry 都会有一条结果）。
 *
 * board.get / settleService 用这个版本；语义与 `foldStatusOnDay` 完全一致。
 */
export function foldStatusesOnDay(
  day: Day,
  entries: readonly StatusFoldEntry[],
  changesByItemId: ReadonlyMap<string, readonly TaskChangeDto[]>,
): Map<string, FoldedStatus> {
  const folded = new Map<string, FoldedStatus>()
  for (const entry of entries) {
    folded.set(
      entry.itemId,
      foldStatusOnDay(entry.currentStatus, changesByItemId.get(entry.itemId) ?? [], day),
    )
  }
  return folded
}

/**
 * 把批量查出的状态事件按 itemId 分组（保持查询返回的 (effective_day, seq) 顺序）。
 * 供调用方把 `listChangesForItems` 的结果喂给 `foldStatusesOnDay`。
 */
export function groupChangesByItem(
  changes: readonly TaskChangeDto[],
): Map<string, TaskChangeDto[]> {
  const grouped = new Map<string, TaskChangeDto[]>()
  for (const change of changes) {
    const list = grouped.get(change.itemId)
    if (list === undefined) {
      grouped.set(change.itemId, [change])
    } else {
      list.push(change)
    }
  }
  return grouped
}
