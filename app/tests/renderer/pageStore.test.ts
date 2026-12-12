import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { usePageStore } from '../../src/renderer/stores/page'

describe('page store：三个主页面切换', () => {
  it('默认白板，可往返切换（v-show 页面状态由各自 store 保留）', () => {
    setActivePinia(createPinia())
    const page = usePageStore()
    expect(page.currentPage).toBe('board')
    page.goCalendar()
    expect(page.currentPage).toBe('calendar')
    page.goResources()
    expect(page.currentPage).toBe('resources')
    page.goBoard()
    expect(page.currentPage).toBe('board')
  })
})
