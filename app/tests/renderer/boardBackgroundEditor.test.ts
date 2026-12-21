import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import BoardBackgroundEditor from '../../src/renderer/components/BoardBackgroundEditor.vue'
import { useBackgroundStore } from '../../src/renderer/stores/background'
import { FakeBackgroundSource, FakeDecorSource, makePickedImage, makeZonePreset, TEST_DAY } from './testDoubles'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function setup() {
  setActivePinia(createPinia())
  const store = useBackgroundStore()
  const source = new FakeBackgroundSource()
  const decor = new FakeDecorSource()
  store.setSource(source)
  store.setDecorSource(decor)
  await store.openEdit(TEST_DAY)
  return { store, source, decor }
}

function mountEditor(store: ReturnType<typeof useBackgroundStore>) {
  return mount(BoardBackgroundEditor, {
    props: { day: store.day, active: true },
    attachTo: document.body,
  })
}

function mockRect(selector: string, wrapper: ReturnType<typeof mount>): void {
  const element = wrapper.find(selector).element as HTMLElement
  element.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
}

describe('BoardBackgroundEditor：分区绘制与面板', () => {
  it('空白拖出矩形 → 创建分区；拖动移动不触碰便签坐标（无便签参与）', async () => {
    const { store } = await setup()
    const wrapper = mountEditor(store)
    mockRect('[data-board-background]', wrapper as unknown as ReturnType<typeof mount>)
    const layer = wrapper.find('[data-zone-create-layer]').element
    layer.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 100, clientY: 120 }))
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 300, clientY: 300 }))
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 300, clientY: 300 }))
    await flush()
    expect(store.zones).toHaveLength(1)
    const created = store.zones[0]!
    expect(created.x).toBeCloseTo(0.1)
    expect(created.y).toBeCloseTo(0.2)
    expect(created.w).toBeCloseTo(0.2)
    expect(created.h).toBeCloseTo(0.3)
    expect(store.selectedId).toBe(created.id)
    wrapper.unmount()
  })

  it('选中分区后可改名/改色、层级、删除；完成时保存并关闭', async () => {
    const { store, source } = await setup()
    store.createZone({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    store.createZone({ x: 0.4, y: 0.1, w: 0.2, h: 0.2 })
    store.selectZone(store.zones[0]!.id)
    const wrapper = mountEditor(store)
    const nameInput = wrapper.find('[data-zone-name]')
    await nameInput.setValue('工作区')
    expect(store.zones[0]?.name).toBe('工作区')
    await wrapper.findAll('[data-zone-color]')[1]?.trigger('click')
    expect(store.zones[0]?.color).toBe('#f3e3c3')
    await wrapper.find('[data-zone-front]').trigger('click')
    expect(store.zones[1]?.name).toBe('工作区')
    await wrapper.find('[data-zone-back]').trigger('click')
    expect(store.zones[0]?.name).toBe('工作区')
    await wrapper.find('[data-zone-delete]').trigger('click')
    expect(store.zones).toHaveLength(1)
    expect(wrapper.find('[data-bg-save]').exists()).toBe(false)
    expect(source.calls.replaceZones).toBe(0)
    await wrapper.get('[data-bg-finish]').trigger('click')
    await flush()
    expect(source.calls.replaceZones).toBe(1)
    expect(store.editOpen).toBe(false)
    wrapper.unmount()
  })

  it('预设列表：应用/设默认/删除默认二次确认；同名保存提示覆盖', async () => {
    const { store, source } = await setup()
    const preset = makeZonePreset({ id: 'preset-1', name: '周计划' })
    source.presetsResult = [preset]
    source.settingsResult.defaultPresetId = 'preset-1'
    await store.loadPresets()
    const wrapper = mountEditor(store)
    expect(wrapper.find('[data-preset-default-badge]').text()).toBe('默认')
    await wrapper.find('[data-preset-apply]').trigger('click')
    await flush()
    expect(source.calls.applyPreset).toBe(0)
    expect(source.calls.replaceZones).toBe(0)
    expect(store.dirty).toBe(true)
    expect(store.zones).toHaveLength(preset.zones.length)

    await wrapper.find('[data-preset-default]').trigger('click')
    await flush()
    expect(source.calls.setDefaultPreset).toBe(1)
    await wrapper.find('[data-preset-delete]').trigger('click')
    await flush()
    expect(wrapper.find('[data-preset-delete-confirm]').exists()).toBe(true)
    expect(wrapper.find('[data-preset-delete-confirm]').text()).toContain('删除会清空默认')
    expect(source.calls.removePreset).toBe(0)
    await wrapper.find('[data-preset-delete-yes]').trigger('click')
    await flush()
    expect(source.calls.removePreset).toBe(1)

    store.createZone({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await store.savePreset('周计划')
    await wrapper.find('[data-preset-name]').setValue('周计划')
    await wrapper.find('[data-preset-save]').trigger('click')
    await flush()
    expect(wrapper.find('[data-preset-overwrite]').text()).toContain('保存会覆盖')
    expect(source.calls.savePreset).toBe(1)
    await wrapper.find('[data-preset-overwrite-yes]').trigger('click')
    await flush()
    expect(source.calls.savePreset).toBe(2)
    wrapper.unmount()
  })

  it('装饰：添加图片、列表层级、四角等比缩放、删除与保存', async () => {
    const { store, decor } = await setup()
    decor.picked = makePickedImage({ assetId: 'asset-1', width: 1200, height: 800 })
    const wrapper = mountEditor(store)
    mockRect('[data-board-background]', wrapper as unknown as ReturnType<typeof mount>)
    await wrapper.find('[data-bg-tab="decor"]').trigger('click')
    await wrapper.find('[data-decor-add]').trigger('click')
    await flush()
    expect(store.decorEntries).toHaveLength(1)
    expect(wrapper.find('[data-decor-row]').exists()).toBe(true)
    expect(wrapper.find('[data-edit-decor-id] img').attributes('src')).toMatch(/^asset:\/\//)
    const first = store.decorEntries[0]!
    expect(first.w).toBeCloseTo(0.3)
    expect(first.h).toBeGreaterThan(0)
    // 拖动右下角时，仅水平移动就只改变宽度。
    const canvas = wrapper.find('[data-board-background]').element as HTMLElement
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
    expect(wrapper.findAll('[data-decor-resize]')).toHaveLength(8)
    const handle = wrapper.get('[data-decor-resize="se"]').element
    const startX = first.x + first.w
    const startY = first.y + first.h
    handle.dispatchEvent(
      new MouseEvent('pointerdown', {
        bubbles: true,
        button: 0,
        clientX: startX * 1000,
        clientY: startY * 600,
      }),
    )
    window.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: (startX + 0.1) * 1000, clientY: startY * 600 }),
    )
    window.dispatchEvent(
      new MouseEvent('pointerup', { bubbles: true, clientX: (startX + 0.1) * 1000, clientY: startY * 600 }),
    )
    await flush()
    const resized = store.decorEntries[0]!
    expect(resized.w).toBeGreaterThan(first.w)
    expect(resized.h / resized.w).toBeCloseTo(first.h / first.w)

    await wrapper.find('[data-decor-delete]').trigger('click')
    expect(store.decorEntries).toHaveLength(0)
    store.createDecor(makePickedImage(), { x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await wrapper.get('[data-bg-finish]').trigger('click')
    await flush()
    expect(decor.calls.saveToday).toBe(1)
    wrapper.unmount()
  })

  it('取消恢复旧分区与图片，预览预设、移动和删除均不写入', async () => {
    const { store, source, decor } = await setup()
    store.createZone({ x: 0, y: 0, w: 0.4, h: 0.4 })
    store.createDecor(makePickedImage(), { x: 0.2, y: 0.3, w: 0.3, h: 0.4 })
    await store.finishEdit()
    const zones = [...store.zones]
    const images = [...store.decorEntries]
    decor.listByDay[TEST_DAY] = images
    source.presetsResult = [makeZonePreset({ id: 'new', zones: [] })]
    await store.openEdit(TEST_DAY)
    await store.loadPresets()
    const wrapper = mountEditor(store)
    await wrapper.get('[data-preset-apply]').trigger('click')
    expect(store.zones).toHaveLength(0)
    await wrapper.get('[data-bg-tab="decor"]').trigger('click')
    store.updateDecor(images[0]!.decorId, { x: 0.5 })
    await wrapper.get('[data-decor-delete]').trigger('click')
    expect(store.decorEntries).toHaveLength(0)
    await wrapper.get('[data-bg-cancel]').trigger('click')
    expect(store.editOpen).toBe(false)
    expect(store.dirty || store.decorDirty).toBe(false)
    expect(store.zones).toEqual(zones)
    expect(store.decorEntries).toEqual(images)
    expect(wrapper.findAll('[data-decor-id]')).toHaveLength(1)
    expect(source.calls.replaceZones).toBe(1)
    expect(source.calls.applyPreset).toBe(0)
    expect(decor.calls.saveToday).toBe(1)
    wrapper.unmount()
  })

  it('装饰页签：今天可添加、历史只读提示；Esc 取消编辑', async () => {
    const { store, source } = await setup()
    const wrapper = mountEditor(store)
    await wrapper.find('[data-bg-tab="decor"]').trigger('click')
    expect(store.tab).toBe('decor')
    expect(wrapper.find('[data-decor-add]').exists()).toBe(true)
    expect(wrapper.find('[data-decor-empty]').exists()).toBe(true)
    wrapper.unmount()

    await store.openEdit('2026-12-11', TEST_DAY)
    const readonly = mountEditor(store)
    await readonly.find('[data-bg-tab="decor"]').trigger('click')
    expect(readonly.find('[data-decor-readonly]').text()).toContain('装饰可在今日白板调整')
    expect(readonly.find('[data-decor-add]').exists()).toBe(false)
    store.createZone({ x: 0, y: 0, w: 0.5, h: 0.5 })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(store.zones).toHaveLength(0)
    await vi.waitFor(() => expect(store.editOpen).toBe(false))
    readonly.unmount()
    expect(source.calls.replaceZones).toBe(0)
  })
})
