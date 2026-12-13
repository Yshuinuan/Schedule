import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import App from '../../src/renderer/App.vue'
import { usePageStore } from '../../src/renderer/stores/page'

function mountApp() {
  setActivePinia(createPinia())
  return mount(App, {
    global: {
      stubs: {
        BoardView: { template: '<div data-stub="board" />' },
        CalendarView: { template: '<div data-stub="calendar" />' },
        ResourcesView: { template: '<div data-stub="resources" />' },
        SettingsView: { template: '<div data-stub="settings" />' },
      },
    },
  })
}

describe('App：三页 v-show 保留各自状态', () => {
  it('三个页面都挂载，仅当前页显示；切页只变 display', async () => {
    const wrapper = mountApp()
    const page = usePageStore()
    const board = wrapper.find('[data-stub="board"]')
    const calendar = wrapper.find('[data-stub="calendar"]')
    const resources = wrapper.find('[data-stub="resources"]')
    expect(board.exists()).toBe(true)
    expect(calendar.exists()).toBe(true)
    expect(resources.exists()).toBe(true)
    expect(board.attributes('style') ?? '').not.toContain('display: none')
    expect(calendar.attributes('style') ?? '').toContain('display: none')

    await wrapper.find('[data-page-switch="calendar"]').trigger('click')
    expect(page.currentPage).toBe('calendar')
    expect(board.attributes('style') ?? '').toContain('display: none')
    expect(calendar.attributes('style') ?? '').not.toContain('display: none')

    await wrapper.find('[data-page-switch="resources"]').trigger('click')
    expect(page.currentPage).toBe('resources')
    expect(resources.attributes('style') ?? '').not.toContain('display: none')

    // 三个子页面没有被卸载（v-show 而非 v-if），日期/滚动等 DOM 状态得以保留。
    expect(board.exists()).toBe(true)
    expect(calendar.exists()).toBe(true)
    wrapper.unmount()
  })

  it('设置页独立挂载：进入时创建、返回后卸载并恢复原页', async () => {
    const wrapper = mountApp()
    const page = usePageStore()
    await wrapper.find('[data-page-switch="calendar"]').trigger('click')
    expect(wrapper.find('[data-stub="settings"]').exists()).toBe(false)
    page.openSettings()
    await wrapper.vm.$nextTick()
    expect(page.currentPage).toBe('settings')
    expect(wrapper.find('[data-stub="settings"]').exists()).toBe(true)
    page.closeSettings()
    await wrapper.vm.$nextTick()
    expect(page.currentPage).toBe('calendar')
    expect(wrapper.find('[data-stub="settings"]').exists()).toBe(false)
    expect(wrapper.find('[data-stub="calendar"]').attributes('style') ?? '').not.toContain(
      'display: none',
    )
    wrapper.unmount()
  })
})
