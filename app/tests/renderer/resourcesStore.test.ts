import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { useResourcesStore } from '../../src/renderer/stores/resources'
import type { ResourceDeleteImpactDto } from '../../src/shared/api'
import {
  FakeBoardSource,
  FakeCalendarSource,
  FakeResourceSource,
  makeBookSummary,
  makeResource,
  makeResourceLink,
  makeSchedulableItem,
  makeSearchHit,
} from './testDoubles'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function setup() {
  setActivePinia(createPinia())
  const store = useResourcesStore()
  const source = new FakeResourceSource()
  const calendar = new FakeCalendarSource()
  const board = new FakeBoardSource()
  calendar.candidatesResult = [
    makeSchedulableItem({ id: 'task-1', kind: 'task', title: '复习', parentTitle: null }),
    makeSchedulableItem({ id: 'child-1', kind: 'child', title: '子任务甲', parentTitle: '数学本' }),
  ]
  board.bookTray = [makeBookSummary({ id: 'book-1', title: '英语本' })]
  store.setSource(source)
  store.setTargetSources({ candidates: calendar, books: board })
  return { store, source, calendar, board }
}

describe('resources store：列表/筛选/搜索', () => {
  it('load 把 filter/query 传给数据源；非空查询走 search 而非 list', async () => {
    const { store, source } = setup()
    source.listResult = [makeResource()]
    source.searchResult = [makeSearchHit({ resource: makeResource({ id: 'r-search' }) })]
    await store.load()
    expect(source.lastListInput).toEqual({ filter: 'all', query: '' })
    store.setFilter('unlinked')
    await flush()
    expect(source.lastListInput).toEqual({ filter: 'unlinked', query: '' })

    const listCallsBefore = source.calls.list
    store.setQuery('讲义')
    await flush()
    expect(source.calls.list).toBe(listCallsBefore)
    expect(source.calls.search).toBe(1)
    expect(source.lastSearchInput).toEqual({ query: '讲义', filter: 'unlinked' })
    expect(store.resources).toHaveLength(1)
    expect(store.searchActive).toBe(true)

    store.setQuery('')
    await flush()
    expect(store.searchActive).toBe(false)
    expect(source.lastListInput).toEqual({ filter: 'unlinked', query: '' })
  })

  it('加载失败就地显示原因', async () => {
    const { store, source } = setup()
    source.list = async () => {
      throw new Error('数据库不可用')
    }
    await store.load()
    expect(store.error).toBe('数据库不可用')
  })
})

describe('resources store：导入与添加网址', () => {
  it('导入多条：新资源提示条数，deduped 只提示已存在副本', async () => {
    const { store, source } = setup()
    source.importResult = [
      { resource: makeResource({ id: 'r1', name: 'a.pdf' }), deduped: false },
      { resource: makeResource({ id: 'r2', name: 'a-副本.pdf' }), deduped: true },
    ]
    source.listResult = [makeResource({ id: 'r1', name: 'a.pdf' })]
    const fresh = await store.importFiles()
    expect(fresh).toBe(1)
    expect(store.notice).toContain('已导入 1 个文件')
    expect(store.notice).toContain('已存在同内容副本：a-副本.pdf')
    expect(store.resources).toHaveLength(1)
    expect(source.calls.list).toBe(1)
  })

  it('添加网址：本地先校验名称/http，合法后调数据层并重拉', async () => {
    const { store, source } = setup()
    expect(await store.addUrl('', 'https://a.com')).toBe(false)
    expect(store.error).toBe('名称不能为空')
    expect(await store.addUrl('A', 'ftp://a.com')).toBe(false)
    expect(store.error).toBe('网址需以 http:// 或 https:// 开头')
    expect(source.calls.addUrl).toBe(0)

    expect(await store.addUrl(' 资料 ', ' https://example.com/x ')).toBe(true)
    expect(source.lastAddUrlInput).toEqual({ name: '资料', url: 'https://example.com/x' })
    expect(store.notice).toContain('已添加网址「资料」')
    expect(source.calls.list).toBe(1)
  })
})

describe('resources store：关联与解除', () => {
  it('打开选择器加载候选+便签本；关联后重拉列表（计数刷新）', async () => {
    const { store, source } = setup()
    const resource = makeResource({ id: 'r1', linkedItemCount: 0 })
    source.listResult = [resource]
    store.openPicker(resource, 'link')
    await flush()
    expect(store.targets.map((target) => target.id)).toEqual(['book-1', 'child-1', 'task-1'])

    expect(await store.confirmTarget(store.targets.find((target) => target.id === 'task-1')!)).toBe(true)
    expect(source.calls.link).toBe(1)
    expect(source.lastLinkInput).toEqual({ resourceId: 'r1', itemId: 'task-1' })
    expect(source.calls.list).toBe(1)
    expect(store.pickerOpen).toBe(false)
    expect(store.notice).toContain('已关联「复习」')
  })

  it('解除：只按当前选择的事项 unlink；缺口说明由组件展示', async () => {
    const { store, source } = setup()
    const resource = makeResource({ id: 'r1', linkedItemCount: 2 })
    source.listResult = [resource]
    store.openPicker(resource, 'unlink')
    await flush()
    expect(await store.confirmTarget(store.targets.find((target) => target.id === 'book-1')!)).toBe(true)
    expect(source.calls.unlink).toBe(1)
    expect(source.lastUnlinkInput).toEqual({ resourceId: 'r1', itemId: 'book-1' })
    expect(source.calls.list).toBe(1)
    expect(store.notice).toContain('已解除「英语本」')
  })

  it('关联失败保留选择器并给原因', async () => {
    const { store, source } = setup()
    const resource = makeResource({ id: 'r1' })
    source.link = async () => {
      throw new Error('数据库忙，请重试')
    }
    store.openPicker(resource, 'link')
    await flush()
    expect(await store.confirmTarget(store.targets[0]!)).toBe(false)
    expect(store.pickerError).toBe('数据库忙，请重试')
    expect(store.pickerOpen).toBe(true)
  })
})

describe('resources store：打开资源', () => {
  it('file/url 调 open；失败走页面错误区；markdown 提示全文窗不调 open', async () => {
    const { store, source } = setup()
    const file = makeResource({ id: 'r-file', kind: 'file' })
    expect(await store.openResource(file)).toBe(true)
    expect(source.lastOpenInput).toEqual({ resourceId: 'r-file' })
    expect(store.error).toBeNull()

    source.open = async () => {
      throw new Error('副本已丢失，请重新导入')
    }
    expect(await store.openResource(file)).toBe(false)
    expect(store.error).toBe('副本已丢失，请重新导入')

    const markdown = makeResource({
      id: 'r-md',
      kind: 'markdown',
      sizeBytes: null,
      mediaType: null,
      canonicalUrl: null,
      docId: 'doc-1',
    })
    expect(await store.openResource(markdown)).toBe(false)
    expect(store.notice).toContain('全文窗')
    expect(source.calls.open).toBe(1)
  })
})

describe('resources store：搜索结果与删除流程', () => {
  it('搜索结果按服务端顺序渲染，不在前端重排/重归一化；snippet 来自服务端', async () => {
    const { store, source } = setup()
    source.searchResult = [
      makeSearchHit({ resource: makeResource({ id: 'r2', name: '乙' }), snippet: '«词»乙', matchedIn: 'content' }),
      makeSearchHit({ resource: makeResource({ id: 'r1', name: '甲' }), snippet: '', matchedIn: 'name' }),
    ]
    store.setQuery('词')
    await flush()
    expect(store.rows.map((row) => row.resource.id)).toEqual(['r2', 'r1'])
    expect(store.rows[0]?.hit?.matchedIn).toBe('content')
    expect(source.lastSearchInput).toEqual({ query: '词', filter: 'all' })
  })

  it('有引用：确认删除禁用；逐项解除后变可删；删除成功移除并给成功文案', async () => {
    const { store, source } = setup()
    const resource = makeResource({ id: 'r1', name: '讲义.pdf', linkedItemCount: 1 })
    source.listResult = [resource]
    const link = makeResourceLink({ itemId: 'task-1', title: '复习', archived: true })
    source.listLinksResult = [link]
    store.beginDelete(resource)
    await flush()
    expect(source.lastListLinksInput).toEqual({ resourceId: 'r1' })
    expect(store.deleteLinks).toHaveLength(1)
    expect(store.canDelete).toBe(false)

    // 有引用时调用 confirmDelete 不应调用 delete。
    expect(await store.confirmDelete()).toBe(false)
    expect(source.calls.delete).toBe(0)

    const callsBefore = source.calls.list
    source.listLinksResult = []
    source.listResult = [makeResource({ id: 'r1', name: '讲义.pdf', linkedItemCount: 0 })]
    expect(await store.unlinkFromDelete(link)).toBe(true)
    expect(source.lastUnlinkInput).toEqual({ resourceId: 'r1', itemId: 'task-1' })
    expect(store.deleteLinks).toHaveLength(0)
    expect(store.canDelete).toBe(true)
    expect(source.calls.list).toBe(callsBefore + 1)

    source.listResult = []
    expect(await store.confirmDelete()).toBe(true)
    expect(source.calls.delete).toBe(1)
    expect(store.deleteOpen).toBe(false)
    expect(store.notice).toBe('已删除资源「讲义.pdf」')
    expect(store.notice).not.toContain('释放')
    expect(store.resources).toHaveLength(0)
  })

  it('REFERENCED：按 conflict 渲染同一份清单，不写入通用错误', async () => {
    const { store, source } = setup()
    const resource = makeResource({ id: 'r1', name: 'md', kind: 'markdown', docId: 'doc-1' })
    source.listLinksResult = []
    source.listResult = [resource]
    store.beginDelete(resource)
    await flush()
    expect(store.canDelete).toBe(true)

    const impact: ResourceDeleteImpactDto = {
      links: [makeResourceLink({ itemId: 'task-9', title: '引用任务', archived: true, cardDays: ['2026-12-01'] })],
      docCardDays: ['2026-12-03'],
      assetShared: false,
    }
    source.deleteImpl = async () => {
      throw new BoardDataError({
        code: 'REFERENCED',
        message: '还有 2 处引用，先解除关联再删除',
        retryable: false,
        conflict: impact,
      })
    }
    expect(await store.confirmDelete()).toBe(false)
    expect(store.deleteOpen).toBe(true)
    expect(store.deleteError).toBeNull()
    expect(store.deleteConflictMessage).toBe('还有 2 处引用，先解除关联再删除')
    expect(store.deleteLinks).toHaveLength(1)
    expect(store.deleteDocCardDays).toEqual(['2026-12-03'])
    expect(store.deleteReferenceCount).toBe(2)
    expect(store.canDelete).toBe(false)
  })

  it('零引用：二次确认文案在弹窗，确认后删除；列表重新加载', async () => {
    const { store, source } = setup()
    const resource = makeResource({ id: 'r1', name: '零引用' })
    source.listResult = [resource]
    source.listLinksResult = []
    store.beginDelete(resource)
    await flush()
    expect(store.canDelete).toBe(true)
    source.listResult = []
    expect(await store.confirmDelete()).toBe(true)
    expect(store.notice).toContain('已删除资源')
    expect(source.calls.list).toBe(1)
  })
})
