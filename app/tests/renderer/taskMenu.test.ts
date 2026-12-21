import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import App from '../../src/renderer/App.vue'
import { useBoardStore } from '../../src/renderer/stores/board'

describe('白板任务快捷菜单', () => {
  it('箭头与右键共用菜单，先选属性再展开，保存后纸面同步', async () => {
    setActivePinia(createPinia())
    const app = mount(App, { attachTo: document.body })
    try {
      await flushPromises()
      const board = useBoardStore()
      await board.createPlainNote('普通纸面', { x: 0.23, y: 0.15 })
      await board.createTask({ title: '交报告', priority: 1, dueDay: board.currentDay }, { x: 0.5, y: 0.1 })
      await flushPromises()
      const note = app.get('.board__card-slot .note--plain')
      await note.trigger('contextmenu')
      expect(note.find('button').exists()).toBe(false)
      expect(app.find('[data-task-menu]').exists()).toBe(false)
      const task = app.get('.board__card-slot .note--task')
      await task.get('[data-task-expand]').trigger('click')
      expect(app.find('[data-detail-panel]').exists()).toBe(false)
      expect(app.findAll('[data-task-option]').map(row => row.attributes('data-task-option'))).toEqual([
        '优先级', '期限', '关联资源', '安排到日历', '状态', '记录投入', '复盘',
      ])
      await app.get('[data-task-option="优先级"]').trigger('click')
      await flushPromises()
      expect(app.find('[data-task-menu]').exists()).toBe(false)
      expect(app.find('[data-detail-resources]').exists()).toBe(false)
      expect(app.find('[data-detail-deadline]').exists()).toBe(false)
      await app.get('[data-priority="3"]').trigger('click')
      await flushPromises()
      expect(task.get('[data-attr=priority]').text()).toContain('高')
      expect(task.get('[data-attr=due]').text()).toContain(board.currentDay.slice(5).replace('-', '/'))
      await app.get('[data-detail-close]').trigger('click')
      await task.trigger('contextmenu', { clientX: 30, clientY: 10 })
      await app.get('[data-task-option="期限"]').trigger('click')
      await flushPromises()
      expect(app.find('[data-detail-deadline-input]').exists()).toBe(true)
      expect(app.find('[data-priority]').exists()).toBe(false)
      await app.get('[data-detail-close]').trigger('click')
      await task.get('[data-task-expand]').trigger('click')
      await app.get('[data-task-menu]').trigger('keydown', { key: 'Escape' })
      expect(app.find('[data-task-menu]').exists()).toBe(false)
      await task.get('[data-status-circle]').trigger('click')
      await flushPromises()
      await app.get('.task-detail__actions button').trigger('click')
      await flushPromises()
      expect(app.get('[data-detail-panel]').attributes('aria-label')).toBe('记录投入')
      await app.get('[data-detail-close]').trigger('click')
      await task.get('[data-status-circle]').trigger('click')
      await flushPromises()
      await app.get('[data-action=complete]').trigger('click')
      await flushPromises()
      expect(app.get('[data-detail-panel]').attributes('aria-label')).toBe('完成总结')
      await app.get('[aria-label="总结或感想"]').setValue('总结示例')
      await app.get('.reflection button').trigger('click')
      await flushPromises()
      await task.get('.paper-review').trigger('click')
      await flushPromises()
      expect(app.get('[data-work-logs]').text()).toContain('总结示例')
    } finally {
      app.unmount()
    }
  })
})
