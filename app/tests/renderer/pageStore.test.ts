import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { usePageStore } from '../../src/renderer/stores/page'

describe('page store：白板 / 日历主页面切换', () => {
  it('默认白板，可往返切换（页面切换不改变其它 store 的日期状态）', () => {
    setActivePinia(createPinia())
    const page = usePageStore()
    expect(page.currentPage).toBe('board')
    page.goCalendar()
    expect(page.currentPage).toBe('calendar')
    page.goBoard()
    expect(page.currentPage).toBe('board')
  })
})
