import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import PageSwitcher from '../../src/renderer/components/PageSwitcher.vue'
import { usePageStore } from '../../src/renderer/stores/page'
import { useGuideStore } from '../../src/renderer/stores/guide'

function mountSwitcher() {
  setActivePinia(createPinia())
  return mount(PageSwitcher)
}

describe('PageSwitcher：白板 / 日历 / 资源库 / 设置', () => {
  it('主页三格都在；点击切换当前页并高亮；替代 Q21 临时入口', async () => {
    setActivePinia(createPinia())
    const page = usePageStore()
    const wrapper = mount(PageSwitcher)
    const buttons = wrapper.findAll('[data-page-switch]')
    expect(buttons.map((button) => button.attributes('data-page-switch'))).toEqual([
      'board',
      'calendar',
      'resources',
    ])
    expect(buttons[0]?.classes()).toContain('is-active')
    expect(buttons[0]?.attributes('aria-current')).toBe('page')

    await buttons[1]?.trigger('click')
    expect(page.currentPage).toBe('calendar')
    expect(buttons[1]?.classes()).toContain('is-active')

    await buttons[2]?.trigger('click')
    expect(page.currentPage).toBe('resources')
    expect(buttons[2]?.classes()).toContain('is-active')

    await buttons[0]?.trigger('click')
    expect(page.currentPage).toBe('board')
    wrapper.unmount()
  })

  it('帮助位于设置上方，打开手册保留所在页面', async () => {
    const wrapper = mountSwitcher()
    const labels = wrapper.findAll('.page-switcher__label').map((label) => label.text())
    expect(labels).toEqual(['白板', '日历', '资源库', '帮助', '设置'])
    usePageStore().goResources()
    await wrapper.get('[data-help-open]').trigger('click')
    expect(useGuideStore().mode).toBe('manual')
    expect(useGuideStore().topic).toBe('resources')
    expect(usePageStore().currentPage).toBe('resources')
    wrapper.unmount()
  })

  it('收起侧栏仍有图标提示，重新打开保留两个独立偏好', async () => {
    const keys = ['schedule.compact-navigation', 'schedule.plain-board']
    keys.forEach(key => localStorage.removeItem(key))
    try {
      const wrapper = mountSwitcher()
      usePageStore().plainBoard = true
      await wrapper.get('.rail-fold').trigger('click')
      expect(wrapper.get('.rail-fold').attributes('aria-expanded')).toBe('false')
      expect(wrapper.get('[data-page-switch="calendar"]').attributes('title')).toBe('日历')
      wrapper.unmount()

      const next = mountSwitcher()
      expect(usePageStore().compactNav).toBe(true)
      expect(usePageStore().plainBoard).toBe(true)
      await next.get('.rail-fold').trigger('click')
      expect(next.get('.rail-fold').attributes('aria-expanded')).toBe('true')
      expect(usePageStore().plainBoard).toBe(true)
      next.unmount()
    } finally {
      keys.forEach(key => localStorage.removeItem(key))
    }
  })

  it('侧栏齿轮进入设置页，能直接切到日历页', async () => {
    setActivePinia(createPinia())
    const page = usePageStore()
    const wrapper = mount(PageSwitcher)
    page.goResources()
    await wrapper.find('[data-settings-open]').trigger('click')
    expect(page.currentPage).toBe('settings')
    expect(wrapper.find('[data-settings-open]').classes()).toContain('is-active')
    await wrapper.find('[data-page-switch="calendar"]').trigger('click')
    expect(page.currentPage).toBe('calendar')
    wrapper.unmount()
  })
})
