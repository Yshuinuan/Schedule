import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { STALE_VERSION_MESSAGE, useBoardStore } from '../../src/renderer/stores/board'
import type { BoardItemDto, ItemDto } from '../../src/shared/api'
import { FakeBoardSource, TEST_DAY, makeCard, makeDetail, makeItem } from './testDoubles'

function setup() {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  return { store, source }
}

/** 初始化：板上一张任务卡（item.version=1、当日 pending），详情读模型为空。 */
async function initWithTask(overrides: Partial<ItemDto> = {}): Promise<{
  store: ReturnType<typeof useBoardStore>
  source: FakeBoardSource
  item: ItemDto
  boardItem: BoardItemDto
}> {
  const context = setup()
  const item = makeItem({
    id: 'item-1',
    kind: 'task',
    title: '整理错题',
    bodyMd: '# 第一章',
    dueDay: '2026-12-15',
    priority: 3,
    estimateMin: 120,
    version: 1,
    ...overrides,
  })
  const boardItem: BoardItemDto = {
    ...item,
    statusOnDay: 'pending',
    statusChangeDay: null,
    parentTitle: null,
    // repeatLabel 占位：null = 非重复实例，对 kind==='repeat' 的卡是错的；P2f 补真实规则标签后删除本行（p0g 兼容补丁）。
    repeatLabel: null,
  }
  context.source.board = {
    day: TEST_DAY,
    cards: [makeCard({ id: 'card-1', itemId: item.id, version: 1 })],
    itemsById: { [item.id]: boardItem },
  }
  context.source.detailResult = makeDetail(item, [], [])
  await context.store.init(context.source)
  return { ...context, item, boardItem }
}

function dataError(code: 'INVALID_INPUT' | 'STALE_VERSION' | 'IO_FAILED' | 'BUSY', message: string): BoardDataError {
  return new BoardDataError({ code, message, retryable: code !== 'INVALID_INPUT' })
}

describe('详情面板：打开与记录投入', () => {
  it('openDetail 拉 item.detail，失败原因进面板错误位', async () => {
    const { store, source } = await initWithTask()
    await store.openDetail('item-1')
    expect(store.detailOpen).toBe(true)
    expect(source.calls.detail).toBe(1)
    expect(store.detail?.item.title).toBe('整理错题')
    expect(store.detailError).toBeNull()
    expect(store.detailLoading).toBe(false)
  })

  it('openDetail 失败时面板保留并显示原因', async () => {
    const { store, source } = await initWithTask()
    source.detailImpl = async () => {
      throw dataError('BUSY', '数据库忙')
    }
    await store.openDetail('item-1')
    expect(store.detailOpen).toBe(true)
    expect(store.detailError).toBe('数据库忙，请重试')
    expect(store.detailLoading).toBe(false)
  })

  it('recordWork 成功后重新拉详情，汇总与复盘更新', async () => {
    const { store, source } = await initWithTask()
    await store.openDetail('item-1')

    const ok = await store.recordWork({
      itemId: 'item-1',
      workDay: TEST_DAY,
      minutes: 45,
      outcome: '完成第一章',
      difficulty: '',
      nextStep: '',
    })

    expect(ok).toBe(true)
    expect(source.calls.record).toBe(1)
    expect(source.lastRecordInput).toEqual({
      itemId: 'item-1',
      workDay: TEST_DAY,
      minutes: 45,
      outcome: '完成第一章',
      difficulty: '',
      nextStep: '',
    })
    expect(source.calls.detail).toBe(2)
    expect(store.detail?.totals).toEqual({ actualMin: 45, workLogCount: 1 })
    expect(store.detail?.workLogs).toHaveLength(1)
    expect(store.detailSaving).toBe(false)
    expect(store.detailError).toBeNull()
  })

  it('recordWork 失败保留状态并显示原因', async () => {
    const { store, source } = await initWithTask()
    await store.openDetail('item-1')
    source.recordImpl = async () => {
      throw dataError('IO_FAILED', '数据库文件被占用')
    }
    const ok = await store.recordWork({ itemId: 'item-1', workDay: TEST_DAY, minutes: 30 })
    expect(ok).toBe(false)
    expect(store.detailError).toBe('数据库不可用：数据库文件被占用')
    expect(store.detail?.totals).toEqual({ actualMin: 0, workLogCount: 0 })
    expect(store.detailSaving).toBe(false)
  })
})

describe('详情面板：完成/撤销（操作后重新拉快照）', () => {
  it('标记完成：transition 入参正确，随后重新 getBoard 与 detail，状态与按钮更新', async () => {
    const { store, source } = await initWithTask()
    await store.openDetail('item-1')

    const ok = await store.transitionTask('done')

    expect(ok).toBe(true)
    expect(source.calls.transition).toBe(1)
    expect(source.lastTransitionInput).toEqual({
      itemId: 'item-1',
      target: 'done',
      effectiveDay: TEST_DAY,
      expectedVersion: 1,
    })
    // init 一次 + 操作成功后重新拉快照一次；不本地猜状态。
    expect(source.calls.getBoard).toBe(2)
    expect(source.calls.detail).toBe(2)
    expect(store.detailItem?.statusOnDay).toBe('done')
    expect(store.detailItem?.status).toBe('done')
    expect(store.detailActions.map((action) => action.label)).toEqual(['撤销完成'])
    expect(store.detailError).toBeNull()
    expect(store.detailSaving).toBe(false)
  })

  it('撤销完成：目标 pending，操作后按钮回到待处理', async () => {
    const { store, source } = await initWithTask({ status: 'done' })
    source.board.itemsById['item-1'] = {
      ...source.board.itemsById['item-1'],
      status: 'done',
      statusOnDay: 'done',
      statusChangeDay: TEST_DAY,
    }
    await store.init(source)
    await store.openDetail('item-1')

    const ok = await store.transitionTask('pending')

    expect(ok).toBe(true)
    expect(source.lastTransitionInput?.target).toBe('pending')
    expect(store.detailItem?.statusOnDay).toBe('pending')
    expect(store.detailActions.map((action) => action.label)).toEqual(['标记完成', '取消任务'])
  })

  it('transition 失败保留原状态并显示原因，不刷新出错误状态', async () => {
    const { store, source } = await initWithTask()
    await store.openDetail('item-1')
    source.transitionImpl = async () => {
      throw dataError('INVALID_INPUT', '状态未变化，无需重复操作')
    }

    const ok = await store.transitionTask('done')

    expect(ok).toBe(false)
    expect(store.detailError).toBe('状态未变化，无需重复操作')
    expect(store.detailItem?.statusOnDay).toBe('pending')
    expect(store.detailSaving).toBe(false)
  })

  it('STALE_VERSION：提示固定文案并重新拉快照与详情', async () => {
    const { store, source } = await initWithTask()
    await store.openDetail('item-1')
    source.transitionImpl = async () => {
      throw dataError('STALE_VERSION', '事项已被其他操作修改')
    }

    const ok = await store.transitionTask('done')

    expect(ok).toBe(false)
    expect(store.detailError).toBe(STALE_VERSION_MESSAGE)
    expect(source.calls.getBoard).toBe(2)
    expect(source.calls.detail).toBe(2)
  })

  it('未来板面不允许修改状态（不调用数据源）', async () => {
    const { store, source } = await initWithTask()
    await store.switchDay(1)
    await store.openDetail('item-1')

    const ok = await store.transitionTask('done')

    expect(ok).toBe(false)
    expect(store.detailError).toBe('未来日期不能修改任务状态')
    expect(source.calls.transition).toBe(0)
  })

  it('可用操作会剔除与当前整体状态相同的目标（避免后端「状态未变化」）', async () => {
    const { store, source } = await initWithTask()
    // 当日 pending，但事项整体已 done（例如今天完成后回看历史板）。
    source.board.itemsById['item-1'] = {
      ...source.board.itemsById['item-1'],
      status: 'done',
      statusOnDay: 'pending',
      statusChangeDay: null,
    }
    await store.init(source)
    await store.openDetail('item-1')

    expect(store.detailItem?.statusOnDay).toBe('pending')
    expect(store.detailActions.map((action) => action.label)).toEqual(['取消任务'])
  })

  it('切换日期时关闭详情面板', async () => {
    const { store } = await initWithTask()
    await store.openDetail('item-1')
    await store.switchDay(-1)
    expect(store.detailOpen).toBe(false)
    expect(store.detailItemId).toBe('')
  })
})
