import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useBoardStore } from '../../src/renderer/stores/board'
import {
  FakeBoardSource,
  FakeResourceSource,
  TEST_DAY,
  makeBoardItemOnDay,
  makeCard,
  makeItem,
  makeResource,
} from './testDoubles'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function setup() {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const board = new FakeBoardSource()
  const resources = new FakeResourceSource()
  board.board = {
    day: TEST_DAY,
    cards: [makeCard({ id: 'card-1', itemId: 'task-1', docId: null })],
    itemsById: {
      'task-1': makeBoardItemOnDay(
        makeItem({ id: 'task-1', kind: 'task', title: '复习' }),
        TEST_DAY,
        'pending',
      ),
    },
  }
  resources.listForItemResult = [makeResource({ id: 'r1' }), makeResource({ id: 'r2' })]
  store.setResourceSource(resources)
  await store.init(board)
  await flush()
  await flush()
  return { store, board, resources }
}

describe('board store：事项资源计数与详情资源区', () => {
  it('loadDay 后按 itemId 取真实计数；详情打开时列出资源；解除后计数刷新', async () => {
    const { store, resources } = await setup()
    expect(resources.lastListForItemInput).toEqual({ itemId: 'task-1' })
    expect(store.resourceCountFor('task-1')).toBe(2)

    await store.openDetail('task-1')
    await flush()
    await flush()
    expect(store.detailResources.map((resource) => resource.id)).toEqual(['r1', 'r2'])
    expect(store.detailResourcesLoading).toBe(false)

    resources.listForItemResult = [makeResource({ id: 'r1' })]
    expect(await store.unlinkDetailResource('r2')).toBe(true)
    expect(resources.lastUnlinkInput).toEqual({ resourceId: 'r2', itemId: 'task-1' })
    expect(store.detailResources.map((resource) => resource.id)).toEqual(['r1'])
    expect(store.resourceCountFor('task-1')).toBe(1)

    expect(await store.openDetailResource('r1')).toBe(true)
    expect(resources.lastOpenInput).toEqual({ resourceId: 'r1' })
    resources.open = async () => {
      throw new Error('副本已丢失，请重新导入')
    }
    expect(await store.openDetailResource('r1')).toBe(false)
    expect(store.detailResourceMessage).toBe('副本已丢失，请重新导入')
  })

  it('详情资源加载失败就地显示原因，不影响主详情', async () => {
    const { store, resources } = await setup()
    resources.listForItemResult = []
    resources.listForItem = async () => {
      throw new Error('数据库忙')
    }
    await store.openDetail('task-1')
    await flush()
    await flush()
    expect(store.detailResourcesError).toBe('数据库忙')
    expect(store.detail).not.toBeNull()
  })
})
