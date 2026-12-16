import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BookStackView from '../../src/renderer/components/BookStackView.vue'
import type { BookSummaryDto, ItemDto } from '../../src/shared/api'
import { makeBookSummary, makeChild } from './testDoubles'

function makeChildren(): ItemDto[] {
  return [
    { ...makeItemChild('c1', '第一章'), estimateMin: 45 },
    makeItemChild('c2', '第二章'),
    makeItemChild('c3', '第三章'),
  ]
}

function makeItemChild(id: string, title: string): ItemDto {
  return makeChild({ id, title })
}

function mountStack(options: {
  book?: Partial<BookSummaryDto>
  children?: ItemDto[]
  loading?: boolean
  saving?: boolean
  error?: string | null
  readonly?: boolean
} = {}) {
  const children = options.children ?? makeChildren()
  return mount(BookStackView, {
    props: {
      book: makeBookSummary({
        title: '数学复习',
        childCount: children.length,
        remainingCount: children.length,
        ...options.book,
      }),
      children,
      loading: options.loading ?? false,
      saving: options.saving ?? false,
      error: options.error ?? null,
      readonly: options.readonly ?? false,
    },
  })
}

function frontTitle(wrapper: ReturnType<typeof mountStack>): string {
  return wrapper.find('[data-book-front] [data-note-title]').text()
}

function stripTitles(wrapper: ReturnType<typeof mountStack>): string[] {
  return wrapper
    .findAll('[data-book-strip]')
    .map((strip) => strip.find('.book-stack__strip-title').text())
}

describe('BookStackView：本内叠放', () => {
  it('3 个子任务：最上层完整、后两层只露标题条，顺序与 children 一致', () => {
    const wrapper = mountStack()
    expect(frontTitle(wrapper)).toBe('第一章')
    const strips = wrapper.findAll('[data-book-strip]')
    expect(strips).toHaveLength(2)
    expect(strips[0].text()).toContain('第二章')
    expect(strips[1].text()).toContain('第三章')
    // 最上层是完整纸面：标题、本名小字、属性行都在。
    expect(wrapper.find('[data-book-front] [data-note-parent]').text()).toBe('数学复习')
    expect(wrapper.get('[data-book-front] [data-task-attrs]').text()).toBe('预计 · 45 分钟')
  })

  it('点后层标题翻到最前，原前页按原顺序回落；只浏览不写库', async () => {
    const wrapper = mountStack()
    await wrapper.find('[data-book-strip="c2"]').trigger('click')

    expect(frontTitle(wrapper)).toBe('第二章')
    // 原前页与其余页保持原相对顺序回落到叠层。
    expect(stripTitles(wrapper)).toEqual(['第一章', '第三章'])
    // 无任何写操作类事件。
    expect(wrapper.emitted('startDrag')).toBeUndefined()
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })

  it('点回原来的前页可再次翻页', async () => {
    const wrapper = mountStack()
    await wrapper.find('[data-book-strip="c2"]').trigger('click')
    await wrapper.find('[data-book-strip="c1"]').trigger('click')
    expect(frontTitle(wrapper)).toBe('第一章')
    expect(stripTitles(wrapper)).toEqual(['第二章', '第三章'])
  })

  it('拖动最上层纸面才发出 startDrag；后层标题条不触发', async () => {
    const wrapper = mountStack()
    await wrapper.find('[data-book-strip="c2"]').trigger('pointerdown')
    expect(wrapper.emitted('startDrag')).toBeUndefined()

    await wrapper.find('[data-book-front]').trigger('pointerdown')
    const emitted = wrapper.emitted('startDrag')
    expect(emitted).toHaveLength(1)
    expect(emitted?.[0]?.[0]).toMatchObject({ id: 'c1', title: '第一章' })
  })
})

describe('BookStackView：本内头部与汇总', () => {
  it('显示完成数/总数、预计合计（null → 预计未设置）与实际投入', () => {
    const wrapper = mountStack({
      book: {
        childCount: 3,
        doneCount: 1,
        remainingCount: 2,
        estimateMinTotal: null,
        actualMinTotal: 95,
      },
    })
    expect(wrapper.find('[data-book-view-progress]').text()).toBe('完成 1/3')
    expect(wrapper.find('[data-book-view-totals]').text()).toContain('预计未设置')
    expect(wrapper.find('[data-book-view-totals]').text()).toContain('实际投入 1 小时 35 分钟')
    expect(wrapper.find('[data-book-view-remaining]').text()).toBe('仍需执行 2 项')
  })

  it('预计合计有值时显示时长文案', () => {
    const wrapper = mountStack({ book: { estimateMinTotal: 90 } })
    expect(wrapper.find('[data-book-view-totals]').text()).toContain('预计 1 小时 30 分钟')
  })

  it('加载与错误状态就地展示', () => {
    const loading = mountStack({ loading: true })
    expect(loading.find('[data-book-view-loading]').text()).toContain('正在读取')
    loading.unmount()

    const failed = mountStack({ error: '本的完成情况已变化，已刷新' })
    expect(failed.find('[data-book-view-error]').text()).toBe('本的完成情况已变化，已刷新')
  })

  it('有子任务在白板上时显示「另有 N 项在白板上」，N 按服务端总数与叠层可见数差', () => {
    const wrapper = mountStack({
      book: { childCount: 3, doneCount: 0, remainingCount: 3 },
      children: [makeItemChild('c2', '第二章'), makeItemChild('c3', '第三章')],
    })
    expect(wrapper.find('[data-book-on-board-hint]').text()).toBe('另有 1 项在白板上')

    const full = mountStack({
      book: { childCount: 3, doneCount: 0, remainingCount: 3 },
    })
    expect(full.find('[data-book-on-board-hint]').exists()).toBe(false)
  })

  it('空本显示空状态且仍可添加子任务', () => {
    const wrapper = mountStack({ children: [] })
    expect(wrapper.find('[data-book-view-empty]').exists()).toBe(true)
    expect(wrapper.find('[data-book-add-input]').exists()).toBe(true)
  })
})

describe('BookStackView：添加子任务', () => {
  it('输入名称回车发出 addChild（trim 后）', async () => {
    const wrapper = mountStack()
    const input = wrapper.find('[data-book-add-input]')
    await input.setValue('  第四章  ')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('addChild')?.[0]?.[0]).toBe('第四章')
  })

  it('子任务数增加后清空输入框', async () => {
    const wrapper = mountStack()
    const input = wrapper.find('[data-book-add-input]')
    await input.setValue('第四章')
    await input.trigger('keydown', { key: 'Enter' })
    const nextChildren = [...makeChildren(), makeItemChild('c4', '第四章')]
    await wrapper.setProps({
      children: nextChildren,
      book: makeBookSummary({
        title: '数学复习',
        childCount: 4,
        remainingCount: 4,
      }),
    })
    expect((input.element as HTMLInputElement).value).toBe('')
  })
})

describe('BookStackView：整本确认归档', () => {
  it('remaining>0 时二次确认并回传用户看到的数字', async () => {
    const wrapper = mountStack({
      book: { childCount: 5, doneCount: 2, remainingCount: 3 },
    })
    await wrapper.find('[data-book-confirm]').trigger('click')
    expect(wrapper.find('[data-book-confirm-text]').text()).toBe(
      '还有 3 项未完成，仍要归档这一本吗？',
    )
    await wrapper.find('[data-book-confirm-yes]').trigger('click')
    expect(wrapper.emitted('confirm')?.[0]?.[0]).toBe(3)
  })

  it('remaining=0 时提示「当前 0 项仍需执行」并确认', async () => {
    const wrapper = mountStack({
      book: { childCount: 2, doneCount: 2, remainingCount: 0 },
    })
    await wrapper.find('[data-book-confirm]').trigger('click')
    expect(wrapper.find('[data-book-confirm-text]').text()).toContain('当前 0 项仍需执行')
    await wrapper.find('[data-book-confirm-yes]').trigger('click')
    expect(wrapper.emitted('confirm')?.[0]?.[0]).toBe(0)
  })

  it('取消二次确认后不发出 confirm', async () => {
    const wrapper = mountStack({ book: { remainingCount: 2 } })
    await wrapper.find('[data-book-confirm]').trigger('click')
    await wrapper.find('[data-book-confirm-cancel]').trigger('click')
    expect(wrapper.find('[data-book-confirm-text]').exists()).toBe(false)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })
})

describe('BookStackView：归档本只读', () => {
  it('只读：显示已归档提示，不显示添加子任务/整本确认', () => {
    const wrapper = mountStack({ readonly: true })
    expect(wrapper.find('[data-book-readonly]').text()).toBe('已归档 · 只读')
    expect(wrapper.find('[data-book-add-input]').exists()).toBe(false)
    expect(wrapper.find('[data-book-add-button]').exists()).toBe(false)
    expect(wrapper.find('[data-book-confirm]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('只读：拖动最上层纸面不发出 startDrag；标题条仍可翻页浏览', async () => {
    const wrapper = mountStack({ readonly: true })
    await wrapper.find('[data-book-front]').trigger('pointerdown')
    expect(wrapper.emitted('startDrag')).toBeUndefined()

    await wrapper.find('[data-book-strip="c2"]').trigger('click')
    expect(wrapper.find('[data-book-front] [data-note-title]').text()).toBe('第二章')
    wrapper.unmount()
  })

  it('只读：恢复直接发出 restore', async () => {
    const wrapper = mountStack({ readonly: true })
    await wrapper.find('[data-book-restore]').trigger('click')
    expect(wrapper.emitted('restore')).toHaveLength(1)
    wrapper.unmount()
  })

  it('只读删除：确认文案含子任务数量；取消不发 delete，确认才发', async () => {
    const wrapper = mountStack({ readonly: true, book: { childCount: 3 } })
    await wrapper.find('[data-book-delete]').trigger('click')
    const confirmText = wrapper.find('[data-book-delete-confirm-text]').text()
    expect(confirmText).toContain('本内的 3 个子任务会一起删除')
    expect(confirmText).toContain('永久删除')
    expect(confirmText).toContain('无法恢复')

    await wrapper.find('[data-book-delete-cancel]').trigger('click')
    expect(wrapper.find('[data-book-delete-confirm]').exists()).toBe(false)
    expect(wrapper.emitted('delete')).toBeUndefined()

    await wrapper.find('[data-book-delete]').trigger('click')
    await wrapper.find('[data-book-delete-confirm-yes]').trigger('click')
    expect(wrapper.emitted('delete')).toHaveLength(1)
    wrapper.unmount()
  })

  it('只读：saving 时恢复/删除按钮禁用', () => {
    const wrapper = mountStack({ readonly: true, saving: true })
    expect(wrapper.find('[data-book-restore]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-book-delete]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
