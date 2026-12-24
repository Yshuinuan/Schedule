import { expect, it } from 'vitest'
import { createTimeAxis } from '../../src/renderer/lib/timeAxis'

it.each([true, false])('夜间压缩 %s，逐分钟检查显示和拖动的双向换算', compact => {
  const axis = createTimeAxis(compact)
  expect(axis.height).toBe(compact ? 540 : 1440)
  for (let m = 0; m <= 1440; m++) {
    expect(axis.minuteAt(axis.y(m) * 1.25, axis.height * 1.25)).toBeCloseTo(m, 6)
  }
  expect(axis.y(240)).toBe(compact ? 45 : 240)
  expect(axis.y(480)).toBe(compact ? 105 : 480)
  expect(axis.y(1200)).toBe(compact ? 480 : 1200)
  expect(axis.y(1440)).toBe(axis.height)
  expect(axis.y(1380) - axis.y(1260)).toBe(compact ? 30 : 120)
})
