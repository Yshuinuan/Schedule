import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { useGuideStore } from '../../src/renderer/stores/guide'
import { usePageStore } from '../../src/renderer/stores/page'
import { searchTopics, topics } from '../../src/renderer/guide/topics'
import GuideManual from '../../src/renderer/guide/GuideManual.vue'
import GuideTour from '../../src/renderer/guide/GuideTour.vue'

describe('教程与手册', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('首次显示、跳过后不再弹出，手动重播回到原页面', () => {
    const guide = useGuideStore()
    guide.start()
    expect(guide.mode).toBe('tour')
    guide.close()
    setActivePinia(createPinia())
    const next = useGuideStore()
    next.start()
    expect(next.mode).toBeNull()
    const page=usePageStore()
    page.goCalendar()
    page.openSettings()
    next.tour()
    expect(page.currentPage).toBe('board')
    next.close()
    expect(page.currentPage).toBe('settings')
    page.closeSettings()
    expect(page.currentPage).toBe('calendar')
  })

  it('练习可以跳过交互，完成时不创建正式事项', async () => {
    const guide=useGuideStore()
    guide.start()
    const wrapper=mount(GuideTour)
    try {
      await wrapper.get('[data-tour-next]').trigger('click')
      await wrapper.get('input').setValue('示例内容不保存')
      await wrapper.get('input').trigger('keydown',{key:'Enter'})
      expect(wrapper.get('[data-practice]').text()).toContain('示例内容不保存')
      for (let n=0;n<5;n++) await wrapper.get('[data-tour-next]').trigger('click')
      expect(guide.mode).toBeNull()
      expect(JSON.stringify(localStorage)).not.toContain('示例内容不保存')
    } finally { wrapper.unmount() }
  })

  it('每篇均有本地配图、操作步骤和唯一标识', () => {
    expect(new Set(topics.map(t=>t.id)).size).toBe(topics.length)
    for (const t of topics) {
      expect(t.image,t.id).toBeTruthy()
      expect(t.image).not.toMatch(/^https?:/)
      expect(t.steps.length).toBeGreaterThan(1)
    }
  })

  it.each([['拖错了','return'],['找不到便签','lost'],['怎么改日期','dates'],['如何使用番茄钟','timer'],
    ['关联资源','attach'],['文件导出','export'],['课表识别','courses'],['修改重复日期','rule'],['DDL','deadline']])(
    '用日常问题查找 %s', (query,id) => {
      expect(searchTopics(query)[0]?.id).toBe(id)
    },
  )
  it('手册从当前功能开始，搜索和放大后可清空查询', async()=>{
    useGuideStore().manual('courses')
    const wrapper=mount(GuideManual)
    try {
      expect(wrapper.get('h2').text()).toContain('课表')
      await wrapper.get('input').setValue('拖错了')
      await wrapper.get('[data-help-image]').trigger('click')
      expect(wrapper.emitted('zoom')?.[0]).toEqual([searchTopics('拖错了')[0].image])
      await wrapper.get('input').setValue('无匹配xyz')
      expect(wrapper.text()).toContain('没有找到')
      await wrapper.get('.reset').trigger('click')
      expect(wrapper.find('[data-article]').exists()).toBe(true)
    } finally {wrapper.unmount()}
  })
})
