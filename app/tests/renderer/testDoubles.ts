/**
 * 渲染器单测公用的替身：mock `window.api`（AppApi）与可注入行为的 BoardDataSource。
 * 只在 tests/renderer 下使用，不属于运行期代码。
 */
import type {
  AddChildInput,
  AppApi,
  AppError,
  BoardCardDto,
  BoardItemDto,
  BoardSnapshotDto,
  BookSummaryDto,
  ConfirmBookDoneInput,
  CreateBookInput,
  CreateTaskInput,
  Day,
  ItemDetailDto,
  ItemDto,
  MoveCardInput,
  RecordResult,
  Result,
  TaskChangeDto,
  TaskStatus,
  TransitionInput,
  TransitionResult,
  WorkLogDto,
  WorkLogInput,
} from '../../src/shared/api'
import type { BoardDataSource } from '../../src/renderer/data/BoardDataSource'
import type { BoardViewData } from '../../src/renderer/data/types'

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
    ...overrides,
  }
}

/** 按日状态字段默认取当前状态、变更日为 null；测试可显式覆盖成两天不同的状态。 */
export function makeBoardItem(overrides: Partial<BoardItemDto> = {}): BoardItemDto {
  return {
    ...makeItem(),
    statusOnDay: 'pending',
    statusChangeDay: null,
    // parentTitle 占位：null = 不属于任何本，对 child 卡是错的，子任务卡会暂时显示无本名；
    // P2f 在 mock 里填真实本名后删除本行（p0f 兼容补丁）。
    parentTitle: null,
    ...overrides,
  }
}

export function makeCard(overrides: Partial<BoardCardDto> = {}): BoardCardDto {
  return {
    id: 'card-1',
    boardDay: TEST_DAY,
    itemId: 'item-1',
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
            // parentTitle 占位：null = 不属于任何本，对 child 卡是错的，子任务卡会暂时显示无本名；
            // P2f 在 mock 里填真实本名后删除本行（p0f 兼容补丁）。
            parentTitle: null,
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
    },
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

/** 去掉按日状态字段，得到详情/命令返回的 `ItemDto`。 */
export function toItemDto(item: BoardItemDto): ItemDto {
  const copy: BoardItemDto = { ...item }
  delete (copy as Partial<BoardItemDto>).statusOnDay
  delete (copy as Partial<BoardItemDto>).statusChangeDay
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
  }
  const state: MockApiState = {
    lastCreateTaskInput: null,
    lastTransitionInput: null,
    lastRecordInput: null,
    lastCreateBookInput: null,
    lastAddChildInput: null,
    lastBookDetailId: null,
    lastConfirmBookDoneInput: null,
  }
  const item = makeItem()
  const card = makeCard()
  const changes: TaskChangeDto[] = []
  const workLogs: WorkLogDto[] = []
  let changeSeq = 0
  let workLogSeq = 0

  function totals(): { actualMin: number; workLogCount: number } {
    return {
      actualMin: workLogs.reduce((sum, workLog) => sum + (workLog.minutes ?? 0), 0),
      workLogCount: workLogs.length,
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
        item.archived = input.target === 'done' || input.target === 'cancelled'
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
        })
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
    },
    book: {
      create: async (input) => {
        calls.bookCreate += 1
        state.lastCreateBookInput = input
        return ok(makeBookSummary())
      },
      addChild: async (input) => {
        calls.bookAddChild += 1
        state.lastAddChildInput = input
        return ok(makeItem({ kind: 'child', title: input.title, parentId: input.bookId }))
      },
      listTray: async () => {
        calls.bookListTray += 1
        return ok([makeBookSummary()])
      },
      detail: async (bookId) => {
        calls.bookDetail += 1
        state.lastBookDetailId = bookId
        return ok({ book: makeBookSummary(), children: [] })
      },
      confirmDone: async (input) => {
        calls.bookConfirmDone += 1
        state.lastConfirmBookDoneInput = input
        return ok(makeBookSummary({ archived: true }))
      },
    },
  }
  return { api, calls, state }
}

/** 可注入行为/结果的 BoardDataSource 替身；store 与详情面板测试用。 */
export class FakeBoardSource implements BoardDataSource {
  todayValue: Day = TEST_DAY
  board: BoardViewData = { day: TEST_DAY, cards: [], itemsById: {} }
  tray: ItemDto[] = []
  detailResult: ItemDetailDto = makeDetail()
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
  }
  todayImpl: (() => Promise<Day>) | null = null
  createImpl: (() => Promise<ItemDto>) | null = null
  createTaskImpl: ((input: CreateTaskInput) => Promise<ItemDto>) | null = null
  getBoardImpl: (() => Promise<BoardViewData>) | null = null
  moveImpl: ((input: MoveCardInput) => Promise<BoardCardDto>) | null = null
  placeImpl: ((itemId: string) => Promise<BoardCardDto>) | null = null
  removeImpl: (() => Promise<void>) | null = null
  transitionImpl: ((input: TransitionInput) => Promise<TransitionResult>) | null = null
  recordImpl: ((input: WorkLogInput) => Promise<RecordResult>) | null = null
  detailImpl: ((itemId: string) => Promise<ItemDetailDto>) | null = null
  /** 最近一次 createTask / transition / record 的入参；用来断言 payload 形状。 */
  lastCreateTaskInput: CreateTaskInput | null = null
  lastTransitionInput: TransitionInput | null = null
  lastRecordInput: WorkLogInput | null = null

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

  async getBoard(): Promise<BoardViewData> {
    this.calls.getBoard += 1
    if (this.getBoardImpl) return this.getBoardImpl()
    return this.board
  }

  async place(): Promise<BoardCardDto> {
    this.calls.place += 1
    if (this.placeImpl) return this.placeImpl('item-1')
    return makeCard()
  }

  async move(input: MoveCardInput): Promise<BoardCardDto> {
    this.calls.move += 1
    if (this.moveImpl) return this.moveImpl(input)
    return makeCard({ x: input.x, y: input.y, version: input.expectedVersion + 1 })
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
        archived: input.target === 'done' || input.target === 'cancelled',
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
    // parentTitle 占位：null = 不属于任何本，对 child 卡是错的，子任务卡会暂时显示无本名；
    // P2f 在 mock 里填真实本名后删除本行（p0f 兼容补丁）。
    parentTitle: null,
  }
}
