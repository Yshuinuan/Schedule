import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, DocumentDto, ResourceDto } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createDocumentService, type DocumentService } from '../../../src/main/services/documentService'
import {
  createResourceService,
  type ResourceService,
} from '../../../src/main/services/resourceService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/**
 * P1v：`resource.open`
 * - file 只打开**库内副本**（userData/assets/<storage_key>），源文件移动/删除后仍可打开；
 * - 副本缺失 → IO_FAILED；openPath 返回错误串 → IO_FAILED；
 * - url 只允许 http/https（ftp/file/javascript → INVALID_INPUT）；
 * - markdown → INVALID_INPUT；资源不存在 → INVALID_INPUT。
 * 全部注入 shell 适配器，不真的打开程序。
 */

let temp: TempDatabase
let resources: ResourceService
let documents: DocumentService
let openedFiles: string[]
let openedUrls: string[]
let pathError: string

beforeEach(async () => {
  temp = await createTempDatabase()
  openedFiles = []
  openedUrls = []
  pathError = ''
  resources = createResourceService({
    db: temp.db,
    clock: temp.clock,
    userDataPath: temp.root,
    pickFiles: async () => [],
    openPath: async (absolutePath) => {
      openedFiles.push(absolutePath)
      return pathError
    },
    openExternal: async (url) => {
      openedUrls.push(url)
    },
  })
  documents = createDocumentService({ db: temp.db, clock: temp.clock })
})

afterEach(() => {
  temp.cleanup()
})

async function captureOpenError(call: () => Promise<unknown>): Promise<AppError> {
  try {
    await call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

function writeSourceFile(name: string, content: string): string {
  const dir = join(temp.root, 'sources')
  mkdirSync(dir, { recursive: true })
  const sourcePath = join(dir, name)
  writeFileSync(sourcePath, content, 'utf8')
  return sourcePath
}

async function importFile(name: string, content: string): Promise<ResourceDto> {
  const sourcePath = writeSourceFile(name, content)
  const imported = await resources.importFiles([sourcePath])
  return imported[0].resource
}

function assetStorageKeyOf(resourceId: string): string {
  const row = temp.db
    .prepare(
      `SELECT a.storage_key AS storage_key FROM resource r JOIN asset a ON a.id = r.asset_id WHERE r.id = ?`,
    )
    .get(resourceId) as { storage_key: string } | undefined
  if (row === undefined) throw new Error('资源没有 asset 副本')
  return row.storage_key
}

function insertUrlResource(url: string): string {
  const id = randomUUID()
  temp.db
    .prepare(
      `INSERT INTO resource (id, kind, name, canonical_url, created_at)
       VALUES (?, 'url', '危险网址', ?, '2026-12-10T02:00:00.000Z')`,
    )
    .run(id, url)
  return id
}

describe('resource.open：file 打开库内副本', () => {
  it('源文件移动/删除后仍能打开库内副本；路径在 userData/assets 下且不含源路径片段', async () => {
    const sourcePath = join(temp.root, 'sources', '移动后仍可打开.txt')
    mkdirSync(join(temp.root, 'sources'), { recursive: true })
    writeFileSync(sourcePath, '副本内容-SHOULD_STAY', 'utf8')
    const imported = await resources.importFiles([sourcePath])
    const resource = imported[0].resource

    // 模拟用户把源文件移走/删除。
    rmSync(sourcePath)

    await resources.open({ resourceId: resource.id })

    expect(openedFiles).toHaveLength(1)
    const openedPath = openedFiles[0]
    // 必须是库内副本：assets/<storage_key>，存在且内容正确。
    expect(openedPath.startsWith(join(temp.root, 'assets'))).toBe(true)
    expect(openedPath).not.toBe(sourcePath)
    expect(exists(openedPath)).toBe(true)
    expect(readFileSync(openedPath, 'utf8')).toBe('副本内容-SHOULD_STAY')
    // 路径不含任何源路径片段（源目录、源文件名都不能出现）。
    expect(openedPath.includes(sourcePath)).toBe(false)
    expect(openedPath.includes(join(temp.root, 'sources'))).toBe(false)
    expect(openedPath.includes('移动后仍可打开')).toBe(false)
    // 也不允许拿用户原始路径去打开（即使源文件还在）。
    expect(openedFiles).not.toContain(sourcePath)
  })

  it('副本缺失 → IO_FAILED「副本已丢失，请重新导入」，且不调用系统打开', async () => {
    const resource = await importFile('会丢副本.bin', 'binary-content')
    const storageKey = assetStorageKeyOf(resource.id)
    rmSync(join(temp.root, 'assets', storageKey))

    const error = await captureOpenError(() => resources.open({ resourceId: resource.id }))
    expect(error.code).toBe('IO_FAILED')
    expect(error.message).toContain('副本已丢失，请重新导入')
    expect(openedFiles).toHaveLength(0)
  })

  it('openPath 返回非空错误串 → IO_FAILED（可读 message，不透传堆栈）', async () => {
    const resource = await importFile('没有关联程序.xyz', 'content')
    pathError = 'No application is associated with the specified file for this operation.'

    const error = await captureOpenError(() => resources.open({ resourceId: resource.id }))
    expect(error.code).toBe('IO_FAILED')
    expect(error.message).toContain('无法打开文件')
    expect(error.message).toContain('No application')
    expect(error.message).not.toContain('    at ') // 不透传堆栈

    // openPath 抛异常同样归一为 IO_FAILED（可读）。
    openedFiles = []
    pathError = ''
    const throwing = createResourceService({
      db: temp.db,
      clock: temp.clock,
      userDataPath: temp.root,
      pickFiles: async () => [],
      openPath: async () => {
        throw new Error('system call failed')
      },
      openExternal: async () => {},
    })
    const thrown = await captureOpenError(() => throwing.open({ resourceId: resource.id }))
    expect(thrown.code).toBe('IO_FAILED')
    expect(thrown.message).toContain('system call failed')
  })
})

describe('resource.open：url 协议校验', () => {
  it('https 放行并交给系统浏览器', async () => {
    const resource = resources.addUrl({ name: '示例', url: 'https://example.com/path?q=1' })
    await resources.open({ resourceId: resource.id })
    expect(openedUrls).toEqual(['https://example.com/path?q=1'])
    expect(openedFiles).toHaveLength(0)
  })

  it('ftp / file / javascript 一律 INVALID_INPUT，且不调用 openExternal', async () => {
    for (const url of [
      'ftp://example.com/file.txt',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
    ]) {
      const resourceId = insertUrlResource(url)
      const error = await captureOpenError(() => resources.open({ resourceId }))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toContain('http/https')
    }
    expect(openedUrls).toEqual([])
  })
})

describe('resource.open：markdown 与不存在的资源', () => {
  it('markdown 资源 → INVALID_INPUT「文档请在全文窗中查看」，不交给系统程序', async () => {
    const doc: DocumentDto = documents.create({
      homeDay: TEST_DAY,
      title: '打开测试文档',
      bodyMd: '正文',
    })
    documents.archive({ id: doc.id, expectedVersion: doc.version })
    const markdown = resources.list({ filter: 'markdown' }).find((item) => item.docId === doc.id)
    if (markdown === undefined) throw new Error('归档后应生成 markdown 资源')

    const error = await captureOpenError(() => resources.open({ resourceId: markdown.id }))
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toContain('全文窗')
    expect(openedFiles).toHaveLength(0)
    expect(openedUrls).toHaveLength(0)
  })

  it('资源不存在 → INVALID_INPUT', async () => {
    const error = await captureOpenError(() => resources.open({ resourceId: 'missing-resource' }))
    expect(error.code).toBe('INVALID_INPUT')
    expect(openedFiles).toHaveLength(0)
    expect(openedUrls).toHaveLength(0)
  })
})

function exists(path: string): boolean {
  try {
    readFileSync(path)
    return true
  } catch {
    return false
  }
}
