/**
 * 便签本相关的纯函数：框内平铺合并排序、封面文案、建本表单校验。
 *
 * 契约来源（P0f/P1e）：`BookSummaryDto` 的计数口径（`remainingCount` = pending +
 * in_progress；`estimateMinTotal` 全未设时为 null）、`CreateBookInput.children`
 * 上限 50、逐项 trim 非空。
 */
import type { BookSummaryDto, CreateBookInput, ItemDto } from '../../shared/api'
import { isValidDay } from '../../shared/date'
import { formatDueDay, formatPriority } from './taskNote'
import { formatDuration } from './workLog'

export const BOOK_TITLE_MAX = 200
export const BOOK_CHILD_TITLE_MAX = 200
export const QUICK_LIST_MAX = 50

/** 便签框平铺区的条目：单张便签与本按 trayOrder 合并排序。 */
export type TrayEntry =
  | { kind: 'item'; trayOrder: number; item: ItemDto }
  | { kind: 'book'; trayOrder: number; book: BookSummaryDto }

/** 合并 items 与 books 两条来源，按 trayOrder、id 稳定排序（同序号按条目键）。 */
export function mergeTrayEntries(items: ItemDto[], books: BookSummaryDto[]): TrayEntry[] {
  const entries: TrayEntry[] = [
    ...items.map((item) => ({ kind: 'item' as const, trayOrder: item.trayOrder, item })),
    ...books.map((book) => ({ kind: 'book' as const, trayOrder: book.trayOrder, book })),
  ]
  const keyOf = (entry: TrayEntry): string =>
    entry.kind === 'item' ? `item:${entry.item.id}` : `book:${entry.book.id}`
  return entries.sort((a, b) => {
    if (a.trayOrder !== b.trayOrder) return a.trayOrder - b.trayOrder
    const keyA = keyOf(a)
    const keyB = keyOf(b)
    return keyA < keyB ? -1 : keyA > keyB ? 1 : 0
  })
}

/** 封面完成进度：`2/5`。 */
export function formatBookProgress(book: BookSummaryDto): string {
  return `${book.doneCount}/${book.childCount}`
}

/** 封面简短标记：总截止 / 优先级（未设置时返回 null，不占位）。 */
export function bookBadges(book: BookSummaryDto): string[] {
  const badges: string[] = []
  if (book.dueDay !== null) badges.push(`截止 ${formatDueDay(book.dueDay)}`)
  if (book.priority !== 0) badges.push(`优先级 ${formatPriority(book.priority)}`)
  return badges
}

/** 本内视图的汇总文案：预计合计与投入合计。 */
export function formatBookTotals(book: BookSummaryDto): { estimate: string; actual: string } {
  return {
    estimate:
      book.estimateMinTotal === null ? '预计未设置' : `预计 ${formatDuration(book.estimateMinTotal)}`,
    actual: `实际投入 ${formatDuration(book.actualMinTotal)}`,
  }
}

export interface BookFormValues {
  title: string
  bodyMd: string
  /** 快速列表：多行文本，一行一个子任务名；空行忽略。 */
  quickList: string
  dueDay: string
  priority: number
}

export interface BookFormResult {
  canCreate: boolean
  titleError: string | null
  quickListError: string | null
  dueDayError: string | null
  priorityError: string | null
  input: CreateBookInput | null
}

/** 解析快速列表（忽略空行，trim 每项）。 */
export function parseQuickList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/** 校验并规范化建本表单。 */
export function validateBookForm(values: BookFormValues): BookFormResult {
  const title = values.title.trim()
  let titleError: string | null = null
  if (title.length === 0) {
    titleError = '本名不能为空'
  } else if (title.length > BOOK_TITLE_MAX) {
    titleError = `本名最多 ${BOOK_TITLE_MAX} 字，当前 ${title.length} 字`
  }

  const children = parseQuickList(values.quickList)
  let quickListError: string | null = null
  if (children.length > QUICK_LIST_MAX) {
    quickListError = `快速列表最多 ${QUICK_LIST_MAX} 项，当前 ${children.length} 项`
  } else {
    const tooLong = children.findIndex((child) => child.length > BOOK_CHILD_TITLE_MAX)
    if (tooLong !== -1) {
      quickListError = `第 ${tooLong + 1} 项超过 ${BOOK_CHILD_TITLE_MAX} 字`
    }
  }

  let dueDayError: string | null = null
  const dueDayText = values.dueDay.trim()
  if (dueDayText !== '' && !isValidDay(dueDayText)) {
    dueDayError = '截止日期格式不正确'
  }

  const priorityValid =
    Number.isInteger(values.priority) && values.priority >= 0 && values.priority <= 3
  const priorityError = priorityValid ? null : '优先级取值不合法'

  const canCreate =
    titleError === null &&
    quickListError === null &&
    dueDayError === null &&
    priorityError === null

  return {
    canCreate,
    titleError,
    quickListError,
    dueDayError,
    priorityError,
    input: canCreate
      ? {
          title,
          bodyMd: values.bodyMd,
          dueDay: dueDayText === '' ? null : dueDayText,
          priority: priorityValid ? values.priority : 0,
          children,
        }
      : null,
  }
}
