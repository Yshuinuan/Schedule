/**
 * 归档视图与「来源日」展示的纯函数。
 *
 * 语义约束（P0i 契约）：
 * - `returnedFromDay` 只是**来源日**（跨日整理把未完成独立任务放回框时，它原来所在的那天），
 *   不是「该做日」，也不是「今天要做」；只有 `kind==='task'` 可能有值。
 * - 归档列表只读：不提供恢复、不提供完成/记录操作（Q20）。
 */
import type { ArchivedItemsDto, Day, ItemDto } from '../../shared/api'
import { noteSummary } from './noteText'
import { statusLabel } from './taskStatus'
import { formatWorkDayLabel } from './workLog'

export const ARCHIVED_EMPTY_MESSAGE = '还没有归档的内容'
export const ARCHIVED_LOADING_MESSAGE = '正在读取归档…'
export const READONLY_BANNER = '已归档 · 只读'
/** 归档恢复/删除遇到 STALE_VERSION 的固定提示（随后重拉，不关闭面板）。 */
export const ARCHIVE_STALE_MESSAGE = '内容已变化，已刷新'
/** 删除归档项的二次确认文案（不可撤销，写清级联范围）。 */
export function formatArchiveDeleteConfirm(childCount?: number): string {
  const base = '永久删除，包含它的投入与复盘，无法恢复。确定删除吗？'
  if (childCount === undefined) return base
  return `本内的 ${childCount} 个子任务会一起删除。${base}`
}

/** 「来自 12 月 11 日」；null（未整理过/非独立任务）返回 null，不渲染。 */
export function formatReturnedFromDay(day: Day | null | undefined): string | null {
  if (day === null || day === undefined || day === '') return null
  return `来自 ${formatWorkDayLabel(day)}`
}

/** 归档条目主标题：有标题用标题，普通便签用正文摘要兜底。 */
export function archivedItemTitle(item: ItemDto): string {
  if (item.title.trim() !== '') return item.title
  const summary = noteSummary(item.bodyMd, 30)
  return summary === '' ? '（空白便签）' : summary
}

/** 归档条目的类型/状态短文案：任务显示状态，普通便签显示「便签」。 */
export function archivedItemMeta(item: ItemDto): string {
  if (item.kind === 'task') return statusLabel(item.status)
  return '便签'
}

export function isArchivedEmpty(archived: ArchivedItemsDto | null): boolean {
  if (archived === null) return true
  return archived.items.length === 0 && archived.books.length === 0
}

export function archivedTotal(archived: ArchivedItemsDto | null): number {
  if (archived === null) return 0
  return archived.items.length + archived.books.length
}
