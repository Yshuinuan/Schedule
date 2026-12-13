import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { ResourceDto, ResourceKind } from '../../../shared/api'

/**
 * asset / resource / item_resource 仓储：只做 SQL 与 snake_case ↔ camelCase 映射。
 * 文件复制、哈希去重、URL 规范化、查询过滤在 services/resourceService。
 */

export interface AssetRecord {
  readonly id: string
  readonly sha256: string
  readonly storageKey: string
  readonly sizeBytes: number
  readonly mediaType: string
  readonly createdAt: string
}

interface AssetRow {
  readonly id: string
  readonly sha256: string
  readonly storage_key: string
  readonly size_bytes: number
  readonly media_type: string
  readonly created_at: string
}

function mapAssetRow(row: AssetRow): AssetRecord {
  return {
    id: row.id,
    sha256: row.sha256,
    storageKey: row.storage_key,
    sizeBytes: row.size_bytes,
    mediaType: row.media_type,
    createdAt: row.created_at,
  }
}

/** 按内容哈希取副本登记；不存在返回 null（同内容只存一份的查重点）。 */
export function findAssetBySha256(db: SqliteDatabase, sha256: string): AssetRecord | null {
  const row = db
    .prepare('SELECT id, sha256, storage_key, size_bytes, media_type, created_at FROM asset WHERE sha256 = ?')
    .get(sha256) as AssetRow | undefined
  return row === undefined ? null : mapAssetRow(row)
}

/** 按资源取它指向的副本登记（file 资源打开库内副本用）；无 asset 返回 null。 */
export function findAssetForResource(db: SqliteDatabase, resourceId: string): AssetRecord | null {
  const row = db
    .prepare(
      `SELECT a.id AS id, a.sha256 AS sha256, a.storage_key AS storage_key,
              a.size_bytes AS size_bytes, a.media_type AS media_type, a.created_at AS created_at
       FROM resource r
       JOIN asset a ON a.id = r.asset_id
       WHERE r.id = ?`,
    )
    .get(resourceId) as AssetRow | undefined
  return row === undefined ? null : mapAssetRow(row)
}

/** 按 id 取副本登记（装饰图只引用 asset、不建 resource；校验存在性用）。 */
export function findAssetById(db: SqliteDatabase, assetId: string): AssetRecord | null {
  const row = db
    .prepare('SELECT id, sha256, storage_key, size_bytes, media_type, created_at FROM asset WHERE id = ?')
    .get(assetId) as AssetRow | undefined
  return row === undefined ? null : mapAssetRow(row)
}

export interface InsertAssetParams {
  readonly id: string
  readonly sha256: string
  readonly storageKey: string
  readonly sizeBytes: number
  readonly mediaType: string
  readonly createdAt: string
}

/** 登记一份新副本。 */
export function insertAsset(db: SqliteDatabase, params: InsertAssetParams): void {
  db.prepare(
    `INSERT INTO asset (id, sha256, storage_key, size_bytes, media_type, created_at)
     VALUES (@id, @sha256, @storageKey, @sizeBytes, @mediaType, @createdAt)`,
  ).run({
    id: params.id,
    sha256: params.sha256,
    storageKey: params.storageKey,
    sizeBytes: params.sizeBytes,
    mediaType: params.mediaType,
    createdAt: params.createdAt,
  })
}

export interface InsertResourceParams {
  readonly id: string
  readonly kind: ResourceKind
  readonly name: string
  readonly assetId: string | null
  readonly canonicalUrl: string | null
  readonly docId: string | null
  readonly createdAt: string
}

/** 新建资源库条目。 */
export function insertResource(db: SqliteDatabase, params: InsertResourceParams): void {
  db.prepare(
    `INSERT INTO resource (id, kind, name, asset_id, canonical_url, doc_id, created_at)
     VALUES (@id, @kind, @name, @assetId, @canonicalUrl, @docId, @createdAt)`,
  ).run({
    id: params.id,
    kind: params.kind,
    name: params.name,
    assetId: params.assetId,
    canonicalUrl: params.canonicalUrl,
    docId: params.docId,
    createdAt: params.createdAt,
  })
}

interface ResourceJoinRow {
  readonly id: string
  readonly kind: ResourceKind
  readonly name: string
  readonly asset_id: string | null
  readonly canonical_url: string | null
  readonly doc_id: string | null
  readonly created_at: string
  readonly size_bytes: number | null
  readonly media_type: string | null
  readonly linked_count: number
}

/**
 * 资源行 + 关联数（单条批量查询；`linkedItemCount` 统计全部关联，**含归档事项**，
 * 删除前核对要用全部引用）。
 */
const RESOURCE_JOIN_SQL = `
  SELECT r.id AS id,
         r.kind AS kind,
         r.name AS name,
         r.asset_id AS asset_id,
         r.canonical_url AS canonical_url,
         r.doc_id AS doc_id,
         r.created_at AS created_at,
         a.size_bytes AS size_bytes,
         a.media_type AS media_type,
         (SELECT COUNT(*) FROM item_resource ir WHERE ir.resource_id = r.id) AS linked_count
  FROM resource r
  LEFT JOIN asset a ON a.id = r.asset_id
`

function mapResourceJoinRow(row: ResourceJoinRow): ResourceDto {
  const base = {
    id: row.id,
    kind: row.kind,
    name: row.name,
    createdAt: row.created_at,
    linkedItemCount: row.linked_count,
  }
  if (row.kind === 'file') {
    return {
      ...base,
      sizeBytes: row.size_bytes,
      mediaType: row.media_type,
      canonicalUrl: null,
      docId: null,
    }
  }
  if (row.kind === 'url') {
    return {
      ...base,
      sizeBytes: null,
      mediaType: null,
      canonicalUrl: row.canonical_url,
      docId: null,
    }
  }
  return {
    ...base,
    sizeBytes: null,
    mediaType: null,
    canonicalUrl: null,
    docId: row.doc_id,
  }
}

/** 全部资源（含关联数），按创建时间倒序；过滤/模糊查询在服务层做（单条查询）。 */
export function listResourceRows(db: SqliteDatabase): ResourceDto[] {
  const rows = db
    .prepare(`${RESOURCE_JOIN_SQL} ORDER BY r.created_at DESC, r.id ASC`)
    .all() as ResourceJoinRow[]
  return rows.map(mapResourceJoinRow)
}

/**
 * 按**事项**反查其关联的全部资源（`listLinks` 的反方向；任务卡「关联资源 · N」用）。
 * 排序 `created_at ASC, id ASC`（稳定）；`linkedItemCount` 与 `resource.list` 同口径
 * （统计该资源的全部事项关联数，含归档事项）。
 */
export function listResourceRowsForItem(
  db: SqliteDatabase,
  itemId: string,
): ResourceDto[] {
  const rows = db
    .prepare(
      `${RESOURCE_JOIN_SQL}
       JOIN item_resource ir_link ON ir_link.resource_id = r.id
       WHERE ir_link.item_id = ?
       ORDER BY r.created_at ASC, r.id ASC`,
    )
    .all(itemId) as ResourceJoinRow[]
  return rows.map(mapResourceJoinRow)
}

/** 按 id 取资源（含关联数）；不存在返回 null。 */
export function findResourceById(db: SqliteDatabase, resourceId: string): ResourceDto | null {
  const row = db
    .prepare(`${RESOURCE_JOIN_SQL} WHERE r.id = ?`)
    .get(resourceId) as ResourceJoinRow | undefined
  return row === undefined ? null : mapResourceJoinRow(row)
}

/** 按文档 id 取对应的 markdown 资源（归档入资源库的幂等查重点）；不存在返回 null。 */
export function findMarkdownResourceByDocId(
  db: SqliteDatabase,
  docId: string,
): ResourceDto | null {
  const row = db
    .prepare(
      `${RESOURCE_JOIN_SQL}
       WHERE r.kind = 'markdown' AND r.doc_id = ?
       ORDER BY r.created_at ASC, r.id ASC
       LIMIT 1`,
    )
    .get(docId) as ResourceJoinRow | undefined
  return row === undefined ? null : mapResourceJoinRow(row)
}

/** 同步资源显示名（文档改名后跟随）；返回受影响行数。 */
export function updateResourceName(
  db: SqliteDatabase,
  resourceId: string,
  name: string,
): number {
  return db.prepare('UPDATE resource SET name = ? WHERE id = ?').run(name, resourceId).changes
}

/** 关联资源到事项；已关联（主键冲突）时幂等成功。 */
export function linkItemResource(
  db: SqliteDatabase,
  itemId: string,
  resourceId: string,
): void {
  db.prepare(
    `INSERT INTO item_resource (item_id, resource_id) VALUES (?, ?)
     ON CONFLICT (item_id, resource_id) DO NOTHING`,
  ).run(itemId, resourceId)
}

/** 解除关联；未关联时幂等成功（0 行）。 */
export function unlinkItemResource(
  db: SqliteDatabase,
  itemId: string,
  resourceId: string,
): number {
  return db
    .prepare('DELETE FROM item_resource WHERE item_id = ? AND resource_id = ?')
    .run(itemId, resourceId).changes
}
