/**
 * `BoardDataSource` 的内存实现（波 2 引入；P2e 起补上按日状态 / 状态变更 / 执行记录，
 * 供单测与无 IPC 的浏览器预览）。真实运行时由 `ipcDataSource` 走 SQLite。
 *
 * - 数据在内存结构里维护并整体写入 localStorage，刷新页面不丢；本文件不触碰 IPC；
 * - 方法返回已解包的 DTO 克隆，失败时 reject：错误展示由 store 统一处理；
 * - 已整理的未完成任务保留历史卡并回框。普通便签仍按全部日期去重；
 * - 状态语义与 P1d 契约一致：`statusOnDay` 由 `effectiveDay <= 板日` 的 change 折叠而来，
 *   `statusChangeDay` 是决定该状态的那条 change 的发生日；从未变更过为 null。
 */
import type {
  AddChildInput,
  ArchivedItemsDto,
  BoardCardDto,
  BoardItemDto,
  BookDetailDto,
  BookSummaryDto,
  ConfirmBookDoneInput,
  CreateBookInput,
  CreatePlainNoteInput,
  CreateRepeatInput,
  CreateTaskInput,
  Day,
  FixedEventDto,
  DeleteInput,
  DocumentDetailDto,
  DocumentDto,
  DocumentRevisionDto,
  ItemDetailDto,
  ItemDto,
  MoveCardInput,
  PlaceCardInput,
  RecordResult,
  RemoveCardInput,
  RepeatRuleDto,
  RestoreInput,
  RestoreResult,
  SaveDocumentInput,
  SeriesDto,
  UpdateTaskRuleInput,
  TaskChangeDto,
  TaskStatus,
  TransitionInput,
  TransitionResult,
  UpdateContentInput,
  UpdateDeadlineInput,
  WorkLogDto,
  WorkLogInput,
  WorkTotalsDto,
} from '../../shared/api'
import { isValidDay, todayOf } from '../../shared/date'
import { firstOccurrence, isSeriesDueOnDay as ruleDueOn } from '../../shared/repeatRule'
import { formatRepeatRule } from '../../shared/repeat'
import { firstNonEmptyLine, stripInlineMarkdown } from '../lib/noteText'
import { filterTrayItems } from '../lib/tray'
import type { BoardDataSource } from './BoardDataSource'
import type { BoardViewData } from './types'

export const MEMORY_STORAGE_KEY = 'schedule.board.stage1.v1'

/** 内存版重复规则：模板 + 规则 + 已跳过的日期（物化语义与 P1f 对齐）。 */
interface MemorySeries {
  id: string
  rule: RepeatRuleDto
  title: string
  bodyMd: string
  priority: number
  estimateMin: number | null
  version: number
  /** 被「删除本次」屏蔽的 originDay（幂等；不会再生成）。 */
  skipped: Day[]
}

interface MemoryDb {
  version: 1
  seq: number
  traySeq: number
  changeSeq: number
  workLogSeq: number
  items: ItemDto[]
  cards: BoardCardDto[]
  closedDays: Day[]
  changes: TaskChangeDto[]
  workLogs: WorkLogDto[]
  series: MemorySeries[]
  documents: DocumentDto[]
  documentRevisions: DocumentRevisionDto[]
  docSeq: number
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
    closedDays: [],
    changes: [],
    workLogs: [],
    series: [],
    documents: [],
    documentRevisions: [],
    docSeq: 0,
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
    closedDays: (parsed.closedDays as Day[]) ?? [],
    changes: Array.isArray(parsed.changes) ? (parsed.changes as TaskChangeDto[]) : [],
    workLogs: Array.isArray(parsed.workLogs) ? (parsed.workLogs as WorkLogDto[]) : [],
    series: Array.isArray(parsed.series) ? (parsed.series as MemorySeries[]) : [],
    documents: Array.isArray(parsed.documents) ? (parsed.documents as DocumentDto[]) : [],
    documentRevisions: Array.isArray(parsed.documentRevisions)
      ? (parsed.documentRevisions as DocumentRevisionDto[])
      : [],
    docSeq: typeof parsed.docSeq === 'number' ? parsed.docSeq : 0,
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

export interface MemoryBoard extends BoardDataSource {
  itemsForCalendar(): ItemDto[]
  setEventLink(id: string, event?: FixedEventDto): void
  statusAt(id: string, day: Day): TaskStatus
}

export function createMemoryDataSource(options: MemoryDataSourceOptions = {}): MemoryBoard {
  const linkedEvents = new Map<string, FixedEventDto>()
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
      storage.setItem(storageKey, JSON.stringify(db, (key, value) => key === 'linkedEventId' ? undefined : value))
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

  function findDocument(docId: string): DocumentDto | undefined {
    return db.documents.find((document) => document.id === docId)
  }

  function findDocumentCard(day: Day, docId: string): BoardCardDto | undefined {
    return db.cards.find((card) => card.boardDay === day && card.docId === docId)
  }

  function sortCards(cards: BoardCardDto[]): BoardCardDto[] {
    return [...cards].sort((a, b) => {
      if (a.zOrder !== b.zOrder) return a.zOrder - b.zOrder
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
      // 值 = 0；为什么暂不完整：内存数据源尚未接 plan_block 汇总；
      // 谁替换：P2v 实现「已安排时长」后改为按 db.blocks 算块时长合计，删除本占位（p0ac 兼容补丁）。
      plannedMin: 0,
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

  // ── 重复任务（物化语义与 P1f 对齐：访问即生成、幂等、skip 后不再生成）──

  function seriesLabel(series: MemorySeries): string {
    return formatRepeatRule(series.rule)
  }

  function labelForSeriesId(seriesId: string | null): string | null {
    if (seriesId === null) return null
    const series = db.series.find((candidate) => candidate.id === seriesId)
    return series ? seriesLabel(series) : null
  }

  /** 访问某日板面时按规则物化当天实例（幂等；被 skip 的日期不再生成）。 */
  function materialize(day: Day): void {
    let changed = false
    for (const series of db.series) {
      if (!ruleDueOn(series.rule, day)) continue
      if (series.skipped.includes(day)) continue
      const existing = db.items.find(
        (item) =>
          item.kind === 'repeat' && item.seriesId === series.id && item.originDay === day,
      )
      if (existing && db.cards.some(card => card.itemId === existing.id && card.boardDay === day)) continue

      const item: ItemDto = existing ?? {
        id: nextId('item'),
        kind: 'repeat',
        title: series.title,
        bodyMd: series.bodyMd,
        version: 1,
        originDay: day,
        dueDay: null,
        priority: series.priority,
        estimateMin: series.estimateMin,
        status: 'pending',
        archived: false,
        trayOrder: 0,
        parentId: null,
        seriesId: series.id,
        // 重复实例不会有跨日整理来源日（只有独立任务可能有）。
        returnedFromDay: null,
      }
      if (!existing) db.items.push(item)
      // 默认瀑布位置（与 P1f 规则一致）：p2 侧不参与算位置。
      const existingCards = db.cards.filter((card) => card.boardDay === day).length
      const w = 0.18
      const h = 0.2
      const position = clampPosition(0.06 + (existingCards % 4) * 0.22, 0.1 + Math.floor(existingCards / 4) * 0.24, w, h)
      db.cards.push({
        id: nextId('card'),
        boardDay: day,
        itemId: item.id,
        docId: null,
        x: position.x,
        y: position.y,
        w,
        h,
        zOrder: existingCards + 1,
        version: 1,
      })
      changed = true
    }
    if (changed) persist()
  }

  function summarizeSeries(series: MemorySeries): SeriesDto {
    return {
      id: series.id,
      kind: 'task',
      rule: clone(series.rule),
      ruleLabel: seriesLabel(series),
      version: series.version,
    }
  }

  function normalizeRepeatRule(rule: RepeatRuleDto): RepeatRuleDto {
    if (typeof rule !== 'object' || rule === null) throw new Error('重复规则不能为空')
    const startDay = assertDay(rule.startDay)
    const untilDay = rule.untilDay === null ? null : assertDay(rule.untilDay)
    if (untilDay !== null && untilDay < startDay) throw new Error('结束日期不能早于起始日')
    if (rule.frequency !== 'daily' && rule.frequency !== 'weekly') {
      throw new Error('重复频率不合法')
    }
    if (!Number.isInteger(rule.intervalN) || rule.intervalN < 1) {
      throw new Error('重复间隔需为大于等于 1 的整数')
    }
    let weekdays: number[] = []
    if (rule.frequency === 'daily') {
      if (rule.weekdays.length !== 0) throw new Error('每日规则不能指定星期')
    } else {
      if (rule.weekdays.length === 0) throw new Error('每周规则至少选择一个星期')
      const unique = [...new Set(rule.weekdays)].sort((a, b) => a - b)
      if (unique.length !== rule.weekdays.length) throw new Error('星期不能重复')
      if (unique.some((weekday) => !Number.isInteger(weekday) || weekday < 0 || weekday > 6)) {
        throw new Error('星期取值需为 0–6')
      }
      weekdays = unique
    }
    return { startDay, untilDay, frequency: rule.frequency, intervalN: rule.intervalN, weekdays }
  }

  /** 永久删除一个事项的关联数据与行（不处理书的子任务）。 */
  function cascadeDeleteItemRow(item: ItemDto): void {
    db.cards = db.cards.filter((card) => card.itemId !== item.id)
    db.changes = db.changes.filter((change) => change.itemId !== item.id)
    db.workLogs = db.workLogs.filter((workLog) => workLog.itemId !== item.id)
    db.items = db.items.filter((candidate) => candidate.id !== item.id)
  }

  function settleBefore(today: Day): void {
    const closed = new Set(db.closedDays)
    const overdue = db.cards.filter(card => card.boardDay < today && !closed.has(card.boardDay))
    if (!overdue.length) return
    const items = new Map(db.items.map(item => [item.id, item]))
    for (const { boardDay, itemId } of overdue.sort((a,b) => a.boardDay.localeCompare(b.boardDay))) {
      closed.add(boardDay)
      const item = itemId && items.get(itemId)
      if (!item || item.kind !== 'task') continue
      const { statusOnDay: status } = statusOnDay(item.id, boardDay)
      if (status === 'done' || status === 'cancelled') continue
      if (!item.returnedFromDay || boardDay > item.returnedFromDay) item.returnedFromDay = boardDay
      item.trayOrder = nextTrayOrder()
    }
    db.closedDays = [...closed]
    persist()
  }

  function trayForDay(day: Day): ItemDto[] {
    assertDay(day)
    const visible = db.items.filter(item => !item.archived && (item.kind === 'task' || item.kind === 'plain'))
    return clone(filterTrayItems(visible, db.cards))
  }

  function requireArchivedItem(itemId: string, action: string): ItemDto {
    const item = db.items.find((candidate) => candidate.id === itemId)
    if (!item) throw new Error('内容不存在，可能已被删除')
    if (!item.archived) throw new Error(`只有已归档的内容可以${action}`)
    return item
  }

  return {
    itemsForCalendar: () => clone(db.items),
    statusAt: (id, day) => statusOnDay(id, day).statusOnDay,
    setEventLink(id, event) {
      const item = db.items.find(row => row.id === id)
      if (!item) return
      if (event) {
        linkedEvents.set(id, event)
        item.linkedEventId = event.id
      } else {
        linkedEvents.delete(id)
        delete item.linkedEventId
      }
    },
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
        returnedFromDay: null,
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
        ...(input.dueTime ? { dueTime: input.dueTime } : {}),
        priority: normalized.priority,
        estimateMin: normalized.estimateMin,
        status: 'pending',
        archived: false,
        trayOrder: nextTrayOrder(),
        parentId: null,
        seriesId: null,
        returnedFromDay: null,
      }
      db.items.push(item)
      persist()
      return clone(item)
    },

    async listTray(day: Day): Promise<ItemDto[]> {
      return trayForDay(day)
    },

    async getBoard(day: Day): Promise<BoardViewData> {
      assertDay(day)
      if (day === readToday()) settleBefore(day)
      // 访问即物化：按规则生成当天重复任务实例（幂等）。
      materialize(day)
      const cards = sortCards(db.cards.filter((card) => card.boardDay === day))
      const itemsById: Record<string, BoardItemDto> = {}
      for (const card of cards) {
        if (card.itemId === null) continue
        const item = db.items.find((candidate) => candidate.id === card.itemId)
        if (!item) continue
        const series = item.seriesId && db.series.find(s => s.id === item.seriesId)
        itemsById[item.id] = clone({
          ...(series ? { repeatSeries: summarizeSeries(series) } : {}),
          ...item,
          ...statusOnDay(item.id, day),
          workSummary: {
            ...totalsFor(item.id),
            dayMin: db.workLogs.reduce((sum, log) => sum + (log.itemId === item.id && log.workDay === day ? log.minutes ?? 0 : 0), 0),
          },
          parentTitle: parentTitleOf(item),
          repeatLabel: item.kind === 'repeat' ? labelForSeriesId(item.seriesId) : null,
        })
      }
      const documentsById: Record<string, DocumentDto> = {}
      for (const card of cards) {
        if (card.docId === null) continue
        const document = findDocument(card.docId)
        if (document) documentsById[document.id] = clone(document)
      }
      return clone({ day, cards, itemsById, documentsById })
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
        docId: null,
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

    async resizeCard(input: {
      cardId: string
      w: number
      h: number
      expectedVersion: number
    }): Promise<BoardCardDto> {
      const card = db.cards.find((candidate) => candidate.id === input.cardId)
      if (!card) throw new Error('便签不在该日白板上，请刷新后重试')
      if (card.version !== input.expectedVersion) {
        throw new Error('便签已在别处更新，请刷新后重试')
      }
      // 只改宽高，坐标原样保留；超出板边时按当前坐标夹紧。
      card.w = Math.min(Math.max(input.w, 0.08), Math.max(0.08, 1 - card.x))
      card.h = Math.min(Math.max(input.h, 0.08), Math.max(0.08, 1 - card.y))
      card.version += 1
      persist()
      return clone(card)
    },

    async remove(input: RemoveCardInput): Promise<void> {      const day = assertDay(input.day)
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
      // 与 P1d/P1g 对齐：重复实例 archived 恒为 false；其它事项 only done 归档，
      // cancelled 不改 archived（仍会出现在便签框）。
      if (item.kind === 'repeat') item.archived = false
      else if (input.target === 'done' && item.kind === 'task') item.archived = true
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
        linkedEvent: linkedEvents.get(itemId),
        changes: sortChanges(db.changes.filter((change) => change.itemId === itemId)),
        workLogs: sortWorkLogs(db.workLogs.filter((workLog) => workLog.itemId === itemId)),
        totals: totalsFor(itemId),
        plannedBlocks: [],
      })
    },

    async updateContent(input: UpdateContentInput): Promise<ItemDto> {
      const item = db.items.find(i => i.id === input.itemId)
      if (!item || item.archived || db.items.some(i => i.id === item.parentId && i.archived)) throw new Error('不能修改已删除或归档的便签')
      if (item.version !== input.expectedVersion) throw new Error('内容已变化，请重新打开后修改')
      const title = item.kind === 'plain' ? item.title : input.title.trim()
      if (item.kind === 'plain' ? !input.bodyMd.trim() : !title) throw new Error('内容不能为空')
      if (title.length > 200 || input.bodyMd.length > 200000) throw new Error('名称或正文过长')
      item.title = title
      item.bodyMd = input.bodyMd
      item.version++
      persist()
      return clone(item)
    },

    async updateDeadline(input: UpdateDeadlineInput): Promise<ItemDto> {
      const item = db.items.find((candidate) => candidate.id === input.itemId)
      if (!item) throw new Error('事项不存在，可能已被删除')
      if (item.version !== input.expectedVersion) {
        throw new Error('事项版本已变化，请刷新后重试')
      }
      if (input.dueDay !== null && !isValidDay(input.dueDay)) {
        throw new Error('截止日期不合法')
      }
      item.dueDay = input.dueDay
      item.dueTime = !input.dueDay ? null : input.dueTime === undefined ? item.dueTime : input.dueTime
      if (input.priority !== undefined) item.priority = input.priority
      item.version += 1
      persist()
      return clone(item)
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
        returnedFromDay: null,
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
          returnedFromDay: null,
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
        returnedFromDay: null,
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

    async createRepeat(input: CreateRepeatInput): Promise<SeriesDto> {
      const title = typeof input.title === 'string' ? input.title.trim() : ''
      if (title.length === 0) throw new Error('任务名不能为空')
      if (title.length > 200) throw new Error('任务名最多 200 字')
      const bodyMd = typeof input.bodyMd === 'string' ? input.bodyMd : ''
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
      const rule = normalizeRepeatRule(input.rule)
      const series: MemorySeries = {
        id: nextId('series'),
        rule,
        title,
        bodyMd,
        priority,
        estimateMin,
        version: 1,
        skipped: [],
      }
      db.series.push(series)
      // 与 P1f 对齐：立刻物化起始日当天（若起始日当天到期）。
      materialize(rule.startDay)
      persist()
      return clone(summarizeSeries(series))
    },

    async updateTaskRule(input: UpdateTaskRuleInput) {
      const series = db.series.find(s => s.id === input.seriesId)
      if (!series || series.version !== input.expectedVersion) throw new Error('重复规则已变化，请重新打开')
      const rule = normalizeRepeatRule(input.rule)
      const first = firstOccurrence(rule, new Set(series.skipped))
      if (!first) throw new Error('所选日期范围内没有可生成的便签')
      series.rule = rule
      series.version++
      const instances = db.items.filter(item => item.seriesId === series.id)
      const obsolete = new Set(instances.filter(i => !ruleDueOn(rule, i.originDay)).map(i => i.id))
      db.cards = db.cards.filter(card => !card.itemId || !obsolete.has(card.itemId))
      for (const day of new Set([first, ...instances.map(i => i.originDay)])) {
        if (ruleDueOn(rule, day)) materialize(day)
      }
      persist()
      return first
    },

    async skipRepeat(input: { seriesId: string; originDay: Day }): Promise<void> {
      const series = db.series.find((candidate) => candidate.id === input.seriesId)
      if (!series) throw new Error('重复规则不存在，可能已被删除')
      const originDay = assertDay(input.originDay)
      // 幂等：已跳过再跳过仍成功。
      if (!series.skipped.includes(originDay)) series.skipped.push(originDay)
      // 删除该次已生成的实例与卡片（不影响其它日期）。
      const instances = db.items.filter(
        (item) =>
          item.kind === 'repeat' &&
          item.seriesId === input.seriesId &&
          item.originDay === originDay,
      )
      for (const instance of instances) {
        db.cards = db.cards.filter((card) => card.itemId !== instance.id)
        db.items = db.items.filter((item) => item.id !== instance.id)
      }
      persist()
    },

    async listArchived(): Promise<ArchivedItemsDto> {
      const archivedItems = db.items
        .filter((item) => item.archived && (item.kind === 'task' || item.kind === 'plain'))
        .sort((a, b) => (b.version !== a.version ? b.version - a.version : b.id < a.id ? -1 : 1))
      const archivedBooks = db.items
        .filter((item) => item.kind === 'book' && item.archived)
        .sort((a, b) => (b.version !== a.version ? b.version - a.version : b.id < a.id ? -1 : 1))
      return clone({
        items: archivedItems,
        books: archivedBooks.map((book) => bookSummary(book)),
      })
    },

    async restore(input: RestoreInput): Promise<RestoreResult> {
      const item = requireArchivedItem(input.itemId, '恢复')
      if (item.version !== input.expectedVersion) {
        throw new Error('内容已在别处更新，请刷新后重试')
      }
      item.archived = false
      item.version += 1
      let change: TaskChangeDto | null = null
      if (item.status === 'done' || item.status === 'cancelled') {
        const fromState = item.status
        db.changeSeq += 1
        change = {
          id: `change-${db.changeSeq}`,
          itemId: item.id,
          effectiveDay: readToday(),
          recordedAt: readNow().toISOString(),
          seq: db.changeSeq,
          fromState,
          toState: 'pending',
          reason: '从归档恢复',
          reversesId: null,
        }
        db.changes.push(change)
        item.status = 'pending'
      }
      persist()
      return clone({ item, change })
    },

    async delete(input: DeleteInput): Promise<void> {
      const item = input.activeBookChildCount !== undefined
        ? db.items.find(row => row.id === input.itemId && row.kind === 'book' && !row.archived)
        : input.trayDay === undefined
          ? requireArchivedItem(input.itemId, '删除')
          : trayForDay(input.trayDay).find(row => row.id === input.itemId)
      if (input.activeBookChildCount !== undefined && (input.trayDay !== undefined ||
        db.items.filter(row => row.parentId === input.itemId).length !== input.activeBookChildCount)) {
        throw new Error('便签本已变化，请核对后再删除')
      }
      if (!item) throw new Error('该便签已不在框内，请刷新后重试')
      if (item.version !== input.expectedVersion) {
        throw new Error('内容已在别处更新，请刷新后重试')
      }
      // 本：连带删除全部子任务及其卡片/状态变更/投入。
      if (item.kind === 'book') {
        const children = db.items.filter(
          (candidate) => candidate.kind === 'child' && candidate.parentId === item.id,
        )
        for (const child of children) cascadeDeleteItemRow(child)
      }
      cascadeDeleteItemRow(item)
      persist()
    },

    async documentCreate(input: SaveDocumentInput): Promise<DocumentDto> {
      if (input.id !== undefined) throw new Error('新建文档不能带 id')
      const homeDay = assertDay(input.homeDay)
      const title = typeof input.title === 'string' ? input.title.trim() : ''
      const bodyMd = typeof input.bodyMd === 'string' ? input.bodyMd : ''
      const document: DocumentDto = {
        id: nextId('doc'),
        homeDay,
        title,
        bodyMd,
        version: 1,
        archived: false,
      }
      db.documents.push(document)
      persist()
      return clone(document)
    },

    async documentSave(input: SaveDocumentInput): Promise<DocumentDto> {
      if (input.id === undefined) throw new Error('保存文档必须带 id')
      const document = findDocument(input.id)
      if (!document) throw new Error('文档不存在，可能已被删除')
      if (
        typeof input.expectedVersion !== 'number' ||
        document.version !== input.expectedVersion
      ) {
        throw new Error('文档已在别处更新，请刷新后重试')
      }
      db.documentRevisions.push({
        docId: document.id,
        version: document.version,
        title: document.title,
        bodyMd: document.bodyMd,
        savedAt: readNow().toISOString(),
      })
      document.title = typeof input.title === 'string' ? input.title.trim() : ''
      document.bodyMd = typeof input.bodyMd === 'string' ? input.bodyMd : ''
      document.version += 1
      persist()
      return clone(document)
    },

    async documentDetail(docId: string): Promise<DocumentDetailDto> {
      const document = findDocument(docId)
      if (!document) throw new Error('文档不存在，可能已被删除')
      const revisions = db.documentRevisions
        .filter((revision) => revision.docId === docId)
        .sort((a, b) => b.version - a.version)
      return clone({ doc: document, revisions })
    },

    async documentArchive(input: {
      id: string
      expectedVersion: number
    }): Promise<DocumentDto> {
      const document = findDocument(input.id)
      if (!document) throw new Error('文档不存在，可能已被删除')
      if (document.archived) return clone(document)
      if (document.version !== input.expectedVersion) {
        throw new Error('文档已在别处更新，请刷新后重试')
      }
      document.archived = true
      document.version += 1
      persist()
      return clone(document)
    },

    async placeDocument(input: {
      day: Day
      docId: string
      x: number
      y: number
      w: number
      h: number
    }): Promise<BoardCardDto> {
      const day = assertDay(input.day)
      const document = findDocument(input.docId)
      if (!document) throw new Error('文档不存在，无法放置')
      if (!document.archived && document.homeDay !== day) {
        throw new Error('未归档文档只能放在所属白板')
      }
      const existing = findDocumentCard(day, input.docId)
      if (existing) return clone(existing)
      const w = assertFinite(input.w, '文档卡宽度')
      const h = assertFinite(input.h, '文档卡高度')
      if (!(w > 0) || !(h > 0)) throw new Error('文档卡尺寸不合法')
      const position = clampPosition(clamp01(input.x), clamp01(input.y), w, h)
      const maxZOrder = db.cards.reduce(
        (max, card) => (card.boardDay === day ? Math.max(max, card.zOrder) : max),
        0,
      )
      const card: BoardCardDto = {
        id: nextId('card'),
        boardDay: day,
        itemId: null,
        docId: input.docId,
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

    async removeDocument(input: { day: Day; docId: string }): Promise<void> {
      const day = assertDay(input.day)
      const index = db.cards.findIndex(
        (card) => card.boardDay === day && card.docId === input.docId,
      )
      if (index === -1) return
      db.cards.splice(index, 1)
      persist()
    },
  }
}
