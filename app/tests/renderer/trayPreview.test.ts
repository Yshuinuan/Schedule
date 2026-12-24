import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import App from '../../src/renderer/App.vue'
import { useBoardStore } from '../../src/renderer/stores/board'

describe('拖回便签框的预览', () => {
  it('从大便签边角抓起，缩小后露出按钮，移出时按原抓取点恢复', async () => {
    setActivePinia(createPinia())
    const app = mount(App, { attachTo: document.body })
    try {
      await flushPromises()
      const board = useBoardStore()
      await board.createPlainNote('缩小预览', { x: 0.3, y: 0.2 })
      const card = board.cards[0]
      const slot = app.get<HTMLElement>('.board__card-slot').element
      const target = app.get('[data-tray-drop-target]')
      board.beginDrag({
        kind: 'board', card, item: board.itemFor(card.itemId!),
        sizePx: { width: 460, height: 300 }, grab: { x: 8, y: 290 },
        pointer: { x: 280, y: 720 }, drop: null, overTray: true, overDock: true,
      })
      await nextTick()
      expect(target.classes()).toContain('is-drop-target')
      expect(slot.style.translate).toBe('272px 430px')
      expect(slot.style.transform).toBe('translate(-38px, 174px) scale(0.2)')
      board.updateDrag({ pointer: { x: 600, y: 400 }, overTray: false, overDock: false })
      await nextTick()
      expect(target.classes()).not.toContain('is-drop-target')
      expect(slot.style.transform).toBe('')
      expect(slot.style.translate).toBe('592px 110px')
      board.endDrag()
      await nextTick()
      expect(slot.style.translate).toBe('')
      expect(app.get('.board__card-slot').element).toBe(slot)
    } finally {
      app.unmount()
    }
  })
})
