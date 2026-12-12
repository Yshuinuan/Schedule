import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { TaskChangeDto, TaskStatus } from '../../../src/shared/api'
import {
  foldStatusOnDay,
  foldStatusesOnDay,
  groupChangesByItem,
  type StatusFoldEntry,
} from '../../../src/main/services/statusFold'

/** 按日状态折叠公共实现的四条规则 + 批量/单条一致性。 */

function change(overrides: {
  itemId?: string
  effectiveDay: string
  seq: number
  fromState: TaskStatus
  toState: TaskStatus
}): TaskChangeDto {
  return {
    id: randomUUID(),
    itemId: overrides.itemId ?? 'item-a',
    effectiveDay: overrides.effectiveDay,
    recordedAt: `${overrides.effectiveDay}T02:00:00.000Z`,
    seq: overrides.seq,
    fromState: overrides.fromState,
    toState: overrides.toState,
    reason: null,
    reversesId: null,
  }
}

describe('foldStatusOnDay：四条规则', () => {
  it('无任何事件：用当前 status、statusChangeDay=null', () => {
    expect(foldStatusOnDay('done', [], '2026-12-10')).toEqual({
      statusOnDay: 'done',
      statusChangeDay: null,
    })
  })

  it('折叠 effective_day <= day，按 (effective_day, seq) 取最后一条', () => {
    const changes = [
      change({ effectiveDay: '2026-12-09', seq: 1, fromState: 'pending', toState: 'done' }),
      change({ effectiveDay: '2026-12-10', seq: 2, fromState: 'done', toState: 'cancelled' }),
      change({ effectiveDay: '2026-12-11', seq: 3, fromState: 'cancelled', toState: 'done' }),
    ]
    // 目标日 12-10：取 12-10 的 cancelled，未来的 12-11 不影响。
    expect(foldStatusOnDay('done', changes, '2026-12-10')).toEqual({
      statusOnDay: 'cancelled',
      statusChangeDay: '2026-12-10',
    })
    // 更早的日子：12-09 的 done。
    expect(foldStatusOnDay('done', changes, '2026-12-09')).toEqual({
      statusOnDay: 'done',
      statusChangeDay: '2026-12-09',
    })
  })

  it('同一天多条事件按 seq 取最后一条', () => {
    const changes = [
      change({ effectiveDay: '2026-12-10', seq: 1, fromState: 'pending', toState: 'done' }),
      change({ effectiveDay: '2026-12-10', seq: 2, fromState: 'done', toState: 'pending' }),
    ]
    expect(foldStatusOnDay('done', changes, '2026-12-10')).toEqual({
      statusOnDay: 'pending',
      statusChangeDay: '2026-12-10',
    })
  })

  it('事件全部晚于该日：回退最早一条事件的 from_state（不是当前 status）', () => {
    const changes = [
      change({ effectiveDay: '2026-12-11', seq: 1, fromState: 'pending', toState: 'done' }),
      change({ effectiveDay: '2026-12-12', seq: 2, fromState: 'done', toState: 'cancelled' }),
    ]
    // 当前 status 是 cancelled，但 12-10 当天应显示事件链起点的 pending。
    expect(foldStatusOnDay('cancelled', changes, '2026-12-10')).toEqual({
      statusOnDay: 'pending',
      statusChangeDay: null,
    })
  })

  it('入参顺序不影响结果（不依赖调用方排序）', () => {
    const changes = [
      change({ effectiveDay: '2026-12-11', seq: 2, fromState: 'done', toState: 'pending' }),
      change({ effectiveDay: '2026-12-09', seq: 1, fromState: 'pending', toState: 'done' }),
      change({ effectiveDay: '2026-12-10', seq: 3, fromState: 'pending', toState: 'cancelled' }),
    ]
    const expected = { statusOnDay: 'cancelled', statusChangeDay: '2026-12-10' }
    expect(foldStatusOnDay('pending', changes, '2026-12-10')).toEqual(expected)
    expect(foldStatusOnDay('pending', [...changes].reverse(), '2026-12-10')).toEqual(expected)
    expect(
      foldStatusOnDay(
        'pending',
        [changes[1], changes[2], changes[0]],
        '2026-12-10',
      ),
    ).toEqual(expected)
  })
})

describe('foldStatusesOnDay：批量版与单条版语义一致', () => {
  it('每个 entry 都返回结果，且与逐条调用 foldStatusOnDay 完全一致', () => {
    const entries: StatusFoldEntry[] = [
      { itemId: 'item-a', currentStatus: 'done' },
      { itemId: 'item-b', currentStatus: 'pending' },
      { itemId: 'item-c', currentStatus: 'pending' }, // 无事件
      { itemId: 'item-d', currentStatus: 'cancelled' }, // 事件全部晚于目标日
    ]
    const changes = [
      change({
        itemId: 'item-a',
        effectiveDay: '2026-12-09',
        seq: 1,
        fromState: 'pending',
        toState: 'done',
      }),
      change({
        itemId: 'item-b',
        effectiveDay: '2026-12-10',
        seq: 2,
        fromState: 'pending',
        toState: 'done',
      }),
      change({
        itemId: 'item-b',
        effectiveDay: '2026-12-10',
        seq: 3,
        fromState: 'done',
        toState: 'pending',
      }),
      change({
        itemId: 'item-d',
        effectiveDay: '2026-12-11',
        seq: 4,
        fromState: 'pending',
        toState: 'done',
      }),
    ]
    const grouped = groupChangesByItem(changes)
    const batch = foldStatusesOnDay('2026-12-10', entries, grouped)

    expect([...batch.keys()]).toEqual(['item-a', 'item-b', 'item-c', 'item-d'])
    for (const entry of entries) {
      expect(batch.get(entry.itemId)).toEqual(
        foldStatusOnDay(entry.currentStatus, grouped.get(entry.itemId) ?? [], '2026-12-10'),
      )
    }
    expect(batch.get('item-a')).toEqual({ statusOnDay: 'done', statusChangeDay: '2026-12-09' })
    expect(batch.get('item-b')).toEqual({ statusOnDay: 'pending', statusChangeDay: '2026-12-10' })
    expect(batch.get('item-c')).toEqual({ statusOnDay: 'pending', statusChangeDay: null })
    expect(batch.get('item-d')).toEqual({ statusOnDay: 'pending', statusChangeDay: null })
  })

  it('groupChangesByItem：按 itemId 分组并保持事件原顺序；未知事项为空', () => {
    const changes = [
      change({
        itemId: 'item-a',
        effectiveDay: '2026-12-11',
        seq: 2,
        fromState: 'done',
        toState: 'pending',
      }),
      change({
        itemId: 'item-b',
        effectiveDay: '2026-12-10',
        seq: 1,
        fromState: 'pending',
        toState: 'done',
      }),
      change({
        itemId: 'item-a',
        effectiveDay: '2026-12-12',
        seq: 3,
        fromState: 'pending',
        toState: 'cancelled',
      }),
    ]
    const grouped = groupChangesByItem(changes)
    expect(grouped.get('item-a')?.map((item) => item.seq)).toEqual([2, 3])
    expect(grouped.get('item-b')?.map((item) => item.seq)).toEqual([1])
    expect(grouped.get('missing')).toBeUndefined()
  })
})
