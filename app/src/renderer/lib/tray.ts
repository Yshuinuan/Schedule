/**
 * 便签框列表的纯函数：过滤（已在板上的不出现）与排序（trayOrder, id）。
 *
 * 数据层在 `listTray` 里已做同样过滤，这里再算一遍是渲染器的防守：
 * 让「框只显示不在板上的便签」这一条规则不依赖实现细节，也方便单测。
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

/** 排除已出现在给定卡片列表里的便签，再按 trayOrder 排序。 */
export function filterTrayItems(items: ItemDto[], cards: BoardCardDto[]): ItemDto[] {
  const placed = new Set(cards.map((card) => card.itemId))
  return sortTrayItems(items.filter((item) => !placed.has(item.id)))
}
