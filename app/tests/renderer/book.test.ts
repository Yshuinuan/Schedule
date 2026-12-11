import { describe, expect, it } from 'vitest'

import {
  BOOK_TITLE_MAX,
  QUICK_LIST_MAX,
  bookBadges,
  formatBookProgress,
  formatBookTotals,
  mergeTrayEntries,
  parseQuickList,
  validateBookForm,
} from '../../src/renderer/lib/book'
import { makeBookSummary, makeItem } from './testDoubles'

describe('便签框合并排序（items + books 按 trayOrder）', () => {
  it('两个来源按 trayOrder 合并，同序号按条目键稳定排序', () => {
    const plain = makeItem({ id: 'plain-1', kind: 'plain', trayOrder: 1 })
    const task = makeItem({ id: 'task-1', kind: 'task', trayOrder: 3 })
    const book = makeBookSummary({ id: 'book-1', trayOrder: 2 })
    const entries = mergeTrayEntries([plain, task], [book])
    expect(entries.map((entry) => (entry.kind === 'item' ? entry.item.id : entry.book.id))).toEqual([
      'plain-1',
      'book-1',
      'task-1',
    ])
  })

  it('空列表合并为空', () => {
    expect(mergeTrayEntries([], [])).toEqual([])
  })
})

describe('本封面与汇总文案', () => {
  it('进度文案 2/5；截止与优先级标记', () => {
    const book = makeBookSummary({
      childCount: 5,
      doneCount: 2,
      remainingCount: 3,
      dueDay: '2026-12-15',
      priority: 3,
    })
    expect(formatBookProgress(book)).toBe('2/5')
    expect(bookBadges(book)).toEqual(['截止 12 月 15 日', '优先级 高'])
  })

  it('未设置截止/优先级时没有标记', () => {
    expect(bookBadges(makeBookSummary({ dueDay: null, priority: 0 }))).toEqual([])
  })

  it('预计合计为 null 时显示预计未设置；实际投入按分钟展示', () => {
    expect(formatBookTotals(makeBookSummary({ estimateMinTotal: null, actualMinTotal: 95 }))).toEqual({
      estimate: '预计未设置',
      actual: '实际投入 1 小时 35 分钟',
    })
    expect(formatBookTotals(makeBookSummary({ estimateMinTotal: 90, actualMinTotal: 0 }))).toEqual({
      estimate: '预计 1 小时 30 分钟',
      actual: '实际投入 0 分钟',
    })
  })
})

describe('快速列表解析', () => {
  it('一行一个，trim 后忽略空行', () => {
    expect(parseQuickList('  第一章  \n\n第二章\n   \n第三章')).toEqual([
      '第一章',
      '第二章',
      '第三章',
    ])
    expect(parseQuickList('')).toEqual([])
  })
})

describe('建本表单校验', () => {
  const base = {
    title: '数学复习',
    bodyMd: '期末复习计划',
    quickList: '第一章\n第二章\n第三章',
    dueDay: '2026-12-15',
    priority: 3,
  }

  it('合法输入给出规范化 payload（children trim 非空，3 项）', () => {
    const result = validateBookForm({ ...base, quickList: ' 第一章 \n\n第二章\n第三章 ' })
    expect(result.canCreate).toBe(true)
    expect(result.input).toEqual({
      title: '数学复习',
      bodyMd: '期末复习计划',
      dueDay: '2026-12-15',
      priority: 3,
      children: ['第一章', '第二章', '第三章'],
    })
  })

  it('本名为空/纯空格禁用并给原因', () => {
    for (const title of ['', '   ', '\n\t']) {
      const result = validateBookForm({ ...base, title })
      expect(result.canCreate).toBe(false)
      expect(result.titleError).toBe('本名不能为空')
      expect(result.input).toBeNull()
    }
  })

  it(`本名超过 ${BOOK_TITLE_MAX} 字给出原因`, () => {
    const result = validateBookForm({ ...base, title: '字'.repeat(BOOK_TITLE_MAX + 1) })
    expect(result.titleError).toContain(String(BOOK_TITLE_MAX))
  })

  it(`快速列表超过 ${QUICK_LIST_MAX} 项给出原因`, () => {
    const quickList = Array.from({ length: QUICK_LIST_MAX + 1 }, (_, index) => `子任务${index}`).join('\n')
    const result = validateBookForm({ ...base, quickList })
    expect(result.canCreate).toBe(false)
    expect(result.quickListError).toContain(String(QUICK_LIST_MAX))
  })

  it('快速列表某一行超过 200 字给出原因', () => {
    const result = validateBookForm({ ...base, quickList: '字'.repeat(201) })
    expect(result.canCreate).toBe(false)
    expect(result.quickListError).toContain('200')
  })

  it('截止/优先级可选且可留空；非法值给出原因', () => {
    const cleared = validateBookForm({ ...base, dueDay: '', priority: 0 })
    expect(cleared.input).toEqual({
      title: '数学复习',
      bodyMd: '期末复习计划',
      dueDay: null,
      priority: 0,
      children: ['第一章', '第二章', '第三章'],
    })
    expect(validateBookForm({ ...base, dueDay: '2026-02-30' }).dueDayError).toBe(
      '截止日期格式不正确',
    )
    expect(validateBookForm({ ...base, priority: 4 }).priorityError).toBe('优先级取值不合法')
  })
})
