/**
 * 渲染器取数端口（D-005）。
 *
 * 接口返回渲染器视图模型 `BoardViewData`（renderer 本地类型，见 `data/types.ts`），
 * 不直接暴露 `BoardSnapshotDto`：页面需要卡片 + 正文两项一起拿。波 2 由
 * `memoryDataSource` 实现，波 3 换成基于 `window.api` 的 `ipcDataSource`，后者只做
 * `BoardSnapshotDto → BoardViewData` 的映射，页面与 store 不改。
 *
 * 方法成功时返回已解包的数据，失败时 Promise reject（波 3 的 IPC 实现负责把
 * `Result<T>` 里的 `AppError` 转成可展示错误）。
 */
import type {
  BoardCardDto,
  CreatePlainNoteInput,
  CreateTaskInput,
  Day,
  ItemDto,
  MoveCardInput,
  PlaceCardInput,
  RemoveCardInput,
} from '../../shared/api'
import type { BoardViewData } from './types'

export interface BoardDataSource {
  /** 当前本地日历日（YYYY-MM-DD）。 */
  today(): Promise<Day>
  /** 新建普通便签，返回事项；新事项进入当前日便签框。 */
  createPlainNote(input: CreatePlainNoteInput): Promise<ItemDto>
  /** 新建独立任务（kind='task'），返回事项；新事项进入当前日便签框末位。 */
  createTask(input: CreateTaskInput): Promise<ItemDto>
  /** 该日便签框内容：不在该日板上、未归档，按 trayOrder 排序。 */
  listTray(day: Day): Promise<ItemDto[]>
  /** 该日白板视图数据：卡片（zOrder, id 排序）+ 卡片引用的正文。 */
  getBoard(day: Day): Promise<BoardViewData>
  /** 放置便签；同一日同一事项重复放置返回原卡。 */
  place(input: PlaceCardInput): Promise<BoardCardDto>
  /** 移动便签；版本不符时 reject。 */
  move(input: MoveCardInput): Promise<BoardCardDto>
  /** 从该日板面收纳便签（事项本身保留，回到框末位）。 */
  remove(input: RemoveCardInput): Promise<void>
}
