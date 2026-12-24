import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createResourceService, type ResourceService } from '../../../src/main/services/resourceService'
import { createDocumentService } from '../../../src/main/services/documentService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

describe('资源另存为', () => {
  let temp: TempDatabase
  let resources: ResourceService
  let library: string
  let destination: string | null
  let suggested: string[]

  beforeEach(async () => {
    temp = await createTempDatabase()
    library = join(temp.root, 'appData')
    mkdirSync(library)
    destination = join(temp.root, '导出结果')
    suggested = []
    resources = createResourceService({
      db: temp.db, clock: temp.clock, userDataPath: library,
      pickFiles: async () => [],
      pickDestination: async name => { suggested.push(name); return destination },
    })
  })
  afterEach(() => temp.cleanup())

  it('原文件已移走，从库内副本按原名导出，覆盖已确认的目标且不改库', async () => {
    const original = join(temp.root, '课堂资料.zip')
    const bytes = Buffer.from([0, 10, 255, 123, 87, 0])
    writeFileSync(original, bytes)
    const [imported] = await resources.importFiles([original])
    unlinkSync(original)
    writeFileSync(destination!, '旧内容')
    const list = resources.list({})
    expect(await resources.export({ resourceId: imported.resource.id })).toBe(true)
    expect(suggested).toEqual(['课堂资料.zip'])
    expect(readFileSync(destination!)).toEqual(bytes)
    expect(resources.list({})).toEqual(list)
    expect(readdirSync(temp.root).filter(name => name.startsWith('.schedule-'))).toEqual([])
  })

  it('取消、缺失的副本及已删除的条目不会写入', async () => {
    const original = join(temp.root, '测试资料.pdf')
    writeFileSync(original, '资料')
    const [imported] = await resources.importFiles([original])
    const input = { resourceId: imported.resource.id }
    destination = null
    expect(await resources.export(input)).toBe(false)
    const assets = join(library, 'assets')
    unlinkSync(join(assets, readdirSync(assets)[0]))
    await expect(resources.export(input)).rejects.toMatchObject({ appError: { code: 'IO_FAILED' } })
    await expect(resources.export({resourceId:'missing'})).rejects.toMatchObject({ appError: { code: 'INVALID_INPUT' } })
    expect(suggested).toHaveLength(1)
    expect(readFileSync(original, 'utf8')).toBe('资料')
  })

  it('网址只保存地址，禁止覆盖应用自己的数据', async () => {
    const url = resources.addUrl({name:'课程/主页', url:'https://example.com/school'})
    await resources.export({ resourceId: url.id })
    expect(suggested).toEqual(['课程_主页.txt'])
    expect(readFileSync(destination!, 'utf8')).toBe(url.canonicalUrl)
    destination = join(library, 'database')
    writeFileSync(destination, 'keep')
    await expect(resources.export({resourceId:url.id})).rejects.toMatchObject({ appError:{code:'INVALID_INPUT'} })
    expect(readFileSync(destination, 'utf8')).toBe('keep')
  })

  it('导出已归档文档的 Markdown 正文', async () => {
    const docs = createDocumentService({ db: temp.db, clock: temp.clock })
    const bodyMd = '# 资料\n**正文**'
    const doc = docs.create({ homeDay: TEST_DAY, title: '课程笔记', bodyMd })
    docs.archive({id:doc.id, expectedVersion:doc.version})
    const resource = resources.list({filter:'markdown'})[0]
    await resources.export({resourceId: resource.id})
    expect(suggested).toEqual(['课程笔记.md'])
    expect(readFileSync(destination!, 'utf8')).toBe(bodyMd)
  })
})
