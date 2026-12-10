import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createBoardDataSource, readInjectedApi } from '../../src/renderer/data'
import { makeMockApi, TEST_DAY } from './testDoubles'

function installApi(api: unknown): void {
  const target = window as unknown as Record<string, unknown>
  if (api === undefined) {
    delete target.api
  } else {
    target.api = api
  }
}

beforeEach(() => {
  localStorage.clear()
  installApi(undefined)
})

afterEach(() => {
  installApi(undefined)
})

describe('data/index.ts 工厂：按运行期环境选实现', () => {
  it('有 window.api 时返回 IPC 实现并真的调用 window.api', async () => {
    const { api, calls } = makeMockApi()
    installApi(api)
    expect(readInjectedApi()).toBe(api)

    const source = createBoardDataSource()
    expect(await source.today()).toBe(TEST_DAY)
    expect(calls.today).toBe(1)

    const view = await source.getBoard(TEST_DAY)
    expect(calls.getBoard).toBe(1)
    expect(view.itemsById['item-1']?.bodyMd).toBe('替身正文')
  })

  it('没有 window.api 时回退 memory 实现（单测/浏览器预览）', async () => {
    installApi(undefined)
    expect(readInjectedApi()).toBeUndefined()

    const source = createBoardDataSource()
    const day = await source.today()
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const view = await source.getBoard(day)
    expect(view.day).toBe(day)
    expect(view.cards).toEqual([])
    expect(view.itemsById).toEqual({})
  })

  it('显式传 undefined 时不读 window.api，直接回退 memory', async () => {
    installApi(makeMockApi().api)
    const source = createBoardDataSource(undefined)
    const item = await source.createPlainNote({ bodyMd: '内存实现' })
    expect(item.kind).toBe('plain')
    expect(await source.listTray(item.originDay)).toHaveLength(1)
  })
})
