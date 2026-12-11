import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { ArchivedItemsDto } from '../../shared/api'
import { listArchivedBooks, listArchivedItems } from '../db/repositories/itemRepository'
import { summarizeBookRows } from './bookService'

/**
 * 归档读模型（`item.listArchived`）：
 * - `items`：`archived=1` 的独立事项（kind 为 task / plain），不含子任务/重复实例/本；
 * - `books`：`archived=1` 的便签本，复用 `summarizeBookRows` 的批量聚合（不是 N+1）。
 * 两者排序均按契约注释：`version DESC, id DESC`（无 archived_at，用版本近似近期在前）。
 */
export interface ArchiveService {
  listArchived(): ArchivedItemsDto
}

export interface ArchiveServiceDeps {
  readonly db: SqliteDatabase
}

export function createArchiveService({ db }: ArchiveServiceDeps): ArchiveService {
  return {
    listArchived() {
      const items = listArchivedItems(db)
      const books = summarizeBookRows(db, listArchivedBooks(db))
      return { items, books }
    },
  }
}
