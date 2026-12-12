import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import EventFormDialog from '../../src/renderer/components/EventFormDialog.vue'
import { makeFixedEvent } from './testDoubles'

const EVENT = makeFixedEvent({
  id: 'event-1',
  title: '组会',
  eventDay: '2026-12-10',
  allDay: false,
  startLocal: '2026-12-10T14:00',
  endLocal: '2026-12-10T15:30',
  version: 3,
})

function mountDialog(overrides: { saving?: boolean; error?: string | null } = {}) {
  return mount(EventFormDialog, {
    props: {
      event: EVENT,
      saving: overrides.saving ?? false,
      error: overrides.error ?? null,
    },
  })
}

describe('EventFormDialog：编辑既有日程', () => {
  it('回填名称/日期/起止时分；标题明确是「编辑日程」（Q22）', () => {
    const wrapper = mountDialog()
    expect(wrapper.find('[data-event-dialog-title]').text()).toBe('编辑日程')
    expect((wrapper.find('[data-event-title]').element as HTMLInputElement).value).toBe('组会')
    expect((wrapper.find('[data-event-day]').element as HTMLInputElement).value).toBe('2026-12-10')
    expect((wrapper.find('[data-event-start]').element as HTMLInputElement).value).toBe('14:00')
    expect((wrapper.find('[data-event-end]').element as HTMLInputElement).value).toBe('15:30')
    wrapper.unmount()
  })

  it('名称空/结束早于开始 → 保存禁用并给原因', async () => {
    const wrapper = mountDialog()
    await wrapper.find('[data-event-title]').setValue('   ')
    expect(wrapper.find('[data-event-error="title"]').text()).toBe('日程名称不能为空')
    expect(wrapper.find('[data-event-save]').attributes('disabled')).toBeDefined()

    await wrapper.find('[data-event-title]').setValue('组会')
    await wrapper.find('[data-event-end]').setValue('13:00')
    expect(wrapper.find('[data-event-error="end"]').text()).toBe('结束时间必须晚于开始时间')
    expect(wrapper.find('[data-event-save]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('全天开关隐藏时分，保存 payload 带 id/expectedVersion 且 start/end 为 null', async () => {
    const wrapper = mountDialog()
    await wrapper.find('[data-event-allday]').setValue(true)
    expect(wrapper.find('[data-event-start]').exists()).toBe(false)
    expect(wrapper.find('[data-event-end]').exists()).toBe(false)
    await wrapper.find('[data-event-save]').trigger('click')
    expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({
      id: 'event-1',
      expectedVersion: 3,
      eventDay: '2026-12-10',
      title: '组会',
      allDay: true,
      startLocal: null,
      endLocal: null,
    })
    wrapper.unmount()
  })

  it('改期只改日期：payload 带 id + 新日期', async () => {
    const wrapper = mountDialog()
    await wrapper.find('[data-event-day]').setValue('2026-12-11')
    await wrapper.find('[data-event-save]').trigger('click')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({
      id: 'event-1',
      expectedVersion: 3,
      eventDay: '2026-12-11',
      startLocal: '2026-12-11T14:00',
      endLocal: '2026-12-11T15:30',
    })
    wrapper.unmount()
  })

  it('删除需二次确认：取消不发 delete，确认后发出 delete', async () => {
    const wrapper = mountDialog()
    expect(wrapper.find('[data-event-delete-confirm]').exists()).toBe(false)
    await wrapper.find('[data-event-delete]').trigger('click')
    expect(wrapper.find('[data-event-delete-confirm-text]').text()).toContain('删除这一次日程')
    await wrapper.find('[data-event-delete-cancel]').trigger('click')
    expect(wrapper.emitted('delete')).toBeUndefined()
    await wrapper.find('[data-event-delete]').trigger('click')
    await wrapper.find('[data-event-delete-confirm-yes]').trigger('click')
    expect(wrapper.emitted('delete')).toHaveLength(1)
    wrapper.unmount()
  })

  it('保存中禁用保存/删除；外部错误（含 STALE 提示）就地显示', () => {
    const wrapper = mountDialog({ saving: true, error: '日程已在别处更新，已刷新' })
    expect(wrapper.find('[data-event-save]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-event-delete]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-event-error="save"]').text()).toBe('日程已在别处更新，已刷新')
    wrapper.unmount()
  })

  it('Esc 取消', async () => {
    const wrapper = mountDialog()
    wrapper.find('[data-event-dialog]').element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    wrapper.unmount()
  })

  it('重复日程实例：提供「跳过这一次」并二次确认；普通日程没有该入口', async () => {
    const wrapper = mount(EventFormDialog, {
      props: {
        event: { ...EVENT, seriesId: 'series-1', originDay: '2026-12-07' },
        saving: false,
        error: null,
      },
    })
    expect(wrapper.find('[data-event-series-hint]').exists()).toBe(true)
    expect(wrapper.find('[data-event-skip]').exists()).toBe(true)
    await wrapper.find('[data-event-skip]').trigger('click')
    expect(wrapper.find('[data-event-skip-confirm-text]').text()).toContain('其它日期不受影响')
    await wrapper.find('[data-event-skip-cancel]').trigger('click')
    expect(wrapper.emitted('skip')).toBeUndefined()
    await wrapper.find('[data-event-skip]').trigger('click')
    await wrapper.find('[data-event-skip-confirm-yes]').trigger('click')
    expect(wrapper.emitted('skip')).toHaveLength(1)
    wrapper.unmount()

    const normal = mountDialog()
    expect(normal.find('[data-event-skip]').exists()).toBe(false)
    normal.unmount()
  })
})
