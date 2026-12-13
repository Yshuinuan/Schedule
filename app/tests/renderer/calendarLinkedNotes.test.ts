import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useCalendarStore } from '../../src/renderer/stores/calendar'
import { FakeCalendarSource, TEST_DAY, makeFixedEvent, makeItem } from './testDoubles'

function setup() {
  setActivePinia(createPinia())
  const store = useCalendarStore()
  const source = new FakeCalendarSource()
  store.setSource(source)
  const event = makeFixedEvent({ id: 'event-1', eventDay: TEST_DAY })
  store.openEditor(event)
  return { store, source, event }
}

describe('calendar store：联建便签', () => {
  it('打开编辑后查列表；新建收入便签框并刷新；解除只断关联', async () => {
    const { store, source } = setup()
    source.linkedNotesResult = [makeItem({ id: 'n1', kind: 'plain' })]
    await store.loadLinkedNotes('event-1')
    expect(source.lastLinkedNotesInput).toEqual({ eventId: 'event-1' })
    expect(store.linkedNotes.map((note) => note.id)).toEqual(['n1'])

    const created = await store.createLinkedNote({ kind: 'task', title: '整理资料', bodyMd: '' })
    expect(created).toBe(true)
    expect(source.lastCreateLinkedNoteInput).toEqual({
      eventId: 'event-1',
      kind: 'task',
      title: '整理资料',
      bodyMd: '',
    })
    expect(source.calls.createLinkedNote).toBe(1)
    expect(store.linkedNotesSavedToken).toBe(1)

    const note = store.linkedNotes[0]
    expect(note).toBeDefined()
    await store.unlinkLinkedNote(note?.id ?? '')
    expect(source.lastUnlinkNoteInput?.eventId).toBe('event-1')
    expect(source.calls.unlinkNote).toBe(1)
  })

  it('新建失败保留原因；关闭编辑清空列表', async () => {
    const { store, source } = setup()
    source.createLinkedNote = async () => {
      throw new Error('任务标题不能为空')
    }
    expect(await store.createLinkedNote({ kind: 'task', title: '', bodyMd: '' })).toBe(false)
    expect(store.linkedNotesError).toBe('任务标题不能为空')
    store.closeEditor()
    expect(store.linkedNotes).toEqual([])
    expect(store.linkedNotesError).toBeNull()
  })

  it('删除日程不调用 unlinkNote（便签本体保留）', async () => {
    const { store, source, event } = setup()
    expect(await store.deleteEvent(event)).toBe(true)
    expect(source.calls.deleteEvent).toBe(1)
    expect(source.calls.unlinkNote).toBe(0)
  })
})
