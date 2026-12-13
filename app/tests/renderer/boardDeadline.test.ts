import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { useBoardStore } from '../../src/renderer/stores/board'
import {
  FakeBoardSource,
  TEST_DAY,
  makeBoardItemOnDay,
  makeItem,
} from './testDoubles'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function setup() {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  const item = makeBoardItemOnDay(
    makeItem({ id: 'task-1', kind: 'task', title: '复习', dueDay: '2026-12-15', version: 1 }),
    TEST_DAY,
    'pending',
  )
  source.board = { day: TEST_DAY, cards: [], itemsById: { 'task-1': item } }
  source.detailResult = {
    item,
    changes: [],
    workLogs: [],
    totals: { actualMin: 0, workLogCount: 0, plannedMin: 0 },
    plannedBlocks: [],
  }
  await store.init(source)
  await store.openDetail('task-1')
  await flush()
  await flush()
  return { store, source, item }
}

describe('board store：任务端期限编辑', () => {
  it('设置/清除期限带 expectedVersion；成功后本地卡/详情更新', async () => {
    const { store, source } = await setup()
    const originalVersion = store.detailItem?.version ?? 0
    expect(await store.updateDeadline('2027-01-02')).toBe(true)
    expect(source.lastUpdateDeadlineInput).toEqual({
      itemId: 'task-1',
      dueDay: '2027-01-02',
      expectedVersion: originalVersion,
    })
    expect(source.calls.updateDeadline).toBe(1)
    expect(store.detailItem?.dueDay).toBe('2027-01-02')
    expect(store.itemFor('task-1')?.dueDay).toBe('2027-01-02')

    expect(await store.updateDeadline(null)).toBe(true)
    expect(source.lastUpdateDeadlineInput?.dueDay).toBeNull()
    expect(store.detailItem?.dueDay).toBeNull()
  })

  it('STALE_VERSION：提示已刷新并重拉，不把本地覆盖为提交值', async () => {
    const { store, source, item } = await setup()
    source.updateDeadlineImpl = async () => {
      throw new BoardDataError({
        code: 'STALE_VERSION',
        message: '事项版本已变化，请刷新后重试',
        retryable: false,
        conflict: { ...item, dueDay: '2026-12-30', version: 3 },
      })
    }
    const detailCallsBefore = source.calls.detail
    expect(await store.updateDeadline('2027-01-02')).toBe(false)
    expect(store.detailError).toContain('已刷新')
    expect(source.calls.detail).toBe(detailCallsBefore + 1)
    expect(store.detailItem?.dueDay).toBe('2026-12-15')
    expect(store.detailItem?.version).toBe(1)
  })

  it('其它错误就地原因，不重拉覆盖', async () => {
    const { store, source } = await setup()
    source.updateDeadlineImpl = async () => {
      throw new Error('日期不合法')
    }
    expect(await store.updateDeadline('bad')).toBe(false)
    expect(store.detailError).toBe('日期不合法')
  })
})
