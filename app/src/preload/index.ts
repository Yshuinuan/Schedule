import { contextBridge, ipcRenderer, webUtils } from 'electron'

import type {
  AiKeyStatusDto,
  AiPlanDto,
  AiRetryMessageResult,
  AiSendResult,
  AiStateDto,
  AppSettingsDto,
  ArchivedItemsDto,
  BoardCardDto,
  BoardSnapshotDto,
  BookDetailDto,
  BookSummaryDto,
  CalendarRangeDto,
  DailyBriefDto,
  Day,
  DecorEntryDto,
  DocumentDetailDto,
  DocumentDto,
  FixedEventDto,
  ImportedResourceDto,
  ItemDetailDto,
  ItemDto,
  LinkedNotesDto,
  MemoryDto,
  PickedImageDto,
  RecordResult,
  ResourceDto,
  ResourceLinkDto,
  ResourceSearchHitDto,
  RestoreResult,
  Result,
  SaveBlockResult,
  SchedulableItemDto,
  SeriesDto,
  TimerSnapshotDto,
  TransitionResult,
  WindowApi,
  ZoneDto,
  ZonePresetDto,
} from '../shared/api'
import { CHANNELS, TIMER_CHANGED, type Channel } from '../shared/channels'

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

// 只接受系统拖入的文件。渲染页不获得本机路径，也没有传任意路径的 API。
interface FileDrop {
  readonly isTrusted: boolean
  readonly dataTransfer: { types: readonly string[]; files: ArrayLike<File>; dropEffect: string } | null
  preventDefault(): void
}
declare const window: {
  addEventListener(name: 'dragover' | 'drop', fn: (event: FileDrop) => void, capture: boolean): void
  dispatchEvent(event: CustomEvent<string>): boolean
}
if (typeof window !== 'undefined') {
  window.addEventListener('dragover', event => {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
  }, true)
  window.addEventListener('drop', async event => {
    const transfer = event.dataTransfer
    if (!event.isTrusted || !transfer?.types.includes('Files')) return
    event.preventDefault()
    const notify = (detail: string) => window.dispatchEvent(new CustomEvent('resource-import', { detail }))
    const paths = Array.from(transfer.files, file => webUtils.getPathForFile(file)).filter(Boolean)
    if (!paths.length) return
    notify('正在导入资源…')
    let added = 0, duplicates = 0, failed = 0
    for (const path of paths) {
      try {
        const result = await invokeWithInput<ImportedResourceDto[], string[]>(CHANNELS.resource.importDropped, [path])
        if (!result.ok || !result.data.length) failed++
        else if (result.data[0]?.deduped) duplicates++
        else added++
      } catch { failed++ }
    }
    notify('资源库 · 已导入 ' + added + ' 项' + (duplicates ? '，重复 ' + duplicates : '') + (failed ? '，失败 ' + failed : ''))
  }, true)
}

const api: WindowApi = {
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
    updateContent: (input) =>
      invokeWithInput<ItemDto, typeof input>(CHANNELS.item.updateContent, input),
    updateDeadline: (input) =>
      invokeWithInput<ItemDto, typeof input>(CHANNELS.item.updateDeadline, input),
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
    resizeCard: (input) =>
      invokeWithInput<BoardCardDto, typeof input>(CHANNELS.board.resizeCard, input),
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
    updateTaskRule: input => invokeWithInput<Day, typeof input>(CHANNELS.series.updateTaskRule, input),
    create: (input) => invokeWithInput<SeriesDto, typeof input>(CHANNELS.series.create, input),
    skip: (input) => invokeWithInput<void, typeof input>(CHANNELS.series.skip, input),
    createEvent: (input) =>
      invokeWithInput<SeriesDto, typeof input>(CHANNELS.series.createEvent, input),
  },
  calendar: {
    range: (input) => invokeWithInput<CalendarRangeDto, typeof input>(CHANNELS.calendar.range, input),
    recognizeCourses: (input) => invokeWithInput<import('../shared/courses').CoursePreview, typeof input>(CHANNELS.calendar.recognizeCourses, input),
    importCourses: (input) => invokeWithInput<import('../shared/courses').CourseResult, typeof input>(CHANNELS.calendar.importCourses, input),
    saveEvent: (input) =>
      invokeWithInput<FixedEventDto, typeof input>(CHANNELS.calendar.saveEvent, input),
    deleteEvent: (input) =>
      invokeWithInput<void, typeof input>(CHANNELS.calendar.deleteEvent, input),
    candidates: () => invoke<SchedulableItemDto[]>(CHANNELS.calendar.candidates),
  },
  event: {
    linkCandidates: input => invokeWithInput<ItemDto[], typeof input>(CHANNELS.event.linkCandidates, input),
    linkNote: input => invokeWithInput<void, typeof input>(CHANNELS.event.linkNote, input),
    linkedNotes: (input) =>
      invokeWithInput<LinkedNotesDto, typeof input>(CHANNELS.event.linkedNotes, input),
    createLinkedNote: (input) =>
      invokeWithInput<ItemDto, typeof input>(CHANNELS.event.createLinkedNote, input),
    unlinkNote: (input) =>
      invokeWithInput<void, typeof input>(CHANNELS.event.unlinkNote, input),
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
    listForItem: (input) =>
      invokeWithInput<ResourceDto[], typeof input>(CHANNELS.resource.listForItem, input),
    link: (input) => invokeWithInput<void, typeof input>(CHANNELS.resource.link, input),
    unlink: (input) => invokeWithInput<void, typeof input>(CHANNELS.resource.unlink, input),
    delete: (input) => invokeWithInput<void, typeof input>(CHANNELS.resource.delete, input),
    open: (input) => invokeWithInput<void, typeof input>(CHANNELS.resource.open, input),
    export: (input) => invokeWithInput<boolean, typeof input>(CHANNELS.resource.export, input),
  },
  timer: {
    get: () => invoke<TimerSnapshotDto>(CHANNELS.timer.get),
    start: () => invoke<TimerSnapshotDto>(CHANNELS.timer.start),
    pause: () => invoke<TimerSnapshotDto>(CHANNELS.timer.pause),
    resume: () => invoke<TimerSnapshotDto>(CHANNELS.timer.resume),
    stop: () => invoke<TimerSnapshotDto>(CHANNELS.timer.stop),
    skip: () => invoke<TimerSnapshotDto>(CHANNELS.timer.skip),
    setDurations: (input) =>
      invokeWithInput<TimerSnapshotDto, typeof input>(CHANNELS.timer.setDurations, input),
    setToggles: (input) =>
      invokeWithInput<TimerSnapshotDto, typeof input>(CHANNELS.timer.setToggles, input),
    /**
     * 订阅主进程单向事件 `timer.changed`；返回退订函数。
     * 渲染器只拿快照并用 `serverNowMs` 本地插值，不要在渲染器里跑计时。
     */
    onChange: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, snapshot: TimerSnapshotDto): void => {
        listener(snapshot)
      }
      ipcRenderer.on(TIMER_CHANGED, handler)
      return () => {
        ipcRenderer.removeListener(TIMER_CHANGED, handler)
      }
    },
  },
  ai: {
    state: () => invoke<AiStateDto>(CHANNELS.ai.state),
    send: (input) => invokeWithInput<AiSendResult, typeof input>(CHANNELS.ai.send, input),
    confirm: (input) => invokeWithInput<AiPlanDto, typeof input>(CHANNELS.ai.confirm, input),
    cancelStep: (input) => invokeWithInput<AiPlanDto, typeof input>(CHANNELS.ai.cancelStep, input),
    retryStep: (input) => invokeWithInput<AiPlanDto, typeof input>(CHANNELS.ai.retryStep, input),
    clearSession: () => invoke<void>(CHANNELS.ai.clearSession),
    retryMessage: (input) =>
      invokeWithInput<AiRetryMessageResult, typeof input>(CHANNELS.ai.retryMessage, input),
    brief: () => invoke<DailyBriefDto>(CHANNELS.ai.brief),
    setApiKey: (input) =>
      invokeWithInput<{ configured: boolean }, typeof input>(CHANNELS.ai.setApiKey, input),
    keyStatus: () => invoke<AiKeyStatusDto>(CHANNELS.ai.keyStatus),
    clearApiKey: () => invoke<void>(CHANNELS.ai.clearApiKey),
    memoryList: () => invoke<MemoryDto[]>(CHANNELS.ai.memoryList),
    memoryAdd: (input) => invokeWithInput<MemoryDto, typeof input>(CHANNELS.ai.memoryAdd, input),
    memoryUpdate: (input) =>
      invokeWithInput<MemoryDto, typeof input>(CHANNELS.ai.memoryUpdate, input),
    memoryRemove: (input) => invokeWithInput<void, typeof input>(CHANNELS.ai.memoryRemove, input),
    memoryClear: () => invoke<void>(CHANNELS.ai.memoryClear),
    memoryConfirmCandidate: (input) =>
      invokeWithInput<MemoryDto, typeof input>(CHANNELS.ai.memoryConfirmCandidate, input),
    memorySkipCandidate: (input) =>
      invokeWithInput<void, typeof input>(CHANNELS.ai.memorySkipCandidate, input),
  },
  zone: {
    list: (input) => invokeWithInput<ZoneDto[], typeof input>(CHANNELS.zone.list, input),
    replaceDay: (input) =>
      invokeWithInput<ZoneDto[], typeof input>(CHANNELS.zone.replaceDay, input),
  },
  preset: {
    list: () => invoke<ZonePresetDto[]>(CHANNELS.preset.list),
    save: (input) => invokeWithInput<ZonePresetDto, typeof input>(CHANNELS.preset.save, input),
    remove: (input) => invokeWithInput<void, typeof input>(CHANNELS.preset.remove, input),
    applyToDay: (input) =>
      invokeWithInput<ZoneDto[], typeof input>(CHANNELS.preset.applyToDay, input),
  },
  settings: {
    get: () => invoke<AppSettingsDto>(CHANNELS.settings.get),
    setCloseToTray: enabled => invokeWithInput<void, boolean>(CHANNELS.settings.setCloseToTray, enabled),
    setDefaultPreset: (input) =>
      invokeWithInput<void, typeof input>(CHANNELS.settings.setDefaultPreset, input),
  },
  decor: {
    list: (input) => invokeWithInput<DecorEntryDto[], typeof input>(CHANNELS.decor.list, input),
    pickImage: () => invoke<PickedImageDto>(CHANNELS.decor.pickImage),
    saveToday: (input) =>
      invokeWithInput<DecorEntryDto[], typeof input>(CHANNELS.decor.saveToday, input),
  },
}

contextBridge.exposeInMainWorld('api', api)
