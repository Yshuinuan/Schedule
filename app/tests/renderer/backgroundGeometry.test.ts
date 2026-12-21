import { describe, expect, it } from 'vitest'
import { fitDecor, resizeDecor, resizeBackgroundRect, resizeDirections } from '../../src/renderer/lib/backgroundGeometry'

const start = { x: 0.2, y: 0.3, w: 0.4, h: 0.5 }

describe('装饰移出画布与等比缩放', () => {
  it.each(['nw', 'ne', 'sw', 'se'] as const)('%s 角保持比例和对角锚点', dir => {
    const result = resizeDecor(start, dir, 0.12, -0.17)
    expect(result.w / result.h).toBeCloseTo(start.w / start.h)
    expect(dir.includes('w') ? result.x + result.w : result.x)
      .toBeCloseTo(dir.includes('w') ? start.x + start.w : start.x)
    expect(dir.includes('n') ? result.y + result.h : result.y)
      .toBeCloseTo(dir.includes('n') ? start.y + start.h : start.y)
  })
  it('超界移动不缩图，拖单边只改一个轴', () => {
    const edge = fitDecor(start, { x: -0.2, y: 0.8 })
    expect(edge).toMatchObject({ x: -0.2, y: 0.8, w: start.w, h: start.h })
    expect(resizeDecor(edge, 'e', .2, .1).h).toBe(edge.h)
    expect(resizeDecor(edge, 'n', .2, .1).w).toBe(edge.w)
  })
})

describe('背景编辑八向缩放', () => {
  it.each([
    ['nw', 0.3, 0.1, 0.3, 0.7],
    ['n',  0.2, 0.1, 0.4, 0.7],
    ['ne', 0.2, 0.1, 0.5, 0.7],
    ['e',  0.2, 0.3, 0.5, 0.5],
    ['se', 0.2, 0.3, 0.5, 0.3],
    ['s',  0.2, 0.3, 0.4, 0.3],
    ['sw', 0.3, 0.3, 0.3, 0.3],
    ['w',  0.3, 0.3, 0.3, 0.5],
  ] as const)('%s 保持对边固定，横纵位移分别生效', (dir, x, y, w, h) => {
    const rect = resizeBackgroundRect(start, dir, 0.1, -0.2)
    expect(rect.x).toBeCloseTo(x)
    expect(rect.y).toBeCloseTo(y)
    expect(rect.w).toBeCloseTo(w)
    expect(rect.h).toBeCloseTo(h)
  })

  it.each(resizeDirections)('%s 不能反转或跨出白板', dir => {
    for (const amount of [-2, 2]) {
      const { x, y, w, h } = resizeBackgroundRect(start, dir, amount, amount)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(w).toBeGreaterThanOrEqual(0.05)
      expect(h).toBeGreaterThanOrEqual(0.05)
      expect(x + w).toBeLessThanOrEqual(1)
      expect(y + h).toBeLessThanOrEqual(1)
    }
  })
})
