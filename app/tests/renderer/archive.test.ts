import { describe, expect, it } from 'vitest'

import {
  ARCHIVED_EMPTY_MESSAGE,
  ARCHIVE_STALE_MESSAGE,
  READONLY_BANNER,
  archivedItemMeta,
  archivedItemTitle,
  archivedTotal,
  formatArchiveDeleteConfirm,
  formatReturnedFromDay,
  isArchivedEmpty,
} from '../../src/renderer/lib/archive'
import { makeBookSummary, makeItem } from './testDoubles'

describe('来源日文案', () => {
  it('有效日期 → 「来自 12 月 11 日」', () => {
    expect(formatReturnedFromDay('2026-12-11')).toBe('来自 12 月 11 日')
    expect(formatReturnedFromDay('2026-01-09')).toBe('来自 1 月 9 日')
  })

  it('null/undefined → null（不渲染）', () => {
    expect(formatReturnedFromDay(null)).toBeNull()
    expect(formatReturnedFromDay(undefined)).toBeNull()
  })
})

describe('归档条目文案', () => {
  it('有标题用标题；普通便签无标题用正文摘要兜底', () => {
    expect(archivedItemTitle(makeItem({ kind: 'task', title: '整理错题' }))).toBe('整理错题')
    expect(archivedItemTitle(makeItem({ kind: 'plain', title: '', bodyMd: '# 正文第一行\n第二行' }))).toBe(
      '正文第一行',
    )
    expect(archivedItemTitle(makeItem({ kind: 'plain', title: '', bodyMd: '   ' }))).toBe('（空白便签）')
  })

  it('任务显示状态；普通便签显示「便签」', () => {
    expect(archivedItemMeta(makeItem({ kind: 'task', status: 'done' }))).toBe('已完成')
    expect(archivedItemMeta(makeItem({ kind: 'task', status: 'cancelled' }))).toBe('已取消')
    expect(archivedItemMeta(makeItem({ kind: 'plain', status: 'done' }))).toBe('便签')
  })
})

describe('归档空态与计数', () => {
  it('空/空列表 → 空态；总数包含事项与本', () => {
    expect(isArchivedEmpty(null)).toBe(true)
    expect(isArchivedEmpty({ items: [], books: [] })).toBe(true)
    expect(archivedTotal(null)).toBe(0)
    const archived = {
      items: [makeItem({ id: 'a' })],
      books: [makeBookSummary({ id: 'b' })],
    }
    expect(isArchivedEmpty(archived)).toBe(false)
    expect(archivedTotal(archived)).toBe(2)
  })

  it('固定文案：空态、只读 banner 与 STALE 提示', () => {
    expect(ARCHIVED_EMPTY_MESSAGE).toBe('还没有归档的内容')
    expect(READONLY_BANNER).toBe('已归档 · 只读')
    expect(ARCHIVE_STALE_MESSAGE).toBe('内容已变化，已刷新')
  })
})

describe('删除归档项二次确认文案', () => {
  it('事项：写清永久、含投入与复盘、无法恢复', () => {
    const text = formatArchiveDeleteConfirm()
    expect(text).toContain('永久删除')
    expect(text).toContain('投入与复盘')
    expect(text).toContain('无法恢复')
  })

  it('便签本：额外带上子任务数量', () => {
    expect(formatArchiveDeleteConfirm(3)).toBe(
      '本内的 3 个子任务会一起删除。永久删除，包含它的投入与复盘，无法恢复。确定删除吗？',
    )
    expect(formatArchiveDeleteConfirm(0)).toContain('本内的 0 个子任务会一起删除')
  })
})
