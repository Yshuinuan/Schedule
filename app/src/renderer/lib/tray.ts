/**
 * 便签框只排除正在使用的卡。已回框的任务可以和历史板卡同时显示。
 */
import type { BoardCardDto, ItemDto } from '../../shared/api'

function compareTrayItems(a: ItemDto, b: ItemDto): number {
  if (a.trayOrder !== b.trayOrder) return a.trayOrder - b.trayOrder
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** 按 trayOrder（同值按 id）稳定升序。 */
export function sortTrayItems(items: ItemDto[]): ItemDto[] {
  return [...items].sort(compareTrayItems)
}

/** 有任一张比退回日期更新的卡时，任务已经再次上板。 */
export function filterTrayItems(items: ItemDto[], cards: BoardCardDto[]): ItemDto[] {
  const latest = new Map<string, string>()
  for (const { itemId, boardDay } of cards) {
    if (itemId && boardDay > (latest.get(itemId) ?? '')) latest.set(itemId, boardDay)
  }
  return sortTrayItems(items.filter(item => {
    const day = latest.get(item.id)
    return !day || (item.kind === 'task' && item.returnedFromDay && day <= item.returnedFromDay &&
      item.status !== 'done' && item.status !== 'cancelled')
  }))
}
