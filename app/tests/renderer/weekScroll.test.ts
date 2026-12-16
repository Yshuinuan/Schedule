import { describe, expect, it } from 'vitest'
import { createWeekScroll } from '../../src/renderer/lib/weekScroll'

describe('周历视口', () => {
  it.each([[15, 0], [870, 670], [1425, 840], [null, 480]])('首次定位 %s 分钟', (minute, expected) => {
    expect(createWeekScroll().resolve('本周', minute, 600, 60)).toBe(expected)
  })

  it('隐藏时不初始化，跨周独立记住 0 和手动卷动位置，并按新高度夹紧', () => {
    const scroll = createWeekScroll()
    expect(scroll.resolve('A', 900, 0, 60)).toBeNull()
    expect(scroll.resolve('B', null, 500, 44)).toBe(352)
    scroll.save('A', 0)
    scroll.save('B', 540)
    expect(scroll.resolve('A', 900, 600, 60)).toBe(0)
    expect(scroll.resolve('B', null, 600, 60)).toBe(540)
    expect(scroll.resolve('B', null, 1000, 60)).toBe(440)
  })
})
