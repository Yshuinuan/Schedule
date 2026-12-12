import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, ResourceKind } from '../../../shared/api'

/**
 * 资源检索/回收相关 SQL：FTS5 索引行、index_state 指纹、file_gc 队列，
 * 以及 listLinks/删除所需的引用查询。业务口径在 resourceSearchService / resourceService。
 */

/* ------------------------------- 索引来源 ------------------------------- */

export interface ResourceIndexSource {
  readonly id: string
  readonly kind: ResourceKind
  readonly name: string
  readonly assetId: string | null
  readonly assetSha256: string | null
  readonly assetStorageKey: string | null
  readonly canonicalUrl: string | null
  readonly docId: string | null
  readonly docVersion: number | null
  readonly docBodyMd: string | null
}

interface ResourceIndexSourceRow {
  readonly id: string
  readonly kind: ResourceKind
  readonly name: string
  readonly asset_id: string | null
  readonly asset_sha256: string | null
  readonly asset_storage_key: string | null
  readonly canonical_url: string | null
  readonly doc_id: string | null
  readonly doc_version: number | null
  readonly doc_body_md: string | null
}

const INDEX_SOURCE_SQL = `
  SELECT r.id AS id,
         r.kind AS kind,
         r.name AS name,
         r.asset_id AS asset_id,
         a.sha256 AS asset_sha256,
         a.storage_key AS asset_storage_key,
         r.canonical_url AS canonical_url,
         r.doc_id AS doc_id,
         d.version AS doc_version,
         d.body_md AS doc_body_md
  FROM resource r
  LEFT JOIN asset a ON a.id = r.asset_id
  LEFT JOIN document d ON d.id = r.doc_id
`

function mapIndexSourceRow(row: ResourceIndexSourceRow): ResourceIndexSource {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    assetId: row.asset_id,
    assetSha256: row.asset_sha256,
    assetStorageKey: row.asset_storage_key,
    canonicalUrl: row.canonical_url,
    docId: row.doc_id,
    docVersion: row.doc_version,
    docBodyMd: row.doc_body_md,
  }
}

/** 全部资源的索引来源（资源数一次查询，含 asset sha / document 版本与正文）。 */
export function listResourceIndexSources(db: SqliteDatabase): ResourceIndexSource[] {
  const rows = db
    .prepare(`${INDEX_SOURCE_SQL} ORDER BY r.id ASC`)
    .all() as ResourceIndexSourceRow[]
  return rows.map(mapIndexSourceRow)
}

/** 单个资源的索引来源；不存在返回 null。 */
export function findResourceIndexSource(
  db: SqliteDatabase,
  resourceId: string,
): ResourceIndexSource | null {
  const row = db
    .prepare(`${INDEX_SOURCE_SQL} WHERE r.id = ?`)
    .get(resourceId) as ResourceIndexSourceRow | undefined
  return row === undefined ? null : mapIndexSourceRow(row)
}

/* ---------------------------- index_state ---------------------------- */

/** resource_id → 已索引指纹。 */
export function listIndexStates(db: SqliteDatabase): Map<string, string> {
  const rows = db
    .prepare('SELECT resource_id, source_fingerprint FROM index_state')
    .all() as Array<{ readonly resource_id: string; readonly source_fingerprint: string }>
  const states = new Map<string, string>()
  for (const row of rows) states.set(row.resource_id, row.source_fingerprint)
  return states
}

/** 写入/更新某资源的索引状态指纹。 */
export function upsertIndexState(
  db: SqliteDatabase,
  resourceId: string,
  indexedAt: string,
  fingerprint: string,
): void {
  db.prepare(
    `INSERT INTO index_state (resource_id, indexed_at, source_fingerprint)
     VALUES (?, ?, ?)
     ON CONFLICT (resource_id) DO UPDATE
       SET indexed_at = excluded.indexed_at,
           source_fingerprint = excluded.source_fingerprint`,
  ).run(resourceId, indexedAt, fingerprint)
}

/** 删除某资源的索引状态。 */
export function deleteIndexState(db: SqliteDatabase, resourceId: string): void {
  db.prepare('DELETE FROM index_state WHERE resource_id = ?').run(resourceId)
}

/* --------------------------- resource_search(FTS5) --------------------------- */

/** 删除某资源在 FTS5 表中的旧行（FTS5 普通行表支持按列条件删除）。 */
export function deleteResourceSearchRow(db: SqliteDatabase, resourceId: string): void {
  db.prepare('DELETE FROM resource_search WHERE resource_id = ?').run(resourceId)
}

/** 写入某资源的 FTS5 行（name_norm/content 均为已切分词元的空格串）。 */
export function insertResourceSearchRow(
  db: SqliteDatabase,
  resourceId: string,
  nameNorm: string,
  content: string,
): void {
  db.prepare(
    'INSERT INTO resource_search (resource_id, name_norm, content) VALUES (?, ?, ?)',
  ).run(resourceId, nameNorm, content)
}

/** FTS5 MATCH 查询命中的 resource_id 集合（一次查询）。 */
export function searchResourceIds(db: SqliteDatabase, matchQuery: string): string[] {
  const rows = db
    .prepare('SELECT resource_id FROM resource_search WHERE resource_search MATCH ?')
    .all(matchQuery) as Array<{ readonly resource_id: string }>
  return rows.map((row) => row.resource_id)
}

/** 清空 FTS5 表（rebuildAll 用）。 */
export function clearResourceSearch(db: SqliteDatabase): void {
  db.prepare('DELETE FROM resource_search').run()
}

/** 清空 index_state（rebuildAll 用）。 */
export function clearIndexStates(db: SqliteDatabase): void {
  db.prepare('DELETE FROM index_state').run()
}

/* ------------------------------- file_gc ------------------------------- */

export interface FileGcRow {
  readonly storageKey: string
  readonly queuedAt: string
  readonly lastError: string | null
}

/** 全部待回收副本（升序，启动步骤逐条处理）。 */
export function listFileGcRows(db: SqliteDatabase): FileGcRow[] {
  const rows = db
    .prepare('SELECT storage_key, queued_at, last_error FROM file_gc ORDER BY queued_at ASC, storage_key ASC')
    .all() as Array<{
    readonly storage_key: string
    readonly queued_at: string
    readonly last_error: string | null
  }>
  return rows.map((row) => ({
    storageKey: row.storage_key,
    queuedAt: row.queued_at,
    lastError: row.last_error,
  }))
}

/** 副本入回收队列（幂等）。 */
export function queueFileGc(db: SqliteDatabase, storageKey: string, queuedAt: string): void {
  db.prepare(
    `INSERT INTO file_gc (storage_key, queued_at, last_error)
     VALUES (?, ?, NULL)
     ON CONFLICT (storage_key) DO NOTHING`,
  ).run(storageKey, queuedAt)
}

/** 清理成功后删除队列行。 */
export function deleteFileGcRow(db: SqliteDatabase, storageKey: string): void {
  db.prepare('DELETE FROM file_gc WHERE storage_key = ?').run(storageKey)
}

/** 清理失败：保留队列行并记录最近错误。 */
export function updateFileGcError(
  db: SqliteDatabase,
  storageKey: string,
  lastError: string,
): void {
  db.prepare('UPDATE file_gc SET last_error = ? WHERE storage_key = ?').run(lastError, storageKey)
}

/* --------------------------- 删除/引用辅助 --------------------------- */

/** 某资源仍被多少条 resource 行共享同一 asset（排除自身时传 excludeResourceId）。 */
export function countResourcesForAsset(
  db: SqliteDatabase,
  assetId: string,
  excludeResourceId: string | null,
): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM resource
       WHERE asset_id = @assetId
         AND (@excludeResourceId IS NULL OR id <> @excludeResourceId)`,
    )
    .get({ assetId, excludeResourceId }) as { readonly count: number }
  return row.count
}

/** 按 asset id 取登记行（删除资源时取 storage_key）；不存在返回 null。 */
export function findAssetById(
  db: SqliteDatabase,
  assetId: string,
): { readonly id: string; readonly storageKey: string } | null {
  const row = db
    .prepare('SELECT id, storage_key FROM asset WHERE id = ?')
    .get(assetId) as { readonly id: string; readonly storage_key: string } | undefined
  return row === undefined ? null : { id: row.id, storageKey: row.storage_key }
}

/** 删除 asset 登记行（最后一个引用它的 resource 被删除时调用；文件由 file_gc 回收）。 */
export function deleteAssetRow(db: SqliteDatabase, assetId: string): void {
  db.prepare('DELETE FROM asset WHERE id = ?').run(assetId)
}

/** 删除 resource 行本身。 */
export function deleteResourceRow(db: SqliteDatabase, resourceId: string): void {
  db.prepare('DELETE FROM resource WHERE id = ?').run(resourceId)
}

/** 删除某资源的全部事项关联（零引用删除时防御性清理；正常应为 0 行）。 */
export function deleteItemResourceLinksForResource(
  db: SqliteDatabase,
  resourceId: string,
): void {
  db.prepare('DELETE FROM item_resource WHERE resource_id = ?').run(resourceId)
}

/* ------------------------------- 引用清单 ------------------------------- */

export interface LinkedItemRow {
  readonly itemId: string
  readonly title: string
  readonly kind: 'plain' | 'task' | 'child' | 'repeat' | 'book'
  readonly parentTitle: string | null
  readonly archived: boolean
}

/** 某资源的全部事项引用（含归档；子任务带本标题）。 */
export function listLinkedItems(db: SqliteDatabase, resourceId: string): LinkedItemRow[] {
  const rows = db
    .prepare(
      `SELECT i.id AS item_id,
              i.title AS title,
              i.kind AS kind,
              i.archived AS archived,
              p.title AS parent_title
       FROM item_resource ir
       JOIN item i ON i.id = ir.item_id
       LEFT JOIN item p ON p.id = i.parent_id
       WHERE ir.resource_id = ?
       ORDER BY i.title ASC, i.id ASC`,
    )
    .all(resourceId) as Array<{
    readonly item_id: string
    readonly title: string
    readonly kind: LinkedItemRow['kind']
    readonly archived: number
    readonly parent_title: string | null
  }>
  return rows.map((row) => ({
    itemId: row.item_id,
    title: row.title,
    kind: row.kind,
    parentTitle: row.parent_title,
    archived: row.archived === 1,
  }))
}

/** 批量取事项的卡片日期（itemId → 升序日期数组）。 */
export function listCardDaysForItems(
  db: SqliteDatabase,
  itemIds: readonly string[],
): Map<string, Day[]> {
  const days = new Map<string, Day[]>()
  if (itemIds.length === 0) return days
  const placeholders = itemIds.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `SELECT item_id, board_day FROM board_card
       WHERE item_id IN (${placeholders})
       ORDER BY board_day ASC`,
    )
    .all(...itemIds) as Array<{ readonly item_id: string; readonly board_day: Day }>
  for (const row of rows) {
    const list = days.get(row.item_id) ?? []
    list.push(row.board_day)
    days.set(row.item_id, list)
  }
  return days
}

/** 某文档被放在哪些日期的板上（文档卡引用，升序去重）。 */
export function listDocCardDays(db: SqliteDatabase, docId: string): Day[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT board_day FROM board_card
       WHERE doc_id = ?
       ORDER BY board_day ASC`,
    )
    .all(docId) as Array<{ readonly board_day: Day }>
  return rows.map((row) => row.board_day)
}
