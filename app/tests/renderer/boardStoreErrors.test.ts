import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import type { AppError, BoardCardDto } from '../../src/shared/api'
import { BoardDataError } from '../../src/renderer/data/errors'
import {
  BUSY_MESSAGE,
  STALE_VERSION_MESSAGE,
  useBoardStore,
} from '../../src/renderer/stores/board'
import { FakeBoardSource, TEST_DAY, makeBoardItem, makeCard, makeItem } from './testDoubles'

function dataError(error: AppError): BoardDataError {
  return new BoardDataError(error)
}

function setup() {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  return { store, source }
}

/** 初始化一张板上卡（version 1，位置 0.2/0.3）。 */
async function initWithCard() {
  const context = setup()
  const item = makeItem({ id: 'item-1', bodyMd: '错误分支便签' })
  const card = makeCard({
    id: 'card-1',
    itemId: item.id,
    version: 1,
    x: 0.2,
    y: 0.3,
  })
  context.source.board = {
    day: TEST_DAY,
    cards: [card],
    itemsById: { [item.id]: makeBoardItem(item) },
  }
  await context.store.init(context.source)
  return { ...context, item, card }
}

describe('STALE_VERSION', () => {
  it('提示“已刷新到最新位置”，用 conflict 最新卡并重拉快照，不丢卡', async () => {
    const { store, source, card } = await initWithCard()
    const latest: BoardCardDto = { ...card, version: 2, x: 0.6, y: 0.7 }
    source.moveImpl = async () => {
      throw dataError({
        code: 'STALE_VERSION',
        message: '卡片已被其他操作修改，请刷新白板后重试',
        retryable: false,
        conflict: latest,
      })
    }
    // 服务端现在的快照：同一张卡已在最新位置。
    source.board = { day: TEST_DAY, cards: [latest], itemsById: source.board.itemsById }

    const moved = await store.moveCard(card, { x: 0.1, y: 0.1 })

    expect(moved).toBe(false)
    expect(store.lastError).toBe(STALE_VERSION_MESSAGE)
    expect(source.calls.move).toBe(1)
    // init 拉过一次，STALE 后重新 getBoard 拉过一次。
    expect(source.calls.getBoard).toBe(2)
    expect(store.cards).toHaveLength(1)
    expect(store.cards[0]).toMatchObject({ id: 'card-1', version: 2, x: 0.6, y: 0.7 })
    expect(store.itemFor('item-1')?.bodyMd).toBe('错误分支便签')
  })

  it('conflict 缺失时也重拉快照（卡已被移除则从板上消失，不静默保留幽灵卡）', async () => {
    const { store, source, card } = await initWithCard()
    source.moveImpl = async () => {
      throw dataError({
        code: 'STALE_VERSION',
        message: '要移动的卡片不存在，可能已被移除，请刷新白板后重试',
        retryable: false,
      })
    }
    source.board = { day: TEST_DAY, cards: [], itemsById: {} }

    const moved = await store.moveCard(card, { x: 0.1, y: 0.1 })

    expect(moved).toBe(false)
    expect(store.lastError).toBe(STALE_VERSION_MESSAGE)
    expect(store.cards).toHaveLength(0)
    expect(source.calls.getBoard).toBe(2)
  })

  it('刷新也失败时提示里保留原因，卡片不被静默丢弃', async () => {
    const { store, source, card } = await initWithCard()
    source.moveImpl = async () => {
      throw dataError({
        code: 'STALE_VERSION',
        message: '卡片已被其他操作修改',
        retryable: false,
        conflict: { ...card, version: 2, x: 0.5, y: 0.5 },
      })
    }
    source.getBoardImpl = async () => {
      throw dataError({ code: 'IO_FAILED', message: '数据库文件被占用', retryable: true })
    }

    const moved = await store.moveCard(card, { x: 0.1, y: 0.1 })

    expect(moved).toBe(false)
    expect(store.lastError).toContain(STALE_VERSION_MESSAGE)
    expect(store.lastError).toContain('刷新白板失败')
    expect(store.lastError).toContain('数据库不可用')
    expect(store.cards).toHaveLength(1)
  })
})

describe('BUSY / IO_FAILED / 其它错误码文案', () => {
  it('BUSY 就地提示可重试，且不自动重试、卡片保持原位置', async () => {
    const { store, source, card } = await initWithCard()
    source.moveImpl = async () => {
      throw dataError({ code: 'BUSY', message: '数据库忙，请稍后重试', retryable: true })
    }

    const moved = await store.moveCard(card, { x: 0.8, y: 0.8 })

    expect(moved).toBe(false)
    expect(store.lastError).toBe(BUSY_MESSAGE)
    expect(source.calls.move).toBe(1)
    expect(store.cards[0]).toMatchObject({ x: 0.2, y: 0.3, version: 1 })
    expect(store.saving).toBe(false)
  })

  it('IO_FAILED 提示数据库不可用并带原因', async () => {
    const { store, source, card } = await initWithCard()
    source.moveImpl = async () => {
      throw dataError({
        code: 'IO_FAILED',
        message: '数据库文件被占用（C:\\tmp\\app.db）',
        retryable: true,
      })
    }

    await store.moveCard(card, { x: 0.4, y: 0.4 })

    expect(store.lastError).toBe('数据库不可用：数据库文件被占用（C:\\tmp\\app.db）')
    expect(store.cards[0]).toMatchObject({ x: 0.2, y: 0.3 })
  })

  it('INVALID_INPUT 与 API_FAILED 原样显示可展示消息', async () => {
    const { store, source, card } = await initWithCard()
    source.moveImpl = async () => {
      throw dataError({ code: 'INVALID_INPUT', message: '坐标不合法', retryable: false })
    }
    await store.moveCard(card, { x: 0.4, y: 0.4 })
    expect(store.lastError).toBe('坐标不合法')

    source.moveImpl = async () => {
      throw dataError({ code: 'API_FAILED', message: '操作失败，请重试', retryable: true })
    }
    await store.moveCard(card, { x: 0.4, y: 0.4 })
    expect(store.lastError).toBe('操作失败，请重试')
  })

  it('创建便签失败也按错误码显示（BUSY）', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.createImpl = async () => {
      throw dataError({ code: 'BUSY', message: '数据库忙', retryable: true })
    }
    const created = await store.createPlainNote('写入时的 BUSY')
    expect(created).toBe(false)
    expect(store.lastError).toBe(BUSY_MESSAGE)
    expect(store.trayItems).toHaveLength(0)
    expect(store.saving).toBe(false)
  })

  it('创建任务失败原样显示后端可读 message（INVALID_INPUT，不改写）', async () => {
    const { store, source } = setup()
    await store.init(source)
    source.createTaskImpl = async () => {
      throw dataError({
        code: 'INVALID_INPUT',
        message: 'title：任务名最多 200 字',
        retryable: false,
      })
    }
    const created = await store.createTask({ title: '任务' })
    expect(created).toBe(false)
    expect(store.lastError).toBe('title：任务名最多 200 字')
    expect(source.calls.createTask).toBe(1)
    expect(store.saving).toBe(false)
  })

  it('初始化读失败时显示映射后文案（IO_FAILED）', async () => {
    const { store, source } = setup()
    source.todayImpl = async () => {
      throw dataError({ code: 'IO_FAILED', message: '无法打开数据库文件', retryable: true })
    }
    await store.init(source)
    expect(store.lastError).toBe('数据库不可用：无法打开数据库文件')
    expect(store.ready).toBe(true)
    expect(store.loading).toBe(false)
  })
})

describe('「正在保存…」可被观察到', () => {
  it('真实异步写入未完成时 saving=true，完成后才归位', async () => {
    const { store, source, card } = await initWithCard()
    const deferred: { resolve: ((card: BoardCardDto) => void) | null } = { resolve: null }
    source.moveImpl = () =>
      new Promise<BoardCardDto>((resolve) => {
        deferred.resolve = resolve
      })

    const pending = store.moveCard(card, { x: 0.5, y: 0.5 })
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(store.saving).toBe(true)
    expect(store.lastError).toBeNull()

    const resolveMove = deferred.resolve
    if (resolveMove === null) throw new Error('move 尚未开始')
    resolveMove({ ...card, x: 0.5, y: 0.5, version: 2 })
    await pending

    expect(store.saving).toBe(false)
    expect(store.cards[0]).toMatchObject({ x: 0.5, y: 0.5, version: 2 })
  })
})
