import { describe, expect, it } from 'vitest'

import {
  ESTIMATE_MIN_MAX,
  PRIORITY_OPTIONS,
  TASK_TITLE_MAX,
  formatDueDay,
  formatEstimateMin,
  formatPriority,
  taskAttributes,
  validateTaskForm,
} from '../../src/renderer/lib/taskNote'
import { makeItem } from './testDoubles'

describe('独立任务纸面文案（视觉 4.3）', () => {
  it('截止日期：日期 → 中文月日，未设置 → 未设置', () => {
    expect(formatDueDay(null)).toBe('未设置')
    expect(formatDueDay(undefined)).toBe('未设置')
    expect(formatDueDay('2026-12-15')).toBe('12 月 15 日')
    expect(formatDueDay('2026-01-05')).toBe('1 月 5 日')
    expect(formatDueDay('2026-02-30')).toBe('未设置')
  })

  it('预计工作量：60 分钟=1 小时，30 分钟按分钟显示，未设置 → 未设置', () => {
    expect(formatEstimateMin(null)).toBe('未设置')
    expect(formatEstimateMin(undefined)).toBe('未设置')
    expect(formatEstimateMin(60)).toBe('1 小时')
    expect(formatEstimateMin(120)).toBe('2 小时')
    expect(formatEstimateMin(30)).toBe('30 分钟')
    expect(formatEstimateMin(90)).toBe('90 分钟')
    expect(formatEstimateMin(0)).toBe('未设置')
    expect(formatEstimateMin(-5)).toBe('未设置')
  })

  it('优先级 0/1/2/3 → 未设置/低/中/高', () => {
    expect(formatPriority(0)).toBe('未设置')
    expect(formatPriority(1)).toBe('低')
    expect(formatPriority(2)).toBe('中')
    expect(formatPriority(3)).toBe('高')
    expect(formatPriority(4)).toBe('未设置')
    expect(formatPriority(undefined)).toBe('未设置')
  })

  it('taskAttributes 给出两行四项，关联资源用真实计数', () => {
    const item = makeItem({
      kind: 'task',
      title: '任务',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })
    const attributes = taskAttributes(item, 2)
    expect(attributes.map((attribute) => `${attribute.label} · ${attribute.value}`)).toEqual([
      '截止日期 · 12 月 15 日',
      '预计工作量 · 2 小时',
      '优先级 · 高',
      '关联资源 · 2',
    ])
  })

  it('未填属性都显示未设置', () => {
    const item = makeItem({ kind: 'task', title: '任务', dueDay: null, priority: 0, estimateMin: null })
    const text = taskAttributes(item)
      .map((attribute) => `${attribute.label} · ${attribute.value}`)
      .join('｜')
    expect(text).toBe('截止日期 · 未设置｜预计工作量 · 未设置｜优先级 · 未设置｜关联资源 · 0')
  })

  it('优先级选项与 D-010 对齐', () => {
    expect(PRIORITY_OPTIONS.map((option) => option.label)).toEqual(['未设置', '低', '中', '高'])
    expect(PRIORITY_OPTIONS.map((option) => option.value)).toEqual([0, 1, 2, 3])
  })
})

describe('任务表单校验', () => {
  const base = {
    title: '整理错题',
    bodyMd: '# 第一章',
    dueDay: '2026-12-15',
    estimateMin: '120',
    priority: 3,
  }

  it('合法输入给出规范化后的创建入参', () => {
    const result = validateTaskForm(base)
    expect(result.canCreate).toBe(true)
    expect(result.input).toEqual({
      title: '整理错题',
      bodyMd: '# 第一章',
      dueDay: '2026-12-15',
      priority: 3,
      estimateMin: 120,
    })
  })

  it('任务名首尾空格被 trim；全空/纯空格给出原因', () => {
    expect(validateTaskForm({ ...base, title: '  整理错题  ' }).input?.title).toBe('整理错题')
    for (const title of ['', '   ', '\n\t']) {
      const result = validateTaskForm({ ...base, title })
      expect(result.canCreate).toBe(false)
      expect(result.titleError).toBe('任务名不能为空')
      expect(result.input).toBeNull()
    }
  })

  it(`任务名超过 ${TASK_TITLE_MAX} 字给出原因`, () => {
    const result = validateTaskForm({ ...base, title: '字'.repeat(TASK_TITLE_MAX + 1) })
    expect(result.canCreate).toBe(false)
    expect(result.titleError).toContain(String(TASK_TITLE_MAX))
  })

  it('可选字段留空：截止/预计为 null，优先级 0', () => {
    const result = validateTaskForm({ ...base, dueDay: '', estimateMin: '', priority: 0 })
    expect(result.input).toEqual({
      title: '整理错题',
      bodyMd: '# 第一章',
      dueDay: null,
      priority: 0,
      estimateMin: null,
    })
  })

  it('预计工作量 0/负数/非整数/超上限都给出就地原因', () => {
    const cases: Array<{ value: string; expected: string }> = [
      { value: '0', expected: '大于 0' },
      { value: '-5', expected: '大于 0' },
      { value: '1.5', expected: '整数分钟' },
      { value: 'abc', expected: '整数分钟' },
      { value: String(ESTIMATE_MIN_MAX + 1), expected: '最多' },
    ]
    for (const { value, expected } of cases) {
      const result = validateTaskForm({ ...base, estimateMin: value })
      expect(result.canCreate).toBe(false)
      expect(result.estimateError).toContain(expected)
      expect(result.input).toBeNull()
    }
  })

  it('预计工作量边界 1 与 10000 通过', () => {
    for (const value of ['1', String(ESTIMATE_MIN_MAX)]) {
      const result = validateTaskForm({ ...base, estimateMin: value })
      expect(result.canCreate).toBe(true)
      expect(result.input?.estimateMin).toBe(Number(value))
    }
  })

  it('截止日期非法给出原因；合法日期通过', () => {
    expect(validateTaskForm({ ...base, dueDay: '2026-02-30' }).dueDayError).toBe(
      '截止日期格式不正确',
    )
    expect(validateTaskForm({ ...base, dueDay: '2026-02-28' }).canCreate).toBe(true)
  })

  it('优先级越界给出原因', () => {
    expect(validateTaskForm({ ...base, priority: 4 }).priorityError).toBe('优先级取值不合法')
    expect(validateTaskForm({ ...base, priority: -1 }).priorityError).toBe('优先级取值不合法')
  })
})
