import { contextBridge, ipcRenderer } from 'electron'

import type {
  AppApi,
  ArchivedItemsDto,
  BoardCardDto,
  BoardSnapshotDto,
  BookDetailDto,
  BookSummaryDto,
  CalendarRangeDto,
  Day,
  DocumentDetailDto,
  DocumentDto,
  FixedEventDto,
  ImportedResourceDto,
  ItemDetailDto,
  ItemDto,
  RecordResult,
  ResourceDto,
  ResourceLinkDto,
  ResourceSearchHitDto,
  RestoreResult,
  Result,
  SaveBlockResult,
  SchedulableItemDto,
  SeriesDto,
  TransitionResult,
} from '../shared/api'
import { CHANNELS, type Channel } from '../shared/channels'

/**
 * preload：只把 `shared/api.ts` 的 AppApi 逐项桥接到固定通道，不做任何业务逻辑。
 * 渲染器只能看到 `window.api`，接触不到 ipcRenderer 与任意通道名。
 */

function invoke<TData>(channel: Channel): Promise<Result<TData>> {
  return ipcRenderer.invoke(channel) as Promise<Result<TData>>
}

function invokeWithInput<TData, TInput>(channel: Channel, input: TInput): Promise<Result<TData>> {
  return ipcRenderer.invoke(channel, input) as Promise<Result<TData>>
}

const api: AppApi = {
  app: {
    today: () => invoke<Day>(CHANNELS.app.today),
  },
  item: {
    createPlainNote: (input) =>
      invokeWithInput<ItemDto, typeof input>(CHANNELS.item.createPlainNote, input),
    createTask: (input) => invokeWithInput<ItemDto, typeof input>(CHANNELS.item.createTask, input),
    listTray: (day) => invokeWithInput<ItemDto[], Day>(CHANNELS.item.listTray, day),
    transition: (input) => invokeWithInput<TransitionResult, typeof input>(CHANNELS.item.transition, input),
    record: (input) => invokeWithInput<RecordResult, typeof input>(CHANNELS.item.record, input),
    detail: (itemId) => invokeWithInput<ItemDetailDto, string>(CHANNELS.item.detail, itemId),
    listArchived: () => invoke<ArchivedItemsDto>(CHANNELS.item.listArchived),
    restore: (input) => invokeWithInput<RestoreResult, typeof input>(CHANNELS.item.restore, input),
    delete: (input) => invokeWithInput<void, typeof input>(CHANNELS.item.delete, input),
  },
  board: {
    get: (day) => invokeWithInput<BoardSnapshotDto, Day>(CHANNELS.board.get, day),
    place: (input) => invokeWithInput<BoardCardDto, typeof input>(CHANNELS.board.place, input),
    move: (input) => invokeWithInput<BoardCardDto, typeof input>(CHANNELS.board.move, input),
    remove: (input) => invokeWithInput<void, typeof input>(CHANNELS.board.remove, input),
    placeDocument: (input) =>
      invokeWithInput<BoardCardDto, typeof input>(CHANNELS.board.placeDocument, input),
    removeDocument: (input) =>
      invokeWithInput<void, typeof input>(CHANNELS.board.removeDocument, input),
  },
  book: {
    create: (input) => invokeWithInput<BookSummaryDto, typeof input>(CHANNELS.book.create, input),
    addChild: (input) => invokeWithInput<ItemDto, typeof input>(CHANNELS.book.addChild, input),
    listTray: () => invoke<BookSummaryDto[]>(CHANNELS.book.listTray),
    detail: (bookId) => invokeWithInput<BookDetailDto, string>(CHANNELS.book.detail, bookId),
    confirmDone: (input) =>
      invokeWithInput<BookSummaryDto, typeof input>(CHANNELS.book.confirmDone, input),
  },
  series: {
    create: (input) => invokeWithInput<SeriesDto, typeof input>(CHANNELS.series.create, input),
    skip: (input) => invokeWithInput<void, typeof input>(CHANNELS.series.skip, input),
    createEvent: (input) =>
      invokeWithInput<SeriesDto, typeof input>(CHANNELS.series.createEvent, input),
  },
  calendar: {
    range: (input) => invokeWithInput<CalendarRangeDto, typeof input>(CHANNELS.calendar.range, input),
    saveEvent: (input) =>
      invokeWithInput<FixedEventDto, typeof input>(CHANNELS.calendar.saveEvent, input),
    deleteEvent: (input) =>
      invokeWithInput<void, typeof input>(CHANNELS.calendar.deleteEvent, input),
    candidates: () => invoke<SchedulableItemDto[]>(CHANNELS.calendar.candidates),
  },
  block: {
    save: (input) => invokeWithInput<SaveBlockResult, typeof input>(CHANNELS.block.save, input),
    delete: (input) => invokeWithInput<void, typeof input>(CHANNELS.block.delete, input),
  },
  document: {
    create: (input) => invokeWithInput<DocumentDto, typeof input>(CHANNELS.document.create, input),
    save: (input) => invokeWithInput<DocumentDto, typeof input>(CHANNELS.document.save, input),
    detail: (docId) => invokeWithInput<DocumentDetailDto, string>(CHANNELS.document.detail, docId),
    archive: (input) => invokeWithInput<DocumentDto, typeof input>(CHANNELS.document.archive, input),
  },
  resource: {
    pickAndImport: () => invoke<ImportedResourceDto[]>(CHANNELS.resource.pickAndImport),
    addUrl: (input) => invokeWithInput<ResourceDto, typeof input>(CHANNELS.resource.addUrl, input),
    list: (input) => invokeWithInput<ResourceDto[], typeof input>(CHANNELS.resource.list, input),
    search: (input) =>
      invokeWithInput<ResourceSearchHitDto[], typeof input>(CHANNELS.resource.search, input),
    listLinks: (input) =>
      invokeWithInput<ResourceLinkDto[], typeof input>(CHANNELS.resource.listLinks, input),
    link: (input) => invokeWithInput<void, typeof input>(CHANNELS.resource.link, input),
    unlink: (input) => invokeWithInput<void, typeof input>(CHANNELS.resource.unlink, input),
    delete: (input) => invokeWithInput<void, typeof input>(CHANNELS.resource.delete, input),
  },
}

contextBridge.exposeInMainWorld('api', api)
