import { describe, expect, it } from 'vitest'

import { createIpcResourceDataSource } from '../../src/renderer/data/resourceIpcDataSource'
import { createMemoryResourceDataSource } from '../../src/renderer/data/resourceMemoryDataSource'
import { BoardDataError } from '../../src/renderer/data/errors'
import { fail, makeMockApi, makeResource, makeResourceLink, ok } from './testDoubles'

describe('resourceIpcDataSource：五条命令解包', () => {
  it('pickAndImport 返回多条并保留 deduped', async () => {
    const { api } = makeMockApi()
    api.resource.pickAndImport = async () =>
      ok([
        { resource: makeResource({ id: 'r1' }), deduped: false },
        { resource: makeResource({ id: 'r2' }), deduped: true },
      ])
    const result = await createIpcResourceDataSource(api).pickAndImport()
    expect(result.map((entry) => entry.deduped)).toEqual([false, true])
  })

  it('addUrl/list/link/unlink 透传并解包；错误转 BoardDataError', async () => {
    const { api, calls, state } = makeMockApi()
    const source = createIpcResourceDataSource(api)
    await source.addUrl({ name: '主页', url: 'https://example.com' })
    expect(state.lastAddUrlInput).toEqual({ name: '主页', url: 'https://example.com' })

    await source.list({ filter: 'unlinked', query: '讲义' })
    expect(calls.resourceList).toBe(1)
    expect(state.lastResourceListInput).toEqual({ filter: 'unlinked', query: '讲义' })

    await source.link({ resourceId: 'r1', itemId: 'task-1' })
    expect(state.lastLinkInput).toEqual({ resourceId: 'r1', itemId: 'task-1' })
    await source.unlink({ resourceId: 'r1', itemId: 'task-1' })
    expect(state.lastUnlinkInput).toEqual({ resourceId: 'r1', itemId: 'task-1' })

    await source.open({ resourceId: 'r1' })
    expect(state.lastResourceOpenInput).toEqual({ resourceId: 'r1' })

    api.resource.list = async () => fail('IO_FAILED', '数据库不可用')
    await expect(source.list({})).rejects.toBeInstanceOf(BoardDataError)
  })

  it('search/listLinks/delete 透传；REFERENCED 转 BoardDataError 并保留 conflict', async () => {
    const { api, state } = makeMockApi()
    const source = createIpcResourceDataSource(api)
    api.resource.search = async (input) => {
      state.lastSearchInput = input
      return ok([
        {
          resource: makeResource({ id: 'r1' }),
          snippet: '第一章 «矩阵»',
          matchedIn: 'content' as const,
        },
      ])
    }
    const hits = await source.search({ query: '矩阵', filter: 'markdown' })
    expect(hits[0]?.snippet).toContain('第一章')
    expect(state.lastSearchInput).toEqual({ query: '矩阵', filter: 'markdown' })

    api.resource.listLinks = async (input) => {
      state.lastListLinksInput = input
      return ok([makeResourceLink({ itemId: 'task-1', archived: true })])
    }
    const links = await source.listLinks({ resourceId: 'r1' })
    expect(links[0]?.archived).toBe(true)
    expect(state.lastListLinksInput).toEqual({ resourceId: 'r1' })

    const impact = {
      links: [makeResourceLink({ itemId: 'task-1' })],
      docCardDays: ['2026-12-03'],
      assetShared: false,
    }
    api.resource.delete = async () =>
      fail('REFERENCED', '还有 1 处引用，先解除关联再删除', false, impact)
    await expect(source.delete({ resourceId: 'r1' })).rejects.toMatchObject({
      code: 'REFERENCED',
      conflict: impact,
    })
    await expect(source.delete({ resourceId: 'r1' })).rejects.toBeInstanceOf(BoardDataError)
  })

  it('open：成功透传；失败错误可展示', async () => {
    const { api, calls } = makeMockApi()
    const source = createIpcResourceDataSource(api)
    await source.open({ resourceId: 'r1' })
    expect(calls.resourceOpen).toBe(1)

    api.resource.open = async () => fail('IO_FAILED', '副本已丢失，请重新导入')
    await expect(source.open({ resourceId: 'r1' })).rejects.toMatchObject({
      code: 'IO_FAILED',
      message: '副本已丢失，请重新导入',
    })
  })
})

describe('resourceMemoryDataSource：浏览器兜底', () => {
  it('添加网址校验 http/https；列表筛选；关联计数', async () => {
    const source = createMemoryResourceDataSource()
    await expect(source.addUrl({ name: 'ftp', url: 'ftp://x.com' })).rejects.toThrow('http/https')
    const url = await source.addUrl({ name: '主页', url: 'https://example.com/a' })
    expect(url.kind).toBe('url')
    expect(url.canonicalUrl).toBe('https://example.com/a')
    expect(await source.list({ filter: 'all' })).toHaveLength(1)
    expect(await source.list({ filter: 'unlinked' })).toHaveLength(1)
    expect(await source.list({ query: '主页' })).toHaveLength(1)
    expect(await source.list({ query: '不存在' })).toHaveLength(0)

    await source.link({ resourceId: url.id, itemId: 'task-1' })
    const linked = await source.list({ filter: 'all' })
    expect(linked[0]?.linkedItemCount).toBe(1)
    expect(await source.list({ filter: 'unlinked' })).toHaveLength(0)
    await source.unlink({ resourceId: url.id, itemId: 'task-1' })
    expect((await source.list({ filter: 'all' }))[0]?.linkedItemCount).toBe(0)
  })

  it('pickAndImport 在浏览器无文件选择器 → 空数组', async () => {
    const source = createMemoryResourceDataSource()
    expect(await source.pickAndImport()).toEqual([])
  })

  it('search/listLinks/delete：有引用时 REFERENCED 带清单，解除后零引用可删', async () => {
    const source = createMemoryResourceDataSource()
    const url = await source.addUrl({ name: '矩阵笔记', url: 'https://example.com/matrix' })
    const hits = await source.search({ query: '矩阵' })
    expect(hits).toHaveLength(1)
    expect(hits[0]?.matchedIn).toBe('name')
    expect(hits[0]?.resource.id).toBe(url.id)

    await source.link({ resourceId: url.id, itemId: 'task-1' })
    const links = await source.listLinks({ resourceId: url.id })
    expect(links).toHaveLength(1)
    expect(links[0]?.itemId).toBe('task-1')

    await expect(source.delete({ resourceId: url.id })).rejects.toMatchObject({
      code: 'REFERENCED',
    })
    await source.unlink({ resourceId: url.id, itemId: 'task-1' })
    await expect(source.delete({ resourceId: url.id })).resolves.toBeUndefined()
    expect(await source.list({ filter: 'all' })).toHaveLength(0)
  })
})
