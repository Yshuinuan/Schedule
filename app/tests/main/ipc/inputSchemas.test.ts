import { describe, expect, it } from 'vitest'

import {
  createPlainNoteSchema,
  MAX_BODY_MD_LENGTH,
  moveCardSchema,
  placeCardSchema,
  removeCardSchema,
} from '../../../src/main/ipc/handlers/inputSchemas'

/**
 * IPC 入参 schema：格式/范围在 router 前置校验（失败 → INVALID_INPUT），
 * 业务规则（夹紧、版本）留给服务层。这里不加载 Electron，只测纯 schema。
 */

describe('createPlainNoteSchema', () => {
  it('接受正文', () => {
    const parsed = createPlainNoteSchema.safeParse({ bodyMd: '复习坐标变换' })
    expect(parsed.success).toBe(true)
  })

  it('拒绝超长正文与非字符串', () => {
    expect(createPlainNoteSchema.safeParse({ bodyMd: 'x'.repeat(MAX_BODY_MD_LENGTH + 1) }).success).toBe(
      false,
    )
    expect(createPlainNoteSchema.safeParse({ bodyMd: 123 }).success).toBe(false)
    expect(createPlainNoteSchema.safeParse({}).success).toBe(false)
  })
})

describe('placeCardSchema', () => {
  it('接受合法日期与有限坐标（允许超界值，服务层夹紧）', () => {
    const parsed = placeCardSchema.safeParse({
      day: '2026-12-10',
      itemId: 'item-1',
      x: -0.2,
      y: 1.5,
      w: 1.9,
      h: 0.001,
    })
    expect(parsed.success).toBe(true)
  })

  it('拒绝非法日期、无限数字、字符串数字与缺失字段', () => {
    expect(
      placeCardSchema.safeParse({ day: '2026-02-30', itemId: 'i', x: 0, y: 0, w: 1, h: 1 })
        .success,
    ).toBe(false)
    expect(
      placeCardSchema.safeParse({
        day: '2026-12-10',
        itemId: 'i',
        x: Number.POSITIVE_INFINITY,
        y: 0,
        w: 1,
        h: 1,
      }).success,
    ).toBe(false)
    expect(
      placeCardSchema.safeParse({ day: '2026-12-10', itemId: 'i', x: '0', y: 0, w: 1, h: 1 })
        .success,
    ).toBe(false)
    expect(placeCardSchema.safeParse({ day: '2026-12-10', itemId: 'i' }).success).toBe(false)
  })
})

describe('moveCardSchema / removeCardSchema', () => {
  it('move 要求正版本号与有限坐标', () => {
    expect(
      moveCardSchema.safeParse({ cardId: 'c1', x: 0.1, y: 0.2, expectedVersion: 1 }).success,
    ).toBe(true)
    expect(
      moveCardSchema.safeParse({ cardId: 'c1', x: 0.1, y: 0.2, expectedVersion: 0 }).success,
    ).toBe(false)
    expect(
      moveCardSchema.safeParse({ cardId: 'c1', x: 0.1, y: 0.2, expectedVersion: 1.5 }).success,
    ).toBe(false)
  })

  it('remove 要求合法日期与非空事项 ID', () => {
    expect(removeCardSchema.safeParse({ day: '2026-12-10', itemId: 'item-1' }).success).toBe(true)
    expect(removeCardSchema.safeParse({ day: '2026-12-10', itemId: '' }).success).toBe(false)
    expect(removeCardSchema.safeParse({ day: 'not-a-day', itemId: 'item-1' }).success).toBe(false)
  })
})
