/**
 * `BoardDataSource` 的内存实现（波 2 引入；P2e 起补上按日状态 / 状态变更 / 执行记录，
 * 供单测与无 IPC 的浏览器预览）。真实运行时由 `ipcDataSource` 走 SQLite。
 *
 * - 数据在内存结构里维护并整体写入 localStorage，刷新页面不丢；本文件不触碰 IPC；
 * - 方法返回已解包的 DTO 克隆，失败时 reject：错误展示由 store 统一处理；
 * - 便签框规则：该日板上已有卡片、或已归档的事项不出现；新收纳项排框末位；
 * - 状态语义与 P1d 契约一致：`statusOnDay` 由 `effectiveDay <= 板日` 的 change 折叠而来，
 *   `statusChangeDay` 是决定该状态的那条 change 的发生日；从未变更过为 null。
 */
import type {
  AddChildInput,
  BoardCardDto,
  BoardItemDto,
  BookDetailDto,
  BookSummaryDto,
  ConfirmBookDoneInput,
  CreateBookInput,
  CreatePlainNoteInput,
  CreateTaskInput,
  Day,
  ItemDetailDto,
  ItemDto,
  MoveCardInput,
  PlaceCardInput,
  RecordResult,
  RemoveCardInput,
  TaskChangeDto,
  TaskStatus,
  TransitionInput,
  TransitionResult,
  WorkLogDto,
  WorkLogInput,
  WorkTotalsDto,
} from '../../shared/api'
import { isValidDay, todayOf } from '../../shared/date'
import { firstNonEmptyLine, stripInlineMarkdown } from '../lib/noteText'
import type { BoardDataSource } from './BoardDataSource'
import type { BoardViewData } from './types'

export const MEMORY_STORAGE_KEY = 'schedule.board.stage1.v1'

interface MemoryDb {
  version: 1
  seq: number
  traySeq: number
  changeSeq: number
  workLogSeq: number
  items: ItemDto[]
  cards: BoardCardDto[]
  changes: TaskChangeDto[]
  workLogs: WorkLogDto[]
}

export interface MemoryDataSourceOptions {
  /** localStorage 键；单测可传独立键隔离用例。 */
  storageKey?: string
  /** 传 null 关闭持久化（单测用）；不传用 window.localStorage。 */
  storage?: Storage | null
  /** 覆盖「今天」的来源（单测固定日期用）。 */
  today?: () => Day
  /** 覆盖「现在」的来源（单测固定 recordedAt 用）。 */
  now?: () => Date
}

function emptyDb(): MemoryDb {
  return {
    version: 1,
    seq: 0,
    traySeq: 0,
    changeSeq: 0,
    workLogSeq: 0,
    items: [],
    cards: [],
    changes: [],
    workLogs: [],
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function resolveStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function isMemoryDb(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    record.version === 1 &&
    typeof record.seq === 'number' &&
    typeof record.traySeq === 'number' &&
    Array.isArray(record.items) &&
    Array.isArray(record.cards)
  )
}

/** 兼容 P2c 之前写入的库：缺 change/workLog 字段时补空表与计数器。 */
function normalizeDb(parsed: Record<string, unknown>): MemoryDb {
  return {
    version: 1,
    seq: typeof parsed.seq === 'number' ? parsed.seq : 0,
    traySeq: typeof parsed.traySeq === 'number' ? parsed.traySeq : 0,
    changeSeq: typeof parsed.changeSeq === 'number' ? parsed.changeSeq : 0,
    workLogSeq: typeof parsed.workLogSeq === 'number' ? parsed.workLogSeq : 0,
    items: (parsed.items as ItemDto[]) ?? [],
    cards: (parsed.cards as BoardCardDto[]) ?? [],
    changes: Array.isArray(parsed.changes) ? (parsed.changes as TaskChangeDto[]) : [],
    workLogs: Array.isArray(parsed.workLogs) ? (parsed.workLogs as WorkLogDto[]) : [],
  }
}

const TASK_STATUSES: readonly TaskStatus[] = ['pending', 'in_progress', 'done', 'cancelled']

function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value)
}

function assertDay(day: Day): Day {
  if (!isValidDay(day)) throw new Error(`日期不合法：${String(day)}`)
  return day
}

function assertFinite(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label}不合法`)
  }
  return value
}

function clamp01(value: number): number {
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

function clampPosition(x: number, y: number, w: number, h: number): { x: number; y: number } {
  const maxX = Math.max(0, 1 - w)
  const maxY = Math.max(0, 1 - h)
  return {
    x: Math.min(Math.max(x, 0), maxX),
    y: Math.min(Math.max(y, 0), maxY),
  }
}

/** 普通便签没有单独标题：取正文第一行去掉标记后截 40 字。 */
function titleFromBody(bodyMd: string): string {
  return stripInlineMarkdown(firstNonEmptyLine(bodyMd)).slice(0, 40)
}

function trimText(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 独立任务入参校验（与 P1b 契约一致；UI 已先校验，这里再兜一层）。 */
function normalizeCreateTaskInput(input: CreateTaskInput): {
  title: string
  bodyMd: string
  dueDay: Day | null
  priority: number
  estimateMin: number | null
} {
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (title.length === 0) throw new Error('任务名不能为空')
  if (title.length > 200) throw new Error('任务名最多 200 字')
  const bodyMd = typeof input.bodyMd === 'string' ? input.bodyMd : ''
  const dueDay = input.dueDay ?? null
  if (dueDay !== null && !isValidDay(dueDay)) throw new Error('截止日期不合法')
  const priority = input.priority ?? 0
  if (!Number.isInteger(priority) || priority < 0 || priority > 3) {
    throw new Error('优先级取值不合法')
  }
  const estimateMin = input.estimateMin ?? null
  if (
    estimateMin !== null &&
    (!Number.isInteger(estimateMin) || estimateMin < 1 || estimateMin > 10000)
  ) {
    throw new Error('预计工作量需为 1–10000 的整数分钟')
  }
  return { title, bodyMd, dueDay, priority, estimateMin }
}

export function createMemoryDataSource(options: MemoryDataSourceOptions = {}): BoardDataSource {
  const storage = options.storage === undefined ? resolveStorage() : options.storage
  const storageKey = options.storageKey ?? MEMORY_STORAGE_KEY
  const readToday = options.today ?? (() => todayOf(new Date()))
  const readNow = options.now ?? (() => new Date())

  let db: MemoryDb = emptyDb()
  if (storage) {
    try {
      const raw = storage.getItem(storageKey)
      const parsed: unknown = raw ? JSON.parse(raw) : null
      if (isMemoryDb(parsed)) db = normalizeDb(parsed as Record<string, unknown>)
    } catch {
      db = emptyDb()
    }
  }

  function persist(): void {
    if (!storage) return
    try {
      storage.setItem(storageKey, JSON.stringify(db))
    } catch {
      // 存储不可用时仍保留内存态；错误在真实实现里会以 IO_FAILED 上报。
    }
  }

  function nextId(prefix: string): string {
    db.seq += 1
    return `${prefix}-${db.seq}`
  }

  function nextTrayOrder(): number {
    db.traySeq += 1
    return db.traySeq
  }

  function findByItem(day: Day, itemId: string): BoardCardDto | undefined {
    return db.cards.find((card) => card.boardDay === day && card.itemId === itemId)
  }

  function sortCards(cards: BoardCardDto[]): BoardCardDto[] {
    return [...cards].sort((a, b) => {
      if (a.zOrder !== b.zOrder) return a.zOrder - b.zOrder
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
  }

  function sortTray(items: ItemDto[]): ItemDto[] {
    return [...items].sort((a, b) => {
      if (a.trayOrder !== b.trayOrder) return a.trayOrder - b.trayOrder
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
  }

  function sortChanges(changes: TaskChangeDto[]): TaskChangeDto[] {
    return [...changes].sort((a, b) => {
      if (a.effectiveDay !== b.effectiveDay) return a.effectiveDay < b.effectiveDay ? -1 : 1
      return a.seq - b.seq
    })
  }

  function sortWorkLogs(workLogs: WorkLogDto[]): WorkLogDto[] {
    return [...workLogs].sort((a, b) => {
      if (a.workDay !== b.workDay) return a.workDay < b.workDay ? -1 : 1
      return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0
    })
  }

  /** 该日生效状态：折叠 `effectiveDay <= day` 的最后一条 change。
   *  若该事项有变更但全部晚于该日，回退到最早一条变更的 `from_state`（P1d 语义）；
   *  从未变更过按待处理。 */
  function statusOnDay(itemId: string, day: Day): {
    statusOnDay: TaskStatus
    statusChangeDay: Day | null
  } {
    const allChanges = sortChanges(db.changes.filter((change) => change.itemId === itemId))
    const applicable = allChanges.filter((change) => change.effectiveDay <= day)
    const last = applicable[applicable.length - 1]
    if (last) return { statusOnDay: last.toState, statusChangeDay: last.effectiveDay }
    if (allChanges.length > 0) {
      return { statusOnDay: allChanges[0].fromState, statusChangeDay: null }
    }
    return { statusOnDay: 'pending', statusChangeDay: null }
  }

  function totalsFor(itemId: string): WorkTotalsDto {
    const workLogs = db.workLogs.filter((workLog) => workLog.itemId === itemId)
    return {
      actualMin: workLogs.reduce((sum, workLog) => sum + (workLog.minutes ?? 0), 0),
      workLogCount: workLogs.length,
    }
  }

  /** 本内子任务（按插入顺序 = childOrder 升序；本内叠放/翻页依赖该顺序）。 */
  function childrenOf(bookId: string): ItemDto[] {
    return db.items.filter((item) => item.kind === 'child' && item.parentId === bookId)
  }

  /** 便签本汇总（计数口径同 P0f/P1e：remaining = pending + in_progress）。 */
  function bookSummary(book: ItemDto): BookSummaryDto {
    const children = childrenOf(book.id)
    const doneCount = children.filter((child) => child.status === 'done').length
    const cancelledCount = children.filter((child) => child.status === 'cancelled').length
    const remainingCount = children.filter(
      (child) => child.status === 'pending' || child.status === 'in_progress',
    ).length
    const estimates = children
      .map((child) => child.estimateMin)
      .filter((estimate): estimate is number => estimate !== null)
    const actualMinTotal = children.reduce(
      (sum, child) => sum + totalsFor(child.id).actualMin,
      0,
    )
    return {
      id: book.id,
      title: book.title,
      bodyMd: book.bodyMd,
      version: book.version,
      trayOrder: book.trayOrder,
      dueDay: book.dueDay,
      priority: book.priority,
      archived: book.archived,
      childCount: children.length,
      doneCount,
      cancelledCount,
      remainingCount,
      estimateMinTotal: estimates.length === 0 ? null : estimates.reduce((sum, n) => sum + n, 0),
      actualMinTotal,
    }
  }

  /** 子任务所属本名；其它事项为 null（`BoardItemDto.parentTitle` 语义）。 */
  function parentTitleOf(item: ItemDto): string | null {
    if (item.kind !== 'child' || item.parentId === null) return null
    const book = db.items.find(
      (candidate) => candidate.id === item.parentId && candidate.kind === 'book',
    )
    return book ? book.title : null
  }

  function findBook(bookId: string): ItemDto {
    const book = db.items.find((item) => item.id === bookId && item.kind === 'book')
    if (!book) throw new Error('便签本不存在，可能已被删除')
    return book
  }

  function assertChildTitle(raw: string, label: string): string {
    const title = typeof raw === 'string' ? raw.trim() : ''
    if (title.length === 0) throw new Error(`${label}不能为空`)
    if (title.length > 200) throw new Error(`${label}最多 200 字`)
    return title
  }

  return {
    async today(): Promise<Day> {
      return readToday()
    },

    async createPlainNote(input: CreatePlainNoteInput): Promise<ItemDto> {
      const bodyMd = typeof input.bodyMd === 'string' ? input.bodyMd : ''
      if (bodyMd.trim() === '') {
        throw new Error('正文不能为空，填写内容后才能创建便签')
      }
      const item: ItemDto = {
        id: nextId('item'),
        kind: 'plain',
        title: titleFromBody(bodyMd),
        bodyMd,
        version: 1,
        originDay: readToday(),
        dueDay: null,
        priority: 0,
        estimateMin: null,
        status: 'pending',
        archived: false,
        trayOrder: nextTrayOrder(),
        parentId: null,
        seriesId: null,
      }
      db.items.push(item)
      persist()
      return clone(item)
    },

    async createTask(input: CreateTaskInput): Promise<ItemDto> {
      const normalized = normalizeCreateTaskInput(input)
      const item: ItemDto = {
        id: nextId('item'),
        kind: 'task',
        title: normalized.title,
        bodyMd: normalized.bodyMd,
        version: 1,
        originDay: readToday(),
        dueDay: normalized.dueDay,
        priority: normalized.priority,
        estimateMin: normalized.estimateMin,
        status: 'pending',
        archived: false,
        trayOrder: nextTrayOrder(),
        parentId: null,
        seriesId: null,
      }
      db.items.push(item)
      persist()
      return clone(item)
    },

    async listTray(day: Day): Promise<ItemDto[]> {
      assertDay(day)
      const placed = new Set(
        db.cards.filter((card) => card.boardDay === day).map((card) => card.itemId),
      )
      const visible = db.items.filter(
        (item) =>
          !item.archived &&
          item.kind !== 'book' &&
          item.kind !== 'child' &&
          !placed.has(item.id),
      )
      return clone(sortTray(visible))
    },

    async getBoard(day: Day): Promise<BoardViewData> {
      assertDay(day)
      const cards = sortCards(db.cards.filter((card) => card.boardDay === day))
      const itemsById: Record<string, BoardItemDto> = {}
      for (const card of cards) {
        const item = db.items.find((candidate) => candidate.id === card.itemId)
        if (!item) continue
        // repeatLabel 占位：null = 非重复实例，对 kind==='repeat' 的卡是错的，会暂时不显示规则标签；
        // P2f 在 mock 里用规则标签填充后删除本行（p0g 兼容补丁）。
        itemsById[item.id] = clone({
          ...item,
          ...statusOnDay(item.id, day),
          parentTitle: parentTitleOf(item),
          repeatLabel: null,
        })
      }
      return clone({ day, cards, itemsById })
    },

    async place(input: PlaceCardInput): Promise<BoardCardDto> {
      const day = assertDay(input.day)
      const item = db.items.find((candidate) => candidate.id === input.itemId)
      if (!item) throw new Error('便签不存在，无法放置')
      if (item.kind === 'book') throw new Error('便签本不能整体放到白板上')
      const existing = findByItem(day, input.itemId)
      // 契约：同一日同一事项重复摆放命中原卡并返回原卡。
      if (existing) return clone(existing)

      const w = assertFinite(input.w, '便签宽度')
      const h = assertFinite(input.h, '便签高度')
      if (!(w > 0) || !(h > 0)) throw new Error('便签尺寸不合法')
      const position = clampPosition(clamp01(input.x), clamp01(input.y), w, h)
      const maxZOrder = db.cards.reduce(
        (max, card) => (card.boardDay === day ? Math.max(max, card.zOrder) : max),
        0,
      )
      const card: BoardCardDto = {
        id: nextId('card'),
        boardDay: day,
        itemId: input.itemId,
        x: position.x,
        y: position.y,
        w,
        h,
        zOrder: maxZOrder + 1,
        version: 1,
      }
      db.cards.push(card)
      persist()
      return clone(card)
    },

    async move(input: MoveCardInput): Promise<BoardCardDto> {
      const card = db.cards.find((candidate) => candidate.id === input.cardId)
      if (!card) throw new Error('便签不在该日白板上，请刷新后重试')
      if (card.version !== input.expectedVersion) {
        throw new Error('便签已在别处更新，请刷新后重试')
      }
      const position = clampPosition(
        assertFinite(input.x, '便签横坐标'),
        assertFinite(input.y, '便签纵坐标'),
        card.w,
        card.h,
      )
      card.x = position.x
      card.y = position.y
      card.version += 1
      persist()
      return clone(card)
    },

    async remove(input: RemoveCardInput): Promise<void> {
      const day = assertDay(input.day)
      const index = db.cards.findIndex(
        (card) => card.boardDay === day && card.itemId === input.itemId,
      )
      if (index === -1) return
      db.cards.splice(index, 1)
      const item = db.items.find((candidate) => candidate.id === input.itemId)
      // 子任务回本（不属于框的平铺区），不参与 trayOrder；其它事项回到框末位。
      if (item && item.kind !== 'child') item.trayOrder = nextTrayOrder()
      persist()
    },

    async transition(input: TransitionInput): Promise<TransitionResult> {
      const item = db.items.find((candidate) => candidate.id === input.itemId)
      if (!item) throw new Error('事项不存在，可能已被删除')
      if (item.kind === 'book') throw new Error('便签本只能整本确认完成，不能单独改状态')
      if (item.kind !== 'task' && item.kind !== 'child') {
        throw new Error('只有独立任务或子任务可以标记完成或取消')
      }
      const effectiveDay = assertDay(input.effectiveDay)
      if (effectiveDay > readToday()) throw new Error('不能对未来日期标记完成或取消')
      if (!isTaskStatus(input.target)) throw new Error('目标状态不合法')
      if (item.version !== input.expectedVersion) {
        throw new Error('事项已在别处更新，请刷新后重试')
      }
      if (item.status === input.target) throw new Error('状态未变化，无需重复操作')

      const itemChanges = sortChanges(db.changes.filter((change) => change.itemId === item.id))
      const previous = itemChanges[itemChanges.length - 1]
      db.changeSeq += 1
      const change: TaskChangeDto = {
        id: `change-${db.changeSeq}`,
        itemId: item.id,
        effectiveDay,
        recordedAt: readNow().toISOString(),
        seq: db.changeSeq,
        fromState: item.status,
        toState: input.target,
        reason: trimText(input.reason) || null,
        reversesId: input.target === 'pending' && previous ? previous.id : null,
      }
      db.changes.push(change)
      item.status = input.target
      // 与 P1d 对齐：只有 done 会归档；cancelled 不改 archived（仍会出现在便签框）。
      if (input.target === 'done') item.archived = true
      else if (input.target === 'pending') item.archived = false
      item.version += 1
      persist()
      return clone({ item, change })
    },

    async record(input: WorkLogInput): Promise<RecordResult> {
      const item = db.items.find((candidate) => candidate.id === input.itemId)
      if (!item) throw new Error('事项不存在，可能已被删除')
      const workDay = assertDay(input.workDay)
      if (workDay > readToday()) throw new Error('不能记录未来日期的投入')
      const minutes = input.minutes ?? null
      if (
        minutes !== null &&
        (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440)
      ) {
        throw new Error('分钟需为 0–1440 的整数')
      }
      const activity = trimText(input.activity)
      const outcome = trimText(input.outcome)
      const difficulty = trimText(input.difficulty)
      const nextStep = trimText(input.nextStep)
      if ([activity, outcome, difficulty, nextStep].some((text) => text.length > 2000)) {
        throw new Error('文字内容最多 2000 字')
      }
      if (minutes === null && activity === '' && outcome === '' && difficulty === '' && nextStep === '') {
        throw new Error('至少填写分钟或一项复盘内容')
      }
      db.workLogSeq += 1
      const workLog: WorkLogDto = {
        id: `work-log-${db.workLogSeq}`,
        itemId: item.id,
        workDay,
        minutes,
        activity,
        outcome,
        difficulty,
        nextStep,
        createdAt: readNow().toISOString(),
      }
      db.workLogs.push(workLog)
      persist()
      return clone({ workLog, totals: totalsFor(item.id) })
    },

    async detail(itemId: string): Promise<ItemDetailDto> {
      const item = db.items.find((candidate) => candidate.id === itemId)
      if (!item) throw new Error('事项不存在，可能已被删除')
      return clone({
        item,
        changes: sortChanges(db.changes.filter((change) => change.itemId === itemId)),
        workLogs: sortWorkLogs(db.workLogs.filter((workLog) => workLog.itemId === itemId)),
        totals: totalsFor(itemId),
      })
    },

    async createBook(input: CreateBookInput): Promise<BookSummaryDto> {
      const title = typeof input.title === 'string' ? input.title.trim() : ''
      if (title.length === 0) throw new Error('本名不能为空')
      if (title.length > 200) throw new Error('本名最多 200 字')
      const bodyMd = typeof input.bodyMd === 'string' ? input.bodyMd : ''
      const dueDay = input.dueDay ?? null
      if (dueDay !== null && !isValidDay(dueDay)) throw new Error('截止日期不合法')
      const priority = input.priority ?? 0
      if (!Number.isInteger(priority) || priority < 0 || priority > 3) {
        throw new Error('优先级取值不合法')
      }
      const rawChildren = input.children ?? []
      if (rawChildren.length > 50) throw new Error('快速列表最多 50 项')
      const childTitles = rawChildren.map((raw, index) =>
        assertChildTitle(raw, `第 ${index + 1} 项子任务名`),
      )

      const book: ItemDto = {
        id: nextId('item'),
        kind: 'book',
        title,
        bodyMd,
        version: 1,
        originDay: readToday(),
        dueDay,
        priority,
        estimateMin: null,
        status: 'pending',
        archived: false,
        trayOrder: nextTrayOrder(),
        parentId: null,
        seriesId: null,
      }
      db.items.push(book)
      for (const childTitle of childTitles) {
        db.items.push({
          id: nextId('item'),
          kind: 'child',
          title: childTitle,
          bodyMd: '',
          version: 1,
          originDay: readToday(),
          dueDay: null,
          priority: 0,
          estimateMin: null,
          status: 'pending',
          archived: false,
          trayOrder: 0,
          parentId: book.id,
          seriesId: null,
        })
      }
      persist()
      return clone(bookSummary(book))
    },

    async addBookChild(input: AddChildInput): Promise<ItemDto> {
      const book = findBook(input.bookId)
      if (book.archived) throw new Error('本已归档，不能再添加子任务')
      const title = assertChildTitle(input.title, '子任务名')
      const child: ItemDto = {
        id: nextId('item'),
        kind: 'child',
        title,
        bodyMd: '',
        version: 1,
        originDay: readToday(),
        dueDay: null,
        priority: 0,
        estimateMin: null,
        status: 'pending',
        archived: false,
        trayOrder: 0,
        parentId: book.id,
        seriesId: null,
      }
      db.items.push(child)
      persist()
      return clone(child)
    },

    async listBookTray(): Promise<BookSummaryDto[]> {
      const books = db.items
        .filter((item) => item.kind === 'book' && !item.archived)
        .sort((a, b) => {
          if (a.trayOrder !== b.trayOrder) return a.trayOrder - b.trayOrder
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
        })
      return books.map((book) => clone(bookSummary(book)))
    },

    async bookDetail(bookId: string): Promise<BookDetailDto> {
      const book = findBook(bookId)
      return clone({
        book: bookSummary(book),
        children: childrenOf(book.id),
      })
    },

    async confirmBookDone(input: ConfirmBookDoneInput): Promise<BookSummaryDto> {
      const book = findBook(input.bookId)
      if (book.archived) throw new Error('本已归档，无需重复确认')
      if (book.version !== input.expectedVersion) {
        throw new Error('本的完成情况已变化，请刷新后重试')
      }
      const remainingCount = bookSummary(book).remainingCount
      if (remainingCount !== input.confirmedRemaining) {
        throw new Error('本的完成情况已变化，请刷新后重试')
      }
      book.archived = true
      book.version += 1
      persist()
      return clone(bookSummary(book))
    },
  }
}
