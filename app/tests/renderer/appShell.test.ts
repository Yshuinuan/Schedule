import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import App from '../../src/renderer/App.vue'
import { useCalendarStore } from '../../src/renderer/stores/calendar'
import { usePageStore } from '../../src/renderer/stores/page'
import { FakeCalendarSource, TEST_DAY, makeFixedEvent, makeItem } from './testDoubles'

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

  it('日程对话框只在 App 挂一处：从白板侧打开也拿到 linkedNotes 并显示关联数', async () => {
    setActivePinia(createPinia())
    const calendar = useCalendarStore()
    const source = new FakeCalendarSource()
    source.linkedNotesResult = [
      makeItem({ id: 'n1', kind: 'plain', bodyMd: '便签一' }),
      makeItem({ id: 'n2', kind: 'task', title: '便签二' }),
    ]
    calendar.setSource(source)
    const event = makeFixedEvent({ id: 'event-board', eventDay: TEST_DAY, title: '白板日程' })
    calendar.openEditor(event)
    const wrapper = mount(App, {
      global: {
        stubs: {
          BoardView: { template: '<div data-stub="board" />' },
          CalendarView: { template: '<div data-stub="calendar" />' },
          ResourcesView: { template: '<div data-stub="resources" />' },
          SettingsView: { template: '<div data-stub="settings" />' },
        },
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    // 只有 App 这一处对话框，白板页里没有第二份。
    expect(wrapper.findAll('[data-event-dialog]')).toHaveLength(1)
    expect(wrapper.findAll('[data-linked-note]')).toHaveLength(2)
    await wrapper.find('[data-event-delete]').trigger('click')
    expect(wrapper.find('[data-event-delete-confirm-text]').text()).toContain('关联 2 个便签')
    expect(wrapper.find('[data-event-delete-confirm-text]').text()).toContain('不会删除')
    wrapper.unmount()
  })
})
