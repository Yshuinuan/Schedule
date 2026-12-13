import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import ResourcesView from '../../src/renderer/views/ResourcesView.vue'
import { useBoardStore } from '../../src/renderer/stores/board'
import { usePageStore } from '../../src/renderer/stores/page'
import { useResourcesStore } from '../../src/renderer/stores/resources'
import { FakeBoardSource, FakeCalendarSource, FakeResourceSource, makeResource, TEST_DAY } from './testDoubles'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function setup() {
  setActivePinia(createPinia())
  const store = useResourcesStore()
  const source = new FakeResourceSource()
  const board = new FakeBoardSource()
  board.todayValue = TEST_DAY
  const calendar = new FakeCalendarSource()
  source.listResult = [
    makeResource({
      id: 'r-md',
      kind: 'markdown',
      name: '复习提纲',
      sizeBytes: null,
      mediaType: null,
      canonicalUrl: null,
      docId: 'doc-1',
    }),
  ]
  store.setSource(source)
  store.setTargetSources({ candidates: calendar, books: board })
  const boardStore = useBoardStore()
  await boardStore.init(board)
  return { store, source, board, boardStore }
}

async function mountView() {
  const wrapper = mount(ResourcesView, { props: { active: true } })
  await flush()
  await flush()
  return wrapper
}

describe('ResourcesView：文档复用（验收 #6）', () => {
  it('新建 Markdown 文档：document.create + placeDocument，留在资源库页', async () => {
    const { board } = await setup()
    const page = usePageStore()
    page.currentPage = 'resources'
    const wrapper = await mountView()
    await wrapper.find('[data-resources-create-doc]').trigger('click')
    expect(wrapper.find('[data-create-dialog-title]').text()).toBe('新建文档')
    await wrapper.find('[data-doc-title]').setValue('资料索引')
    await wrapper.find('[data-doc-body]').setValue('# 索引')
    await wrapper.find('.create-dialog__button--primary').trigger('click')
    await flush()
    await flush()
    expect(board.calls.documentCreate).toBe(1)
    expect(board.calls.placeDocument).toBe(1)
    expect(board.lastPlaceDocumentInput?.day).toBe(TEST_DAY)
    expect(wrapper.find('[data-create-dialog-title]').exists()).toBe(false)
    expect(page.currentPage).toBe('resources')
    expect(wrapper.find('[data-resources-page]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('Markdown 行「引用到某日」：按日期 placeDocument；失败保留原因', async () => {
    const { board } = await setup()
    const wrapper = await mountView()
    await wrapper.find('[data-resource-reference]').trigger('click')
    expect(wrapper.find('[data-document-reference-dialog]').exists()).toBe(true)
    await wrapper.find('[data-document-reference-day]').setValue('2026-12-20')
    await wrapper.find('[data-document-reference-confirm]').trigger('click')
    await flush()
    await flush()
    expect(board.lastPlaceDocumentInput?.docId).toBe('doc-1')
    expect(board.lastPlaceDocumentInput?.day).toBe('2026-12-20')
    expect(wrapper.find('[data-document-reference-dialog]').exists()).toBe(false)
    wrapper.unmount()

    const second = await setup()
    ;(second.board as unknown as FakeBoardSource).placeDocument = async () => {
      throw new Error('未归档文档只能放回首页日期')
    }
    const failing = await mountView()
    await failing.find('[data-resource-reference]').trigger('click')
    await failing.find('[data-document-reference-day]').setValue('2026-12-21')
    await failing.find('[data-document-reference-confirm]').trigger('click')
    await flush()
    await flush()
    expect(failing.find('[data-document-reference-error]').text()).toContain('只能放回首页日期')
    failing.unmount()
  })
})
