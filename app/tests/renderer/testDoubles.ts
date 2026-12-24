/**
 * 渲染器单测公用的替身：mock `window.api`（AppApi）与可注入行为的 BoardDataSource。
 * 只在 tests/renderer 下使用，不属于运行期代码。
 */
import type {
  AddChildInput,
  AiKeyStatusDto,
  AiPlanDto,
  AiSendResult,
  AiStateDto,
  AiStepDto,
  AppApi,
  AppError,
  ArchivedItemsDto,
  BlockOverlapDto,
  BoardCardDto,
  BoardItemDto,
  BoardSnapshotDto,
  BookDetailDto,
  BookSummaryDto,
  CalendarRangeDto,
  ChatMessageDto,
  ConfirmBookDoneInput,
  CreateBookInput,
  CreateEventSeriesInput,
  CreateLinkedNoteInput,
  CreateRepeatInput,
  CreateTaskInput,
  Day,
  DailyBriefDto,
  DeadlineDto,
  DecorEntryDto,
  DecorInput,
  DeleteInput,
  DocumentDetailDto,
  DocumentDto,
  FixedEventDto,
  ImportedResourceDto,
  ItemDetailDto,
  ItemDto,
  LinkedNotesDto,
  LinkResourceInput,
  MemoryCandidateDto,
  MemoryDto,
  MoveCardInput,
  PickedImageDto,
  PlaceCardInput,
  PlanBlockDto,
  RecordResult,
  ResourceDto,
  ResourceFilter,
  ResourceLinkDto,
  ResourceSearchHitDto,
  RestoreInput,
  RestoreResult,
  Result,
  SaveBlockInput,
  SaveBlockResult,
  SaveDocumentInput,
  SaveEventInput,
  SchedulableItemDto,
  SeriesDto,
  UpdateTaskRuleInput,
  TaskChangeDto,
  TaskStatus,
  TimerDurationsInput,
  TimerSnapshotDto,
  TimerTogglesInput,
  TransitionInput,
  TransitionResult,
  UpdateContentInput,
  UpdateDeadlineInput,
  WorkLogDto,
  WorkLogInput,
  ZoneDto,
  ZoneInput,
  ZonePresetDto,
} from '../../src/shared/api'
import type { BoardDataSource } from '../../src/renderer/data/BoardDataSource'
import type { BackgroundDataSource } from '../../src/renderer/data/BackgroundDataSource'
import type { DecorDataSource } from '../../src/renderer/data/DecorDataSource'
import type { CalendarDataSource } from '../../src/renderer/data/CalendarDataSource'
import type { AiDataSource } from '../../src/renderer/data/AiDataSource'
import type { ResourceDataSource } from '../../src/renderer/data/ResourceDataSource'
import type { BoardViewData } from '../../src/renderer/data/types'
import { formatRepeatRule } from '../../src/shared/repeat'

export const TEST_DAY: Day = '2026-12-10'

export function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

export function fail<T>(
  code: AppError['code'],
  message: string,
  retryable = false,
  conflict?: unknown,
): Result<T> {
  const error: AppError = { code, message, retryable }
  if (conflict !== undefined) error.conflict = conflict
  return { ok: false, error }
}

export function makeItem(overrides: Partial<ItemDto> = {}): ItemDto {
  return {
    id: 'item-1',
    kind: 'plain',
    title: '替身便签',
    bodyMd: '替身正文',
    version: 1,
    originDay: TEST_DAY,
    dueDay: null,
    priority: 0,
    estimateMin: null,
    status: 'pending',
    archived: false,
    trayOrder: 1,
    parentId: null,
    seriesId: null,
    returnedFromDay: null,
    ...overrides,
  }
}

/** 按日状态字段默认取当前状态、变更日为 null；测试可显式覆盖成两天不同的状态。 */
export function makeBoardItem(overrides: Partial<BoardItemDto> = {}): BoardItemDto {
  return {
    ...makeItem(),
    statusOnDay: 'pending',
    statusChangeDay: null,
    parentTitle: null,
    // 非重复实例没有规则标签；重复实例用例请显式传 repeatLabel。
    repeatLabel: null,
    ...overrides,
  }
}

export function makeCard(overrides: Partial<BoardCardDto> = {}): BoardCardDto {
  return {
    id: 'card-1',
    boardDay: TEST_DAY,
    itemId: 'item-1',
    // 值 = null（替身默认事项卡）；为什么暂不完整：文档卡需 docId 非空；
    // 谁替换：P2m 写文档卡用例时显式传 docId（itemId 与 docId 恰一非空），覆盖本默认值（p0q 兼容补丁）。
    docId: null,
    x: 0.2,
    y: 0.3,
    w: 0.2,
    h: 0.25,
    zOrder: 1,
    version: 1,
    ...overrides,
  }
}

/**
 * 构造 `board.get` 快照：item 可以显式传 `BoardItemDto`（带该日状态），
 * 也可以传普通 `ItemDto`（此时按日状态默认取当前状态、变更日为 null）。
 */
export function makeSnapshot(
  day: Day,
  cards: BoardCardDto[],
  items: Array<ItemDto | BoardItemDto>,
): BoardSnapshotDto {
  return {
    day,
    cards,
    items: items.map((item) =>
      'statusOnDay' in item
        ? item
        : {
            ...item,
            statusOnDay: item.status,
            statusChangeDay: null,
            // 普通 ItemDto 没有本名信息；需要子任务 parentTitle 的用例请直接传 BoardItemDto。
            parentTitle: null,
            // 普通 ItemDto 也没有规则文案；重复实例用例请直接传 BoardItemDto。
            repeatLabel: null,
          },
    ),
  }
}

export function makeWorkLog(overrides: Partial<WorkLogDto> = {}): WorkLogDto {
  return {
    id: 'work-log-1',
    itemId: 'item-1',
    workDay: TEST_DAY,
    minutes: 30,
    activity: '',
    outcome: '',
    difficulty: '',
    nextStep: '',
    createdAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  }
}

export function makeChange(overrides: Partial<TaskChangeDto> = {}): TaskChangeDto {
  return {
    id: 'change-1',
    itemId: 'item-1',
    effectiveDay: TEST_DAY,
    recordedAt: '2026-12-10T00:00:00.000Z',
    seq: 1,
    fromState: 'pending',
    toState: 'done',
    reason: null,
    reversesId: null,
    ...overrides,
  }
}

export function makeDetail(
  item: ItemDto = makeItem(),
  workLogs: WorkLogDto[] = [],
  changes: TaskChangeDto[] = [],
): ItemDetailDto {
  return {
    item,
    changes,
    workLogs,
    totals: {
      actualMin: workLogs.reduce((sum, workLog) => sum + (workLog.minutes ?? 0), 0),
      workLogCount: workLogs.length,
      // 值 = 0；为什么暂不完整：替身未模拟 plan_block 汇总；
      // 谁替换：P2v 需要已安排时长样本时显式传入 overrides.totals.plannedMin，删除本占位（p0ac 兼容补丁）。
      plannedMin: 0,
    },
    // 值 = 空数组；为什么暂不完整：替身未模拟该事项的弹性块；
    // 谁替换：P2v 需要样本时显式传入 overrides.plannedBlocks，删除本占位（p0ac 兼容补丁）。
    plannedBlocks: [],
  }
}

/** 便签本汇总替身：默认空本（计数全 0、预计合计 null、投入合计 0）。 */
export function makeBookSummary(overrides: Partial<BookSummaryDto> = {}): BookSummaryDto {
  return {
    id: 'book-1',
    title: '替身便签本',
    bodyMd: '',
    version: 1,
    trayOrder: 1,
    dueDay: null,
    priority: 0,
    archived: false,
    childCount: 0,
    doneCount: 0,
    cancelledCount: 0,
    remainingCount: 0,
    estimateMinTotal: null,
    actualMinTotal: 0,
    ...overrides,
  }
}

/** 固定日程替身：默认全天（startLocal/endLocal 为 null，符合 allDay=true 契约）。 */
export function makeFixedEvent(overrides: Partial<FixedEventDto> = {}): FixedEventDto {
  return {
    id: 'event-1',
    seriesId: null,
    originDay: TEST_DAY,
    title: '替身日程',
    description: '',
    eventDay: TEST_DAY,
    allDay: true,
    startLocal: null,
    endLocal: null,
    cancelled: false,
    version: 1,
    ...overrides,
  }
}

/** 弹性时间块替身：默认 09:00–10:00（本地同一天、正长度）。 */
export function makePlanBlock(overrides: Partial<PlanBlockDto> = {}): PlanBlockDto {
  return {
    id: 'block-1',
    itemId: 'item-1',
    startLocal: `${TEST_DAY}T09:00`,
    endLocal: `${TEST_DAY}T10:00`,
    version: 1,
    ...overrides,
  }
}

/** 可排期候选替身：默认一个未归档独立任务。 */
export function makeSchedulableItem(
  overrides: Partial<SchedulableItemDto> = {},
): SchedulableItemDto {
  return {
    id: 'item-1',
    kind: 'task',
    title: '替身任务',
    parentTitle: null,
    status: 'pending',
    archived: false,
    ...overrides,
  }
}

/** 白板文档替身：默认未归档、有标题与 Markdown 正文。 */
export function makeDocument(overrides: Partial<DocumentDto> = {}): DocumentDto {
  return {
    id: 'doc-1',
    homeDay: TEST_DAY,
    title: '替身文档',
    bodyMd: '# 正文\n- 条目',
    version: 1,
    archived: false,
    ...overrides,
  }
}

/** 资源库条目替身：默认是一个文件资源（按 kind 取字段，其余为 null）。 */
export function makeResource(overrides: Partial<ResourceDto> = {}): ResourceDto {
  return {
    id: 'resource-1',
    kind: 'file',
    name: '替身讲义.pdf',
    sizeBytes: 1024,
    mediaType: 'application/pdf',
    canonicalUrl: null,
    docId: null,
    createdAt: '2026-12-12T00:00:00.000Z',
    linkedItemCount: 0,
    ...overrides,
  }
}

/** 资源检索命中替身：默认名称命中、空片段。 */
export function makeSearchHit(overrides: Partial<ResourceSearchHitDto> = {}): ResourceSearchHitDto {
  return {
    resource: makeResource(),
    snippet: '',
    matchedIn: 'name',
    ...overrides,
  }
}

/** 资源引用替身：默认一条归档任务的引用（含放置日）。 */
export function makeResourceLink(overrides: Partial<ResourceLinkDto> = {}): ResourceLinkDto {
  return {
    itemId: 'item-1',
    title: '替身任务',
    kind: 'task',
    parentTitle: null,
    archived: true,
    cardDays: [TEST_DAY],
    ...overrides,
  }
}

/** 分区替身：默认一块「学习」分区覆盖左侧 40% 版。 */
export function makeZone(overrides: Partial<ZoneDto> = {}): ZoneDto {
  return {
    id: 'zone-1',
    day: TEST_DAY,
    name: '学习',
    color: '#336699',
    x: 0.05,
    y: 0.05,
    w: 0.4,
    h: 0.9,
    zOrder: 0,
    ...overrides,
  }
}

/** 分区输入替身（无 id/day/zOrder）。 */
export function makeZoneInput(overrides: Partial<ZoneInput> = {}): ZoneInput {
  return { name: '学习', color: '#336699', x: 0.05, y: 0.05, w: 0.4, h: 0.9, ...overrides }
}

/** 分区预设替身：默认一个「默认布局」预设（一块分区）。 */
export function makeZonePreset(overrides: Partial<ZonePresetDto> = {}): ZonePresetDto {
  return {
    id: 'preset-1',
    name: '默认布局',
    zones: [makeZoneInput()],
    createdAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  }
}

/** 装饰替身：默认一张贴在左上角的图片（url 指向合法 storage_key 形态）。 */
export function makeDecorEntry(overrides: Partial<DecorEntryDto> = {}): DecorEntryDto {
  return {
    decorId: 'decor-1',
    assetId: 'asset-1',
    url: `asset://${'a'.repeat(64)}.png`,
    x: 0.02,
    y: 0.02,
    w: 0.2,
    h: 0.2,
    zOrder: 0,
    ...overrides,
  }
}

/** 选图结果替身：默认一张 800x600 的 png 副本。 */
export function makePickedImage(overrides: Partial<PickedImageDto> = {}): PickedImageDto {
  const storageKey = `${'a'.repeat(64)}.png`
  return {
    assetId: 'asset-1',
    storageKey,
    url: `asset://${storageKey}`,
    width: 800,
    height: 600,
    ...overrides,
  }
}

/** 番茄钟快照替身：默认「专注待开始」25/5 分钟、今日累计 0。 */
export function makeTimerSnapshot(overrides: Partial<TimerSnapshotDto> = {}): TimerSnapshotDto {  return {
    phase: 'focus',
    state: 'idle',
    durationMs: 25 * 60 * 1000,
    remainingMs: 25 * 60 * 1000,
    focusMin: 25,
    restMin: 5,
    soundEnabled: true,
    animationEnabled: true,
    todayFocusMs: 0,
    serverNowMs: 1_700_000_000_000,
    ...overrides,
  }
}

/** AI 消息替身：默认一条 assistant 回复。 */
export function makeChatMessage(overrides: Partial<ChatMessageDto> = {}): ChatMessageDto {
  return {
    id: 'msg-1',
    seq: 1,
    role: 'assistant',
    body: '好的。',
    requestState: 'done',
    createdAt: '2026-12-13T00:00:00.000Z',
    planId: null,
    ...overrides,
  }
}

/** AI 计划步骤替身：默认一个待确认的建任务步骤。 */
export function makeAiStep(overrides: Partial<AiStepDto> = {}): AiStepDto {
  return {
    id: 'step-1',
    planId: 'plan-1',
    ordinal: 1,
    tool: 'item.createTask',
    argsPreview: '创建任务「复习」',
    preview: { title: '复习' },
    state: 'pending',
    errorMessage: null,
    ...overrides,
  }
}

/** AI 计划替身：默认一个 pending 步骤。 */
export function makeAiPlan(overrides: Partial<AiPlanDto> = {}): AiPlanDto {
  return {
    id: 'plan-1',
    messageId: 'msg-assistant-1',
    state: 'pending',
    steps: [makeAiStep()],
    ...overrides,
  }
}

/** AI 会话状态替身：默认空会话。 */
export function makeAiState(overrides: Partial<AiStateDto> = {}): AiStateDto {
  return { messages: [], plan: null, memories: [], candidates: [], ...overrides }
}

/** 长期记忆替身。 */
export function makeMemory(overrides: Partial<MemoryDto> = {}): MemoryDto {
  return {
    id: 'mem-1',
    text: '习惯用短句记录',
    topic: '写作',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  }
}

/** 记忆候选替身。 */
export function makeMemoryCandidate(overrides: Partial<MemoryCandidateDto> = {}): MemoryCandidateDto {
  return {
    id: 'cand-1',
    summary: '近 3 次提到「先做难事」',
    topic: '习惯',
    observationCount: 3,
    lastOfferedAt: null,
    ...overrides,
  }
}

/** 当日简报替身。 */
export function makeDailyBrief(overrides: Partial<DailyBriefDto> = {}): DailyBriefDto {
  return { day: TEST_DAY, state: 'done', message: null, ...overrides }
}

/** 去掉按日状态字段，得到详情/命令返回的 `ItemDto`。 */
export function toItemDto(item: BoardItemDto): ItemDto {
  const copy: BoardItemDto = { ...item }
  delete (copy as Partial<BoardItemDto>).statusOnDay
  delete (copy as Partial<BoardItemDto>).statusChangeDay
  delete (copy as Partial<BoardItemDto>).parentTitle
  delete (copy as Partial<BoardItemDto>).repeatLabel
  return copy
}

export interface MockApiCalls {
  today: number
  createPlainNote: number
  createTask: number
  listTray: number
  transition: number
  record: number
  detail: number
  getBoard: number
  place: number
  move: number
  remove: number
  bookCreate: number
  bookAddChild: number
  bookListTray: number
  bookDetail: number
  bookConfirmDone: number
  seriesCreate: number
  seriesSkip: number
  listArchived: number
  restore: number
  delete: number
  updateDeadline: number
  calendarRange: number
  calendarSaveEvent: number
  calendarDeleteEvent: number
  blockSave: number
  blockDelete: number
  seriesCreateEvent: number
  calendarCandidates: number
  placeDocument: number
  boardRemoveDocument: number
  resizeCard: number
  eventLinkedNotes: number
  eventCreateLinkedNote: number
  eventUnlinkNote: number
  documentCreate: number
  documentSave: number
  documentDetail: number
  documentArchive: number
  resourcePickAndImport: number
  resourceAddUrl: number
  resourceList: number
  resourceSearch: number
  resourceListLinks: number
  resourceLink: number
  resourceUnlink: number
  resourceDelete: number
  resourceListForItem: number
  resourceOpen: number
  timerGet: number
  timerStart: number
  timerPause: number
  timerResume: number
  timerStop: number
  timerSkip: number
  timerSetDurations: number
  timerSetToggles: number
  aiState: number
  aiSend: number
  aiConfirm: number
  aiCancelStep: number
  aiRetryStep: number
  aiClearSession: number
  aiRetryMessage: number
  aiBrief: number
  aiSetApiKey: number
  aiKeyStatus: number
  aiClearApiKey: number
  aiMemoryList: number
  aiMemoryAdd: number
  aiMemoryUpdate: number
  aiMemoryRemove: number
  aiMemoryClear: number
  aiMemoryConfirmCandidate: number
  aiMemorySkipCandidate: number
  zoneList: number
  zoneReplaceDay: number
  presetList: number
  presetSave: number
  presetRemove: number
  presetApplyToDay: number
  settingsGet: number
  settingsSetDefaultPreset: number
  decorList: number
  decorPickImage: number
  decorSaveToday: number
}

/** `makeMockApi` 的最近调用状态；用它断言各命令的入参形状。 */
export interface MockApiState {
  lastCreateTaskInput: CreateTaskInput | null
  lastTransitionInput: TransitionInput | null
  lastRecordInput: WorkLogInput | null
  lastCreateBookInput: CreateBookInput | null
  lastAddChildInput: AddChildInput | null
  lastBookDetailId: string | null
  lastConfirmBookDoneInput: ConfirmBookDoneInput | null
  lastCreateRepeatInput: CreateRepeatInput | null
  lastSkipSeriesInput: { seriesId: string; originDay: Day } | null
  lastRestoreInput: RestoreInput | null
  lastDeleteInput: DeleteInput | null
  lastUpdateDeadlineInput: UpdateDeadlineInput | null
  lastRangeInput: { startDay: Day; endDay: Day } | null
  lastSaveEventInput: SaveEventInput | null
  lastDeleteEventInput: { id: string; expectedVersion: number } | null
  lastBlockSaveInput: SaveBlockInput | null
  lastBlockDeleteInput: { id: string; expectedVersion: number } | null
  lastCreateEventInput: CreateEventSeriesInput | null
  lastPlaceDocumentInput: { day: Day; docId: string; x: number; y: number; w: number; h: number } | null
  lastRemoveDocumentInput: { day: Day; docId: string } | null
  lastResizeCardInput: { cardId: string; w: number; h: number; expectedVersion: number } | null
  lastEventLinkedNotesInput: { eventId: string } | null
  lastCreateLinkedNoteInput: { eventId: string; kind: 'plain' | 'task'; title?: string; bodyMd?: string } | null
  lastUnlinkNoteInput: { eventId: string; itemId: string } | null
  lastCreateDocumentInput: SaveDocumentInput | null
  lastSaveDocumentInput: SaveDocumentInput | null
  lastArchiveDocumentInput: { id: string; expectedVersion: number } | null
  lastAddUrlInput: { name: string; url: string } | null
  lastResourceListInput: { filter?: 'all' | 'file' | 'url' | 'markdown' | 'unlinked'; query?: string } | null
  lastSearchInput: { query: string; filter?: 'all' | 'file' | 'url' | 'markdown' | 'unlinked' } | null
  lastListLinksInput: { resourceId: string } | null
  lastLinkInput: LinkResourceInput | null
  lastUnlinkInput: LinkResourceInput | null
  lastDeleteResourceInput: { resourceId: string; expectedVersion?: number } | null
  lastResourceListForItemInput: { itemId: string } | null
  lastResourceOpenInput: { resourceId: string } | null
  lastTimerDurationsInput: TimerDurationsInput | null
  lastTimerTogglesInput: TimerTogglesInput | null
  lastAiSendInput: { text: string } | null
  lastAiConfirmInput: { planId: string; stepIds?: string[] } | null
  lastAiCancelStepInput: { stepId: string } | null
  lastAiRetryStepInput: { stepId: string } | null
  lastAiRetryMessageInput: { messageId: string } | null
  lastAiSetApiKeyInput: { key: string } | null
  lastMemoryAddInput: { text: string; topic: string } | null
  lastMemoryUpdateInput: { id: string; text: string } | null
  lastMemoryRemoveInput: { id: string } | null
  lastMemoryConfirmCandidateInput: { id: string } | null
  lastMemorySkipCandidateInput: { id: string } | null
  lastZoneListInput: { day: Day } | null
  lastZoneReplaceDayInput: { day: Day; zones: ZoneInput[] } | null
  lastPresetSaveInput: { name: string; zones: ZoneInput[] } | null
  lastPresetRemoveInput: { id: string } | null
  lastPresetApplyToDayInput: { presetId: string | null; day: Day } | null
  lastSetDefaultPresetInput: { presetId: string | null } | null
  lastDecorListInput: { day: Day } | null
  lastDecorSaveTodayInput: { entries: DecorInput[] } | null
}

/**
 * 默认全部成功的 AppApi 替身。
 * transition / record 会更新内部状态（item.status、changes、workLogs、totals），
 * 这样经 ipcDataSource 的测试也能观察到“操作后重新查询”的变化。
 */
export function makeMockApi(): { api: AppApi; calls: MockApiCalls; state: MockApiState } {
  const calls: MockApiCalls = {
    today: 0,
    createPlainNote: 0,
    createTask: 0,
    listTray: 0,
    transition: 0,
    record: 0,
    detail: 0,
    getBoard: 0,
    place: 0,
    move: 0,
    remove: 0,
    bookCreate: 0,
    bookAddChild: 0,
    bookListTray: 0,
    bookDetail: 0,
    bookConfirmDone: 0,
    seriesCreate: 0,
    seriesSkip: 0,
    listArchived: 0,
    restore: 0,
    delete: 0,
    updateDeadline: 0,
    calendarRange: 0,
    calendarSaveEvent: 0,
    calendarDeleteEvent: 0,
    blockSave: 0,
    blockDelete: 0,
    seriesCreateEvent: 0,
    calendarCandidates: 0,
    placeDocument: 0,
    boardRemoveDocument: 0,
    resizeCard: 0,
    eventLinkedNotes: 0,
    eventCreateLinkedNote: 0,
    eventUnlinkNote: 0,
    documentCreate: 0,
    documentSave: 0,
    documentDetail: 0,
    documentArchive: 0,
    resourcePickAndImport: 0,
    resourceAddUrl: 0,
    resourceList: 0,
    resourceSearch: 0,
    resourceListLinks: 0,
    resourceLink: 0,
    resourceUnlink: 0,
    resourceDelete: 0,
  resourceListForItem: 0,
  resourceOpen: 0,
    timerGet: 0,
    timerStart: 0,
    timerPause: 0,
    timerResume: 0,
    timerStop: 0,
    timerSkip: 0,
    timerSetDurations: 0,
    timerSetToggles: 0,
    aiState: 0,
    aiSend: 0,
    aiConfirm: 0,
    aiCancelStep: 0,
    aiRetryStep: 0,
    aiClearSession: 0,
    aiRetryMessage: 0,
    aiBrief: 0,
    aiSetApiKey: 0,
    aiKeyStatus: 0,
    aiClearApiKey: 0,
    aiMemoryList: 0,
    aiMemoryAdd: 0,
    aiMemoryUpdate: 0,
    aiMemoryRemove: 0,
    aiMemoryClear: 0,
    aiMemoryConfirmCandidate: 0,
    aiMemorySkipCandidate: 0,
    zoneList: 0,
    zoneReplaceDay: 0,
    presetList: 0,
    presetSave: 0,
    presetRemove: 0,
    presetApplyToDay: 0,
    settingsGet: 0,
    settingsSetDefaultPreset: 0,
    decorList: 0,
    decorPickImage: 0,
    decorSaveToday: 0,
  }
  const state: MockApiState = {
    lastCreateTaskInput: null,
    lastTransitionInput: null,
    lastRecordInput: null,
    lastCreateBookInput: null,
    lastAddChildInput: null,
    lastBookDetailId: null,
    lastConfirmBookDoneInput: null,
    lastCreateRepeatInput: null,
    lastSkipSeriesInput: null,
    lastRestoreInput: null,
    lastDeleteInput: null,
    lastUpdateDeadlineInput: null,
    lastRangeInput: null,
    lastSaveEventInput: null,
    lastDeleteEventInput: null,
    lastBlockSaveInput: null,
    lastBlockDeleteInput: null,
    lastCreateEventInput: null,
    lastPlaceDocumentInput: null,
    lastRemoveDocumentInput: null,
    lastResizeCardInput: null,
    lastEventLinkedNotesInput: null,
    lastCreateLinkedNoteInput: null,
    lastUnlinkNoteInput: null,
    lastCreateDocumentInput: null,
    lastSaveDocumentInput: null,
    lastArchiveDocumentInput: null,
    lastAddUrlInput: null,
    lastResourceListInput: null,
    lastSearchInput: null,
    lastListLinksInput: null,
    lastLinkInput: null,
    lastUnlinkInput: null,
    lastDeleteResourceInput: null,
    lastResourceListForItemInput: null,
    lastResourceOpenInput: null,
    lastTimerDurationsInput: null,
    lastTimerTogglesInput: null,
    lastAiSendInput: null,
    lastAiConfirmInput: null,
    lastAiCancelStepInput: null,
    lastAiRetryStepInput: null,
    lastAiRetryMessageInput: null,
    lastAiSetApiKeyInput: null,
    lastMemoryAddInput: null,
    lastMemoryUpdateInput: null,
    lastMemoryRemoveInput: null,
    lastMemoryConfirmCandidateInput: null,
    lastMemorySkipCandidateInput: null,
    lastZoneListInput: null,
    lastZoneReplaceDayInput: null,
    lastPresetSaveInput: null,
    lastPresetRemoveInput: null,
    lastPresetApplyToDayInput: null,
    lastSetDefaultPresetInput: null,
    lastDecorListInput: null,
    lastDecorSaveTodayInput: null,
  }
  const item = makeItem()
  const card = makeCard()
  const changes: TaskChangeDto[] = []
  const workLogs: WorkLogDto[] = []
  let changeSeq = 0
  let workLogSeq = 0

  /** mock 便签本状态：本 + 子任务；计数与汇总按契约现算。 */
  let book = makeBookSummary()
  const bookChildren: ItemDto[] = []

  function refreshBookSummary(overrides: Partial<BookSummaryDto> = {}): BookSummaryDto {
    const doneCount = bookChildren.filter((child) => child.status === 'done').length
    const cancelledCount = bookChildren.filter((child) => child.status === 'cancelled').length
    const remainingCount = bookChildren.filter(
      (child) => child.status === 'pending' || child.status === 'in_progress',
    ).length
    const estimates = bookChildren
      .map((child) => child.estimateMin)
      .filter((estimate): estimate is number => estimate !== null)
    book = {
      ...book,
      childCount: bookChildren.length,
      doneCount,
      cancelledCount,
      remainingCount,
      estimateMinTotal: estimates.length === 0 ? null : estimates.reduce((sum, n) => sum + n, 0),
      ...overrides,
    }
    return { ...book }
  }

  function totals(): { actualMin: number; workLogCount: number; plannedMin: number } {
    return {
      actualMin: workLogs.reduce((sum, workLog) => sum + (workLog.minutes ?? 0), 0),
      workLogCount: workLogs.length,
      // 值 = 0；为什么暂不完整：替身未模拟 plan_block；
      // 谁替换：P2v 需要已安排时长样本时覆盖本方法/返回值，删除本占位（p0ac 兼容补丁）。
      plannedMin: 0,
    }
  }

  const api: AppApi = {
    app: {
      today: async () => {
        calls.today += 1
        return ok(TEST_DAY)
      },
    },
    item: {
      createPlainNote: async () => {
        calls.createPlainNote += 1
        return ok(item)
      },
      createTask: async (input) => {
        calls.createTask += 1
        state.lastCreateTaskInput = input
        return ok(
          makeItem({
            kind: 'task',
            title: input.title,
            bodyMd: input.bodyMd ?? '',
            dueDay: input.dueDay ?? null,
            priority: input.priority ?? 0,
            estimateMin: input.estimateMin ?? null,
          }),
        )
      },
      listTray: async () => {
        calls.listTray += 1
        return ok([item])
      },
      transition: async (input) => {
        calls.transition += 1
        state.lastTransitionInput = input
        changeSeq += 1
        const change = makeChange({
          id: `change-${changeSeq}`,
          itemId: input.itemId,
          effectiveDay: input.effectiveDay,
          seq: changeSeq,
          fromState: item.status,
          toState: input.target,
          reason: input.reason ?? null,
        })
        item.status = input.target
        item.version = input.expectedVersion + 1
        // 与 P1g 对齐：重复实例 archived 恒为 false。
        item.archived =
          item.kind === 'repeat'
            ? false
            : input.target === 'done' || input.target === 'cancelled'
        changes.push(change)
        return ok({ item: { ...item }, change })
      },
      record: async (input) => {
        calls.record += 1
        state.lastRecordInput = input
        workLogSeq += 1
        const workLog = makeWorkLog({
          id: `work-log-${workLogSeq}`,
          itemId: input.itemId,
          workDay: input.workDay,
          minutes: input.minutes ?? null,
          activity: input.activity ?? '',
          outcome: input.outcome ?? '',
          difficulty: input.difficulty ?? '',
          nextStep: input.nextStep ?? '',
        })
        workLogs.push(workLog)
        return ok({ workLog, totals: totals() })
      },
      detail: async (itemId) => {
        calls.detail += 1
        return ok({
          item: { ...item, id: itemId },
          changes: changes.map((change) => ({ ...change })),
          workLogs: workLogs.map((workLog) => ({ ...workLog })),
          totals: totals(),
          // 值 = 空数组；为什么暂不完整：替身未模拟该事项的弹性块；
          // 谁替换：P2v 需要样本时覆盖，删除本占位（p0ac 兼容补丁）。
          plannedBlocks: [],
        })
      },
      listArchived: async () => {
        calls.listArchived += 1
        // 占位空归档：p2h 需要非空归档样本时直接覆盖此方法。
        return ok({ items: [], books: [] })
      },
      restore: async (input) => {
        calls.restore += 1
        state.lastRestoreInput = input
        // 占位：按契约返回 archived=false 的事项、未改状态（change=null）；
        // p2i 需要“状态回退产生 change”的样本时直接覆盖此方法。
        return ok({ item: makeItem({ archived: false }), change: null })
      },
      delete: async (input) => {
        calls.delete += 1
        state.lastDeleteInput = input
        return ok(undefined)
      },
      updateContent: async input => ok(makeItem({ ...input, id: input.itemId, version: input.expectedVersion + 1 })),
      updateDeadline: async (input) => {
        calls.updateDeadline += 1
        state.lastUpdateDeadlineInput = input
        // 占位：按契约只改 dueDay 与 version+1（不动状态/归档/排期）；需要其它样本时覆盖此方法。
        return ok({ ...item, dueDay: input.dueDay, version: input.expectedVersion + 1 })
      },
    },
    board: {
      get: async () => {
        calls.getBoard += 1
        return ok(makeSnapshot(TEST_DAY, [card], [item]))
      },
      place: async () => {
        calls.place += 1
        return ok(card)
      },
      move: async () => {
        calls.move += 1
        return ok({ ...card, version: 2 })
      },
      remove: async () => {
        calls.remove += 1
        return ok(undefined)
      },
      placeDocument: async (input) => {
        calls.placeDocument += 1
        state.lastPlaceDocumentInput = input
        // 文档卡：itemId=null、docId=docId（恰一非空）；坐标按入参返回（不夹紧，夹紧由服务端保证）。
        return ok(
          makeCard({
            id: 'doc-card-1',
            boardDay: input.day,
            itemId: null,
            docId: input.docId,
            x: input.x,
            y: input.y,
            w: input.w,
            h: input.h,
          }),
        )
      },
      removeDocument: async (input) => {
        calls.boardRemoveDocument += 1
        state.lastRemoveDocumentInput = input
        return ok(undefined)
      },
      resizeCard: async (input) => {
        calls.resizeCard += 1
        state.lastResizeCardInput = input
        // 占位：按契约只改 w/h 与 version+1（x/y 与目标不变；夹紧由服务端保证，这里原样返回）。
        return ok({ ...card, w: input.w, h: input.h, version: input.expectedVersion + 1 })
      },
    },
    book: {
      create: async (input) => {
        calls.bookCreate += 1
        state.lastCreateBookInput = input
        book = makeBookSummary({
          title: input.title,
          dueDay: input.dueDay ?? null,
          priority: input.priority ?? 0,
        })
        bookChildren.length = 0
        for (const [index, title] of (input.children ?? []).entries()) {
          bookChildren.push(
            makeItem({
              id: `child-${index + 1}`,
              kind: 'child',
              title,
              parentId: book.id,
              trayOrder: 0,
            }),
          )
        }
        return ok(refreshBookSummary())
      },
      addChild: async (input) => {
        calls.bookAddChild += 1
        state.lastAddChildInput = input
        const child = makeItem({
          id: `child-${bookChildren.length + 1}`,
          kind: 'child',
          title: input.title,
          parentId: input.bookId,
          trayOrder: 0,
        })
        bookChildren.push(child)
        refreshBookSummary()
        return ok({ ...child })
      },
      listTray: async () => {
        calls.bookListTray += 1
        return ok([{ ...book }])
      },
      detail: async (bookId) => {
        calls.bookDetail += 1
        state.lastBookDetailId = bookId
        return ok({
          book: { ...book, id: bookId },
          children: bookChildren.map((child) => ({ ...child })),
        })
      },
      confirmDone: async (input) => {
        calls.bookConfirmDone += 1
        state.lastConfirmBookDoneInput = input
        if (input.expectedVersion !== book.version) {
          return fail('STALE_VERSION', '本的版本已变化，请刷新后重试')
        }
        if (input.confirmedRemaining !== book.remainingCount) {
          return fail('STALE_VERSION', '本的完成情况已变化，请刷新后重试')
        }
        book = { ...book, archived: true, version: book.version + 1 }
        return ok({ ...book })
      },
    },
    series: {
      updateTaskRule: async input => ok(input.rule.startDay),
      create: async (input) => {
        calls.seriesCreate += 1
        state.lastCreateRepeatInput = input
        return ok({
          id: 'series-1',
          kind: 'task',
          rule: input.rule,
          ruleLabel: formatRepeatRule(input.rule),
          version: 1,
        })
      },
      skip: async (input) => {
        calls.seriesSkip += 1
        state.lastSkipSeriesInput = input
        return ok(undefined)
      },
      createEvent: async (input) => {
        calls.seriesCreateEvent += 1
        state.lastCreateEventInput = input
        return ok({
          id: 'series-event-1',
          kind: 'event',
          rule: input.rule,
          ruleLabel: formatRepeatRule(input.rule),
          version: 1,
        })
      },
    },
    calendar: {
      recognizeCourses: async () => ok({ monday: '', courses: [] }),
      importCourses: async input => ok({ inserted: 0, skipped: 0, firstDay: input.monday }),
      range: async (input) => {
        calls.calendarRange += 1
        state.lastRangeInput = input
        return ok({
          startDay: input.startDay,
          endDay: input.endDay,
          events: [],
          deadlines: [],
          blocks: [],
        })
      },
      saveEvent: async (input) => {
        calls.calendarSaveEvent += 1
        state.lastSaveEventInput = input
        return ok(
          makeFixedEvent({
            id: input.id ?? 'event-1',
            eventDay: input.eventDay,
            title: input.title,
            description: input.description ?? '',
            allDay: input.allDay,
            startLocal: input.startLocal ?? null,
            endLocal: input.endLocal ?? null,
            version: (input.expectedVersion ?? 0) + 1,
          }),
        )
      },
      deleteEvent: async (input) => {
        calls.calendarDeleteEvent += 1
        state.lastDeleteEventInput = input
        return ok(undefined)
      },
      candidates: async () => {
        calls.calendarCandidates += 1
        // 占位：默认给一个未归档独立任务；p2l 需要更多候选时覆盖此方法。
        return ok([makeSchedulableItem()])
      },
    },
    event: {
      linkCandidates: async () => ok([]),
      linkNote: async () => ok(undefined),
      linkedNotes: async (input) => {
        calls.eventLinkedNotes += 1
        state.lastEventLinkedNotesInput = input
        // 占位：默认无联建便签（合法空数组）；p2w 需要样本时覆盖此方法。
        return ok({ eventId: input.eventId, notes: [] })
      },
      createLinkedNote: async (input) => {
        calls.eventCreateLinkedNote += 1
        state.lastCreateLinkedNoteInput = input
        // 占位：返回一个 plain/task 便签；p2w 需要样本时覆盖。
        return ok(
          makeItem({
            id: `linked-${input.kind}`,
            kind: input.kind,
            title: input.title ?? '',
            bodyMd: input.bodyMd ?? '',
          }),
        )
      },
      unlinkNote: async (input) => {
        calls.eventUnlinkNote += 1
        state.lastUnlinkNoteInput = input
        return ok(undefined)
      },
    },
    block: {
      save: async (input) => {
        calls.blockSave += 1
        state.lastBlockSaveInput = input
        return ok({
          block: makePlanBlock({
            id: input.id ?? 'block-1',
            itemId: input.itemId,
            startLocal: input.startLocal,
            endLocal: input.endLocal,
            version: (input.expectedVersion ?? 0) + 1,
          }),
          overlaps: [],
        })
      },
      delete: async (input) => {
        calls.blockDelete += 1
        state.lastBlockDeleteInput = input
        return ok(undefined)
      },
    },
    document: {
      create: async (input) => {
        calls.documentCreate += 1
        state.lastCreateDocumentInput = input
        return ok(
          makeDocument({ homeDay: input.homeDay, title: input.title.trim(), bodyMd: input.bodyMd }),
        )
      },
      save: async (input) => {
        calls.documentSave += 1
        state.lastSaveDocumentInput = input
        return ok(
          makeDocument({
            id: input.id ?? 'doc-1',
            homeDay: input.homeDay,
            title: input.title.trim(),
            bodyMd: input.bodyMd,
            version: (input.expectedVersion ?? 0) + 1,
          }),
        )
      },
      detail: async (docId) => {
        calls.documentDetail += 1
        // 占位：返回一条历史版本样本；p2m 需要更多版本时覆盖此方法。
        return ok({
          doc: makeDocument({ id: docId }),
          revisions: [
            { docId, version: 1, title: '旧标题', bodyMd: '# 旧正文', savedAt: '2026-12-12T00:00:00.000Z' },
          ],
        })
      },
      archive: async (input) => {
        calls.documentArchive += 1
        state.lastArchiveDocumentInput = input
        return ok(
          makeDocument({
            id: input.id,
            archived: true,
            version: input.expectedVersion + 1,
          }),
        )
      },
    },
    resource: {
      pickAndImport: async () => {
        calls.resourcePickAndImport += 1
        // 占位：默认返回一个新建文件资源（deduped=false）；p2o 需要去重样本时覆盖此方法。
        return ok([{ resource: makeResource(), deduped: false }])
      },
      addUrl: async (input) => {
        calls.resourceAddUrl += 1
        state.lastAddUrlInput = input
        return ok(
          makeResource({
            id: 'resource-url-1',
            kind: 'url',
            name: input.name,
            sizeBytes: null,
            mediaType: null,
            canonicalUrl: input.url,
          }),
        )
      },
      list: async (input) => {
        calls.resourceList += 1
        state.lastResourceListInput = input
        return ok([makeResource()])
      },
      search: async (input) => {
        calls.resourceSearch += 1
        state.lastSearchInput = input
        // 占位：默认一条名称命中；p2p 需要正文命中样本时覆盖此方法（matchedIn/snippet 按需传）。
        return ok([makeSearchHit()])
      },
      listLinks: async (input) => {
        calls.resourceListLinks += 1
        state.lastListLinksInput = input
        // 占位：默认零引用；p2p 需要引用/归档样本时覆盖此方法或改成返回 [makeResourceLink()]。
        return ok([] as ResourceLinkDto[])
      },
      link: async (input) => {
        calls.resourceLink += 1
        state.lastLinkInput = input
        return ok(undefined)
      },
      unlink: async (input) => {
        calls.resourceUnlink += 1
        state.lastUnlinkInput = input
        return ok(undefined)
      },
      delete: async (input) => {
        calls.resourceDelete += 1
        state.lastDeleteResourceInput = input
        // 占位：默认零引用可删；p2p 需要 REFERENCED 样本时覆盖此方法返回 fail('REFERENCED', …, 影响清单)。
        return ok(undefined)
      },
      listForItem: async (input) => {
        calls.resourceListForItem += 1
        state.lastResourceListForItemInput = input
        // 占位：默认无关联资源（合法空数组）；p2u 需要样本时覆盖此方法。
        return ok([] as ResourceDto[])
      },
      export: async () => ok(true),
      open: async (input) => {
        calls.resourceOpen += 1
        state.lastResourceOpenInput = input
        // 占位：默认打开成功；需要 IO_FAILED/INVALID_INPUT 样本时覆盖此方法。
        return ok(undefined)
      },
    },
    timer: {
      get: async () => {
        calls.timerGet += 1
        return ok(makeTimerSnapshot())
      },
      start: async () => {
        calls.timerStart += 1
        return ok(makeTimerSnapshot({ state: 'running' }))
      },
      pause: async () => {
        calls.timerPause += 1
        return ok(makeTimerSnapshot({ state: 'paused' }))
      },
      resume: async () => {
        calls.timerResume += 1
        return ok(makeTimerSnapshot({ state: 'running' }))
      },
      stop: async () => {
        calls.timerStop += 1
        return ok(makeTimerSnapshot())
      },
      skip: async () => {
        calls.timerSkip += 1
        return ok(makeTimerSnapshot())
      },
      setDurations: async (input) => {
        calls.timerSetDurations += 1
        state.lastTimerDurationsInput = input
        return ok(makeTimerSnapshot({ focusMin: input.focusMin, restMin: input.restMin }))
      },
      setToggles: async (input) => {
        calls.timerSetToggles += 1
        state.lastTimerTogglesInput = input
        return ok(
          makeTimerSnapshot({
            ...(input.soundEnabled === undefined ? {} : { soundEnabled: input.soundEnabled }),
            ...(input.animationEnabled === undefined ? {} : { animationEnabled: input.animationEnabled }),
          }),
        )
      },
    },
    ai: {
      state: async () => {
        calls.aiState += 1
        return ok(makeAiState())
      },
      send: async (input) => {
        calls.aiSend += 1
        state.lastAiSendInput = input
        // 占位：默认回一条 assistant 消息、无计划；p2s 需要计划/失败样本时覆盖此方法。
        return ok({
          userMessage: makeChatMessage({ role: 'user', body: input.text }),
          replies: [makeChatMessage({ role: 'assistant', body: '收到。' })],
          plan: null,
        } satisfies AiSendResult)
      },
      confirm: async (input) => {
        calls.aiConfirm += 1
        state.lastAiConfirmInput = input
        return ok(makeAiPlan())
      },
      cancelStep: async (input) => {
        calls.aiCancelStep += 1
        state.lastAiCancelStepInput = input
        return ok(makeAiPlan())
      },
      retryStep: async (input) => {
        calls.aiRetryStep += 1
        state.lastAiRetryStepInput = input
        return ok(makeAiPlan())
      },
      clearSession: async () => {
        calls.aiClearSession += 1
        return ok(undefined)
      },
      retryMessage: async (input) => {
        calls.aiRetryMessage += 1
        state.lastAiRetryMessageInput = input
        return ok({ replies: [makeChatMessage({ role: 'assistant', body: '重试成功。' })] })
      },
      brief: async () => {
        calls.aiBrief += 1
        return ok(makeDailyBrief())
      },
      setApiKey: async (input) => {
        calls.aiSetApiKey += 1
        state.lastAiSetApiKeyInput = input
        // 注意：替身不存 Key 明文，只记录入参并返回 configured（Key 不进 DTO/日志的原则同主进程）。
        return ok({ configured: true })
      },
      keyStatus: async () => {
        calls.aiKeyStatus += 1
        return ok({ configured: false, model: null } satisfies AiKeyStatusDto)
      },
      clearApiKey: async () => {
        calls.aiClearApiKey += 1
        return ok(undefined)
      },
      memoryList: async () => {
        calls.aiMemoryList += 1
        return ok([makeMemory()])
      },
      memoryAdd: async (input) => {
        calls.aiMemoryAdd += 1
        state.lastMemoryAddInput = input
        return ok(makeMemory({ text: input.text, topic: input.topic }))
      },
      memoryUpdate: async (input) => {
        calls.aiMemoryUpdate += 1
        state.lastMemoryUpdateInput = input
        return ok(makeMemory({ id: input.id, text: input.text }))
      },
      memoryRemove: async (input) => {
        calls.aiMemoryRemove += 1
        state.lastMemoryRemoveInput = input
        return ok(undefined)
      },
      memoryClear: async () => {
        calls.aiMemoryClear += 1
        return ok(undefined)
      },
      memoryConfirmCandidate: async (input) => {
        calls.aiMemoryConfirmCandidate += 1
        state.lastMemoryConfirmCandidateInput = input
        return ok(makeMemory({ id: input.id }))
      },
      memorySkipCandidate: async (input) => {
        calls.aiMemorySkipCandidate += 1
        state.lastMemorySkipCandidateInput = input
        return ok(undefined)
      },
    },
    zone: {
      list: async (input) => {
        calls.zoneList += 1
        state.lastZoneListInput = input
        // 占位：默认该日无分区（合法空数组）；p2x 需要样本时覆盖此方法。
        return ok([] as ZoneDto[])
      },
      replaceDay: async (input) => {
        calls.zoneReplaceDay += 1
        state.lastZoneReplaceDayInput = input
        // 占位：按入参生成带 id 的分区（zOrder 按顺序）；p2x 需要样本时覆盖。
        return ok(
          input.zones.map((zone, index) => ({
            id: `zone-${index + 1}`,
            day: input.day,
            zOrder: index,
            ...zone,
          })),
        )
      },
    },
    preset: {
      list: async () => {
        calls.presetList += 1
        return ok([makeZonePreset()])
      },
      save: async (input) => {
        calls.presetSave += 1
        state.lastPresetSaveInput = input
        return ok(makeZonePreset({ name: input.name, zones: input.zones }))
      },
      remove: async (input) => {
        calls.presetRemove += 1
        state.lastPresetRemoveInput = input
        return ok(undefined)
      },
      applyToDay: async (input) => {
        calls.presetApplyToDay += 1
        state.lastPresetApplyToDayInput = input
        return ok([] as ZoneDto[])
      },
    },
    settings: {
      get: async () => {
        calls.settingsGet += 1
        return ok({ defaultPresetId: null })
      },
      setCloseToTray: async () => ok(undefined),
      setDefaultPreset: async (input) => {
        calls.settingsSetDefaultPreset += 1
        state.lastSetDefaultPresetInput = input
        return ok(undefined)
      },
    },
    decor: {
      list: async (input) => {
        calls.decorList += 1
        state.lastDecorListInput = input
        // 占位：默认无装饰（合法空数组）；p2x 需要样本时覆盖此方法。
        return ok([] as DecorEntryDto[])
      },
      pickImage: async () => {
        calls.decorPickImage += 1
        // 占位：返回一个合法 PickedImageDto；p2x 需要样本时覆盖。
        return ok(makePickedImage())
      },
      saveToday: async (input) => {
        calls.decorSaveToday += 1
        state.lastDecorSaveTodayInput = input
        return ok(
          input.entries.map((entry) => ({
            ...entry,
            url: `asset://${'a'.repeat(64)}.png`,
            zOrder: 0,
          })),
        )
      },
    },
  }
  return { api, calls, state }
}

/** 子任务替身（默认挂到 book-1）。 */
export function makeChild(overrides: Partial<ItemDto> = {}): ItemDto {
  return makeItem({ kind: 'child', parentId: 'book-1', trayOrder: 0, ...overrides })
}

/** 可注入行为/结果的 BoardDataSource 替身；store 与详情面板测试用。 */
export class FakeBoardSource implements BoardDataSource {
  todayValue: Day = TEST_DAY
  board: BoardViewData = { day: TEST_DAY, cards: [], itemsById: {} }
  tray: ItemDto[] = []
  bookTray: BookSummaryDto[] = []
  bookDetailResult: BookDetailDto = { book: makeBookSummary(), children: [] }
  detailResult: ItemDetailDto = makeDetail()
  archivedResult: ArchivedItemsDto = { items: [], books: [] }
  documents: DocumentDto[] = []
  documentDetailResult: DocumentDetailDto | null = null
  readonly calls = {
    today: 0,
    createPlainNote: 0,
    createTask: 0,
    listTray: 0,
    getBoard: 0,
    place: 0,
    move: 0,
    remove: 0,
    transition: 0,
    record: 0,
    detail: 0,
    updateDeadline: 0,
    resizeCard: 0,
    listArchived: 0,
    bookCreate: 0,
    bookAddChild: 0,
    bookListTray: 0,
    bookDetail: 0,
    bookConfirmDone: 0,
    seriesCreate: 0,
    seriesSkip: 0,
    restore: 0,
    delete: 0,
    documentCreate: 0,
    documentSave: 0,
    documentDetail: 0,
    documentArchive: 0,
    placeDocument: 0,
    removeDocument: 0,
  }
  todayImpl: (() => Promise<Day>) | null = null
  createImpl: (() => Promise<ItemDto>) | null = null
  createTaskImpl: ((input: CreateTaskInput) => Promise<ItemDto>) | null = null
  createBookImpl: ((input: CreateBookInput) => Promise<BookSummaryDto>) | null = null
  addBookChildImpl: ((input: AddChildInput) => Promise<ItemDto>) | null = null
  getBoardImpl: (() => Promise<BoardViewData>) | null = null
  moveImpl: ((input: MoveCardInput) => Promise<BoardCardDto>) | null = null
  resizeCardImpl:
    | ((input: { cardId: string; w: number; h: number; expectedVersion: number }) => Promise<BoardCardDto>)
    | null = null
  lastResizeCardInput: { cardId: string; w: number; h: number; expectedVersion: number } | null = null
  placeImpl: ((itemId: string) => Promise<BoardCardDto>) | null = null
  removeImpl: (() => Promise<void>) | null = null
  transitionImpl: ((input: TransitionInput) => Promise<TransitionResult>) | null = null
  recordImpl: ((input: WorkLogInput) => Promise<RecordResult>) | null = null
  detailImpl: ((itemId: string) => Promise<ItemDetailDto>) | null = null
  updateDeadlineImpl: ((input: UpdateDeadlineInput) => Promise<ItemDto>) | null = null
  lastUpdateDeadlineInput: UpdateDeadlineInput | null = null
  listArchivedImpl: (() => Promise<ArchivedItemsDto>) | null = null
  restoreImpl: ((input: RestoreInput) => Promise<RestoreResult>) | null = null
  deleteImpl: ((input: DeleteInput) => Promise<void>) | null = null
  bookDetailImpl: ((bookId: string) => Promise<BookDetailDto>) | null = null
  confirmBookDoneImpl: ((input: ConfirmBookDoneInput) => Promise<BookSummaryDto>) | null = null
  createRepeatImpl: ((input: CreateRepeatInput) => Promise<SeriesDto>) | null = null
  skipRepeatImpl: ((input: { seriesId: string; originDay: Day }) => Promise<void>) | null = null
  /** 最近一次 createTask / transition / record / book 命令的入参；用来断言 payload 形状。 */
  lastCreateTaskInput: CreateTaskInput | null = null
  lastTransitionInput: TransitionInput | null = null
  lastRecordInput: WorkLogInput | null = null
  lastCreateBookInput: CreateBookInput | null = null
  lastAddChildInput: AddChildInput | null = null
  lastBookDetailId: string | null = null
  lastConfirmBookDoneInput: ConfirmBookDoneInput | null = null
  lastCreateRepeatInput: CreateRepeatInput | null = null
  lastSkipRepeatInput: { seriesId: string; originDay: Day } | null = null
  lastRestoreInput: RestoreInput | null = null
  lastDeleteInput: DeleteInput | null = null
  lastBoardDay: Day | null = null
  lastArchiveDocumentInput: { id: string; expectedVersion: number } | null = null
  lastPlaceDocumentInput: { day: Day; docId: string; x: number; y: number; w: number; h: number } | null =
    null
  lastRemoveDocumentInput: { day: Day; docId: string } | null = null

  async today(): Promise<Day> {
    this.calls.today += 1
    if (this.todayImpl) return this.todayImpl()
    return this.todayValue
  }

  async createPlainNote(): Promise<ItemDto> {
    this.calls.createPlainNote += 1
    if (this.createImpl) return this.createImpl()
    return makeItem()
  }

  async createTask(input: CreateTaskInput): Promise<ItemDto> {
    this.calls.createTask += 1
    this.lastCreateTaskInput = input
    if (this.createTaskImpl) return this.createTaskImpl(input)
    return makeItem({
      kind: 'task',
      title: input.title,
      bodyMd: input.bodyMd ?? '',
      dueDay: input.dueDay ?? null,
      priority: input.priority ?? 0,
      estimateMin: input.estimateMin ?? null,
    })
  }

  async listTray(): Promise<ItemDto[]> {
    this.calls.listTray += 1
    return this.tray
  }

  async getBoard(day: Day = TEST_DAY): Promise<BoardViewData> {
    this.calls.getBoard += 1
    this.lastBoardDay = day
    if (this.getBoardImpl) return this.getBoardImpl()
    return this.board
  }

  async place(input: PlaceCardInput): Promise<BoardCardDto> {
    this.calls.place += 1
    if (this.placeImpl) return this.placeImpl(input.itemId)
    return makeCard({ itemId: input.itemId })
  }

  async move(input: MoveCardInput): Promise<BoardCardDto> {
    this.calls.move += 1
    if (this.moveImpl) return this.moveImpl(input)
    return makeCard({ x: input.x, y: input.y, version: input.expectedVersion + 1 })
  }

  async resizeCard(input: {
    cardId: string
    w: number
    h: number
    expectedVersion: number
  }): Promise<BoardCardDto> {
    this.calls.resizeCard += 1
    this.lastResizeCardInput = input
    if (this.resizeCardImpl) return this.resizeCardImpl(input)
    const current =
      this.board.cards.find((card) => card.id === input.cardId) ?? makeCard({ id: input.cardId })
    const updated = makeCard({
      ...current,
      w: input.w,
      h: input.h,
      version: input.expectedVersion + 1,
    })
    return updated
  }

  async remove(): Promise<void> {
    this.calls.remove += 1
    if (this.removeImpl) return this.removeImpl()
  }

  /** 默认：写入一条 change 并把板面事项切到目标状态，便于断言“操作后重新拉快照”。 */
  async transition(input: TransitionInput): Promise<TransitionResult> {
    this.calls.transition += 1
    this.lastTransitionInput = input
    if (this.transitionImpl) return this.transitionImpl(input)

    const current = this.board.itemsById[input.itemId]
    const nextVersion = input.expectedVersion + 1
    const change = makeChange({
      id: `change-${this.calls.transition}`,
      itemId: input.itemId,
      effectiveDay: input.effectiveDay,
      seq: this.calls.transition,
      fromState: current?.statusOnDay ?? 'pending',
      toState: input.target,
      reversesId: input.target === 'pending' ? 'change-previous' : null,
    })
    if (current) {
      this.board.itemsById[input.itemId] = {
        ...current,
        status: input.target,
        statusOnDay: input.target,
        statusChangeDay: input.effectiveDay,
        // 与 P1g 对齐：重复实例 archived 恒为 false。
        archived:
          current.kind === 'repeat'
            ? false
            : input.target === 'done' || input.target === 'cancelled',
        version: nextVersion,
      }
    }
    const item = toItemDto(
      this.board.itemsById[input.itemId] ??
        makeBoardItem({ id: input.itemId, status: input.target, statusOnDay: input.target }),
    )
    this.detailResult = {
      ...this.detailResult,
      item,
      changes: [...this.detailResult.changes, change],
    }
    return { item, change }
  }

  /** 默认：追加一条投入并更新详情结果（totals 现算）。 */
  async record(input: WorkLogInput): Promise<RecordResult> {
    this.calls.record += 1
    this.lastRecordInput = input
    if (this.recordImpl) return this.recordImpl(input)

    const workLog = makeWorkLog({
      id: `work-log-${this.calls.record}`,
      itemId: input.itemId,
      workDay: input.workDay,
      minutes: input.minutes ?? null,
      activity: input.activity ?? '',
      outcome: input.outcome ?? '',
      difficulty: input.difficulty ?? '',
      nextStep: input.nextStep ?? '',
      createdAt: `2026-12-12T00:00:0${this.calls.record}.000Z`,
    })
    const workLogs = [...this.detailResult.workLogs, workLog]
    const totals = {
      actualMin: workLogs.reduce((sum, log) => sum + (log.minutes ?? 0), 0),
      workLogCount: workLogs.length,
      // 值 = 0；为什么暂不完整：替身未模拟 plan_block；
      // 谁替换：P2v 需要已安排时长样本时覆盖，删除本占位（p0ac 兼容补丁）。
      plannedMin: 0,
    }
    this.detailResult = { ...this.detailResult, workLogs, totals }
    return { workLog, totals }
  }

  async detail(itemId: string): Promise<ItemDetailDto> {
    this.calls.detail += 1
    if (this.detailImpl) return this.detailImpl(itemId)
    return {
      ...this.detailResult,
      item: { ...this.detailResult.item, id: itemId },
    }
  }

  async updateContent(input: UpdateContentInput): Promise<ItemDto> {
    return makeItem({ ...input, id: input.itemId, version: input.expectedVersion + 1 })
  }

  async updateDeadline(input: UpdateDeadlineInput): Promise<ItemDto> {
    this.calls.updateDeadline += 1
    this.lastUpdateDeadlineInput = input
    if (this.updateDeadlineImpl) return this.updateDeadlineImpl(input)
    const current = this.board.itemsById[input.itemId] ?? this.detailResult.item
    const updated: BoardItemDto = {
      ...current,
      dueDay: input.dueDay,
      version: input.expectedVersion + 1,
    }
    this.board = {
      ...this.board,
      itemsById: { ...this.board.itemsById, [input.itemId]: updated },
    }
    this.detailResult = { ...this.detailResult, item: updated }
    return { ...updated }
  }

  async listArchived(): Promise<ArchivedItemsDto> {
    this.calls.listArchived += 1
    if (this.listArchivedImpl) return this.listArchivedImpl()
    return this.archivedResult
  }

  /** 默认：从 archivedResult 移除并返回 archived=false（change=null）。 */
  async restore(input: RestoreInput): Promise<RestoreResult> {
    this.calls.restore += 1
    this.lastRestoreInput = input
    if (this.restoreImpl) return this.restoreImpl(input)
    const archivedItem = this.archivedResult.items.find((item) => item.id === input.itemId)
    this.archivedResult = {
      items: this.archivedResult.items.filter((item) => item.id !== input.itemId),
      books: this.archivedResult.books,
    }
    return {
      item: {
        ...(archivedItem ?? makeItem({ id: input.itemId })),
        archived: false,
        version: input.expectedVersion + 1,
      },
      change: null,
    }
  }

  /** 默认：从 archivedResult 移除事项或本。 */
  async delete(input: DeleteInput): Promise<void> {
    this.calls.delete += 1
    this.lastDeleteInput = input
    if (this.deleteImpl) return this.deleteImpl(input)
    this.archivedResult = {
      items: this.archivedResult.items.filter((item) => item.id !== input.itemId),
      books: this.archivedResult.books.filter((book) => book.id !== input.itemId),
    }
  }

  async listBookTray(): Promise<BookSummaryDto[]> {
    this.calls.bookListTray += 1
    return this.bookTray
  }

  async documentCreate(input: SaveDocumentInput): Promise<DocumentDto> {
    this.calls.documentCreate += 1
    const document = makeDocument({
      homeDay: input.homeDay,
      title: input.title.trim(),
      bodyMd: input.bodyMd,
    })
    this.documents.push(document)
    return { ...document }
  }

  async documentSave(input: SaveDocumentInput): Promise<DocumentDto> {
    this.calls.documentSave += 1
    const existing = this.documents.find((document) => document.id === input.id) ?? makeDocument()
    const updated: DocumentDto = {
      ...existing,
      title: input.title.trim(),
      bodyMd: input.bodyMd,
      version: existing.version + 1,
    }
    this.documents = [...this.documents.filter((document) => document.id !== updated.id), updated]
    return { ...updated }
  }

  async documentDetail(docId: string): Promise<DocumentDetailDto> {
    this.calls.documentDetail += 1
    const stored = this.documents.find((candidate) => candidate.id === docId)
    if (stored) return { doc: { ...stored }, revisions: [] }
    if (this.documentDetailResult !== null) return this.documentDetailResult
    const document = makeDocument({ id: docId })
    return { doc: { ...document }, revisions: [] }
  }

  async documentArchive(input: { id: string; expectedVersion: number }): Promise<DocumentDto> {
    this.calls.documentArchive += 1
    this.lastArchiveDocumentInput = input
    const existing = this.documents.find((document) => document.id === input.id) ?? makeDocument({ id: input.id })
    const updated: DocumentDto = {
      ...existing,
      archived: true,
      version: existing.version + 1,
    }
    this.documents = [...this.documents.filter((document) => document.id !== updated.id), updated]
    return { ...updated }
  }

  async placeDocument(input: {
    day: Day
    docId: string
    x: number
    y: number
    w: number
    h: number
  }): Promise<BoardCardDto> {
    this.calls.placeDocument += 1
    this.lastPlaceDocumentInput = input
    const card = makeCard({
      boardDay: input.day,
      itemId: null,
      docId: input.docId,
      x: input.x,
      y: input.y,
      w: input.w,
      h: input.h,
    })
    this.board = { ...this.board, day: input.day, cards: [...this.board.cards, card] }
    return card
  }

  async removeDocument(input: { day: Day; docId: string }): Promise<void> {
    this.calls.removeDocument += 1
    this.lastRemoveDocumentInput = input
    this.board = {
      ...this.board,
      cards: this.board.cards.filter(
        (card) => !(card.boardDay === input.day && card.docId === input.docId),
      ),
    }
  }

  /** 默认：建本并把快速列表子任务放进本详情（计数按子任务现算）。 */
  async createBook(input: CreateBookInput): Promise<BookSummaryDto> {
    this.calls.bookCreate += 1
    this.lastCreateBookInput = input
    if (this.createBookImpl) return this.createBookImpl(input)
    const children = (input.children ?? []).map((title, index) =>
      makeChild({ id: `child-${index + 1}`, title, parentId: 'book-1' }),
    )
    const book = makeBookSummary({
      title: input.title,
      bodyMd: input.bodyMd ?? '',
      dueDay: input.dueDay ?? null,
      priority: input.priority ?? 0,
      childCount: children.length,
      remainingCount: children.length,
      trayOrder: this.bookTray.length + 1,
    })
    this.bookDetailResult = { book, children }
    this.bookTray = [...this.bookTray, book]
    return book
  }

  async addBookChild(input: AddChildInput): Promise<ItemDto> {
    this.calls.bookAddChild += 1
    this.lastAddChildInput = input
    if (this.addBookChildImpl) return this.addBookChildImpl(input)
    const child = makeChild({
      id: `child-${this.bookDetailResult.children.length + 1}`,
      title: input.title,
      parentId: input.bookId,
    })
    const children = [...this.bookDetailResult.children, child]
    this.bookDetailResult = {
      book: {
        ...this.bookDetailResult.book,
        childCount: children.length,
        remainingCount: children.filter(
          (item) => item.status === 'pending' || item.status === 'in_progress',
        ).length,
      },
      children,
    }
    return child
  }

  async bookDetail(bookId: string): Promise<BookDetailDto> {
    this.calls.bookDetail += 1
    this.lastBookDetailId = bookId
    if (this.bookDetailImpl) return this.bookDetailImpl(bookId)
    return {
      book: { ...this.bookDetailResult.book, id: bookId },
      children: this.bookDetailResult.children.map((child) => ({ ...child })),
    }
  }

  async confirmBookDone(input: ConfirmBookDoneInput): Promise<BookSummaryDto> {
    this.calls.bookConfirmDone += 1
    this.lastConfirmBookDoneInput = input
    if (this.confirmBookDoneImpl) return this.confirmBookDoneImpl(input)
    const archived = {
      ...this.bookDetailResult.book,
      archived: true,
      version: input.expectedVersion + 1,
    }
    this.bookDetailResult = { ...this.bookDetailResult, book: archived }
    this.bookTray = this.bookTray.filter((book) => book.id !== input.bookId)
    return archived
  }

  /** 默认：返回一条 series（规则标签用 shared 纯函数现算），不模拟物化。 */
  async updateTaskRule(input: UpdateTaskRuleInput): Promise<Day> { return input.rule.startDay }

  async createRepeat(input: CreateRepeatInput): Promise<SeriesDto> {
    this.calls.seriesCreate += 1
    this.lastCreateRepeatInput = input
    if (this.createRepeatImpl) return this.createRepeatImpl(input)
    return {
      id: 'series-1',
      kind: 'task',
      rule: input.rule,
      ruleLabel: formatRepeatRule(input.rule),
      version: 1,
    }
  }

  /** 默认：跳过成功（记录入参即可）。 */
  async skipRepeat(input: { seriesId: string; originDay: Day }): Promise<void> {
    this.calls.seriesSkip += 1
    this.lastSkipRepeatInput = input
    if (this.skipRepeatImpl) return this.skipRepeatImpl(input)
  }
}

/** 截止提醒替身（默认未完成）。 */
export function makeDeadline(overrides: Partial<DeadlineDto> = {}): DeadlineDto {
  return {
    itemId: 'item-1',
    dueDay: TEST_DAY,
    title: '替身截止任务',
    kind: 'task',
    statusOnDay: 'pending',
    ...overrides,
  }
}

/** 便于测试构造某日状态不同的板面事项。 */
export function makeBoardItemOnDay(
  item: ItemDto,
  day: Day,
  statusOnDay: TaskStatus,
  statusChangeDay: Day | null = day,
): BoardItemDto {
  return {
    ...item,
    statusOnDay,
    statusChangeDay,
    parentTitle: null,
    // 非重复实例没有规则标签；重复实例用例请显式传 repeatLabel。
    repeatLabel: null,
  }
}

/** 可注入行为/结果的日历数据源替身。 */
export class FakeCalendarSource implements CalendarDataSource {
  rangeResult: CalendarRangeDto = {
    startDay: TEST_DAY,
    endDay: TEST_DAY,
    events: [],
    deadlines: [],
    blocks: [],
  }
  readonly calls = {
    range: 0,
    candidates: 0,
    saveEvent: 0,
    deleteEvent: 0,
    createEventSeries: 0,
    skipEventOccurrence: 0,
    saveBlock: 0,
    deleteBlock: 0,
    linkedNotes: 0,
    createLinkedNote: 0,
    unlinkNote: 0,
  }
  rangeImpl: ((input: { startDay: Day; endDay: Day }) => Promise<CalendarRangeDto>) | null = null
  candidatesResult: SchedulableItemDto[] = []
  saveEventImpl: ((input: SaveEventInput) => Promise<FixedEventDto>) | null = null
  deleteEventImpl: ((input: { id: string; expectedVersion: number }) => Promise<void>) | null = null
  createEventSeriesImpl:
    | ((input: CreateEventSeriesInput) => Promise<SeriesDto>)
    | null = null
  skipEventOccurrenceImpl:
    | ((input: { seriesId: string; originDay: Day }) => Promise<void>)
    | null = null
  saveBlockImpl: ((input: SaveBlockInput) => Promise<SaveBlockResult>) | null = null
  deleteBlockImpl: ((input: { id: string; expectedVersion: number }) => Promise<void>) | null = null
  linkedNotesResult: ItemDto[] = []
  lastLinkedNotesInput: { eventId: string } | null = null
  lastCreateLinkedNoteInput: CreateLinkedNoteInput | null = null
  lastUnlinkNoteInput: { eventId: string; itemId: string } | null = null
  lastRangeInput: { startDay: Day; endDay: Day } | null = null
  lastSaveEventInput: SaveEventInput | null = null
  lastDeleteEventInput: { id: string; expectedVersion: number } | null = null
  lastCreateEventSeriesInput: CreateEventSeriesInput | null = null
  lastSkipEventOccurrenceInput: { seriesId: string; originDay: Day } | null = null
  lastSaveBlockInput: SaveBlockInput | null = null
  lastDeleteBlockInput: { id: string; expectedVersion: number } | null = null
  /** 保存块默认返回的冲突；测试按需设置。 */
  overlapsOnSave: BlockOverlapDto[] = []

  async range(input: { startDay: Day; endDay: Day }): Promise<CalendarRangeDto> {
    this.calls.range += 1
    this.lastRangeInput = input
    if (this.rangeImpl) return this.rangeImpl(input)
    return { ...this.rangeResult, startDay: input.startDay, endDay: input.endDay }
  }

  async candidates(): Promise<SchedulableItemDto[]> {
    this.calls.candidates += 1
    return this.candidatesResult
  }

  async createEventSeries(input: CreateEventSeriesInput): Promise<SeriesDto> {
    this.calls.createEventSeries += 1
    this.lastCreateEventSeriesInput = input
    if (this.createEventSeriesImpl) return this.createEventSeriesImpl(input)
    return {
      id: 'series-event-new',
      kind: 'event',
      rule: input.rule,
      ruleLabel: '每周一',
      version: 1,
    }
  }

  async skipEventOccurrence(input: { seriesId: string; originDay: Day }): Promise<void> {
    this.calls.skipEventOccurrence += 1
    this.lastSkipEventOccurrenceInput = input
    if (this.skipEventOccurrenceImpl) return this.skipEventOccurrenceImpl(input)
  }

  async saveEvent(input: SaveEventInput): Promise<FixedEventDto> {
    this.calls.saveEvent += 1
    this.lastSaveEventInput = input
    if (this.saveEventImpl) return this.saveEventImpl(input)
    return makeFixedEvent({
      id: input.id ?? 'event-new',
      eventDay: input.eventDay,
      title: input.title,
      description: input.description ?? '',
      allDay: input.allDay,
      startLocal: input.startLocal ?? null,
      endLocal: input.endLocal ?? null,
      version: (input.expectedVersion ?? 0) + 1,
    })
  }

  async deleteEvent(input: { id: string; expectedVersion: number }): Promise<void> {
    this.calls.deleteEvent += 1
    this.lastDeleteEventInput = input
    if (this.deleteEventImpl) return this.deleteEventImpl(input)
  }

  async saveBlock(input: SaveBlockInput): Promise<SaveBlockResult> {
    this.calls.saveBlock += 1
    this.lastSaveBlockInput = input
    if (this.saveBlockImpl) return this.saveBlockImpl(input)
    return {
      block: makePlanBlock({
        id: input.id ?? 'block-new',
        itemId: input.itemId,
        startLocal: input.startLocal,
        endLocal: input.endLocal,
        version: (input.expectedVersion ?? 0) + 1,
      }),
      overlaps: this.overlapsOnSave,
    }
  }

  async deleteBlock(input: { id: string; expectedVersion: number }): Promise<void> {
    this.calls.deleteBlock += 1
    this.lastDeleteBlockInput = input
    if (this.deleteBlockImpl) return this.deleteBlockImpl(input)
  }

  linkChoices: ItemDto[] = []
  async linkCandidates() { return this.linkChoices }
  async linkNote(input: { itemId: string }) {
    const choice = this.linkChoices.find(item => item.id === input.itemId)
    if (choice) this.linkedNotesResult.push(choice)
  }
  async linkedNotes(input: { eventId: string }): Promise<LinkedNotesDto> {
    this.calls.linkedNotes += 1
    this.lastLinkedNotesInput = input
    return { eventId: input.eventId, notes: this.linkedNotesResult }
  }

  async createLinkedNote(input: CreateLinkedNoteInput): Promise<ItemDto> {
    this.calls.createLinkedNote += 1
    this.lastCreateLinkedNoteInput = input
    const note = makeItem({
      id: `linked-${input.kind}`,
      kind: input.kind,
      title: input.kind === 'task' ? (input.title ?? '') : '',
      bodyMd: input.bodyMd ?? '',
    })
    this.linkedNotesResult = [...this.linkedNotesResult, note]
    return note
  }

  async unlinkNote(input: { eventId: string; itemId: string }): Promise<void> {
    this.calls.unlinkNote += 1
    this.lastUnlinkNoteInput = input
    this.linkedNotesResult = this.linkedNotesResult.filter((note) => note.id !== input.itemId)
  }
}

/** 可注入结果的资源库数据源替身。 */
export class FakeResourceSource implements ResourceDataSource {
  listResult: ResourceDto[] = []
  searchResult: ResourceSearchHitDto[] = []
  importResult: ImportedResourceDto[] = []
  listLinksResult: ResourceLinkDto[] = []
  listForItemResult: ResourceDto[] = []
  readonly calls = {
    pickAndImport: 0,
    addUrl: 0,
    list: 0,
    search: 0,
    listLinks: 0,
    listForItem: 0,
    open: 0,
    link: 0,
    unlink: 0,
    delete: 0,
  }
  lastListInput: { filter?: ResourceFilter; query?: string } | null = null
  lastSearchInput: { query: string; filter?: ResourceFilter } | null = null
  lastListLinksInput: { resourceId: string } | null = null
  lastListForItemInput: { itemId: string } | null = null
  lastOpenInput: { resourceId: string } | null = null
  lastAddUrlInput: { name: string; url: string } | null = null
  lastLinkInput: LinkResourceInput | null = null
  lastUnlinkInput: LinkResourceInput | null = null
  lastDeleteInput: { resourceId: string; expectedVersion?: number } | null = null
  deleteImpl: ((input: { resourceId: string; expectedVersion?: number }) => Promise<void>) | null =
    null

  async pickAndImport(): Promise<ImportedResourceDto[]> {
    this.calls.pickAndImport += 1
    return this.importResult
  }

  async addUrl(input: { name: string; url: string }): Promise<ResourceDto> {
    this.calls.addUrl += 1
    this.lastAddUrlInput = input
    return makeResource({
      id: 'resource-url-new',
      kind: 'url',
      name: input.name,
      sizeBytes: null,
      mediaType: null,
      canonicalUrl: input.url,
      docId: null,
    })
  }

  async list(input: { filter?: ResourceFilter; query?: string }): Promise<ResourceDto[]> {
    this.calls.list += 1
    this.lastListInput = input
    return this.listResult
  }

  async search(input: {
    query: string
    filter?: ResourceFilter
  }): Promise<ResourceSearchHitDto[]> {
    this.calls.search += 1
    this.lastSearchInput = input
    return this.searchResult
  }

  async listLinks(input: { resourceId: string }): Promise<ResourceLinkDto[]> {
    this.calls.listLinks += 1
    this.lastListLinksInput = input
    return this.listLinksResult
  }

  async listForItem(input: { itemId: string }): Promise<ResourceDto[]> {
    this.calls.listForItem += 1
    this.lastListForItemInput = input
    return this.listForItemResult
  }

  async export(): Promise<boolean> {
    return true
  }
  async open(input: { resourceId: string }): Promise<void> {
    this.calls.open += 1
    this.lastOpenInput = input
  }

  async link(input: LinkResourceInput): Promise<void> {
    this.calls.link += 1
    this.lastLinkInput = input
  }

  async unlink(input: LinkResourceInput): Promise<void> {
    this.calls.unlink += 1
    this.lastUnlinkInput = input
  }

  async delete(input: { resourceId: string; expectedVersion?: number }): Promise<void> {
    this.calls.delete += 1
    this.lastDeleteInput = input
    if (this.deleteImpl) return this.deleteImpl(input)
    this.listResult = this.listResult.filter((resource) => resource.id !== input.resourceId)
  }
}

/**
 * AI 数据源替身：默认已配置 Key、空会话、一条记忆、一条简报；命令默认只记调用，
 * 需要结果的用例通过 result 字段或 Impl 覆盖。
 */
export class FakeAiSource implements AiDataSource {
  stateResult: AiStateDto = makeAiState({ memories: [makeMemory()] })
  briefResult: DailyBriefDto = makeDailyBrief({
    message: makeChatMessage({ id: 'brief-1', body: '今天先完成复习。' }),
  })
  keyStatusResult: AiKeyStatusDto = { configured: true, model: 'deepseek-chat' }
  sendResult: AiSendResult = {
    userMessage: makeChatMessage({ id: 'user-1', seq: 1, role: 'user', body: '你好' }),
    replies: [makeChatMessage({ id: 'assistant-1', seq: 2, role: 'assistant', body: '收到。' })],
    plan: null,
  }
  nextPlan: AiPlanDto = makeAiPlan()
  readonly calls = {
    state: 0,
    send: 0,
    confirm: 0,
    cancelStep: 0,
    retryStep: 0,
    clearSession: 0,
    retryMessage: 0,
    brief: 0,
    setApiKey: 0,
    keyStatus: 0,
    clearApiKey: 0,
    memoryList: 0,
    memoryAdd: 0,
    memoryUpdate: 0,
    memoryRemove: 0,
    memoryClear: 0,
    memoryConfirmCandidate: 0,
    memorySkipCandidate: 0,
  }
  lastSendInput: { text: string } | null = null
  lastConfirmInput: { planId: string; stepIds?: string[] } | null = null
  lastCancelStepInput: { stepId: string } | null = null
  lastRetryStepInput: { stepId: string } | null = null
  lastRetryMessageInput: { messageId: string } | null = null
  lastApiKeyInput: { key: string } | null = null
  lastMemoryAddInput: { text: string; topic: string } | null = null
  lastMemoryUpdateInput: { id: string; text: string } | null = null
  lastMemoryRemoveInput: { id: string } | null = null
  lastCandidateInput: { id: string } | null = null
  sendImpl: (() => Promise<AiSendResult>) | null = null
  confirmImpl: (() => Promise<AiPlanDto>) | null = null
  briefImpl: (() => Promise<DailyBriefDto>) | null = null

  private appendMessages(messages: ChatMessageDto[]): void {
    this.stateResult = {
      ...this.stateResult,
      messages: [...this.stateResult.messages, ...messages],
    }
  }

  async state(): Promise<AiStateDto> {
    this.calls.state += 1
    return this.stateResult
  }

  async send(input: { text: string }): Promise<AiSendResult> {
    this.calls.send += 1
    this.lastSendInput = input
    const result = this.sendImpl ? await this.sendImpl() : this.sendResult
    const base = Math.max(0, ...this.stateResult.messages.map((message) => message.seq))
    const user = { ...result.userMessage, body: input.text, seq: base + 1 }
    const replies = result.replies.map((reply, index) => ({
      ...reply,
      seq: base + 2 + index,
    }))
    this.stateResult = {
      ...this.stateResult,
      messages: [...this.stateResult.messages, user, ...replies],
      plan: result.plan,
    }
    return { ...result, userMessage: user, replies }
  }

  async confirm(input: { planId: string; stepIds?: string[] }): Promise<AiPlanDto> {
    this.calls.confirm += 1
    this.lastConfirmInput = input
    if (this.confirmImpl) return this.confirmImpl()
    this.nextPlan = makeAiPlan({
      state: 'done',
      steps: [makeAiStep({ state: 'done' })],
    })
    this.stateResult = { ...this.stateResult, plan: this.nextPlan }
    return this.nextPlan
  }

  async cancelStep(input: { stepId: string }): Promise<AiPlanDto> {
    this.calls.cancelStep += 1
    this.lastCancelStepInput = input
    this.nextPlan = makeAiPlan({
      state: 'cancelled',
      steps: [makeAiStep({ state: 'cancelled' })],
    })
    return this.nextPlan
  }

  async retryStep(input: { stepId: string }): Promise<AiPlanDto> {
    this.calls.retryStep += 1
    this.lastRetryStepInput = input
    this.nextPlan = makeAiPlan({ state: 'done', steps: [makeAiStep({ state: 'done' })] })
    return this.nextPlan
  }

  async clearSession(): Promise<void> {
    this.calls.clearSession += 1
    this.stateResult = { ...this.stateResult, messages: [], plan: null }
  }

  async retryMessage(input: { messageId: string }): Promise<{ replies: ChatMessageDto[] }> {
    this.calls.retryMessage += 1
    this.lastRetryMessageInput = input
    const replies = [makeChatMessage({ id: 'assistant-retry', seq: 50, body: '重试成功。' })]
    this.stateResult = {
      ...this.stateResult,
      messages: this.stateResult.messages.map((message) =>
        message.id === input.messageId
          ? { ...message, requestState: 'done' as const }
          : message,
      ),
    }
    this.appendMessages(replies)
    return { replies }
  }

  async brief(): Promise<DailyBriefDto> {
    this.calls.brief += 1
    return this.briefImpl ? this.briefImpl() : this.briefResult
  }

  async setApiKey(input: { key: string }): Promise<{ configured: boolean }> {
    this.calls.setApiKey += 1
    this.lastApiKeyInput = input
    this.keyStatusResult = { configured: true, model: 'deepseek-chat' }
    return { configured: true }
  }

  async keyStatus(): Promise<AiKeyStatusDto> {
    this.calls.keyStatus += 1
    return this.keyStatusResult
  }

  async clearApiKey(): Promise<void> {
    this.calls.clearApiKey += 1
    this.keyStatusResult = { configured: false, model: null }
  }

  async memoryList(): Promise<MemoryDto[]> {
    this.calls.memoryList += 1
    return this.stateResult.memories
  }

  async memoryAdd(input: { text: string; topic: string }): Promise<MemoryDto> {
    this.calls.memoryAdd += 1
    this.lastMemoryAddInput = input
    const memory = makeMemory({
      id: `mem-${this.stateResult.memories.length + 1}`,
      text: input.text,
      topic: input.topic,
    })
    this.stateResult = {
      ...this.stateResult,
      memories: [...this.stateResult.memories, memory],
    }
    return memory
  }

  async memoryUpdate(input: { id: string; text: string }): Promise<MemoryDto> {
    this.calls.memoryUpdate += 1
    this.lastMemoryUpdateInput = input
    const memory = this.stateResult.memories.find((entry) => entry.id === input.id) ?? makeMemory()
    const updated = { ...memory, text: input.text }
    this.stateResult = {
      ...this.stateResult,
      memories: this.stateResult.memories.map((entry) =>
        entry.id === input.id ? updated : entry,
      ),
    }
    return updated
  }

  async memoryRemove(input: { id: string }): Promise<void> {
    this.calls.memoryRemove += 1
    this.lastMemoryRemoveInput = input
    this.stateResult = {
      ...this.stateResult,
      memories: this.stateResult.memories.filter((entry) => entry.id !== input.id),
    }
  }

  async memoryClear(): Promise<void> {
    this.calls.memoryClear += 1
    this.stateResult = { ...this.stateResult, memories: [], candidates: [] }
  }

  async memoryConfirmCandidate(input: { id: string }): Promise<MemoryDto> {
    this.calls.memoryConfirmCandidate += 1
    this.lastCandidateInput = input
    const candidate = this.stateResult.candidates.find((entry) => entry.id === input.id)
    const memory = makeMemory({ id: input.id, text: candidate?.summary ?? '候选记忆' })
    this.stateResult = {
      ...this.stateResult,
      memories: [...this.stateResult.memories, memory],
      candidates: this.stateResult.candidates.filter((entry) => entry.id !== input.id),
    }
    return memory
  }

  async memorySkipCandidate(input: { id: string }): Promise<void> {
    this.calls.memorySkipCandidate += 1
    this.lastCandidateInput = input
    this.stateResult = {
      ...this.stateResult,
      candidates: this.stateResult.candidates.filter((entry) => entry.id !== input.id),
    }
  }
}

/** 可注入行为的背景（分区/预设）数据源替身。 */
export class FakeBackgroundSource implements BackgroundDataSource {
  zonesByDay: Record<Day, ZoneDto[]> = {}
  presetsResult: ZonePresetDto[] = []
  settingsResult = { defaultPresetId: null as string | null }
  readonly calls = {
    zones: 0,
    replaceZones: 0,
    presets: 0,
    savePreset: 0,
    removePreset: 0,
    applyPreset: 0,
    settings: 0,
    setDefaultPreset: 0,
  }
  lastReplaceInput: { day: Day; zones: ZoneInput[] } | null = null
  lastSavePresetInput: { name: string; zones: ZoneInput[] } | null = null
  lastApplyInput: { presetId: string | null; day: Day } | null = null
  private seq = 0

  async zones(day: Day): Promise<ZoneDto[]> {
    this.calls.zones += 1
    return [...(this.zonesByDay[day] ?? [])]
  }

  async replaceZones(day: Day, zones: ZoneInput[]): Promise<ZoneDto[]> {
    this.calls.replaceZones += 1
    this.lastReplaceInput = { day, zones }
    const next = zones.map((zone, index) => {
      this.seq += 1
      return {
        id: `zone-${this.seq}`,
        day,
        name: zone.name,
        color: zone.color,
        x: zone.x,
        y: zone.y,
        w: zone.w,
        h: zone.h,
        zOrder: index,
      }
    })
    this.zonesByDay[day] = next
    return [...next]
  }

  async presets(): Promise<ZonePresetDto[]> {
    this.calls.presets += 1
    return [...this.presetsResult]
  }

  async savePreset(name: string, zones: ZoneInput[]): Promise<ZonePresetDto> {
    this.calls.savePreset += 1
    this.lastSavePresetInput = { name, zones }
    const existing = this.presetsResult.find((preset) => preset.name === name.trim())
    if (existing) {
      existing.zones = zones
      return { ...existing }
    }
    const preset: ZonePresetDto = {
      id: `preset-${this.presetsResult.length + 1}`,
      name: name.trim(),
      zones,
      createdAt: '2026-12-14T00:00:00.000Z',
    }
    this.presetsResult = [...this.presetsResult, preset]
    return { ...preset }
  }

  async removePreset(id: string): Promise<void> {
    this.calls.removePreset += 1
    this.presetsResult = this.presetsResult.filter((preset) => preset.id !== id)
    if (this.settingsResult.defaultPresetId === id) this.settingsResult.defaultPresetId = null
  }

  async applyPreset(presetId: string | null, day: Day): Promise<ZoneDto[]> {
    this.calls.applyPreset += 1
    this.lastApplyInput = { presetId, day }
    if (presetId === null) {
      this.zonesByDay[day] = []
      return []
    }
    const preset = this.presetsResult.find((candidate) => candidate.id === presetId)
    if (!preset) throw new Error('预设不存在')
    return this.replaceZones(day, preset.zones)
  }

  async settings(): Promise<{ defaultPresetId: string | null }> {
    this.calls.settings += 1
    return { ...this.settingsResult }
  }

  async setCloseToTray(enabled: boolean): Promise<void> {
    this.trayEnabled = enabled
  }
  trayEnabled = false
  async setDefaultPreset(presetId: string | null): Promise<void> {
    this.calls.setDefaultPreset += 1
    this.settingsResult.defaultPresetId = presetId
  }
}

/** 可注入行为的装饰数据源替身。 */
export class FakeDecorSource implements DecorDataSource {
  listByDay: Record<Day, DecorEntryDto[]> = {}
  picked: PickedImageDto = makePickedImage()
  readonly calls = { list: 0, pickImage: 0, saveToday: 0 }
  lastSaveInput: DecorInput[] | null = null
  private seq = 0

  async list(day: Day): Promise<DecorEntryDto[]> {
    this.calls.list += 1
    return [...(this.listByDay[day] ?? [])]
  }

  async pickImage(): Promise<PickedImageDto> {
    this.calls.pickImage += 1
    return { ...this.picked }
  }

  async saveToday(entries: DecorInput[]): Promise<DecorEntryDto[]> {
    this.calls.saveToday += 1
    this.lastSaveInput = entries
    const saved = entries.map((entry, index) => {
      this.seq += 1
      return {
        decorId: entry.decorId,
        assetId: entry.assetId,
        url: `asset://${'c'.repeat(64)}.png`,
        x: entry.x,
        y: entry.y,
        w: entry.w,
        h: entry.h,
        zOrder: index,
      }
    })
    return saved
  }
}
