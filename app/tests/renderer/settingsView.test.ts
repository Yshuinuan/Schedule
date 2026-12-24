import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import SettingsView from '../../src/renderer/views/SettingsView.vue'
import { useAiStore } from '../../src/renderer/stores/ai'
import { useBackgroundStore } from '../../src/renderer/stores/background'
import { usePageStore } from '../../src/renderer/stores/page'
import {
  FakeAiSource,
  FakeBackgroundSource,
  makeMemory,
  makeZonePreset,
} from './testDoubles'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function setup(options: { defaultPresetId?: string | null } = {}) {
  setActivePinia(createPinia())
  const background = useBackgroundStore()
  const ai = useAiStore()
  const page = usePageStore()
  const bgSource = new FakeBackgroundSource()
  bgSource.presetsResult = [makeZonePreset({ id: 'preset-1', name: '周计划' })]
  bgSource.settingsResult.defaultPresetId = options.defaultPresetId ?? null
  background.setSource(bgSource)
  const aiSource = new FakeAiSource()
  aiSource.stateResult = {
    ...aiSource.stateResult,
    memories: [makeMemory({ id: 'mem-1', text: '每天先做最重要的事', topic: '习惯' })],
  }
  ai.setSource(aiSource)
  const wrapper = mount(SettingsView, { attachTo: document.body })
  await flush()
  await flush()
  await flush()
  return { wrapper, background, ai, page, bgSource, aiSource }
}

describe('SettingsView：常规', () => {
  it('关闭到托盘默认关闭，可以即时切换', async () => {
    const { wrapper, bgSource } = await setup()
    await wrapper.get('[data-settings-category=general]').trigger('click')
    const toggle = wrapper.get<HTMLInputElement>('[data-close-to-tray]')
    expect(toggle.element.checked).toBe(false)
    await toggle.setValue(true)
    await flush()
    expect(bgSource.trayEnabled).toBe(true)
    await toggle.setValue(false)
    await flush()
    expect(bgSource.trayEnabled).toBe(false)
    wrapper.unmount()
  })
})

describe('SettingsView：白板默认分区', () => {
  it('列表/预览/保存默认预设；返回恢复原页面', async () => {
    const { wrapper, bgSource, page } = await setup()
    page.currentPage = 'calendar'
    page.openSettings()
    await flush()
    expect(wrapper.find('[data-settings-page]').exists()).toBe(true)
    expect(wrapper.find('[data-default-preset]').element).toBeDefined()
    const select = wrapper.find('[data-default-preset]')
    await select.setValue('preset-1')
    expect(wrapper.find('[data-default-preset-preview]').findAll('.settings__preview-zone')).toHaveLength(1)
    await wrapper.find('[data-default-save]').trigger('click')
    await flush()
    expect(bgSource.calls.setDefaultPreset).toBe(1)
    expect(bgSource.settingsResult.defaultPresetId).toBe('preset-1')
    expect(wrapper.find('[data-default-preset-notice]').text()).toContain('用于新建白板')

    await wrapper.find('[data-settings-back]').trigger('click')
    expect(page.currentPage).toBe('calendar')
    wrapper.unmount()
  })

  it('保存失败保留选择并显示原因，可重试', async () => {
    const { wrapper, bgSource } = await setup()
    await wrapper.find('[data-default-preset]').setValue('preset-1')
    bgSource.setDefaultPreset = async () => {
      throw new Error('数据库忙')
    }
    await wrapper.find('[data-default-save]').trigger('click')
    await flush()
    expect(wrapper.find('[data-default-preset-error]').text()).toBe('数据库忙')
    expect((wrapper.find('[data-default-preset]').element as HTMLSelectElement).value).toBe('preset-1')
    wrapper.unmount()
  })
})

describe('SettingsView：AI 长期记忆', () => {
  it('列表/添加/编辑/删除/清空二次确认与计数', async () => {
    const { wrapper, ai, aiSource } = await setup()
    await wrapper.find('[data-settings-category="ai"]').trigger('click')
    expect(wrapper.findAll('[data-memory-row]')).toHaveLength(1)
    expect(wrapper.find('[data-memory-content]').text()).toContain('每天先做最重要的事')

    await wrapper.find('[data-memory-text]').setValue('先写周报再处理邮件')
    await wrapper.find('[data-memory-topic]').setValue('工作习惯')
    await wrapper.find('[data-memory-add]').trigger('click')
    await flush()
    expect(aiSource.calls.memoryAdd).toBe(1)
    expect(aiSource.lastMemoryAddInput).toEqual({ text: '先写周报再处理邮件', topic: '工作习惯' })
    expect(ai.memories).toHaveLength(2)
    expect((wrapper.find('[data-memory-text]').element as HTMLTextAreaElement).value).toBe('')

    await wrapper.find('[data-memory-edit]').trigger('click')
    await wrapper.find('[data-memory-edit-input]').setValue('每天先做三件最重要的事')
    await wrapper.find('[data-memory-edit-save]').trigger('click')
    await flush()
    expect(aiSource.calls.memoryUpdate).toBe(1)
    expect(ai.memories[0]?.text).toBe('每天先做三件最重要的事')

    await wrapper.find('[data-memory-remove]').trigger('click')
    await flush()
    expect(aiSource.calls.memoryRemove).toBe(1)
    expect(ai.memories).toHaveLength(1)

    await wrapper.find('[data-memory-clear]').trigger('click')
    expect(wrapper.find('[data-memory-clear-confirm]').text()).toContain('1 条长期记忆')
    expect(aiSource.calls.memoryClear).toBe(0)
    await wrapper.find('[data-memory-clear-yes]').trigger('click')
    await flush()
    expect(aiSource.calls.memoryClear).toBe(1)
    expect(wrapper.find('[data-memory-empty]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('空输入就地提示；失败保留输入', async () => {
    const { wrapper, aiSource } = await setup()
    await wrapper.find('[data-settings-category="ai"]').trigger('click')
    await wrapper.find('[data-memory-add]').trigger('click')
    expect(wrapper.find('[data-memory-error]').text()).toBe('记忆内容不能为空')
    expect(aiSource.calls.memoryAdd).toBe(0)

    aiSource.memoryAdd = async () => {
      throw new Error('写入失败')
    }
    await wrapper.find('[data-memory-text]').setValue('保留这段输入')
    await wrapper.find('[data-memory-add]').trigger('click')
    await flush()
    expect(wrapper.find('[data-memory-error]').text()).toBe('写入失败')
    expect((wrapper.find('[data-memory-text]').element as HTMLTextAreaElement).value).toBe('保留这段输入')
    wrapper.unmount()
  })
})
