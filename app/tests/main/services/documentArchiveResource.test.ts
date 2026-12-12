import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import {
  createDocumentService,
  UNNAMED_DOCUMENT_RESOURCE_NAME,
  type DocumentService,
} from '../../../src/main/services/documentService'
import { createResourceService, type ResourceService } from '../../../src/main/services/resourceService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/**
 * P1p：文档归档即入资源库（R26 落地）。
 * archive 同事务建/复用 markdown 资源并 reindex；改名跟随；删资源不删 document。
 */

let temp: TempDatabase
let documents: DocumentService
let resources: ResourceService

beforeEach(async () => {
  temp = await createTempDatabase()
  documents = createDocumentService({ db: temp.db, clock: temp.clock })
  resources = createResourceService({
    db: temp.db,
    clock: temp.clock,
    userDataPath: temp.root,
    pickFiles: async () => [],
  })
})

afterEach(() => {
  temp.cleanup()
})

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

function markdownResources(): ReturnType<ResourceService['list']> {
  return resources.list({ filter: 'markdown' })
}

describe('document.archive 即入资源库', () => {
  it('归档后资源库出现一条 markdown 资源（doc_id 指回、name=标题），且能按正文搜索命中', () => {
    const doc = documents.create({
      homeDay: TEST_DAY,
      title: '期末资料',
      bodyMd: '第一章：期末复习计划与时间安排。',
    })
    documents.archive({ id: doc.id, expectedVersion: doc.version })

    const rows = markdownResources()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: 'markdown',
      name: '期末资料',
      docId: doc.id,
      canonicalUrl: null,
      sizeBytes: null,
    })
    // 直接查库确认 doc_id 指回文档。
    expect(
      temp.db.prepare('SELECT doc_id, kind, name FROM resource').get(),
    ).toEqual({ doc_id: doc.id, kind: 'markdown', name: '期末资料' })

    // 正文关键词能搜到（名称不含「复习」，证明是正文命中），snippet 带 «»。
    const hits = resources.search({ query: '复习' })
    expect(hits).toHaveLength(1)
    expect(hits[0].resource).toMatchObject({ kind: 'markdown', docId: doc.id })
    expect(hits[0].matchedIn).toBe('content')
    expect(hits[0].snippet).toContain('«复习»')
  })

  it('无标题文档归档 → 资源名「未命名文档」', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '   ', bodyMd: '无标题正文' })
    documents.archive({ id: doc.id, expectedVersion: doc.version })
    expect(markdownResources()[0]).toMatchObject({
      kind: 'markdown',
      name: UNNAMED_DOCUMENT_RESOURCE_NAME,
      docId: doc.id,
    })
  })

  it('重复归档幂等：仍只有一条 markdown 资源（同 id），版本递增', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '幂等文档', bodyMd: '正文' })
    const first = documents.archive({ id: doc.id, expectedVersion: doc.version })
    const firstResource = markdownResources()[0]

    const second = documents.archive({ id: doc.id, expectedVersion: first.version })
    expect(second).toMatchObject({ id: doc.id, archived: true, version: first.version + 1 })

    const rows = markdownResources()
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe(firstResource.id)
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM resource').get()).toEqual({ count: 1 })
    expect(
      temp.db
        .prepare("SELECT COUNT(*) AS count FROM resource WHERE kind = 'markdown' AND doc_id = ?")
        .get(doc.id),
    ).toEqual({ count: 1 })
  })

  it('文档改名后 resource.name 跟随，索引指纹刷新（按新名可搜到）', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '旧标题', bodyMd: '复习正文' })
    const archived = documents.archive({ id: doc.id, expectedVersion: doc.version })

    documents.save({
      id: doc.id,
      homeDay: TEST_DAY,
      title: '新标题',
      bodyMd: '复习正文（更新）',
      expectedVersion: archived.version,
    })

    const rows = markdownResources()
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('新标题')

    // 指纹已刷新：按新名命中 name，旧名不再命中。
    const byNewName = resources.search({ query: '新标题' })
    expect(byNewName).toHaveLength(1)
    expect(byNewName[0]).toMatchObject({ matchedIn: 'name', resource: { name: '新标题' } })
    expect(resources.search({ query: '旧标题' })).toEqual([])
    // 正文更新后仍可按正文命中。
    expect(resources.search({ query: '复习' })).toHaveLength(1)
  })

  it('删除归档产生的 markdown 资源后，document 行与版本历史仍在（语义不变）', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '保留文档', bodyMd: '正文一' })
    const archived = documents.archive({ id: doc.id, expectedVersion: doc.version })
    const resource = markdownResources()[0]

    resources.delete({ resourceId: resource.id })
    expect(markdownResources()).toEqual([])

    const detail = documents.detail(doc.id)
    expect(detail.doc).toMatchObject({ id: doc.id, title: '保留文档', archived: true, version: archived.version })
    expect(detail.revisions).toHaveLength(0) // 归档不产生 revision（既有语义）
    // 文档已归档但没有资源行：再次归档会重新建一条（幂等键是「已存在则复用」）。
    const reArchived = documents.archive({ id: doc.id, expectedVersion: detail.doc.version })
    expect(reArchived.archived).toBe(true)
    expect(markdownResources()).toHaveLength(1)
  })

  it('未归档的文档保存不会创建资源行（只有 archive 才入资源库）', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '未归档', bodyMd: '正文' })
    documents.save({
      id: doc.id,
      homeDay: TEST_DAY,
      title: '未归档（改）',
      bodyMd: '正文改',
      expectedVersion: doc.version,
    })
    expect(markdownResources()).toEqual([])
    expect(captureAppError(() => documents.archive({ id: doc.id, expectedVersion: 99 })).code).toBe(
      'STALE_VERSION',
    )
    // 版本冲突不产生资源行（整体回滚）。
    expect(markdownResources()).toEqual([])
  })
})
