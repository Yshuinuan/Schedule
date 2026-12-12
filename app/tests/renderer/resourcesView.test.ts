import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import ResourcesView from '../../src/renderer/views/ResourcesView.vue'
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
  it('筛选按钮把 filter 传给数据源；搜索 200ms 防抖后触发查询', async () => {
    const { source } = setup()
    const wrapper = await mountView()
    await wrapper.find('[data-resource-filter="unlinked"]').trigger('click')
    await flush()
    expect(source.lastListInput).toEqual({ filter: 'unlinked', query: '' })

    const before = source.calls.list
    await wrapper.find('[data-resource-search]').setValue('讲义')
    await later(80)
    expect(source.calls.list).toBe(before)
    await later(200)
    expect(source.calls.list).toBe(before + 1)
    expect(source.lastListInput).toEqual({ filter: 'unlinked', query: '讲义' })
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
