/**
 * `BoardDataSource` 的内存实现（波 2 用，波 3 换成 IPC 实现）。
 *
 * - 数据在 `Map` 式结构（items + cards 两个数组）里维护，并整体写入 localStorage，
 *   刷新页面不丢；本文件不触碰 IPC / `window.api`。
 * - 方法返回已解包的 DTO 克隆，失败时 reject：错误展示由 store 统一处理。
 * - 便签框规则：该日板上已有卡片的事项不出现；新收纳项 `trayOrder` 取最大 +1 排末位。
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
import { isValidDay, todayOf } from '../../shared/date'
import { firstNonEmptyLine, stripInlineMarkdown } from '../lib/noteText'
import type { BoardDataSource } from './BoardDataSource'
import type { BoardViewData } from './types'

export const MEMORY_STORAGE_KEY = 'schedule.board.stage1.v1'

interface MemoryDb {
  version: 1
  seq: number
  traySeq: number
  items: ItemDto[]
  cards: BoardCardDto[]
}

export interface MemoryDataSourceOptions {
  /** localStorage 键；单测可传独立键隔离用例。 */
  storageKey?: string
  /** 传 null 关闭持久化（单测用）；不传用 window.localStorage。 */
  storage?: Storage | null
  /** 覆盖「今天」的来源（单测固定日期用）。 */
  today?: () => Day
}

function emptyDb(): MemoryDb {
  return { version: 1, seq: 0, traySeq: 0, items: [], cards: [] }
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

function isMemoryDb(value: unknown): value is MemoryDb {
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

  let db: MemoryDb = emptyDb()
  if (storage) {
    try {
      const raw = storage.getItem(storageKey)
      const parsed: unknown = raw ? JSON.parse(raw) : null
      if (isMemoryDb(parsed)) db = parsed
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
        (item) => !item.archived && item.kind !== 'book' && !placed.has(item.id),
      )
      return clone(sortTray(visible))
    },

    async getBoard(day: Day): Promise<BoardViewData> {
      assertDay(day)
      const cards = sortCards(db.cards.filter((card) => card.boardDay === day))
      const itemsById: Record<string, ItemDto> = {}
      for (const card of cards) {
        const item = db.items.find((candidate) => candidate.id === card.itemId)
        if (item) itemsById[item.id] = clone(item)
      }
      return clone({ day, cards, itemsById })
    },

    async place(input: PlaceCardInput): Promise<BoardCardDto> {
      const day = assertDay(input.day)
      const item = db.items.find((candidate) => candidate.id === input.itemId)
      if (!item) throw new Error('便签不存在，无法放置')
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
      if (item) item.trayOrder = nextTrayOrder()
      persist()
    },
  }
}
