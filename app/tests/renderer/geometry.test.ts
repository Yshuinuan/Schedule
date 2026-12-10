import { describe, expect, it } from 'vitest'

import {
  DEFAULT_CARD_HEIGHT_PX,
  DEFAULT_CARD_WIDTH_PX,
  clamp01,
  clampRelativePosition,
  dropRelativePosition,
  pixelSizeFromRelative,
  rectContains,
  relativeSizeFromPixels,
  toPixels,
  toRelative,
} from '../../src/renderer/lib/geometry'

const BOARD = { width: 1000, height: 600 }
const BOARD_RECT = { left: 100, top: 100, width: 1000, height: 600 }
const NOTE_RELATIVE_SIZE = { w: 0.24, h: 0.28 }

describe('相对坐标 ↔ 像素换算', () => {
  it('0 与 1 边界落在画布起点/终点', () => {
    expect(toPixels({ x: 0, y: 0 }, BOARD)).toEqual({ x: 0, y: 0 })
    expect(toPixels({ x: 1, y: 1 }, BOARD)).toEqual({ x: 1000, y: 600 })
  })

  it('中间坐标按板宽高换算', () => {
    expect(toPixels({ x: 0.25, y: 0.5 }, BOARD)).toEqual({ x: 250, y: 300 })
  })

  it('toRelative 是 toPixels 的逆运算', () => {
    expect(toRelative({ x: 250, y: 300 }, BOARD)).toEqual({ x: 0.25, y: 0.5 })
    expect(toRelative({ x: 0, y: 0 }, BOARD)).toEqual({ x: 0, y: 0 })
  })

  it('相对 ↔ 像素尺寸换算', () => {
    const pixels = pixelSizeFromRelative(NOTE_RELATIVE_SIZE, BOARD)
    expect(pixels.width).toBeCloseTo(240, 6)
    expect(pixels.height).toBeCloseTo(168, 6)
    const relative = relativeSizeFromPixels({ width: 240, height: 168 }, BOARD)
    expect(relative.w).toBeCloseTo(0.24, 6)
    expect(relative.h).toBeCloseTo(0.28, 6)
  })

  it('默认纸面尺寸是自定值（汇报 Q3 用）', () => {
    expect(DEFAULT_CARD_WIDTH_PX).toBe(240)
    expect(DEFAULT_CARD_HEIGHT_PX).toBe(168)
  })
})

describe('坐标夹紧（卡边不出板）', () => {
  it('板内坐标保持不变', () => {
    expect(clampRelativePosition({ x: 0.2, y: 0.3 }, NOTE_RELATIVE_SIZE)).toEqual({ x: 0.2, y: 0.3 })
  })

  it('0/1 边界仍合法', () => {
    expect(clampRelativePosition({ x: 0, y: 0 }, NOTE_RELATIVE_SIZE)).toEqual({ x: 0, y: 0 })
    expect(clampRelativePosition({ x: 0.76, y: 0.72 }, NOTE_RELATIVE_SIZE)).toEqual({ x: 0.76, y: 0.72 })
  })

  it('负坐标夹到 0，右/下越界夹到 1 - 宽/高', () => {
    expect(clampRelativePosition({ x: -0.5, y: -0.5 }, NOTE_RELATIVE_SIZE)).toEqual({ x: 0, y: 0 })
    expect(clampRelativePosition({ x: 0.9, y: 0.9 }, NOTE_RELATIVE_SIZE)).toEqual({ x: 0.76, y: 0.72 })
    expect(clampRelativePosition({ x: 5, y: 5 }, NOTE_RELATIVE_SIZE)).toEqual({ x: 0.76, y: 0.72 })
  })

  it('宽高超板时贴 0（不出现负的可用范围）', () => {
    expect(clampRelativePosition({ x: 0.5, y: 0.5 }, { w: 1.2, h: 1.1 })).toEqual({ x: 0, y: 0 })
    expect(clampRelativePosition({ x: 0, y: 0 }, { w: 2, h: 2 })).toEqual({ x: 0, y: 0 })
  })

  it('整板大小的卡 x/y 只能为 0', () => {
    expect(clampRelativePosition({ x: 0.4, y: 0.4 }, { w: 1, h: 1 })).toEqual({ x: 0, y: 0 })
  })

  it('NaN 视为 0', () => {
    expect(clampRelativePosition({ x: Number.NaN, y: Number.NaN }, NOTE_RELATIVE_SIZE)).toEqual({
      x: 0,
      y: 0,
    })
  })

  it('clamp01 单轴夹紧', () => {
    expect(clamp01(-1)).toBe(0)
    expect(clamp01(0.5)).toBe(0.5)
    expect(clamp01(2)).toBe(1)
  })
})

describe('拖拽落点 dropRelativePosition', () => {
  it('指针 - 抓取偏移 - 板偏移，再换算成相对坐标', () => {
    const result = dropRelativePosition(
      { x: 500, y: 400 },
      { x: 120, y: 84 },
      { width: 240, height: 168 },
      BOARD_RECT,
    )
    expect(result).toEqual({ x: 0.28, y: 0.36 })
  })

  it('超出右下时夹到卡边', () => {
    const result = dropRelativePosition(
      { x: 1090, y: 690 },
      { x: 120, y: 84 },
      { width: 240, height: 168 },
      BOARD_RECT,
    )
    expect(result).toEqual({ x: 0.76, y: 0.72 })
  })

  it('板尺寸非法时返回 null（调用方按板外处理）', () => {
    expect(
      dropRelativePosition(
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { width: 10, height: 10 },
        { left: 0, top: 0, width: 0, height: 0 },
      ),
    ).toBeNull()
  })
})

describe('rectContains', () => {
  it('包含边界与内部点，排除外部点', () => {
    expect(rectContains(BOARD_RECT, { x: 100, y: 100 })).toBe(true)
    expect(rectContains(BOARD_RECT, { x: 1100, y: 700 })).toBe(true)
    expect(rectContains(BOARD_RECT, { x: 500, y: 400 })).toBe(true)
    expect(rectContains(BOARD_RECT, { x: 99, y: 400 })).toBe(false)
    expect(rectContains(BOARD_RECT, { x: 500, y: 701 })).toBe(false)
  })
})
