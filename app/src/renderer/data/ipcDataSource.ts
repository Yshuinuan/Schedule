/**
 * `BoardDataSource` 的 IPC 实现（波 3，走 preload 暴露的 `window.api`）。
 *
 * - `Result<T>` 解包：成功取 `data`，`ok === false` 抛 `BoardDataError`（带
 *   code/message/retryable/conflict），绝不吞错、不静默返回空数据；
 * - `board.get` 的 `BoardSnapshotDto.items[]` 映射成渲染器视图模型的
 *   `itemsById`（`data/types.ts`），页面与 store 无需感知快照形状；
 * - 本文件是唯一出现 `window.api` 类型的渲染器数据层实现，其它渲染器代码只依赖
 *   `BoardDataSource` 接口。
 */
import type {
  AddChildInput,
  AppApi,
  ArchivedItemsDto,
  BoardCardDto,
  BoardItemDto,
  BoardSnapshotDto,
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
  Result,
  SaveDocumentInput,
  SeriesDto,
  UpdateTaskRuleInput,
  TransitionInput,
  TransitionResult,
  UpdateContentInput,
  UpdateDeadlineInput,
  WorkLogInput,
} from '../../shared/api'
import type { BoardDataSource } from './BoardDataSource'
import { BoardDataError } from './errors'
import type { BoardViewData } from './types'

/** 映射告警输出；单测可注入收集器。 */
export type WarnLogger = (message: string) => void

export interface IpcDataSourceOptions {
  warn?: WarnLogger
}

/** 解包 IPC 结果：成功返回数据，失败抛渲染器错误。 */
export function unwrapResult<T>(result: Result<T>): T {
  if (result.ok) return result.data
  throw new BoardDataError(result.error)
}

/**
 * `BoardSnapshotDto` → `BoardViewData`：`items[]` 按 itemId 建索引。
 * 契约保证 items 与 cards 同序且按 itemId 去重；若真出现重复键，以后出现的为准，
 * 并对每个重复 id 记一次 warn（不静默丢数据，也不影响渲染）。
 */
export function toBoardViewData(
  snapshot: BoardSnapshotDto,
  warn: WarnLogger = (message) => {
    console.warn(message)
  },
): BoardViewData {
  const itemsById: Record<string, BoardItemDto> = {}
  const seen = new Set<string>()
  for (const item of snapshot.items) {
    if (seen.has(item.id)) {
      warn(`board.get 快照中出现重复的 itemId（${item.id}），已以后出现的为准`)
    } else {
      seen.add(item.id)
    }
    itemsById[item.id] = item
  }
  return { day: snapshot.day, cards: snapshot.cards, itemsById }
}

/** 用 preload 的 AppApi 构造渲染器数据源。 */
export function createIpcDataSource(
  api: AppApi,
  options: IpcDataSourceOptions = {},
): BoardDataSource {
  const warn = options.warn ?? ((message: string) => console.warn(message))

  return {
    async today(): Promise<Day> {
      return unwrapResult(await api.app.today())
    },

    async createPlainNote(input: CreatePlainNoteInput): Promise<ItemDto> {
      return unwrapResult(await api.item.createPlainNote(input))
    },

    async createTask(input: CreateTaskInput): Promise<ItemDto> {
      return unwrapResult(await api.item.createTask(input))
    },

    async listTray(day: Day): Promise<ItemDto[]> {
      return unwrapResult(await api.item.listTray(day))
    },

    async getBoard(day: Day): Promise<BoardViewData> {
      const snapshot = unwrapResult(await api.board.get(day))
      const view = toBoardViewData(snapshot, warn)
      const docIds = [
        ...new Set(
          snapshot.cards
            .map((card) => card.docId)
            .filter((docId): docId is string => docId !== null),
        ),
      ]
      if (docIds.length > 0) {
        const documentsById: Record<string, DocumentDto> = {}
        await Promise.all(
          docIds.map(async (docId) => {
            try {
              documentsById[docId] = unwrapResult(await api.document.detail(docId)).doc
            } catch (error) {
              warn(`文档 ${docId} 读取失败：${error instanceof Error ? error.message : String(error)}`)
            }
          }),
        )
        view.documentsById = documentsById
      }
      return view
    },

    async place(input: PlaceCardInput): Promise<BoardCardDto> {
      return unwrapResult(await api.board.place(input))
    },

    async move(input: MoveCardInput): Promise<BoardCardDto> {
      return unwrapResult(await api.board.move(input))
    },

    async resizeCard(input: {
      cardId: string
      w: number
      h: number
      expectedVersion: number
    }): Promise<BoardCardDto> {
      return unwrapResult(await api.board.resizeCard(input))
    },

    async remove(input: RemoveCardInput): Promise<void> {
      await unwrapResult(await api.board.remove(input))
    },

    async transition(input: TransitionInput): Promise<TransitionResult> {
      return unwrapResult(await api.item.transition(input))
    },

    async record(input: WorkLogInput): Promise<RecordResult> {
      return unwrapResult(await api.item.record(input))
    },

    async detail(itemId: string): Promise<ItemDetailDto> {
      return unwrapResult(await api.item.detail(itemId))
    },

    async updateContent(input: UpdateContentInput): Promise<ItemDto> {
      return unwrapResult(await api.item.updateContent(input))
    },

    async updateDeadline(input: UpdateDeadlineInput): Promise<ItemDto> {
      return unwrapResult(await api.item.updateDeadline(input))
    },

    async createBook(input: CreateBookInput): Promise<BookSummaryDto> {
      return unwrapResult(await api.book.create(input))
    },

    async addBookChild(input: AddChildInput): Promise<ItemDto> {
      return unwrapResult(await api.book.addChild(input))
    },

    async listBookTray(): Promise<BookSummaryDto[]> {
      return unwrapResult(await api.book.listTray())
    },

    async bookDetail(bookId: string): Promise<BookDetailDto> {
      return unwrapResult(await api.book.detail(bookId))
    },

    async confirmBookDone(input: ConfirmBookDoneInput): Promise<BookSummaryDto> {
      return unwrapResult(await api.book.confirmDone(input))
    },

    async updateTaskRule(input: UpdateTaskRuleInput): Promise<Day> {
      return unwrapResult(await api.series.updateTaskRule(input))
    },

    async createRepeat(input: CreateRepeatInput): Promise<SeriesDto> {
      return unwrapResult(await api.series.create(input))
    },

    async skipRepeat(input: { seriesId: string; originDay: Day }): Promise<void> {
      return unwrapResult(await api.series.skip(input))
    },

    async listArchived(): Promise<ArchivedItemsDto> {
      return unwrapResult(await api.item.listArchived())
    },

    async restore(input: RestoreInput): Promise<RestoreResult> {
      return unwrapResult(await api.item.restore(input))
    },

    async delete(input: DeleteInput): Promise<void> {
      return unwrapResult(await api.item.delete(input))
    },

    async documentCreate(input: SaveDocumentInput): Promise<DocumentDto> {
      return unwrapResult(await api.document.create(input))
    },

    async documentSave(input: SaveDocumentInput): Promise<DocumentDto> {
      return unwrapResult(await api.document.save(input))
    },

    async documentDetail(docId: string): Promise<DocumentDetailDto> {
      return unwrapResult(await api.document.detail(docId))
    },

    async documentArchive(input: { id: string; expectedVersion: number }): Promise<DocumentDto> {
      return unwrapResult(await api.document.archive(input))
    },

    async placeDocument(input: {
      day: Day
      docId: string
      x: number
      y: number
      w: number
      h: number
    }): Promise<BoardCardDto> {
      return unwrapResult(await api.board.placeDocument(input))
    },

    async removeDocument(input: { day: Day; docId: string }): Promise<void> {
      return unwrapResult(await api.board.removeDocument(input))
    },
  }
}
