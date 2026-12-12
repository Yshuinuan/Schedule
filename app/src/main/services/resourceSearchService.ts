import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { ResourceDto, ResourceFilter, ResourceSearchHitDto } from '../../shared/api'
import { throwAppError } from '../../shared/validation'
import { listResourceRows } from '../db/repositories/resourceRepository'
import {
  clearIndexStates,
  clearResourceSearch,
  deleteIndexState,
  deleteResourceSearchRow,
  findResourceIndexSource,
  insertResourceSearchRow,
  listIndexStates,
  listResourceIndexSources,
  searchResourceIds,
  upsertIndexState,
  type ResourceIndexSource,
} from '../db/repositories/resourceSearchRepository'
import type { Clock } from './clock'
import {
  bigramSimilarity,
  foldForSearch,
  makeSnippet,
  segmentSearchTokens,
  toFtsText,
} from './resourceText'

/**
 * 资源检索（阶段 4 波 3）。
 *
 * FTS5 策略（与任务书一致）：迁移里用 `fts5(... tokenize='unicode61')` 建 `resource_search` 虚表；
 * **unicode61 不切中文**，所以写入与查询都走 `resourceText.segmentSearchTokens`：
 * 连续 CJK 切成二元组、单字保留、拉丁/数字按词，空格连接后写入 / 以 AND 组合后 MATCH。
 * 名称命中在应用层做 NFKC + 大小写折叠的子串匹配，再与正文 FTS 命中合并去重。
 * `snippet` 由 `makeSnippet` 生成（≤120 字、命中词 «» 包裹）。
 *
 * FTS5 不可用时不存在静默降级路径：迁移 `CREATE VIRTUAL TABLE` 会直接失败，
 * 启动报错（可用性探测见 `isFts5Available`）。
 */

/** 明示的 FTS5 可用性探测（compile options 含 ENABLE_FTS5 且能建虚表）。 */
export function isFts5Available(db: SqliteDatabase): boolean {
  try {
    const row = db
      .prepare(
        "SELECT COUNT(*) AS count FROM pragma_compile_options WHERE compile_options LIKE '%ENABLE_FTS5%'",
      )
      .get() as { readonly count: number }
    if (row.count === 0) return false
    db.prepare("SELECT 1 FROM resource_search WHERE resource_search MATCH 'probe' LIMIT 1").all()
    return true
  } catch {
    return false
  }
}

/** 资源索引来源的版本指纹（决定是否需要重建索引）。 */
function fingerprintOf(source: ResourceIndexSource): string {
  if (source.kind === 'file') {
    return `file:${source.name}:${source.assetSha256 ?? ''}`
  }
  if (source.kind === 'url') {
    return `url:${source.name}:${source.canonicalUrl ?? ''}`
  }
  return `markdown:${source.name}:${source.docVersion ?? 0}`
}

/** 该资源参与 FTS「内容」列的文本（名称单独存 name_norm 列）。 */
function contentTextOf(source: ResourceIndexSource): string {
  if (source.kind === 'url') return source.canonicalUrl ?? ''
  if (source.kind === 'markdown') return source.docBodyMd ?? ''
  return ''
}

/** 检索过滤（与 resource.list 的 filter 口径一致）。 */
function matchesFilter(resource: ResourceDto, filter: ResourceFilter): boolean {
  if (filter === 'unlinked') return resource.linkedItemCount === 0
  if (filter === 'all') return true
  return resource.kind === filter
}

export interface ResourceSearchService {
  search(input: { query: string; filter?: ResourceFilter }): ResourceSearchHitDto[]
  /** 资源新增/改名后立即重建该资源索引（增量；文档版本变化由 ensureIndexFresh 按指纹刷新）。 */
  reindexResource(resourceId: string): void
  /** 删除某资源的索引行与指纹。 */
  removeResourceIndex(resourceId: string): void
  /** 清空并重建全部索引（备用，不接命令）。 */
  rebuildAll(): void
  /** 按版本指纹刷新缺失/过期的索引行，并清理已不存在资源的索引。 */
  ensureIndexFresh(): void
}

export interface ResourceSearchServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createResourceSearchService({
  db,
  clock,
}: ResourceSearchServiceDeps): ResourceSearchService {
  function writeIndex(source: ResourceIndexSource): void {
    deleteResourceSearchRow(db, source.id)
    insertResourceSearchRow(
      db,
      source.id,
      toFtsText(source.name),
      toFtsText(contentTextOf(source)),
    )
    upsertIndexState(db, source.id, clock.now().toISOString(), fingerprintOf(source))
  }

  function ensureIndexFresh(): void {
    const sources = listResourceIndexSources(db)
    const states = listIndexStates(db)
    const known = new Set<string>()
    for (const source of sources) {
      known.add(source.id)
      if (states.get(source.id) !== fingerprintOf(source)) {
        writeIndex(source)
      }
    }
    // 资源已不存在但索引残留（外部写库/删除失败）→ 清理，避免幽灵命中。
    for (const resourceId of states.keys()) {
      if (!known.has(resourceId)) {
        deleteResourceSearchRow(db, resourceId)
        deleteIndexState(db, resourceId)
      }
    }
  }

  return {
    ensureIndexFresh,

    reindexResource(resourceId) {
      const source = findResourceIndexSource(db, resourceId)
      if (source === null) {
        deleteResourceSearchRow(db, resourceId)
        deleteIndexState(db, resourceId)
        return
      }
      writeIndex(source)
    },

    removeResourceIndex(resourceId) {
      deleteResourceSearchRow(db, resourceId)
      deleteIndexState(db, resourceId)
    },

    rebuildAll() {
      clearResourceSearch(db)
      clearIndexStates(db)
      ensureIndexFresh()
    },

    search(input) {
      const query = typeof input.query === 'string' ? input.query.trim() : ''
      if (query.length === 0) {
        throwAppError('INVALID_INPUT', '搜索内容不能为空', false)
      }
      const filter = input.filter ?? 'all'

      ensureIndexFresh()
      const foldedQuery = foldForSearch(query)
      const sourceById = new Map(listResourceIndexSources(db).map((source) => [source.id, source]))
      const resources = listResourceRows(db).filter((resource) => matchesFilter(resource, filter))

      // 正文命中：只查 FTS 的 content 列（名称匹配在应用层做，避免两种口径混用）。
      const contentIds = new Set<string>()
      const contentTokens = [...new Set(segmentSearchTokens(query))]
      if (contentTokens.length > 0) {
        const matchQuery = contentTokens
          .map((token) => `content : "${token.replace(/"/g, '""')}"`)
          .join(' AND ')
        for (const resourceId of searchResourceIds(db, matchQuery)) {
          contentIds.add(resourceId)
        }
      }

      interface ScoredHit {
        readonly resource: ResourceDto
        readonly nameTier: number | null
        readonly contentMatched: boolean
        readonly similarity: number
        readonly foldedName: string
        readonly snippet: string
        readonly matchedIn: ResourceSearchHitDto['matchedIn']
      }

      const scored: ScoredHit[] = []
      for (const resource of resources) {
        const foldedName = foldForSearch(resource.name)
        const nameTier = foldedName === foldedQuery ? 0 : foldedName.startsWith(foldedQuery) ? 1 : foldedName.includes(foldedQuery) ? 2 : null
        const contentMatched = contentIds.has(resource.id)
        if (nameTier === null && !contentMatched) continue

        const source = sourceById.get(resource.id)
        const contentText = source === undefined ? '' : contentTextOf(source)
        const similarity = Math.max(
          bigramSimilarity(query, resource.name),
          contentMatched ? bigramSimilarity(query, contentText) : 0,
        )
        const snippetText = contentMatched ? contentText.length > 0 ? contentText : resource.name : resource.name
        const matchedIn: ResourceSearchHitDto['matchedIn'] =
          nameTier !== null && contentMatched ? 'both' : nameTier !== null ? 'name' : 'content'
        scored.push({
          resource,
          nameTier,
          contentMatched,
          similarity,
          foldedName,
          snippet: makeSnippet(snippetText, query),
          matchedIn,
        })
      }

      scored.sort((left, right) => {
        const leftTier = left.nameTier ?? 3
        const rightTier = right.nameTier ?? 3
        if (leftTier !== rightTier) return leftTier - rightTier
        if (left.similarity !== right.similarity) return right.similarity - left.similarity
        if (left.foldedName !== right.foldedName) return left.foldedName < right.foldedName ? -1 : 1
        return left.resource.id < right.resource.id ? -1 : 1
      })

      return scored.map((hit) => ({
        resource: hit.resource,
        snippet: hit.snippet,
        matchedIn: hit.matchedIn,
      }))
    },
  }
}
