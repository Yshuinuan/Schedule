import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useResourcesStore } from '../../src/renderer/stores/resources'
import {
  FakeBoardSource,
  FakeCalendarSource,
  FakeResourceSource,
  makeBookSummary,
  makeResource,
  makeSchedulableItem,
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
  it('load 把 filter/query 原样传给数据源', async () => {
    const { store, source } = setup()
    source.listResult = [makeResource()]
    await store.load()
    expect(source.lastListInput).toEqual({ filter: 'all', query: '' })
    store.setFilter('unlinked')
    await flush()
    expect(source.lastListInput).toEqual({ filter: 'unlinked', query: '' })
    store.setQuery('讲义')
    await flush()
    expect(source.lastListInput).toEqual({ filter: 'unlinked', query: '讲义' })
    expect(store.resources).toHaveLength(1)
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
