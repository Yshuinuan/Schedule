import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { resourceDataSource } from '../../src/renderer/data'
import NoteResourcePicker from '../../src/renderer/components/NoteResourcePicker.vue'
import { makeResource } from './testDoubles'

describe('便签资源浮窗', () => {
  it('未关联和已关联均可导出，取消没有成功提示，导出不修改关联', async () => {
    const file = makeResource({ id:'sample', kind:'file', name:'笔记.pdf' })
    const save = vi.spyOn(resourceDataSource, 'export').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const wrapper = mount(NoteResourcePicker, {props:{choices:[file],linked:[],loading:false,saving:false,error:null}})
    try {
      await wrapper.get('[data-resource-export]').trigger('click')
      await flushPromises()
      expect(wrapper.text()).not.toContain('已导出')
      await wrapper.setProps({linked:[file]})
      await wrapper.get('[data-linked-only]').trigger('click')
      await wrapper.get('[data-resource-export]').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('已导出「笔记.pdf」')
      expect(save.mock.calls).toEqual([[{resourceId:'sample'}],[{resourceId:'sample'}]])
      expect(wrapper.emitted('link')).toBeUndefined()
      expect(wrapper.emitted('unlink')).toBeUndefined()
    } finally {
      wrapper.unmount()
      save.mockRestore()
    }
  })
  it('按类型、名称、网址搜索并分页，可连续关联、打开、解除', async () => {
    const url = makeResource({ id: 'url', kind: 'url', name:'课程网站', canonicalUrl:'https://demo.example.edu/course' })
    const choices = Array.from({ length: 24 }, (_, i) => makeResource({ id:String(i), name:'文件' + i }))
    const wrapper = mount(NoteResourcePicker, {props:{choices:[...choices, url], linked:[], loading:false, saving:false, error:null}})
    expect(wrapper.findAll('article')).toHaveLength(12)
    await wrapper.get('footer button:last-child').trigger('click')
    expect(wrapper.get('article').attributes('data-resource-id')).toBe('12')
    await wrapper.get('[data-kind=url]').trigger('click')
    expect(wrapper.findAll('article')).toHaveLength(1)
    await wrapper.get('input').setValue('EXAMPLE 课程')
    await wrapper.get('.link').trigger('click')
    expect(wrapper.emitted('link')).toEqual([['url']])
    await wrapper.setProps({linked:[url]})
    await wrapper.get('[data-linked-only]').trigger('click')
    await wrapper.get('.open').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['url']])
    await wrapper.get('.unlink').trigger('click')
    expect(wrapper.emitted('unlink')).toEqual([['url']])
    await wrapper.setProps({linked:[]})
    expect(wrapper.find('article').exists()).toBe(false)
    wrapper.unmount()
  })
})
