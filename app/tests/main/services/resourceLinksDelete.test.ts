import { readdir, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, ResourceDeleteImpactDto } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createBookService, type BookService } from '../../../src/main/services/bookService'
import { createDocumentService, type DocumentService } from '../../../src/main/services/documentService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import { createResourceService, type ResourceService } from '../../../src/main/services/resourceService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  TEST_DAY_PREV,
  type TempDatabase,
} from '../helpers/database'

/**
 * 引用清单 listLinks 与删除 delete：
 * listLinks 含归档与 cardDays/docCardDays；REFERENCED 非破坏性（库不变）；
 * 零引用删除 + 副本回收队列；共享副本删最后一个才入队；markdown 删除不删 document。
 */

let temp: TempDatabase
let items: ItemService
let activity: ItemActivityService
let boards: BoardService
let books: BookService
let documents: DocumentService
let resources: ResourceService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  books = createBookService({ db: temp.db, clock: temp.clock })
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

async function writeSourceFile(name: string, content: string): Promise<string> {
  const dir = join(temp.root, 'sources')
  await mkdir(dir, { recursive: true })
  const path = join(dir, name)
  await writeFile(path, content, 'utf8')
  return path
}

function insertMarkdownResource(id: string, name: string, docId: string): void {
  temp.db
    .prepare(
      `INSERT INTO resource (id, kind, name, doc_id, created_at)
       VALUES (?, 'markdown', ?, ?, '2026-12-10T02:00:00.000Z')`,
    )
    .run(id, name, docId)
}

function countRows(table: string, where = ''): number {
  const row = temp.db
    .prepare(`SELECT COUNT(*) AS count FROM ${table}${where}`)
    .get() as { readonly count: number }
  return row.count
}

describe('resource.listLinks：引用清单（含归档 / cardDays / docCardDays）', () => {
  it('事项引用含归档、子树带本标题、cardDays 按日期升序；markdown 文档卡天数单独可算', () => {
    const urlResource = resources.addUrl({ name: '引用链接', url: 'https://example.com/ref' })

    const activeTask = items.createTask({ title: '活动任务' })
    boards.place({ day: TEST_DAY_PREV, itemId: activeTask.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.place({ day: TEST_DAY, itemId: activeTask.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })
    resources.link({ resourceId: urlResource.id, itemId: activeTask.id })

    const archivedTask = items.createTask({ title: '归档任务' })
    activity.transition({
      itemId: archivedTask.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: archivedTask.version,
    })
    resources.link({ resourceId: urlResource.id, itemId: archivedTask.id })

    const book = createBookWithChild()
    resources.link({ resourceId: urlResource.id, itemId: book.childId })

    const links = resources.listLinks({ resourceId: urlResource.id })
    expect(links).toHaveLength(3)
    expect(links.find((link) => link.itemId === activeTask.id)).toMatchObject({
      title: '活动任务',
      kind: 'task',
      archived: false,
      parentTitle: null,
      cardDays: [TEST_DAY_PREV, TEST_DAY],
    })
    expect(links.find((link) => link.itemId === archivedTask.id)).toMatchObject({
      archived: true,
      cardDays: [],
    })
    expect(links.find((link) => link.itemId === book.childId)).toMatchObject({
      kind: 'child',
      parentTitle: '引用本',
    })

    // markdown 资源的文档卡天数（docCardDays 出现在删除影响清单里，由 REFERENCED 验证）。
    const doc = documents.create({ homeDay: TEST_DAY, title: '共享文档', bodyMd: '正文' })
    const archived = documents.archive({ id: doc.id, expectedVersion: doc.version })
    boards.placeDocument({ day: TEST_DAY_PREV, docId: doc.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.placeDocument({ day: TEST_DAY_NEXT, docId: doc.id, x: 0.2, y: 0.2, w: 0.2, h: 0.2 })
    insertMarkdownResource('md-ref', '文档资源', doc.id)

    const error = captureAppError(() => resources.delete({ resourceId: 'md-ref' }))
    expect(error.code).toBe('REFERENCED')
    expect((error.conflict as ResourceDeleteImpactDto).docCardDays).toEqual([
      TEST_DAY_PREV,
      TEST_DAY_NEXT,
    ])
    expect(archived.archived).toBe(true)
  })
})

function createBookWithChild(): { readonly bookId: string; readonly childId: string } {
  const book = books.create({ title: '引用本', children: ['子任务'] })
  const childId = books.detail(book.id).children[0].id
  return { bookId: book.id, childId }
}

describe('resource.delete：REFERENCED 非破坏性拒绝', () => {
  it('有归档事项引用 + 有卡时返回清单，库内一行都不变', () => {
    const urlResource = resources.addUrl({ name: '不可删', url: 'https://example.com/keep' })
    const task = items.createTask({ title: '归档引用' })
    boards.place({ day: TEST_DAY_PREV, itemId: task.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })
    resources.link({ resourceId: urlResource.id, itemId: task.id })
    // 触发一次检索，确保索引行存在。
    resources.search({ query: '不可删' })
    const before = {
      resource: countRows('resource'),
      links: countRows('item_resource'),
      search: countRows('resource_search'),
      states: countRows('index_state'),
      cards: countRows('board_card'),
      fileGc: countRows('file_gc'),
    }

    const error = captureAppError(() => resources.delete({ resourceId: urlResource.id }))
    expect(error.code).toBe('REFERENCED')
    expect(error.retryable).toBe(false)
    expect(error.message).toContain('引用')
    const impact = error.conflict as ResourceDeleteImpactDto
    expect(impact.assetShared).toBe(false)
    expect(impact.links).toHaveLength(1)
    expect(impact.links[0]).toMatchObject({
      itemId: task.id,
      title: '归档引用',
      kind: 'task',
      archived: true,
      cardDays: [TEST_DAY_PREV],
    })
    expect(impact.docCardDays).toEqual([])

    // 库未变（非破坏性拒绝）。
    expect({
      resource: countRows('resource'),
      links: countRows('item_resource'),
      search: countRows('resource_search'),
      states: countRows('index_state'),
      cards: countRows('board_card'),
      fileGc: countRows('file_gc'),
    }).toEqual(before)
  })

  it('markdown 资源有文档卡引用 → REFERENCED 带 docCardDays；不删 document', () => {
    const doc = documents.create({ homeDay: TEST_DAY, title: '文档', bodyMd: '正文' })
    documents.archive({ id: doc.id, expectedVersion: doc.version })
    boards.placeDocument({ day: TEST_DAY, docId: doc.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    insertMarkdownResource('md-card-ref', '带卡文档资源', doc.id)

    const error = captureAppError(() => resources.delete({ resourceId: 'md-card-ref' }))
    expect(error.code).toBe('REFERENCED')
    expect((error.conflict as ResourceDeleteImpactDto).docCardDays).toEqual([TEST_DAY])
    // archive 现在会自动建一条 markdown 资源（P1p），所以这里共 2 条：自动那条 + 手工 md-card-ref。
    expect(countRows('resource')).toBe(2)
    expect(countRows('document')).toBe(1)

    // 移除文档卡后可删资源；document 必须仍在（正文属文档）。
    boards.removeDocument({ day: TEST_DAY, docId: doc.id })
    resources.delete({ resourceId: 'md-card-ref' })
    // 只剩 archive 自动建的那条 markdown 资源，document 仍在。
    expect(countRows('resource')).toBe(1)
    expect(countRows('document')).toBe(1)
    expect(documents.detail(doc.id).doc.title).toBe('文档')
  })
})

describe('resource.delete：零引用删除与副本回收', () => {
  it('删除 url 资源：资源行与索引行消失、无 file_gc 行', () => {
    const urlResource = resources.addUrl({ name: '可删链接', url: 'https://example.com/del' })
    resources.search({ query: '可删链接' })
    expect(countRows('resource_search')).toBe(1)
    expect(countRows('index_state')).toBe(1)

    resources.delete({ resourceId: urlResource.id })
    expect(countRows('resource')).toBe(0)
    expect(countRows('resource_search')).toBe(0)
    expect(countRows('index_state')).toBe(0)
    expect(countRows('file_gc')).toBe(0)
    // 已删除的资源再删 → INVALID_INPUT。
    expect(captureAppError(() => resources.delete({ resourceId: urlResource.id })).code).toBe(
      'INVALID_INPUT',
    )
  })

  it('删除 file 资源：副本进入 file_gc、副本文件仍在（待后台清理）、用户源文件不动', async () => {
    const sourcePath = await writeSourceFile('del.txt', '要删除的资源内容')
    const [imported] = await resources.importFiles([sourcePath])
    const storageKey = (
      temp.db.prepare('SELECT storage_key FROM asset').get() as { readonly storage_key: string }
    ).storage_key

    resources.delete({ resourceId: imported.resource.id })
    expect(countRows('resource')).toBe(0)
    expect(countRows('asset')).toBe(0)
    expect(
      temp.db.prepare('SELECT storage_key FROM file_gc').get(),
    ).toEqual({ storage_key: storageKey })
    // 回收前副本文件仍在（后台步骤才删），用户源文件也仍在。
    await expect(
      readdir(join(temp.root, 'assets')).then((files) => files.includes(storageKey)),
    ).resolves.toBe(true)
    await expect(readdir(join(temp.root, 'sources'))).resolves.toContain('del.txt')
  })

  it('共享副本：删第一个 resource 不入队（另一个还引用）；删最后一个才入队', async () => {
    const content = '共享副本内容'
    const firstSource = await writeSourceFile('shared-a.txt', content)
    const secondSource = await writeSourceFile('shared-b.txt', content)
    const imported = await resources.importFiles([firstSource, secondSource])
    expect(imported[0].deduped).toBe(false)
    expect(imported[1].deduped).toBe(true)
    expect(countRows('asset')).toBe(1)

    resources.delete({ resourceId: imported[0].resource.id })
    expect(countRows('resource')).toBe(1)
    // 仍有另一 resource 行指向同一 asset → 不入回收队列，asset 行也保留。
    expect(countRows('file_gc')).toBe(0)
    expect(countRows('asset')).toBe(1)

    resources.delete({ resourceId: imported[1].resource.id })
    expect(countRows('resource')).toBe(0)
    expect(countRows('asset')).toBe(0)
    expect(countRows('file_gc')).toBe(1)
    expect((temp.db.prepare('SELECT COUNT(*) AS count FROM file_gc').get() as { count: number }).count).toBe(1)
  })
})
