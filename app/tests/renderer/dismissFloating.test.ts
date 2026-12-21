import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import App from '../../src/renderer/App.vue'
import CreateNoteDialog from '../../src/renderer/components/CreateNoteDialog.vue'
import EventFormDialog from '../../src/renderer/components/EventFormDialog.vue'
import AddUrlDialog from '../../src/renderer/components/AddUrlDialog.vue'
import BlockTaskPicker from '../../src/renderer/components/BlockTaskPicker.vue'
import DocumentDialog from '../../src/renderer/components/DocumentDialog.vue'
import DocumentReferenceDialog from '../../src/renderer/components/DocumentReferenceDialog.vue'
import ResourceDeleteDialog from '../../src/renderer/components/ResourceDeleteDialog.vue'
import ResourceLinkPicker from '../../src/renderer/components/ResourceLinkPicker.vue'
import { useBoardStore } from '../../src/renderer/stores/board'
import { useCalendarStore } from '../../src/renderer/stores/calendar'
import { TEST_DAY, makeDocument, makeFixedEvent, makePlanBlock, makeResource } from './testDoubles'

const base = { saving: false, error: null }
const dialogCases = [
  ['新建', 'cancel', () => mount(CreateNoteDialog, { props: { ...base, boardDay: TEST_DAY } })],
  ['日程', 'cancel', () => mount(EventFormDialog, { props: { ...base, event: makeFixedEvent() } })],
  ['网址', 'close', () => mount(AddUrlDialog, { props: base })],
  ['选择任务', 'cancel', () => mount(BlockTaskPicker, { props: {
    ...base, candidates: [], loadingCandidates: false,
    selection: { startLocal: TEST_DAY + 'T10:00', endLocal: TEST_DAY + 'T11:00' },
  } })],
  ['文档', 'close', () => mount(DocumentDialog, { props: {
    ...base, document: makeDocument(), revisions: [], readonly: false, readonlyReason: '',
    stale: false, hint: null, resetToken: 0,
  } })],
  ['引用文档', 'cancel', () => mount(DocumentReferenceDialog, { props: {
    ...base, initialDay: TEST_DAY, title: '测试', hint: '', confirmLabel: '引用',
  } })],
  ['删除资源', 'close', () => mount(ResourceDeleteDialog, { props: {
    ...base, resource: makeResource(), loading: false, links: [], docCardDays: [], conflictMessage: null,
  } })],
  ['关联资源', 'close', () => mount(ResourceLinkPicker, { props: {
    ...base, resource: makeResource(), mode: 'link', targets: [], loading: false,
  } })],
] as const

describe('浮窗外的空白区域', () => {
  it.each(dialogCases)('%s 仅点遮罩取消，保存中不关，不确认操作', async (_, action, create) => {
    const dialog = create()
    const overlay = dialog.get('[class$="__overlay"]')
    await dialog.get('[role="dialog"]').trigger('click')
    expect(dialog.emitted(action)).toBeUndefined()
    await dialog.setProps({ saving: true })
    await overlay.trigger('click')
    expect(dialog.emitted(action)).toBeUndefined()
    await dialog.setProps({ saving: false })
    await overlay.trigger('click')
    expect(dialog.emitted(action)).toHaveLength(1)
    for (const write of ['submit', 'save', 'confirm', 'delete', 'unlink']) {
      expect(dialog.emitted(write)).toBeUndefined()
    }
    dialog.unmount()
  })

  it('日程正在关联便签时，点击遮罩不丢失进度', async () => {
    const dialog = mount(EventFormDialog, { props: { ...base, event: makeFixedEvent(), linkedNotesSaving: true } })
    await dialog.get('.event-dialog__overlay').trigger('click')
    expect(dialog.emitted('cancel')).toBeUndefined()
    dialog.unmount()
  })

  it('只关最上层，点击浮窗内部及拖动不会收起，AI 草稿保留', async () => {
    setActivePinia(createPinia())
    const app = mount(App)
    await flushPromises()
    const board = useBoardStore()
    const surface = app.get('[data-board-canvas]')
    await app.get('[data-tray-drop-target]').trigger('click')
    await app.get('.note-tray').trigger('click')
    await app.get('[data-ai-entry]').trigger('click')
    await app.get('[data-ai-input]').setValue('未发送')
    await app.get('[data-ai-panel]').trigger('click')
    await surface.trigger('pointerdown', { button: 0, clientX: 10, clientY: 20 })
    await surface.trigger('pointermove', { clientX: 30, clientY: 20 })
    await surface.trigger('click', { detail: 1 })
    expect(app.get('[data-ai-entry]').attributes('aria-expanded')).toBe('true')
    await surface.trigger('click')
    expect(app.get('[data-ai-entry]').attributes('aria-expanded')).toBe('false')
    expect((app.get('[data-ai-input]').element as HTMLTextAreaElement).value).toBe('未发送')
    expect(board.trayOpen).toBe(true)

    await app.get('[data-board-dock] button').trigger('click')
    await app.get('.create-dialog__overlay').trigger('click')
    expect(board.createOpen).toBe(false)
    expect(board.trayOpen).toBe(true)
    board.detailOpen = true
    await app.vm.$nextTick()
    await surface.trigger('click')
    expect(board.detailOpen).toBe(false)
    expect(board.trayOpen).toBe(true)
    await surface.trigger('pointerdown', { button: 0, clientX: 10, clientY: 20 })
    await surface.trigger('click', { detail: 1, clientX: 10, clientY: 20 })
    expect(board.trayOpen).toBe(false)
    app.unmount()
  })

  it('日历空白只取消时间块详情，不确认删除', async () => {
    setActivePinia(createPinia())
    const app = mount(App)
    await app.get('[data-page-switch="calendar"]').trigger('click')
    await flushPromises()
    const calendar = useCalendarStore()
    calendar.openBlockPanel(makePlanBlock())
    await app.vm.$nextTick()
    await app.get('[data-block-delete]').trigger('click')
    expect(calendar.blockPanelOpen).toBe(true)
    await app.get('[data-week-day]').trigger('click')
    expect(calendar.blockPanelOpen).toBe(false)
    app.unmount()
  })
})
