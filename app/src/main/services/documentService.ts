import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, DocumentDetailDto, DocumentDto, SaveDocumentInput } from '../../shared/api'
import { isValidDay } from '../../shared/date'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import {
  archiveDocument,
  findDocumentById,
  insertDocument,
  insertDocumentRevision,
  listDocumentRevisions,
  updateDocument,
} from '../db/repositories/documentRepository'
import {
  findMarkdownResourceByDocId,
  insertResource,
  updateResourceName,
} from '../db/repositories/resourceRepository'
import type { Clock } from './clock'
import { MAX_BODY_MD_LENGTH, MAX_TITLE_LENGTH } from './itemService'
import { createResourceSearchService, type ResourceSearchService } from './resourceSearchService'

/**
 * 白板文档服务（阶段 4 波 1，R13/R26）。
 *
 * - `create`：新建文档（`homeDay` 必填、`version=1`、`archived=false`），**不建卡**
 *   （卡由 `board.placeDocument` 单独建）。
 * - `save`：带 `id + expectedVersion`；事务内**先把旧版本写入 `document_revision`**
 *   （主键 `(doc_id, version)`），再把 document 行更新为 `version+1`。
 * - `detail`：`{doc, revisions}`，revisions 按 version 倒序。
 * - `archive`：`archived=1、version+1`；**不动任何 board_card**（R26：原卡原位保留）。
 *
 * 正文唯一真源是 `bodyMd`（Markdown 源文），主进程不存 HTML。
 */

export interface DocumentService {
  create(input: SaveDocumentInput): DocumentDto
  save(input: SaveDocumentInput): DocumentDto
  detail(docId: string): DocumentDetailDto
  archive(input: { id: string; expectedVersion: number }): DocumentDto
}

export interface DocumentServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

function normalizeHomeDay(raw: unknown): Day {
  if (!isValidDay(raw)) {
    throwAppError('INVALID_INPUT', '文档所属白板日必须是合法的本地日期（YYYY-MM-DD）', false)
  }
  return raw
}

function normalizeTitle(raw: unknown): string {
  if (typeof raw !== 'string') {
    throwAppError('INVALID_INPUT', '文档标题必须是文本', false)
  }
  const title = raw.trim()
  if (title.length > MAX_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', `文档标题不能超过 ${MAX_TITLE_LENGTH} 个字符`, false)
  }
  return title
}

function normalizeBodyMd(raw: unknown): string {
  if (typeof raw !== 'string') {
    throwAppError('INVALID_INPUT', '文档正文必须是 Markdown 文本', false)
  }
  if (raw.length > MAX_BODY_MD_LENGTH) {
    throwAppError('INVALID_INPUT', `文档正文不能超过 ${MAX_BODY_MD_LENGTH} 个字符`, false)
  }
  return raw
}

function requireDocument(db: SqliteDatabase, docId: string): DocumentDto {
  const doc = findDocumentById(db, docId)
  if (doc === null) {
    throwAppError('INVALID_INPUT', '要操作的文档不存在，可能已被删除，请刷新后重试', false)
  }
  return doc
}

function requireExpectedVersion(value: number | undefined): number {
  if (value === undefined || !Number.isInteger(value) || value < 1) {
    throwAppError('INVALID_INPUT', '保存/归档文档必须提供预期版本', false)
  }
  return value
}

/** 归档后资源库里的显示名（文档无标题时）。 */
export const UNNAMED_DOCUMENT_RESOURCE_NAME = '未命名文档'

export function createDocumentService({ db, clock }: DocumentServiceDeps): DocumentService {
  const searchService: ResourceSearchService = createResourceSearchService({ db, clock })

  /** 文档标题 → 资源库显示名（空标题用「未命名文档」）。 */
  function resourceNameFor(doc: DocumentDto): string {
    const title = doc.title.trim()
    return title.length > 0 ? title : UNNAMED_DOCUMENT_RESOURCE_NAME
  }

  /**
   * 归档即入资源库（R26）：
   * - 该文档尚无 markdown 资源行 → 建一条（name=标题/未命名文档、doc_id 指回）；
   * - 已有 → 复用（幂等，重复归档不产生第二条），并把 name 同步为当前标题；
   * - 两种情况都立即 reindex，让 `resource.search` 能按正文搜到。
   */
  function ensureMarkdownResource(doc: DocumentDto): void {
    const desiredName = resourceNameFor(doc)
    const existing = findMarkdownResourceByDocId(db, doc.id)
    if (existing === null) {
      const resourceId = randomUUID()
      insertResource(db, {
        id: resourceId,
        kind: 'markdown',
        name: desiredName,
        assetId: null,
        canonicalUrl: null,
        docId: doc.id,
        createdAt: clock.now().toISOString(),
      })
      searchService.reindexResource(resourceId)
      return
    }
    if (existing.name !== desiredName) {
      updateResourceName(db, existing.id, desiredName)
    }
    searchService.reindexResource(existing.id)
  }

  /**
   * 文档保存后同步「已存在的」markdown 资源（不新建）：改名跟随 + 刷新索引指纹；
   * 尚未归档的文档还没有资源行，这里什么都不做。
   */
  function syncExistingMarkdownResource(doc: DocumentDto): void {
    const existing = findMarkdownResourceByDocId(db, doc.id)
    if (existing === null) return
    const desiredName = resourceNameFor(doc)
    if (existing.name !== desiredName) {
      updateResourceName(db, existing.id, desiredName)
    }
    searchService.reindexResource(existing.id)
  }

  return {
    create(input) {
      if (input.id !== undefined) {
        throwAppError('INVALID_INPUT', '新建文档不能带 id（保存已有文档请用 document.save）', false)
      }
      const homeDay = normalizeHomeDay(input.homeDay)
      const title = normalizeTitle(input.title)
      const bodyMd = normalizeBodyMd(input.bodyMd)
      return insertDocument(db, { id: randomUUID(), homeDay, title, bodyMd })
    },

    save(input) {
      if (input.id === undefined) {
        throwAppError('INVALID_INPUT', '保存文档必须提供 id', false)
      }
      const expectedVersion = requireExpectedVersion(input.expectedVersion)
      const homeDay = normalizeHomeDay(input.homeDay)
      const title = normalizeTitle(input.title)
      const bodyMd = normalizeBodyMd(input.bodyMd)

      return withImmediateTransaction(db, () => {
        const current = requireDocument(db, input.id as string)
        if (homeDay !== current.homeDay) {
          throwAppError('INVALID_INPUT', '文档所属白板日不可修改', false)
        }
        if (current.version !== expectedVersion) {
          throwAppError('STALE_VERSION', '文档已被其他操作修改，请刷新后重试', false, current)
        }

        // 旧版本留档（主键 (doc_id, version) 保证每次保存一条 revision）。
        insertDocumentRevision(db, {
          docId: current.id,
          version: current.version,
          title: current.title,
          bodyMd: current.bodyMd,
          savedAt: clock.now().toISOString(),
        })
        const changes = updateDocument(db, {
          id: current.id,
          title,
          bodyMd,
          expectedVersion: current.version,
        })
        if (changes === 0) {
          const latest = findDocumentById(db, current.id)
          throwAppError(
            'STALE_VERSION',
            '文档已被其他操作修改，请刷新后重试',
            false,
            latest ?? undefined,
          )
        }
        const updated = findDocumentById(db, current.id)
        if (updated === null) {
          throw new Error('保存文档后未能读回，数据库状态异常')
        }
        // 已归档文档在资源库里有 markdown 资源行：改名跟随 + 刷新索引（正文版本也变）。
        syncExistingMarkdownResource(updated)
        return updated
      })
    },

    detail(docId) {
      const doc = requireDocument(db, docId)
      return { doc, revisions: listDocumentRevisions(db, docId) }
    },

    archive(input) {
      const expectedVersion = requireExpectedVersion(input.expectedVersion)
      return withImmediateTransaction(db, () => {
        const current = requireDocument(db, input.id)
        if (current.version !== expectedVersion) {
          throwAppError('STALE_VERSION', '文档已被其他操作修改，请刷新后重试', false, current)
        }
        const changes = archiveDocument(db, current.id, current.version)
        if (changes === 0) {
          const latest = findDocumentById(db, current.id)
          throwAppError(
            'STALE_VERSION',
            '文档已被其他操作修改，请刷新后重试',
            false,
            latest ?? undefined,
          )
        }
        const archived = findDocumentById(db, current.id)
        if (archived === null) {
          throw new Error('归档文档后未能读回，数据库状态异常')
        }
        // R26：归档即入资源库（幂等复用 + 立即 reindex），使库中可搜索/跨日引用。
        ensureMarkdownResource(archived)
        return archived
      })
    },
  }
}
