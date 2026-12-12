/**
 * 渲染器本地视图模型（不进 `src/shared/`）。
 *
 * 为什么不在页面里直接用 `BoardSnapshotDto`：`board.get` 的契约快照只有坐标/层级，
 * 正文与按日状态要按 itemId 索引。IPC 实现负责把 `BoardSnapshotDto` 映射成
 * `BoardViewData`，页面与 store 不改。
 */
import type { BoardCardDto, BoardItemDto, Day, DocumentDto } from '../../shared/api'

export interface BoardViewData {
  day: Day
  /** 该日板卡，按 zOrder、id 稳定排序（后放的在上）。 */
  cards: BoardCardDto[]
  /**
   * 卡片引用的事项（含正文与按日生效状态 `statusOnDay`），按 itemId 查；
   * 缺项时页面画「正文缺失」的真实错误态。
   */
  itemsById: Record<string, BoardItemDto>
  /** 文档卡引用的文档（按 document.detail 读；缺项时页面画「正文缺失」错误态）。 */
  documentsById?: Record<string, DocumentDto>
}
