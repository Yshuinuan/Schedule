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
  AddChildInput,
  ArchivedItemsDto,
  BoardCardDto,
  BookDetailDto,
  BookSummaryDto,
  ConfirmBookDoneInput,
  CreateBookInput,
  CreatePlainNoteInput,
  CreateRepeatInput,
  CreateTaskInput,
  Day,
  DeleteInput,
  DocumentDetailDto,
  DocumentDto,
  ItemDetailDto,
  ItemDto,
  MoveCardInput,
  PlaceCardInput,
  RecordResult,
  RemoveCardInput,
  RestoreInput,
  RestoreResult,
  SaveDocumentInput,
  SeriesDto,
  UpdateTaskRuleInput,
  TransitionInput,
  TransitionResult,
  UpdateContentInput,
  UpdateDeadlineInput,
  WorkLogInput,
} from '../../shared/api'
import type { BoardViewData } from './types'

export interface BoardDataSource {
  /** 当前本地日历日（YYYY-MM-DD）。 */
  today(): Promise<Day>
  /** 新建普通便签，返回事项；新事项进入当前日便签框。 */
  createPlainNote(input: CreatePlainNoteInput): Promise<ItemDto>
  /** 新建独立任务（kind='task'），返回事项；新事项进入当前日便签框末位。 */
  createTask(input: CreateTaskInput): Promise<ItemDto>
  /** 便签框按 trayOrder 排序。独立任务回框后可同时保留历史板卡。 */
  listTray(day: Day): Promise<ItemDto[]>
  /** 该日白板视图数据：卡片（zOrder, id 排序）+ 事项（含按日状态）。 */
  getBoard(day: Day): Promise<BoardViewData>
  /** 放置便签；同一日同一事项重复放置返回原卡。 */
  place(input: PlaceCardInput): Promise<BoardCardDto>
  /** 移动便签；版本不符时 reject。 */
  move(input: MoveCardInput): Promise<BoardCardDto>
  /** 缩放卡片（只改 w/h 与 version；x/y 由服务端原样保留/夹紧）。 */
  resizeCard(input: { cardId: string; w: number; h: number; expectedVersion: number }): Promise<BoardCardDto>
  /** 从该日板面收纳便签（事项本身保留，回到框末位）。 */
  remove(input: RemoveCardInput): Promise<void>
  /** 按发生日完成／取消／撤销任务；版本不符时 reject。 */
  transition(input: TransitionInput): Promise<TransitionResult>
  /** 记录一次实际投入与复盘内容，返回新记录与最新汇总。 */
  record(input: WorkLogInput): Promise<RecordResult>
  /** 事项详情读模型：状态变更、复盘列表、实际投入与已安排块。 */
  detail(itemId: string): Promise<ItemDetailDto>
  /** 任务端改/清期限（只改 dueDay，不动状态/归档/排期）。 */
  updateDeadline(input: UpdateDeadlineInput): Promise<ItemDto>
  updateContent(input: UpdateContentInput): Promise<ItemDto>
  /** 新建便签本（可带快速列表子任务），返回本汇总。 */
  createBook(input: CreateBookInput): Promise<BookSummaryDto>
  /** 给本追加一个子任务。 */
  addBookChild(input: AddChildInput): Promise<ItemDto>
  /** 便签框里的本（未归档，按 trayOrder 排序）。 */
  listBookTray(): Promise<BookSummaryDto[]>
  /** 本详情：子任务按 childOrder 升序（叠放/翻页依赖该顺序）。 */
  bookDetail(bookId: string): Promise<BookDetailDto>
  /** 整本确认归档；`confirmedRemaining` 与服务端重算不一致时按 STALE_VERSION 拒绝。 */
  confirmBookDone(input: ConfirmBookDoneInput): Promise<BookSummaryDto>
  /** 新建重复规则；成功返回序列（含规则标签）。当天实例由数据层在访问板面时物化。 */
  updateTaskRule(input: UpdateTaskRuleInput): Promise<Day>
  createRepeat(input: CreateRepeatInput): Promise<SeriesDto>
  /** 删除某一次重复实例（保留屏蔽键，后续仍按规则出现）。 */
  skipRepeat(input: { seriesId: string; originDay: Day }): Promise<void>
  /** 归档列表（只读）：已归档事项与已归档便签本。 */
  listArchived(): Promise<ArchivedItemsDto>
  /** 恢复归档项（仅 archived=true）：取消归档；done/cancelled 时状态回 pending，投入与复盘保留。 */
  restore(input: RestoreInput): Promise<RestoreResult>
  /** 永久删除归档项或指定日期的框内便签（不可撤销）：级联删除卡片/状态变更/投入；本连带子任务。 */
  delete(input: DeleteInput): Promise<void>
  /** 新建 Markdown 文档（不建卡；卡由 placeDocument 建，homeDay=所属白板日）。 */
  documentCreate(input: SaveDocumentInput): Promise<DocumentDto>
  /** 保存文档新版本（带 id + expectedVersion；旧版本成为 revision）。 */
  documentSave(input: SaveDocumentInput): Promise<DocumentDto>
  /** 文档详情（doc + revisions）。 */
  documentDetail(docId: string): Promise<DocumentDetailDto>
  /** 归档到资源库（archived=true，原卡保留）。 */
  documentArchive(input: { id: string; expectedVersion: number }): Promise<DocumentDto>
  /** 在某日白板放置文档卡（未归档仅 homeDay 允许；已归档可跨日）。 */
  placeDocument(input: {
    day: Day
    docId: string
    x: number
    y: number
    w: number
    h: number
  }): Promise<BoardCardDto>
  /** 移除某日的文档卡（只删该日卡，不删文档）。 */
  removeDocument(input: { day: Day; docId: string }): Promise<void>
}
