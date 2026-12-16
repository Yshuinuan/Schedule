import { describe, expect, it } from 'vitest'

import {
  addMinutesToLocal,
  blockDurationMinutes,
  blockSegmentsByDay,
  buildSnappedBlockRange,
  minuteAtOffset,
  diffLocalMinutes,
  formatMinutesLabel,
  formatOverlapText,
  moveBlockEdgeByDelta,
  overlapMarkers,
  shiftBlockByDelta,
  snapLocalToStep,
  snapMinutes,
  splitBlockByDay,
  splitLocalRangeByDay,
} from '../../src/renderer/lib/calendar'
import { makePlanBlock, makeDeadline } from './testDoubles'
import type { BlockOverlapDto } from '../../src/shared/api'

const DAY = '2026-12-12'

describe('块：15 分钟吸附与跨午夜', () => {
  it('snapMinutes 三档', () => {
    expect(snapMinutes(67)).toBe(60)
    expect(snapMinutes(68)).toBe(75)
    expect(snapMinutes(67, 15, 'floor')).toBe(60)
    expect(snapMinutes(61, 15, 'ceil')).toBe(75)
    // 浮点边界（像素换算结果可能略小于/大于整 15 分钟）不能多吸一格。
    expect(snapMinutes(509.99999999999994, 15, 'floor')).toBe(510)
    expect(snapMinutes(510.0000000000001, 15, 'ceil')).toBe(510)
    expect(snapMinutes(930.0000000000002, 15, 'ceil')).toBe(930)
  })

  it('拖选起止吸附：14:07–15:23 → 14:00–15:30', () => {
    const range = buildSnappedBlockRange(DAY, 14 * 60 + 7, 15 * 60 + 23)
    expect(range.startLocal).toBe(`${DAY}T14:00`)
    expect(range.endLocal).toBe(`${DAY}T15:30`)
    expect(range.endMinutes - range.startMinutes).toBe(90)
  })

  it('分数像素落在刻度线时不多吸附一格，离开刻度后仍向外吸附', () => {
    const range = buildSnappedBlockRange(DAY, minuteAtOffset(539.8, 1440), minuteAtOffset(585.4, 1440))
    expect(range.startLocal).toBe(`${DAY}T09:00`)
    expect(range.endLocal).toBe(`${DAY}T09:45`)
    expect(buildSnappedBlockRange(DAY, 540, minuteAtOffset(586.4, 1440)).endMinutes).toBe(600)
  })

  it('拖选至少 15 分钟；跨午夜 23:50→23:58 落到次日 00:00', () => {
    const tooSmall = buildSnappedBlockRange(DAY, 10 * 60 + 1, 10 * 60 + 2)
    expect(diffLocalMinutes(tooSmall.startLocal, tooSmall.endLocal)).toBe(15)
    const cross = buildSnappedBlockRange(DAY, 23 * 60 + 50, 23 * 60 + 58)
    expect(cross.startLocal).toBe(`${DAY}T23:45`)
    expect(cross.endLocal).toBe('2026-12-13T00:00')
  })

  it('snapLocalToStep / 加减分钟跨日', () => {
    expect(snapLocalToStep(`${DAY}T08:38`)).toBe(`${DAY}T08:45`)
    expect(addMinutesToLocal('2026-12-12T23:50', 20)).toBe('2026-12-13T00:10')
    expect(diffLocalMinutes('2026-12-12T22:00', '2026-12-13T01:00')).toBe(180)
  })
})

describe('块：跨日切段与定位', () => {
  it('22:00→次日 01:00 切成两天各一段，按当天裁剪', () => {
    const segments = splitLocalRangeByDay('2026-12-12T22:00', '2026-12-13T01:00')
    expect(segments).toHaveLength(2)
    const [first, second] = segments
    expect(first?.day).toBe('2026-12-12')
    expect(first?.startMinutes).toBe(22 * 60)
    expect(first?.endMinutes).toBe(24 * 60)
    expect(first?.endsAfter).toBe(true)
    expect(first?.startsBefore).toBe(false)
    expect(second?.day).toBe('2026-12-13')
    expect(second?.startMinutes).toBe(0)
    expect(second?.endMinutes).toBe(60)
    expect(second?.startsBefore).toBe(true)
    expect(second?.endsAfter).toBe(false)
    expect(formatMinutesLabel(second?.endMinutes ?? 0)).toBe('01:00')
  })

  it('blockSegmentsByDay：同一 id 在两天各出现一段；只返回显示日', () => {
    const block = makePlanBlock({
      id: 'b-cross',
      startLocal: '2026-12-12T22:00',
      endLocal: '2026-12-13T01:00',
    })
    const map = blockSegmentsByDay([block], ['2026-12-11', '2026-12-12', '2026-12-13'])
    expect(map.get('2026-12-12')).toHaveLength(1)
    expect(map.get('2026-12-13')).toHaveLength(1)
    expect(map.get('2026-12-11')).toBeUndefined()
    expect(splitBlockByDay(block).map((segment) => segment.block.id)).toEqual(['b-cross', 'b-cross'])
  })

  it('整体移动：起点吸附、终点按原时长平移', () => {
    const block = makePlanBlock({
      startLocal: '2026-12-12T14:00',
      endLocal: '2026-12-12T15:30',
    })
    const shifted = shiftBlockByDelta(block, 25) // 14:25 → 吸附 14:30
    expect(shifted).toEqual({
      startLocal: '2026-12-12T14:30',
      endLocal: '2026-12-12T16:00',
    })
    expect(blockDurationMinutes({ ...block, ...shifted })).toBe(90)
    expect(diffLocalMinutes(shifted.startLocal, shifted.endLocal)).toBe(90)
  })

  it('单边调整：只改一端并吸附，至少保留 15 分钟', () => {
    const block = makePlanBlock({
      startLocal: '2026-12-12T14:00',
      endLocal: '2026-12-12T15:30',
    })
    const top = moveBlockEdgeByDelta(block, 'start', 25) // 14:25 → 14:30
    expect(top.startLocal).toBe('2026-12-12T14:30')
    expect(top.endLocal).toBe('2026-12-12T15:30')
    const bottom = moveBlockEdgeByDelta(block, 'end', 20) // 15:50 → 15:45
    expect(bottom.startLocal).toBe('2026-12-12T14:00')
    expect(bottom.endLocal).toBe('2026-12-12T15:45')
    const clampedBottom = moveBlockEdgeByDelta(block, 'end', -120)
    expect(diffLocalMinutes(clampedBottom.startLocal, clampedBottom.endLocal)).toBe(15)
  })
})

describe('块：冲突文案与斜纹区域', () => {
  const eventOverlap: BlockOverlapDto = {
    kind: 'event',
    id: 'event-1',
    title: '课程',
    itemId: null,
    startLocal: '2026-12-12T14:00',
    endLocal: '2026-12-12T15:00',
    overlapStartLocal: '2026-12-12T14:00',
    overlapEndLocal: '2026-12-12T15:00',
  }
  const blockOverlap: BlockOverlapDto = {
    kind: 'block',
    id: 'block-2',
    title: '复习',
    itemId: 'item-2',
    startLocal: '2026-12-12T14:30',
    endLocal: '2026-12-12T16:00',
    overlapStartLocal: '2026-12-12T14:30',
    overlapEndLocal: '2026-12-12T15:00',
  }

  it('两种口径文案（任务书原文）', () => {
    expect(formatOverlapText(eventOverlap)).toBe('与「课程」重叠 14:00–15:00')
    expect(formatOverlapText(blockOverlap)).toBe('与「复习」的时间块重叠 14:30–15:00')
  })

  it('跨日交集文案带月日', () => {
    expect(
      formatOverlapText({
        ...eventOverlap,
        overlapStartLocal: '2026-12-12T23:00',
        overlapEndLocal: '2026-12-13T01:00',
      }),
    ).toBe('与「课程」重叠 12-12 23:00–12-13 01:00')
  })

  it('冲突区间按天切成可定位斜纹块', () => {
    const markers = overlapMarkers([
      {
        ...blockOverlap,
        overlapStartLocal: '2026-12-12T23:00',
        overlapEndLocal: '2026-12-13T01:00',
      },
    ])
    expect(markers).toHaveLength(2)
    expect(markers[0]).toMatchObject({ day: '2026-12-12', kind: 'block' })
    expect(markers[1]).toMatchObject({ day: '2026-12-13', kind: 'block' })
    expect(markers[0]?.topPercent).toBeCloseTo((23 / 24) * 100, 5)
    expect(markers[1]?.heightPercent).toBeCloseTo((1 / 24) * 100, 5)
  })

  it('makeDeadline 不参与块重叠（仅截止投影）', () => {
    expect(makeDeadline().kind).toBe('task')
  })
})
