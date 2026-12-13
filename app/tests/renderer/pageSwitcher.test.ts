import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import PageSwitcher from '../../src/renderer/components/PageSwitcher.vue'
import { usePageStore } from '../../src/renderer/stores/page'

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

  it('标签作为 tooltip 存在（白板/日历/资源库/设置）', () => {
    const wrapper = mountSwitcher()
    const labels = wrapper.findAll('.page-switcher__label').map((label) => label.text())
    expect(labels).toEqual(['白板', '日历', '资源库', '设置'])
    wrapper.unmount()
  })

  it('右齿轮进入独立设置页，点主页恢复原页', async () => {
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
