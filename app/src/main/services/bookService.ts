import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  AddChildInput,
  BookDetailDto,
  BookSummaryDto,
  ConfirmBookDoneInput,
  CreateBookInput,
  ItemDto,
} from '../../shared/api'
import { isValidDay } from '../../shared/date'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import {
  findActualMinTotal,
  findChildAggregate,
  listActualMinTotals,
  listChildAggregates,
  type ChildAggregateRow,
} from '../db/repositories/bookRepository'
import {
  findItemById,
  insertBook,
  insertChild,
  listBookItemsInTray,
  listChildItems,
  nextChildOrder,
  nextTrayOrder,
  updateItemState,
} from '../db/repositories/itemRepository'
import type { Clock } from './clock'
import {
  MAX_BODY_MD_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_TITLE_LENGTH,
  PRIORITY_VALUES,
} from './itemService'

/**
 * 便签本与子任务服务（阶段 2 子波 6）。
 *
 * - `create`：事务内建本（kind=book，入框末位）与快速列表子任务（kind=child，
 *   child_order 0..n-1）；
 * - `addChild`：未归档本内追加子任务，child_order = MAX+1；
 * - `listTray`：未归档本 + 四计两汇总（一次批量查询，不逐本 N+1）；
 * - `detail`：子任务按 (child_order, id) 升序 —— 本内叠放与翻页依赖该顺序；
 * - `confirmDone`：服务端重算 remainingCount 与用户确认值对账，不一致视为陈旧确认。
 *
 * 计数口径（跨日整理/活动框后续复用，不要另起一套）：
 * childCount=全部（含取消）；doneCount=done；cancelledCount=cancelled；
 * remainingCount=pending+in_progress；estimateMinTotal 全 null 时为 null；
 * actualMinTotal 先按子任务聚合 work_log 再求和（禁止一步 join 求和）。
 */

/** 快速列表子任务上限。 */
export const MAX_BOOK_CHILDREN = 50

function normalizeTitle(raw: unknown, label: string): string {
  const title = typeof raw === 'string' ? raw.trim() : ''
  if (title.length < MIN_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', `${label}不能为空`, false)
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', `${label}不能超过 ${MAX_TITLE_LENGTH} 个字符`, false)
  }
  return title
}

/**
 * 快速列表：逐项 trim；空项直接报 `INVALID_INPUT`（不静默丢弃、不改变顺序）。
 * 返回 trim 后的标题数组，顺序即 child_order。
 */
function normalizeChildTitles(raw: string[] | undefined): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    throwAppError('INVALID_INPUT', '快速列表必须是子任务名称数组', false)
  }
  if (raw.length > MAX_BOOK_CHILDREN) {
    throwAppError(
      'INVALID_INPUT',
      `快速列表最多 ${MAX_BOOK_CHILDREN} 项，当前 ${raw.length} 项`,
      false,
    )
  }
  return raw.map((childTitle, index) =>
    normalizeTitle(childTitle, `第 ${index + 1} 个子任务名称`),
  )
}

function normalizePriority(raw: number | undefined): number {
  const priority = raw ?? 0
  if (!Number.isInteger(priority) || !(PRIORITY_VALUES as readonly number[]).includes(priority)) {
    throwAppError('INVALID_INPUT', '优先级只能是 0（未设置）、1（低）、2（中）、3（高）', false)
  }
  return priority
}

function normalizeDueDay(raw: string | null | undefined): string | null {
  const dueDay = raw ?? null
  if (dueDay !== null && !isValidDay(dueDay)) {
    throwAppError(
      'INVALID_INPUT',
      '截止日期必须是合法的本地日期（YYYY-MM-DD），例如 2026-02-28',
      false,
    )
  }
  return dueDay
}

function normalizeBodyMd(raw: string | undefined): string {
  const bodyMd = raw ?? ''
  if (typeof bodyMd !== 'string') {
    throwAppError('INVALID_INPUT', '便签本说明必须是文本', false)
  }
  if (bodyMd.length > MAX_BODY_MD_LENGTH) {
    throwAppError('INVALID_INPUT', `便签本说明不能超过 ${MAX_BODY_MD_LENGTH} 个字符`, false)
  }
  return bodyMd
}

/** 取本并校验 kind；不存在 / 不是本都按 INVALID_INPUT 返回可展示原因。 */
function requireBook(db: SqliteDatabase, bookId: string): ItemDto {
  const book = findItemById(db, bookId)
  if (book === null) {
    throwAppError('INVALID_INPUT', '要操作的便签本不存在，可能已被删除，请刷新后重试', false)
  }
  if (book.kind !== 'book') {
    throwAppError('INVALID_INPUT', '目标事项不是便签本', false)
  }
  return book
}

function toBookSummary(
  book: ItemDto,
  aggregate: ChildAggregateRow | null,
  actualMinTotal: number,
): BookSummaryDto {
  const estimateMinCount = aggregate?.estimateMinCount ?? 0
  return {
    id: book.id,
    title: book.title,
    bodyMd: book.bodyMd,
    version: book.version,
    trayOrder: book.trayOrder,
    dueDay: book.dueDay,
    priority: book.priority,
    archived: book.archived,
    childCount: aggregate?.childCount ?? 0,
    doneCount: aggregate?.doneCount ?? 0,
    cancelledCount: aggregate?.cancelledCount ?? 0,
    remainingCount: aggregate?.remainingCount ?? 0,
    // 全部子任务都没设预计 → null（与“合计 0 分钟”可区分）。
    estimateMinTotal:
      estimateMinCount === 0 ? null : (aggregate?.estimateMinSum ?? 0),
    actualMinTotal,
  }
}

/** 单本汇总（写命令返回 / detail 用；两次聚合查询）。 */
function buildBookSummary(db: SqliteDatabase, book: ItemDto): BookSummaryDto {
  return toBookSummary(book, findChildAggregate(db, book.id), findActualMinTotal(db, book.id))
}

/**
 * 批量把本行 ItemDto 补成 `BookSummaryDto`：聚合一次查全部本、投入合计一次查全部本，
 * 不逐本查询（便签框与归档读模型共用，避免 N+1）。
 */
export function summarizeBookRows(
  db: SqliteDatabase,
  books: readonly ItemDto[],
): BookSummaryDto[] {
  const aggregateByBookId = new Map(
    listChildAggregates(db).map((aggregate) => [aggregate.bookId, aggregate]),
  )
  const actualByBookId = listActualMinTotals(db)
  return books.map((book) =>
    toBookSummary(
      book,
      aggregateByBookId.get(book.id) ?? null,
      actualByBookId.get(book.id) ?? 0,
    ),
  )
}

/** 便签本服务对外接口（IPC handler 消费）。 */
export interface BookService {
  create(input: CreateBookInput): BookSummaryDto
  addChild(input: AddChildInput): ItemDto
  listTray(): BookSummaryDto[]
  detail(bookId: string): BookDetailDto
  confirmDone(input: ConfirmBookDoneInput): BookSummaryDto
}

export interface BookServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createBookService({ db, clock }: BookServiceDeps): BookService {
  return {
    create(input) {
      const title = normalizeTitle(input.title, '便签本名称')
      const bodyMd = normalizeBodyMd(input.bodyMd)
      const dueDay = normalizeDueDay(input.dueDay)
      const priority = normalizePriority(input.priority)
      const childTitles = normalizeChildTitles(input.children)

      return withImmediateTransaction(db, () => {
        const bookId = randomUUID()
        insertBook(db, {
          id: bookId,
          title,
          bodyMd,
          originDay: clock.today(),
          dueDay,
          priority,
          trayOrder: nextTrayOrder(db),
        })
        childTitles.forEach((childTitle, index) => {
          insertChild(db, {
            id: randomUUID(),
            title: childTitle,
            parentId: bookId,
            originDay: clock.today(),
            childOrder: index,
          })
        })
        const created = findItemById(db, bookId)
        if (created === null) {
          throw new Error('创建便签本后未能读回，数据库状态异常')
        }
        return buildBookSummary(db, created)
      })
    },

    addChild(input) {
      const title = normalizeTitle(input.title, '子任务名称')
      return withImmediateTransaction(db, () => {
        const book = requireBook(db, input.bookId)
        if (book.archived) {
          throwAppError('INVALID_INPUT', '便签本已归档，不能再添加子任务', false)
        }
        const childId = randomUUID()
        insertChild(db, {
          id: childId,
          title,
          parentId: book.id,
          originDay: clock.today(),
          childOrder: nextChildOrder(db, book.id),
        })
        const created = findItemById(db, childId)
        if (created === null) {
          throw new Error('添加子任务后未能读回，数据库状态异常')
        }
        return created
      })
    },

    listTray() {
      return summarizeBookRows(db, listBookItemsInTray(db))
    },

    detail(bookId) {
      const book = requireBook(db, bookId)
      // 注意：顺序即本内叠放/翻页顺序，不要改成按标题或状态排序。
      const children = listChildItems(db, book.id)
      return { book: buildBookSummary(db, book), children }
    },

    confirmDone(input) {
      return withImmediateTransaction(db, () => {
        const book = requireBook(db, input.bookId)
        if (book.archived) {
          throwAppError('INVALID_INPUT', '便签本已归档，不能重复确认完成', false)
        }

        const latestSummary = buildBookSummary(db, book)
        if (book.version !== input.expectedVersion) {
          throwAppError(
            'STALE_VERSION',
            '便签本已被其他操作修改，请刷新后重新确认',
            false,
            latestSummary,
          )
        }
        if (!Number.isInteger(input.confirmedRemaining) || input.confirmedRemaining < 0) {
          throwAppError('INVALID_INPUT', '确认的仍需执行数必须是非负整数', false)
        }
        if (latestSummary.remainingCount !== input.confirmedRemaining) {
          // 用户看到 N 项未完成、实际已变化：拒绝陈旧确认，带最新汇总供刷新。
          throwAppError(
            'STALE_VERSION',
            `便签本仍需执行的数量已变化（当前 ${latestSummary.remainingCount} 项），请刷新后重新确认`,
            false,
            latestSummary,
          )
        }

        // 允许 remainingCount > 0 时归档：用户已明确确认整本完成。
        const updatedRows = updateItemState(db, {
          itemId: book.id,
          status: book.status,
          archived: true,
          expectedVersion: book.version,
        })
        if (updatedRows === 0) {
          const latest = findItemById(db, book.id)
          throwAppError(
            'STALE_VERSION',
            '便签本已被其他操作修改，请刷新后重新确认',
            false,
            latest === null ? undefined : buildBookSummary(db, latest),
          )
        }

        const archived = findItemById(db, book.id)
        if (archived === null) {
          throw new Error('归档便签本后未能读回，数据库状态异常')
        }
        return buildBookSummary(db, archived)
      })
    },
  }
}
