import { expect, it, vi } from 'vitest'
import { courseImportSchema, parseWeeks, resolveCourse, defaultPeriods } from '../../../src/shared/courses'
import { createTempDatabase } from '../helpers/database'
import { importCourses } from '../../../src/main/services/courseService'
import { createCalendarService } from '../../../src/main/services/calendarService'
import { recognizeCourses } from '../../../src/main/services/ai/courseVision'

const monday = '2026-09-14'
const draft = { title: '测试课', weeks: '1-3单,4-8', first: 1, last: 4, start: '', end: '', teacher: '教师甲', location: 'A101', weekday: 7 }
const row = resolveCourse(draft, defaultPeriods)

it('识别大小周、跨节休息及自定义钟点，拒绝异常范围和周一起始日期错误', () => {
  expect(parseWeeks('第1～3(单),4~8周')).toEqual([1,3,4,5,6,7,8])
  expect(parseWeeks('2-8双，6,10')).toEqual([2,4,6,8,10])
  expect(parseWeeks('1-5,9-3')).toEqual([])
  expect(parseWeeks('1-54')).toEqual([])
  expect(row).toMatchObject({ start: '08:00', end: '11:15' })
  expect(resolveCourse({ ...draft, start:'10:00', end:'12:00' }, defaultPeriods).start).toBe('10:00')
  expect(courseImportSchema.safeParse({ monday:'2026-09-15', rows:[row] }).success).toBe(false)
})

it('批量导入和重放、周日跨年、单次编辑与删除保留其他课次，错误批次不写入', async () => {
  const temp = await createTempDatabase()
  try {
    const db = temp.db
    const calendar = createCalendarService({ db })
    const input = { monday, rows:[row, { ...row, weeks:'2,16', teacher:'教师乙' }] }
    const read = () => calendar.range({ startDay:monday, endDay:'2027-01-04' }).events
    expect(() => importCourses(db,{ monday, rows:[row,{ ...row,weeks:'4-1' }] })).toThrow()
    expect(read()).toHaveLength(0)
    expect(importCourses(db,input)).toEqual({ inserted:9, skipped:0, firstDay:'2026-09-20' })
    expect(importCourses(db,input)).toMatchObject({ inserted:0, skipped:9 })
    const events = read()
    expect(events[8]).toMatchObject({ eventDay:'2027-01-03', course:{ week:16, teacher:'教师乙' } })
    const event = events[1]
    calendar.saveEvent({ ...event, expectedVersion:event.version, course:{ week:2, location:'B202', teacher:'新教师' } })
    expect(read()[1].course?.location).toBe('B202')
    expect(read()[0].course?.location).toBe('A101')
    calendar.deleteEvent({id:events[0].id,expectedVersion:1})
    expect(read()).toHaveLength(8)
  } finally { temp.cleanup() }
})

it('识别仅发送当前输入，文字请求不携带图片，响应截断不重试、不暴露密钥', async () => {
  const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => Response.json({ choices:[
    { finish_reason:'stop', message:{ content: JSON.stringify({ monday, courses:[draft] }) } },
  ] }))
  const image = 'data:image/jpeg;base64,YQ=='
  expect((await recognizeCourses({image},'test',send)).courses[0]).toMatchObject(draft)
  expect(String(send.mock.calls[0][1]?.body)).toContain('image_url')
  await recognizeCourses({instruction:'周日第三节'},'test',send)
  expect(String(send.mock.calls[1][1]?.body)).not.toContain('image_url')
  const broken = vi.fn(async () => Response.json({ choices:[{finish_reason:'length'}] }))
  await expect(recognizeCourses({image},'test',broken)).rejects.toThrow('不完整')
  expect(broken).toHaveBeenCalledOnce()
  await expect(recognizeCourses({image},null,send)).rejects.toThrow('API Key')
  await expect(recognizeCourses({image},'test',async () => new Response('private',{status:401}))).rejects.toThrow('401')
})
