import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createResourceService,
  type ResourceService,
} from '../../../src/main/services/resourceService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../src/main/services/transitionService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/**
 * 资源导入与资源库：
 * - 同内容两次导入只一份副本、第二次 deduped、源文件不动；
 * - URL 校验/规范化；list filter/query（NFKC + 大小写折叠）；linkedItemCount 含归档；
 * - link/unlink 幂等；导入失败不留半成品。
 */

let temp: TempDatabase
let items: ItemService
let activity: ItemActivityService
let resources: ResourceService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  activity = createItemActivityService({ db: temp.db, clock: temp.clock })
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

async function assetFileNames(): Promise<string[]> {
  try {
    return (await readdir(join(temp.root, 'assets'))).sort()
  } catch {
    return []
  }
}

async function stagingFileNames(): Promise<string[]> {
  try {
    return (await readdir(join(temp.root, 'staging'))).sort()
  } catch {
    return []
  }
}

describe('文件导入：同内容只存一份副本（sha256 去重）', () => {
  it('同一内容导入两次：一个 asset 行、第二次 deduped=true、assets 目录只一份副本、源文件仍在', async () => {
    const content = '同样的正文内容\nsame content'
    const firstSource = await writeSourceFile('one.txt', content)
    const secondSource = await writeSourceFile('two.md', content)

    const imported = await resources.importFiles([firstSource, secondSource])
    expect(imported).toHaveLength(2)
    expect(imported[0].deduped).toBe(false)
    expect(imported[1].deduped).toBe(true)
    // 两个资源条目各自独立（文件名/名字不同），但指向同一份内容副本。
    expect(imported[0].resource.id).not.toBe(imported[1].resource.id)
    expect(imported[0].resource).toMatchObject({
      kind: 'file',
      name: 'one.txt',
      sizeBytes: Buffer.byteLength(content),
      mediaType: 'text/plain',
    })
    expect(imported[1].resource).toMatchObject({
      kind: 'file',
      name: 'two.md',
      sizeBytes: Buffer.byteLength(content),
      // 同一 asset 复用：媒体类型来自首次导入的 asset（不按第二次文件名重算）。
      mediaType: 'text/plain',
    })

    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM asset').get()).toEqual({ count: 1 })
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM resource').get()).toEqual({ count: 2 })
    const copies = await assetFileNames()
    expect(copies).toHaveLength(1)
    // storage_key = 哈希 + 首次导入文件的扩展名；副本内容与源一致。
    expect(copies[0]).toMatch(/^[0-9a-f]{64}\.txt$/)
    expect(await readFile(join(temp.root, 'assets', copies[0]), 'utf8')).toBe(content)

    // 源文件未被移动/删除，内容不变。
    expect(await readFile(firstSource, 'utf8')).toBe(content)
    expect(await readFile(secondSource, 'utf8')).toBe(content)
    // staging 已清空（rename 走 / 失败清理）。
    expect(await stagingFileNames()).toEqual([])
  })

  it('不同内容导入 → 两份副本、两个 asset 行，deduped 均为 false', async () => {
    const first = await writeSourceFile('a.txt', '内容 A')
    const second = await writeSourceFile('b.txt', '内容 B')
    const imported = await resources.importFiles([first, second])
    expect(imported.map((entry) => entry.deduped)).toEqual([false, false])
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM asset').get()).toEqual({ count: 2 })
    expect(await assetFileNames()).toHaveLength(2)
    expect(await stagingFileNames()).toEqual([])
  })

  it('导入失败整体报告可读原因、不留 resource 行与 staging 残留', async () => {
    const missing = join(temp.root, 'sources', 'not-exists.txt')
    const error = await resources.importFiles([missing]).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(AppErrorException)
    expect((error as AppErrorException).appError.code).toBe('INVALID_INPUT')
    expect((error as AppErrorException).appError.message).toContain('not-exists.txt')
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM resource').get()).toEqual({ count: 0 })
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM asset').get()).toEqual({ count: 0 })
    expect(await stagingFileNames()).toEqual([])
    expect(await assetFileNames()).toEqual([])
  })

  it('pickAndImport：取消返回空数组；由注入的选择器提供路径', async () => {
    const pickedPath = await writeSourceFile('picked.txt', 'picked content')
    const picking = createResourceService({
      db: temp.db,
      clock: temp.clock,
      userDataPath: temp.root,
      pickFiles: async () => [pickedPath],
    })
    const imported = await picking.pickAndImport()
    expect(imported).toHaveLength(1)
    expect(imported[0].resource).toMatchObject({ kind: 'file', name: 'picked.txt' })

    const cancelling = createResourceService({
      db: temp.db,
      clock: temp.clock,
      userDataPath: temp.root,
      pickFiles: async () => [],
    })
    expect(await cancelling.pickAndImport()).toEqual([])
  })
})

describe('addUrl：协议校验与规范化', () => {
  it('仅 http/https；协议与主机小写，路径/查询/片段保留', () => {
    const urlResource = resources.addUrl({
      name: '  示例站点  ',
      url: '  HTTPS://Example.COM/Path/Page?Q=Abc#Frag  ',
    })
    expect(urlResource).toMatchObject({
      kind: 'url',
      name: '示例站点',
      canonicalUrl: 'https://example.com/Path/Page?Q=Abc#Frag',
      sizeBytes: null,
      mediaType: null,
      docId: null,
    })

    const http = resources.addUrl({ name: '首页', url: 'HTTP://Example.com' })
    expect(http.canonicalUrl).toBe('http://example.com/')

    for (const url of ['ftp://example.com/a', 'file:///C:/a.txt', 'javascript:alert(1)', 'not a url', '']) {
      expect(
        captureAppError(() => resources.addUrl({ name: 'x', url })).code,
      ).toBe('INVALID_INPUT')
    }
    expect(captureAppError(() => resources.addUrl({ name: '   ', url: 'https://a.com' })).code).toBe(
      'INVALID_INPUT',
    )
    // 失败不落库（只有前面两条合法 URL）。
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM resource').get()).toEqual({ count: 2 })
  })
})

describe('resource.list：filter 与 NFKC+大小写折叠的 query', () => {
  it('按 kind 过滤、unlinked 过滤、query 命中全角/大小写不同的名称', async () => {
    const filePath = await writeSourceFile('Report.txt', 'report body')
    const [imported] = await resources.importFiles([filePath])
    const urlResource = resources.addUrl({ name: 'ｒｅｐｏｒｔ 汇总', url: 'https://example.com/report' })
    const otherUrl = resources.addUrl({ name: '其它链接', url: 'https://example.com/other' })

    // filter
    expect(resources.list({ filter: 'file' }).map((r) => r.id)).toEqual([imported.resource.id])
    expect(
      resources
        .list({ filter: 'url' })
        .map((r) => r.id)
        .sort(),
    ).toEqual([urlResource.id, otherUrl.id].sort())
    expect(resources.list({ filter: 'markdown' })).toEqual([])
    // 未关联：3 条都在。
    expect(resources.list({ filter: 'unlinked' })).toHaveLength(3)

    // query：'REPORT' 应同时命中 Report.txt 与全角「ｒｅｐｏｒｔ 汇总」（NFKC + 大小写折叠）。
    const matched = resources.list({ query: 'REPORT' }).map((resource) => resource.name)
    expect(matched.sort()).toEqual(['Report.txt', 'ｒｅｐｏｒｔ 汇总'].sort())
    // 中文子串匹配。
    expect(resources.list({ query: '汇总' }).map((resource) => resource.name)).toEqual([
      'ｒｅｐｏｒｔ 汇总',
    ])
    expect(resources.list({ query: '不存在的词' })).toEqual([])
    // query + filter 组合。
    expect(resources.list({ filter: 'url', query: 'report' })).toHaveLength(1)
  })
})

describe('link/unlink 与 linkedItemCount（含归档）', () => {
  it('关联计数含归档事项；link/unlink 幂等；事项或资源不存在 → INVALID_INPUT', async () => {
    const filePath = await writeSourceFile('lib.txt', 'lib')
    const [imported] = await resources.importFiles([filePath])
    const resourceId = imported.resource.id
    const task = items.createTask({ title: '引用资源' })

    expect(resources.list({ filter: 'all' }).find((r) => r.id === resourceId)?.linkedItemCount).toBe(
      0,
    )
    resources.link({ resourceId, itemId: task.id })
    resources.link({ resourceId, itemId: task.id }) // 幂等
    expect(resources.list({ filter: 'all' }).find((r) => r.id === resourceId)?.linkedItemCount).toBe(
      1,
    )

    // 完成 → 归档；linkedItemCount 仍为 1（含归档事项，删除前核对要靠它）。
    activity.transition({
      itemId: task.id,
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: task.version,
    })
    expect(resources.list({ filter: 'all' }).find((r) => r.id === resourceId)?.linkedItemCount).toBe(
      1,
    )
    expect(resources.list({ filter: 'unlinked' }).map((r) => r.id)).not.toContain(resourceId)

    // unlink 幂等；解除后计数归零。
    resources.unlink({ resourceId, itemId: task.id })
    resources.unlink({ resourceId, itemId: task.id })
    expect(resources.list({ filter: 'all' }).find((r) => r.id === resourceId)?.linkedItemCount).toBe(
      0,
    )

    // 不存在的事项/资源 → INVALID_INPUT。
    expect(
      captureAppError(() => resources.link({ resourceId, itemId: 'missing-item' })).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() => resources.link({ resourceId: 'missing-resource', itemId: task.id })).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        resources.unlink({ resourceId, itemId: 'missing-item' }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        resources.unlink({ resourceId: 'missing-resource', itemId: task.id }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('导入后立即读回资源字段（file 的 sizeBytes/mediaType 来自 asset，其余字段为 null）', async () => {
    const filePath = await writeSourceFile('photo.png', 'fake png bytes')
    const [imported] = await resources.importFiles([filePath])
    const size = (await stat(filePath)).size
    expect(imported.resource).toMatchObject({
      kind: 'file',
      name: 'photo.png',
      sizeBytes: size,
      mediaType: 'image/png',
      canonicalUrl: null,
      docId: null,
      linkedItemCount: 0,
    })
    expect(Number.isNaN(Date.parse(imported.resource.createdAt))).toBe(false)
  })
})
