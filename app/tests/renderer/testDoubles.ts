/**
 * 渲染器单测公用的替身：mock `window.api`（AppApi）与可注入行为的 BoardDataSource。
 * 只在 tests/renderer 下使用，不属于运行期代码。
 */
import type {
  AppApi,
  AppError,
  BoardCardDto,
  BoardSnapshotDto,
  CreateTaskInput,
  Day,
  ItemDto,
  MoveCardInput,
  Result,
  TransitionInput,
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

export function makeSnapshot(
  day: Day,
  cards: BoardCardDto[],
  items: ItemDto[],
): BoardSnapshotDto {
  // P2e 改为传真实按日状态；这里先做编译过渡占位（statusOnDay 取当前状态、statusChangeDay 置 null）。
  return {
    day,
    cards,
    items: items.map((item) => ({ ...item, statusOnDay: item.status, statusChangeDay: null })),
  }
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
}

/** `makeMockApi` 的最近调用状态；p2c/p2e 用它断言 `createTask` / `transition` / `record` 的入参形状。 */
export interface MockApiState {
  lastCreateTaskInput: CreateTaskInput | null
  lastTransitionInput: TransitionInput | null
  lastRecordInput: WorkLogInput | null
}

/** 默认全部成功的 AppApi 替身；测试可按需替换单个方法并检查调用次数。 */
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
  }
  const state: MockApiState = {
    lastCreateTaskInput: null,
    lastTransitionInput: null,
    lastRecordInput: null,
  }
  const item = makeItem()
  const card = makeCard()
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
        return ok({
          item: makeItem({ status: input.target }),
          change: {
            id: 'change-1',
            itemId: input.itemId,
            effectiveDay: input.effectiveDay,
            recordedAt: '2026-12-12T00:00:00.000Z',
            seq: 1,
            fromState: 'pending',
            toState: input.target,
            reason: input.reason ?? null,
            reversesId: null,
          },
        })
      },
      record: async (input) => {
        calls.record += 1
        state.lastRecordInput = input
        return ok({
          workLog: {
            id: 'work-log-1',
            itemId: input.itemId,
            workDay: input.workDay,
            minutes: input.minutes ?? null,
            activity: input.activity ?? '',
            outcome: input.outcome ?? '',
            difficulty: input.difficulty ?? '',
            nextStep: input.nextStep ?? '',
            createdAt: '2026-12-12T00:00:00.000Z',
          },
          totals: { actualMin: input.minutes ?? 0, workLogCount: 1 },
        })
      },
      detail: async () => {
        calls.detail += 1
        return ok({
          item,
          changes: [],
          workLogs: [],
          totals: { actualMin: 0, workLogCount: 0 },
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
  }
  return { api, calls, state }
}

/** 可注入行为/结果的 BoardDataSource 替身；store 错误分支测试用。 */
export class FakeBoardSource implements BoardDataSource {
  todayValue: Day = TEST_DAY
  board: BoardViewData = { day: TEST_DAY, cards: [], itemsById: {} }
  tray: ItemDto[] = []
  readonly calls = {
    today: 0,
    createPlainNote: 0,
    createTask: 0,
    listTray: 0,
    getBoard: 0,
    place: 0,
    move: 0,
    remove: 0,
  }
  todayImpl: (() => Promise<Day>) | null = null
  createImpl: (() => Promise<ItemDto>) | null = null
  createTaskImpl: ((input: CreateTaskInput) => Promise<ItemDto>) | null = null
  /** 最近一次 createTask 的入参；p2c 用来断言 payload 形状。 */
  lastCreateTaskInput: CreateTaskInput | null = null
  getBoardImpl: (() => Promise<BoardViewData>) | null = null
  moveImpl: ((input: MoveCardInput) => Promise<BoardCardDto>) | null = null
  placeImpl: ((itemId: string) => Promise<BoardCardDto>) | null = null
  removeImpl: (() => Promise<void>) | null = null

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
}
