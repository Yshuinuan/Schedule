import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createDocumentService, type DocumentService } from '../../../src/main/services/documentService'
import { createResourceService, type ResourceService } from '../../../src/main/services/resourceService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/**
 * 资源检索（FTS5 中文二元词 + 名称折叠合并）：
 * 中文正文按二元词命中、拉丁/全角折叠、名称与正文合并去重、排序、snippet、增量刷新。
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

/** 直接插入 markdown 资源行（本轮无创建 markdown 资源的命令，供检索测试用）。 */
function insertMarkdownResource(id: string, name: string, docId: string): void {
  temp.db
    .prepare(
      `INSERT INTO resource (id, kind, name, doc_id, created_at)
       VALUES (?, 'markdown', ?, ?, '2026-12-10T02:00:00.000Z')`,
    )
    .run(id, name, docId)
}

describe('中文二元词命中正文（FTS5 + 应用层切分）', () => {
  it('正文「期末复习计划」用「复习」能搜到，matchedIn=content，snippet 含 «复习» 且 ≤120 字', () => {
    const doc = documents.create({
      homeDay: TEST_DAY,
      title: '期末文档',
      bodyMd: '第一章：期末复习计划与时间安排。',
    })
    insertMarkdownResource('md-1', '学习资料', doc.id)

    const hits = resources.search({ query: '复习' })
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({
      matchedIn: 'content',
      resource: { id: 'md-1', kind: 'markdown', name: '学习资料', docId: doc.id },
    })
    expect(hits[0].snippet).toContain('«复习»')
    expect(hits[0].snippet.length).toBeLessThanOrEqual(120)
  })

  it('长正文 snippet ≤120 字且命中词带 «»、截断带 …', () => {
    const longBody = `${'前置内容'.repeat(40)}复习${'后置内容'.repeat(40)}`
    const doc = documents.create({ homeDay: TEST_DAY, title: '长文', bodyMd: longBody })
    insertMarkdownResource('md-long', '长文资料', doc.id)

    const [hit] = resources.search({ query: '复习' })
    expect(hit.snippet.length).toBeLessThanOrEqual(120)
    expect(hit.snippet).toContain('«复习»')
    expect(hit.snippet.startsWith('…')).toBe(true)
    expect(hit.snippet.endsWith('…')).toBe(true)
  })

  it('拉丁大小写与 NFKC 全角命中名称', () => {
    resources.addUrl({ name: 'Ｒｅｐｏｒｔ 报告', url: 'https://example.com/report' })
    expect(resources.search({ query: 'report' })).toHaveLength(1)
    expect(resources.search({ query: 'ＲＥＰＯＲＴ' })).toHaveLength(1)
    expect(resources.search({ query: '不存在词' })).toEqual([])
  })

  it('名称与正文同时命中 → 合并为一条、matchedIn=both', () => {
    const doc = documents.create({
      homeDay: TEST_DAY,
      title: '文档',
      bodyMd: '今天要复习第三章。',
    })
    insertMarkdownResource('md-both', '期末复习资料', doc.id)
    const hits = resources.search({ query: '复习' })
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ matchedIn: 'both', resource: { id: 'md-both' } })
    expect(hits[0].snippet).toContain('«复习»')
  })

  it('排序：完全匹配 → 前缀 → 子串 → 正文命中', () => {
    resources.addUrl({ name: '期末复习', url: 'https://example.com/1' })
    resources.addUrl({ name: '复习', url: 'https://example.com/2' })
    resources.addUrl({ name: '复习计划', url: 'https://example.com/3' })
    resources.addUrl({ name: '复习资料', url: 'https://example.com/4' })
    const doc = documents.create({ homeDay: TEST_DAY, title: '正文', bodyMd: '今天复习一下。' })
    insertMarkdownResource('md-content', '无关资料', doc.id)

    const names = resources.search({ query: '复习' }).map((hit) => hit.resource.name)
    expect(names[0]).toBe('复习') // 完全匹配
    // 前缀（复习计划/复习资料，按折叠名升序）在子串（期末复习）之前，正文命中在最后。
    expect(names.slice(1, 3)).toEqual(['复习计划', '复习资料'])
    expect(names[3]).toBe('期末复习')
    expect(names[4]).toBe('无关资料')
  })

  it('空查询 → INVALID_INPUT；filter 生效', () => {
    resources.addUrl({ name: '复习链接', url: 'https://example.com/1' })
    expect(captureAppError(() => resources.search({ query: '   ' })).code).toBe('INVALID_INPUT')
    expect(resources.search({ query: '复习', filter: 'file' })).toEqual([])
    expect(resources.search({ query: '复习', filter: 'url' })).toHaveLength(1)
  })

  it('增量：文档保存新版本后按 document.version 指纹重建索引（旧词不再命中）', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '增量', bodyMd: '旧正文内容' })
    insertMarkdownResource('md-inc', '增量资料', doc.id)

    expect(resources.search({ query: '旧正文' })).toHaveLength(1)
    documents.save({
      id: doc.id,
      homeDay: TEST_DAY,
      title: '增量',
      bodyMd: '期末复习新正文',
      expectedVersion: 1,
    })
    expect(resources.search({ query: '旧正文' })).toEqual([])
    expect(resources.search({ query: '复习' })).toHaveLength(1)
  })
})
