import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  Day,
  DocumentDto,
  DocumentRevisionDto,
} from '../../../shared/api'

/**
 * document / document_revision 表仓储：只做 SQL 与 snake_case ↔ camelCase 映射。
 * 版本链、旧版本留档、归档边界在 services/documentService。
 */

interface DocumentRow {
  readonly id: string
  readonly home_day: Day
  readonly title: string
  readonly body_md: string
  readonly version: number
  readonly archived: number
}

const DOCUMENT_COLUMNS = 'id, home_day, title, body_md, version, archived'

function mapDocumentRow(row: DocumentRow): DocumentDto {
  return {
    id: row.id,
    homeDay: row.home_day,
    title: row.title,
    bodyMd: row.body_md,
    version: row.version,
    archived: row.archived === 1,
  }
}

export interface InsertDocumentParams {
  readonly id: string
  readonly homeDay: Day
  readonly title: string
  readonly bodyMd: string
}

/** 新建文档（version=1、archived=0；不建卡）。 */
export function insertDocument(
  db: SqliteDatabase,
  params: InsertDocumentParams,
): DocumentDto {
  db.prepare(
    `INSERT INTO document (id, home_day, title, body_md, version, archived)
     VALUES (@id, @homeDay, @title, @bodyMd, 1, 0)`,
  ).run(params)
  const created = findDocumentById(db, params.id)
  if (created === null) throw new Error('插入文档后未能读回，数据库状态异常')
  return created
}

/** 按 id 取文档；不存在返回 null。 */
export function findDocumentById(db: SqliteDatabase, docId: string): DocumentDto | null {
  const row = db
    .prepare(`SELECT ${DOCUMENT_COLUMNS} FROM document WHERE id = ?`)
    .get(docId) as DocumentRow | undefined
  return row === undefined ? null : mapDocumentRow(row)
}

export interface UpdateDocumentParams {
  readonly id: string
  readonly title: string
  readonly bodyMd: string
  readonly expectedVersion: number
}

/** 保存正文新版本：`WHERE id=? AND version=?`，version+1；返回受影响行数。 */
export function updateDocument(db: SqliteDatabase, params: UpdateDocumentParams): number {
  return db
    .prepare(
      `UPDATE document
       SET title = @title, body_md = @bodyMd, version = version + 1
       WHERE id = @id AND version = @expectedVersion`,
    )
    .run(params).changes
}

/** 归档：只置 archived=1、version+1（不动任何 board_card）；返回受影响行数。 */
export function archiveDocument(
  db: SqliteDatabase,
  docId: string,
  expectedVersion: number,
): number {
  return db
    .prepare(
      `UPDATE document
       SET archived = 1, version = version + 1
       WHERE id = ? AND version = ?`,
    )
    .run(docId, expectedVersion).changes
}

export interface InsertDocumentRevisionParams {
  readonly docId: string
  readonly version: number
  readonly title: string
  readonly bodyMd: string
  readonly savedAt: string
}

/** 写入一条历史版本（保存前的旧内容）；主键 (doc_id, version) 保证一次保存一条。 */
export function insertDocumentRevision(
  db: SqliteDatabase,
  params: InsertDocumentRevisionParams,
): void {
  db.prepare(
    `INSERT INTO document_revision (doc_id, version, title, body_md, saved_at)
     VALUES (@docId, @version, @title, @bodyMd, @savedAt)`,
  ).run(params)
}

/** 某文档的历史版本，按 version 倒序（最新在前）。 */
export function listDocumentRevisions(
  db: SqliteDatabase,
  docId: string,
): DocumentRevisionDto[] {
  const rows = db
    .prepare(
      `SELECT doc_id, version, title, body_md, saved_at
       FROM document_revision
       WHERE doc_id = ?
       ORDER BY version DESC`,
    )
    .all(docId) as Array<{
    readonly doc_id: string
    readonly version: number
    readonly title: string
    readonly body_md: string
    readonly saved_at: string
  }>
  return rows.map((row) => ({
    docId: row.doc_id,
    version: row.version,
    title: row.title,
    bodyMd: row.body_md,
    savedAt: row.saved_at,
  }))
}
