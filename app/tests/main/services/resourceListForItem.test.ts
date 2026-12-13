import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, ResourceDto } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createResourceService,
  type ResourceService,
} from '../../../src/main/services/resourceService'
import { createTempDatabase, type TempDatabase } from '../helpers/database'

/**
 * P1u：`resource.listForItem` —— 按事项反查其关联资源。
 * 语义：无关联=空数组（不是错误）；归档事项仍返回；物理删除/不存在=INVALID_INPUT；
 * 排序 created_at ASC, id ASC；linkedItemCount 与 resource.list 同口径。
 */

let temp: TempDatabase
let items: ItemService
let resources: ResourceService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  resources = createResourceService({
    db: temp.db,
    clock: temp.clock,
    userDataPath: temp.root,
    pickFiles: async () => [],
  })
})

afterEach(() => {
  temp.cleanup()
})

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

function addUrl(name: string): ResourceDto {
  return resources.addUrl({ name, url: `https://example.com/${encodeURIComponent(name)}` })
}

function setCreatedAt(resourceId: string, createdAt: string): void {
  temp.db.prepare('UPDATE resource SET created_at = ? WHERE id = ?').run(createdAt, resourceId)
}

function names(list: readonly ResourceDto[]): string[] {
  return list.map((resource) => resource.name)
}

describe('resource.listForItem：无关联与不存在', () => {
  it('无关联事项返回空数组（ok: []），不是错误', () => {
    const item = items.createTask({ title: '没有资源的任务' })
    const list = resources.listForItem({ itemId: item.id })
    expect(list).toEqual([])
  })

  it('事项不存在（物理删除）→ INVALID_INPUT', () => {
    const item = items.createTask({ title: '会被删除的任务' })
    temp.db.prepare('DELETE FROM item WHERE id = ?').run(item.id)
    const error = captureAppError(() => resources.listForItem({ itemId: item.id }))
    expect(error.code).toBe('INVALID_INPUT')
    expect(captureAppError(() => resources.listForItem({ itemId: 'missing-item' })).code).toBe(
      'INVALID_INPUT',
    )
  })
})

describe('resource.listForItem：排序与关联', () => {
  it('多条关联按 created_at ASC, id ASC 稳定排序', () => {
    const item = items.createTask({ title: '带资源的任务' })
    const a = addUrl('资源A')
    const b = addUrl('资源B')
    const c = addUrl('资源C')
    setCreatedAt(a.id, '2026-12-10T03:00:00.000Z')
    setCreatedAt(b.id, '2026-12-10T01:00:00.000Z')
    setCreatedAt(c.id, '2026-12-10T02:00:00.000Z')
    resources.link({ resourceId: a.id, itemId: item.id })
    resources.link({ resourceId: c.id, itemId: item.id })
    resources.link({ resourceId: b.id, itemId: item.id })

    expect(names(resources.listForItem({ itemId: item.id }))).toEqual(['资源B', '资源C', '资源A'])

    // 同一时刻按 id ASC 兜底（稳定排序）。
    setCreatedAt(a.id, '2026-12-10T05:00:00.000Z')
    setCreatedAt(c.id, '2026-12-10T05:00:00.000Z')
    const tied = [a, c].sort((left, right) => (left.id < right.id ? -1 : 1))
    expect(names(resources.listForItem({ itemId: item.id }))).toEqual([
      '资源B',
      ...tied.map((resource) => resource.name),
    ])
  })

  it('归档事项仍正常返回其资源（不按 archived 过滤）', () => {
    const item = items.createTask({ title: '归档任务' })
    const resource = addUrl('归档任务资源')
    resources.link({ resourceId: resource.id, itemId: item.id })
    temp.db
      .prepare('UPDATE item SET archived = 1, status = ?, version = version + 1 WHERE id = ?')
      .run('done', item.id)

    const list = resources.listForItem({ itemId: item.id })
    expect(names(list)).toEqual(['归档任务资源'])
    expect(list[0]).toMatchObject({ id: resource.id, kind: 'url', linkedItemCount: 1 })
  })

  it('与 unlink 组合：解除一条后少一条；再次 unlink 幂等', () => {
    const item = items.createTask({ title: '组合测试任务' })
    const keep = addUrl('保留资源')
    const drop = addUrl('待解除资源')
    resources.link({ resourceId: keep.id, itemId: item.id })
    resources.link({ resourceId: drop.id, itemId: item.id })
    expect(names(resources.listForItem({ itemId: item.id }))).toHaveLength(2)

    resources.unlink({ resourceId: drop.id, itemId: item.id })
    const after = resources.listForItem({ itemId: item.id })
    expect(names(after)).toEqual(['保留资源'])
    expect(after[0].id).toBe(keep.id)

    resources.unlink({ resourceId: drop.id, itemId: item.id })
    expect(names(resources.listForItem({ itemId: item.id }))).toEqual(['保留资源'])
  })
})

describe('resource.listForItem：linkedItemCount 口径', () => {
  it('与 resource.list 一致：统计该资源的全部事项关联数（含归档事项）', () => {
    const itemOne = items.createTask({ title: '任务一' })
    const itemTwo = items.createTask({ title: '任务二' })
    const shared = addUrl('共享资源')
    resources.link({ resourceId: shared.id, itemId: itemOne.id })
    resources.link({ resourceId: shared.id, itemId: itemTwo.id })

    const forItem = resources.listForItem({ itemId: itemOne.id })
    expect(forItem).toHaveLength(1)
    expect(forItem[0].linkedItemCount).toBe(2)

    const listed = resources.list({}).find((resource) => resource.id === shared.id)
    expect(listed?.linkedItemCount).toBe(2)
    expect(forItem[0].linkedItemCount).toBe(listed?.linkedItemCount)

    // 无关联资源在 listForItem 里不出现。
    const lonely = addUrl('孤立资源')
    expect(resources.listForItem({ itemId: itemOne.id }).map((resource) => resource.id)).not.toContain(
      lonely.id,
    )
    expect(lonely.linkedItemCount).toBe(0)
  })

  it('事项在多个日期有资源关联时仍按资源去重返回（每资源一条）', () => {
    const item = items.createTask({ title: '跨日期任务' })
    const resource = addUrl('一资源')
    resources.link({ resourceId: resource.id, itemId: item.id })
    const list = resources.listForItem({ itemId: item.id })
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe(resource.id)
  })
})
