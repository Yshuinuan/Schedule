import { describe, expect, it, vi } from 'vitest'
import { resourceDataSource } from '../../src/renderer/data'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import ResourcesView from '../../src/renderer/views/ResourcesView.vue'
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
const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function setup(resources = [
  makeResource({ id: 'r-file', kind: 'file', name: '讲义.pdf', sizeBytes: 2048, mediaType: 'application/pdf' }),
  makeResource({
    id: 'r-url',
    kind: 'url',
    name: '课程主页',
    sizeBytes: null,
    mediaType: null,
    canonicalUrl: 'https://example.com/course',
    docId: null,
  }),
  makeResource({
    id: 'r-md',
    kind: 'markdown',
    name: '复习提纲',
    sizeBytes: null,
    mediaType: null,
    canonicalUrl: null,
    docId: 'doc-1',
  }),
]) {
  setActivePinia(createPinia())
  const store = useResourcesStore()
  const source = new FakeResourceSource()
  const calendar = new FakeCalendarSource()
  const board = new FakeBoardSource()
  calendar.candidatesResult = [
    makeSchedulableItem({ id: 'task-1', kind: 'task', title: '复习', parentTitle: null }),
  ]
  board.bookTray = [makeBookSummary({ id: 'book-1', title: '英语本' })]
  source.listResult = resources
  store.setSource(source)
  store.setTargetSources({ candidates: calendar, books: board })
  return { store, source }
}

async function mountView() {
  const wrapper = mount(ResourcesView, { props: { active: true } })
  await flush()
  await flush()
  return wrapper
}

describe('ResourcesView：列表按 kind 渲染', () => {
  it('资源行可直接导出，失败时可以重试', async () => {
    setup([makeResource({id:'file', name:'资料.pdf'})])
    const save = vi.spyOn(resourceDataSource, 'export').mockRejectedValueOnce(new Error('写入失败')).mockResolvedValueOnce(true)
    const wrapper = await mountView()
    try {
      await wrapper.get('[data-resource-export]').trigger('click')
      await flush()
      expect(wrapper.text()).toContain('写入失败')
      await wrapper.get('[data-resource-export]').trigger('click')
      await flush()
      expect(wrapper.text()).toContain('已导出「资料.pdf」')
      expect(save).toHaveBeenCalledWith({resourceId:'file'})
    } finally {
      save.mockRestore()
      wrapper.unmount()
    }
  })
  it('文件显示大小与类型、网址显示域名、Markdown 显示类型；关联数/操作列正确', async () => {
    setup([
      makeResource({ id: 'r-file', kind: 'file', name: '讲义.pdf', sizeBytes: 2048, mediaType: 'application/pdf' }),
      makeResource({
        id: 'r-url',
        kind: 'url',
        name: '课程主页',
        sizeBytes: null,
        mediaType: null,
        canonicalUrl: 'https://example.com/course',
        docId: null,
      }),
      makeResource({
        id: 'r-md',
        kind: 'markdown',
        name: '复习提纲',
        sizeBytes: null,
        mediaType: null,
        canonicalUrl: null,
        docId: 'doc-1',
        linkedItemCount: 2,
      }),
    ])
    const wrapper = await mountView()
    const rows = wrapper.findAll('[data-resource-row]')
    expect(rows).toHaveLength(3)
    const file = rows.find((row) => row.attributes('data-resource-kind') === 'file')!
    expect(file.find('[data-resource-detail]').text()).toBe('2.0 KB · application/pdf')
    const url = rows.find((row) => row.attributes('data-resource-kind') === 'url')!
    expect(url.find('[data-resource-detail]').text()).toBe('example.com')
    const md = rows.find((row) => row.attributes('data-resource-kind') === 'markdown')!
    expect(md.find('[data-resource-kind-label]').text()).toBe('Markdown')
    expect(md.find('[data-resource-linked]').text()).toBe('关联 2 项')
    expect(md.find('[data-resource-unlink]').attributes('disabled')).toBeUndefined()
    expect(file.find('[data-resource-unlink]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('空态与加载态文案', async () => {
    setup([])
    const wrapper = await mountView()
    expect(wrapper.find('[data-resource-empty]').text()).toContain('资源库还是空的')
    wrapper.unmount()
  })
})

describe('ResourcesView：搜索/筛选/导入/网址', () => {
  it('筛选按钮把 filter 传给数据源；搜索 200ms 防抖后走 search', async () => {
    const { source } = setup()
    source.searchResult = [
      makeSearchHit({
        resource: makeResource({ id: 'r-search', name: '讲义大纲.pdf' }),
        snippet: '«讲义» 第一章',
        matchedIn: 'content',
      }),
    ]
    const wrapper = await mountView()
    await wrapper.find('[data-resource-filter="unlinked"]').trigger('click')
    await flush()
    expect(source.lastListInput).toEqual({ filter: 'unlinked', query: '' })

    const listBefore = source.calls.list
    await wrapper.find('[data-resource-search]').setValue('讲义')
    await later(80)
    expect(source.calls.search).toBe(0)
    await later(200)
    expect(source.calls.list).toBe(listBefore)
    expect(source.calls.search).toBe(1)
    expect(source.lastSearchInput).toEqual({ query: '讲义', filter: 'unlinked' })
    expect(wrapper.findAll('[data-resource-row]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('导入：新鲜条数与 deduped 提示都显示；不把 deduped 当新资源', async () => {
    const { source } = setup([])
    source.importResult = [
      { resource: makeResource({ id: 'r1', name: 'a.pdf' }), deduped: false },
      { resource: makeResource({ id: 'r2', name: '重复.pdf' }), deduped: true },
    ]
    source.listResult = [makeResource({ id: 'r1', name: 'a.pdf' })]
    const wrapper = await mountView()
    await wrapper.find('[data-resource-import]').trigger('click')
    await flush()
    await flush()
    const notice = wrapper.find('[data-resource-notice]').text()
    expect(notice).toContain('已导入 1 个文件')
    expect(notice).toContain('已存在同内容副本：重复.pdf')
    expect(wrapper.findAll('[data-resource-row]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('添加网址对话框：ftp 就地报错，合法提交后关闭', async () => {
    const { source } = setup([])
    const wrapper = await mountView()
    await wrapper.find('[data-resource-add-url]').trigger('click')
    expect(wrapper.find('[data-add-url-dialog]').exists()).toBe(true)
    await wrapper.find('[data-add-url-name]').setValue('资料')
    await wrapper.find('[data-add-url-url]').setValue('ftp://example.com/x')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-add-url-url-error]').text()).toBe('仅支持 http:// 或 https:// 网址')
    await wrapper.find('[data-add-url-url]').setValue('https://example.com/x')
    await wrapper.vm.$nextTick()
    await wrapper.find('[data-add-url-submit]').trigger('click')
    await flush()
    await flush()
    expect(source.lastAddUrlInput).toEqual({ name: '资料', url: 'https://example.com/x' })
    expect(wrapper.find('[data-add-url-dialog]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('ResourcesView：关联/解除', () => {
  it('关联到任务后重拉列表，计数从 0 变 1；解除后回 0', async () => {
    const { source } = setup([makeResource({ id: 'r1', name: '讲义.pdf', linkedItemCount: 0 })])
    const wrapper = await mountView()
    expect(wrapper.find('[data-resource-linked]').text()).toBe('未关联')

    await wrapper.find('[data-resource-link]').trigger('click')
    await flush()
    expect(wrapper.find('[data-resource-link-picker]').exists()).toBe(true)
    source.listResult = [makeResource({ id: 'r1', name: '讲义.pdf', linkedItemCount: 1 })]
    await wrapper.find('[data-link-target][data-target-id="task-1"]').trigger('click')
    await wrapper.find('[data-link-picker-confirm]').trigger('click')
    await flush()
    await flush()
    expect(source.lastLinkInput).toEqual({ resourceId: 'r1', itemId: 'task-1' })
    expect(wrapper.find('[data-resource-linked]').text()).toBe('关联 1 项')

    await wrapper.find('[data-resource-unlink]').trigger('click')
    await flush()
    expect(wrapper.find('[data-unlink-gap-note]').text()).toContain('当前共有 1 条关联')
    source.listResult = [makeResource({ id: 'r1', name: '讲义.pdf', linkedItemCount: 0 })]
    await wrapper.find('[data-link-target][data-target-id="task-1"]').trigger('click')
    await wrapper.find('[data-link-picker-confirm]').trigger('click')
    await flush()
    await flush()
    expect(source.lastUnlinkInput).toEqual({ resourceId: 'r1', itemId: 'task-1' })
    expect(wrapper.find('[data-resource-linked]').text()).toBe('未关联')
    wrapper.unmount()
  })
})

describe('ResourcesView：搜索片段与删除引用清单', () => {
  it('搜索：行显示 matchedIn 与 «» 高亮片段；清空回完整列表', async () => {
    const { source } = setup()
    source.searchResult = [
      makeSearchHit({
        resource: makeResource({ id: 'r-md', kind: 'markdown', name: '复习提纲', docId: 'doc-1' }),
        snippet: '第一章 «矩阵» 与 «坐标» 变换',
        matchedIn: 'content',
      }),
    ]
    const wrapper = await mountView()
    await wrapper.find('[data-resource-search]').setValue('矩阵')
    await later(260)
    await flush()
    const row = wrapper.find('[data-resource-row]')
    expect(row.find('[data-resource-matched-in]').text()).toBe('正文命中')
    const snippet = row.find('[data-resource-snippet]')
    expect(snippet.text()).toContain('第一章 矩阵 与 坐标 变换')
    expect(snippet.findAll('[data-snippet-highlight]')).toHaveLength(2)
    expect(snippet.findAll('[data-snippet-highlight]')[0]?.text()).toBe('矩阵')

    source.listResult = [makeResource({ id: 'r-file', name: '讲义.pdf' })]
    await wrapper.find('[data-resource-search]').setValue('')
    await later(260)
    await flush()
    expect(source.lastListInput).toEqual({ filter: 'all', query: '' })
    expect(wrapper.find('[data-resource-snippet]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('搜索无结果：显示「没有匹配的资源」', async () => {
    const { source } = setup([])
    source.searchResult = []
    const wrapper = await mountView()
    await wrapper.find('[data-resource-search]').setValue('不存在')
    await later(260)
    await flush()
    expect(wrapper.find('[data-resource-empty]').text()).toBe('没有匹配的资源')
    wrapper.unmount()
  })

  it('有引用：确认禁用、清单显示已归档与日期；逐项解除后可删，删除后行移除', async () => {
    const { source } = setup([makeResource({ id: 'r1', name: '讲义.pdf', linkedItemCount: 1 })])
    const archivedLink = makeResourceLink({
      itemId: 'task-1',
      title: '复习',
      archived: true,
      cardDays: ['2026-12-01'],
    })
    source.listLinksResult = [archivedLink]
    const wrapper = await mountView()
    await wrapper.find('[data-resource-delete]').trigger('click')
    await flush()
    expect(wrapper.find('[data-resource-delete-dialog]').exists()).toBe(true)
    expect(wrapper.find('[data-delete-reference-count]').text()).toBe('还有 1 处引用')
    expect(wrapper.find('[data-delete-link-archived]').text()).toBe('已归档')
    expect(wrapper.find('[data-delete-card-days]').text()).toContain('2026-12-01')
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeDefined()

    const callsBefore = source.calls.list
    source.listLinksResult = []
    source.listResult = []
    await wrapper.find('[data-delete-unlink]').trigger('click')
    await flush()
    await flush()
    expect(source.lastUnlinkInput).toEqual({ resourceId: 'r1', itemId: 'task-1' })
    expect(source.calls.list).toBe(callsBefore + 1)
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeUndefined()

    await wrapper.find('[data-delete-confirm]').trigger('click')
    await flush()
    await flush()
    expect(source.calls.delete).toBe(1)
    expect(wrapper.find('[data-resource-delete-dialog]').exists()).toBe(false)
    expect(wrapper.findAll('[data-resource-row]')).toHaveLength(0)
    expect(wrapper.find('[data-resource-notice]').text()).toContain('已删除资源「讲义.pdf」')
    wrapper.unmount()
  })

  it('REFERENCED：同一清单视图展示 conflict，而不是通用错误提示', async () => {
    const { source } = setup([
      makeResource({ id: 'r-md', kind: 'markdown', name: '共享正文', docId: 'doc-1' }),
    ])
    source.listLinksResult = []
    const impact: ResourceDeleteImpactDto = {
      links: [makeResourceLink({ itemId: 'task-9', title: '引用任务', archived: true })],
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
    const wrapper = await mountView()
    await wrapper.find('[data-resource-delete]').trigger('click')
    await flush()
    await wrapper.find('[data-delete-confirm]').trigger('click')
    await flush()
    await flush()
    const dialog = wrapper.find('[data-resource-delete-dialog]')
    expect(dialog.exists()).toBe(true)
    expect(wrapper.find('[data-delete-conflict-message]').text()).toContain('还有 2 处引用')
    expect(wrapper.find('[data-delete-link-archived]').text()).toBe('已归档')
    expect(wrapper.find('[data-delete-doc-days]').text()).toContain('2026-12-03')
    expect(wrapper.find('[data-resource-error]').exists()).toBe(false)
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('零引用：弹窗给原始文件不删除的说明，确认后删除', async () => {
    const { source } = setup([makeResource({ id: 'r-url', kind: 'url', name: '主页' })])
    source.listLinksResult = []
    const wrapper = await mountView()
    await wrapper.find('[data-resource-delete]').trigger('click')
    await flush()
    expect(wrapper.find('[data-delete-file-note]').text()).toContain('你的原始文件不会被删除')
    expect(wrapper.find('[data-delete-confirm]').attributes('disabled')).toBeUndefined()
    source.listResult = []
    await wrapper.find('[data-delete-confirm]').trigger('click')
    await flush()
    await flush()
    expect(wrapper.findAll('[data-resource-row]')).toHaveLength(0)
    wrapper.unmount()
  })
})

describe('ResourcesView：切回资源库总是重拉（P2q）', () => {
  it('首次进入 → 离开 → 列表内容变化 → 切回：重拉被调用且新行直接可见', async () => {
    const { source } = setup([makeResource({ id: 'r-old', name: '旧资源' })])
    const wrapper = await mountView()
    expect(source.calls.list).toBe(1)
    expect(wrapper.findAll('[data-resource-row]')).toHaveLength(1)

    await wrapper.setProps({ active: false })
    source.listResult = [
      makeResource({ id: 'r-old', name: '旧资源' }),
      makeResource({ id: 'r-new', kind: 'markdown', name: '刚归档的文档', docId: 'doc-1' }),
    ]
    await wrapper.setProps({ active: true })
    await flush()
    await flush()
    expect(source.calls.list).toBe(2)
    expect(wrapper.findAll('[data-resource-row]')).toHaveLength(2)
    expect(wrapper.text()).toContain('刚归档的文档')
    wrapper.unmount()
  })

  it('搜索中切走再切回：保留输入/筛选/滚动，按当前搜索词重搜而非回列表', async () => {
    const { source } = setup([makeResource({ id: 'r-file', name: '讲义.pdf' })])
    source.searchResult = [
      makeSearchHit({
        resource: makeResource({ id: 'r-md', name: '矩阵笔记', kind: 'markdown', docId: 'doc-1' }),
        snippet: '«矩阵» 内容',
        matchedIn: 'content',
      }),
    ]
    const wrapper = await mountView()
    await wrapper.find('[data-resource-filter="file"]').trigger('click')
    await flush()
    await wrapper.find('[data-resource-search]').setValue('矩阵')
    await later(260)
    await flush()
    expect(source.lastSearchInput).toEqual({ query: '矩阵', filter: 'file' })

    const list = wrapper.find('[data-resource-list]').element as HTMLElement
    list.scrollTop = 120
    const searchCallsBefore = source.calls.search
    const listCallsBefore = source.calls.list
    await wrapper.setProps({ active: false })
    await wrapper.setProps({ active: true })
    await flush()
    await flush()

    expect(source.calls.search).toBe(searchCallsBefore + 1)
    expect(source.calls.list).toBe(listCallsBefore)
    expect(source.lastSearchInput).toEqual({ query: '矩阵', filter: 'file' })
    expect((wrapper.find('[data-resource-search]').element as HTMLInputElement).value).toBe('矩阵')
    expect(wrapper.find('[data-resource-filter="file"]').classes()).toContain('is-active')
    expect(list.scrollTop).toBe(120)
    expect(wrapper.findAll('[data-resource-row]')).toHaveLength(1)
    wrapper.unmount()
  })
})
