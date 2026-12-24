import { it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { makeFixedEvent } from './testDoubles'
import { calendarDataSource } from '../../src/renderer/data'
import { layoutConcurrent } from '../../src/renderer/lib/calendar'
import EventFormDialog from '../../src/renderer/components/EventFormDialog.vue'
import CourseDialog from '../../src/renderer/components/CourseDialog.vue'
import { useCalendarStore } from '../../src/renderer/stores/calendar'

const draft = { title:'测试课', weekday:3, weeks:'5', first:3, last:4, teacher:'教师甲', location:'B101', start:'', end:'' }

it('同时开始的课程与原有日程并列显示，紧接其后的课不分栏', () => {
  const blocks = [10,10,12].map(topPercent => ({event:makeFixedEvent({}),topPercent,heightPercent:2}))
  expect(layoutConcurrent(blocks).map(b=>[b.lane,b.laneCount])).toEqual([[0,2],[1,2],[0,1]])
})

it('用文字新增课程，直到确认预览才交给导入服务', async () => {
  setActivePinia(createPinia())
  const store = useCalendarStore()
  const recognize = vi.spyOn(store,'recognizeCourses').mockResolvedValue({monday:'2026-09-14', courses:[draft]})
  const save = vi.spyOn(store,'importCourses').mockResolvedValue({inserted:1,skipped:0,firstDay:'2026-10-14'})
  const wrapper = mount(CourseDialog,{ global:{ stubs:{ teleport:true } } })
  await wrapper.get('.grow').setValue('第5周周三3到4节测试课')
  await wrapper.get('.tools .dark').trigger('click')
  await flushPromises()
  expect(recognize).toHaveBeenCalledOnce()
  await wrapper.get('footer .dark').trigger('click')
  expect(wrapper.get('.dates').text()).toContain('2026-10-14')
  expect(save).not.toHaveBeenCalled()
  await wrapper.get('footer .yellow').trigger('click')
  await flushPromises()
  expect(save).toHaveBeenCalledOnce()
  wrapper.unmount()
  localStorage.clear()
})

it('AI 试改根据教学周和节次换算日期与时间，只在保存时提交当前课次', async () => {
  const original = calendarDataSource.recognizeCourses
  calendarDataSource.recognizeCourses = vi.fn(async () => ({monday:'',courses:[draft]}))
  const event = makeFixedEvent({ eventDay:'2026-09-14',allDay:false,startLocal:'2026-09-14T08:00',endLocal:'2026-09-14T09:30' })
  event.course = { week:1, teacher:'教师甲', location:'A101' }
  const wrapper = mount(EventFormDialog,{props:{event, saving:false,error:null}})
  try {
    await wrapper.get('.course-change input').setValue('改到第5周周三3、4节，B101')
    await wrapper.get('.course-change button').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('save')).toBeUndefined()
    await wrapper.get('[data-event-save]').trigger('click')
    expect(wrapper.emitted('save')?.[0][0]).toMatchObject({
      id:event.id, startLocal:'2026-10-14T09:45',endLocal:'2026-10-14T11:15',course:{week:5,location:'B101'},
    })
  } finally {
    wrapper.unmount()
    calendarDataSource.recognizeCourses = original
  }
})
