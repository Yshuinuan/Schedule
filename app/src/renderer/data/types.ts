/**
 * 渲染器本地视图模型（不进 `src/shared/`）。
 *
 * 为什么不在页面里直接用 `BoardSnapshotDto`：`board.get` 的契约快照只有坐标/层级，
 * 没有便签正文；页面要按 `itemId` 查正文渲染纸面。波 3 的 IPC 实现只负责把
 * `BoardSnapshotDto` 映射成 `BoardViewData`，页面与 store 不改。
 */
import type { BoardCardDto, Day, ItemDto } from '../../shared/api'

export interface BoardViewData {
  day: Day
  /** 该日板卡，按 zOrder、id 稳定排序（后放的在上）。 */
  cards: BoardCardDto[]
  /** 卡片引用的便签正文，按 itemId 查；缺项时页面画「正文缺失」的真实错误态。 */
  itemsById: Record<string, ItemDto>
}
