/** 白板背景编辑状态：分区本地暂存、一次保存、预设应用。 */
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import type { Day, ZoneDto, ZonePresetDto } from '../../shared/api'
import type { BackgroundDataSource } from '../data/BackgroundDataSource'
import { toZoneInput } from '../data/BackgroundDataSource'

export const ZONE_COLORS = [
  '#d9e8e2',
  '#f3e3c3',
  '#e6ddf2',
  '#f5d9d5',
  '#dbe7f5',
  '#e8e8d5',
] as const

export type BackgroundTab = 'decor' | 'zone'

let localSeq = 0

export interface ZoneRect {
  x: number
  y: number
  w: number
  h: number
}

export const useBackgroundStore = defineStore('background', () => {
  let source: BackgroundDataSource | null = null
  const editOpen = ref(false)
  const tab = ref<BackgroundTab>('zone')
  const day = ref<Day>('')
  const zones = ref<ZoneDto[]>([])
  const selectedId = ref<string | null>(null)
  const dirty = ref(false)
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)

  const presets = ref<ZonePresetDto[]>([])
  const presetsLoading = ref(false)
  const presetSaving = ref(false)
  const presetError = ref<string | null>(null)
  const defaultPresetId = ref<string | null>(null)

  const selectedZone = computed(
    () => zones.value.find((zone) => zone.id === selectedId.value) ?? null,
  )
  const zoneInputs = computed(() => toZoneInput(zones.value))
  const defaultPresetName = computed(() => {
    const found = presets.value.find((preset) => preset.id === defaultPresetId.value)
    return found?.name ?? null
  })

  function setSource(next: BackgroundDataSource): void {
    source = next
  }

  function resetTransient(): void {
    error.value = null
    notice.value = null
    presetError.value = null
    selectedId.value = null
  }

  async function loadPresets(): Promise<void> {
    if (!source) return
    presetsLoading.value = true
    presetError.value = null
    try {
      const [list, settings] = await Promise.all([source.presets(), source.settings()])
      presets.value = list
      defaultPresetId.value = settings.defaultPresetId
    } catch (caught) {
      presetError.value = caught instanceof Error ? caught.message : String(caught)
    } finally {
      presetsLoading.value = false
    }
  }

  /** 进入背景编辑：此时才拉分区（一次）；切日时重新拉。 */
  async function openEdit(nextDay: Day): Promise<void> {
    if (!source) return
    resetTransient()
    day.value = nextDay
    editOpen.value = true
    loading.value = true
    dirty.value = false
    zones.value = []
    try {
      zones.value = await source.zones(nextDay)
    } catch (caught) {
      error.value = caught instanceof Error ? caught.message : String(caught)
    } finally {
      loading.value = false
    }
    void loadPresets()
  }

  /** 非编辑态的展示读取：只更新背景层，不进入编辑/不改 dirty。 */
  async function loadDisplay(day: Day): Promise<void> {
    if (!source || editOpen.value) return
    try {
      zones.value = await source.zones(day)
    } catch {
      // 展示读取失败不阻塞白板；进入编辑时会再次读取并显示错误。
    }
  }

  /** 切日重拉该日分区；未保存改动会被丢弃（切换前 UI 提示）。 */
  async function loadForDay(nextDay: Day): Promise<void> {
    if (!source) return
    day.value = nextDay
    loading.value = true
    error.value = null
    selectedId.value = null
    try {
      zones.value = await source.zones(nextDay)
      dirty.value = false
    } catch (caught) {
      error.value = caught instanceof Error ? caught.message : String(caught)
    } finally {
      loading.value = false
    }
  }

  /** 一次保存整天分区；失败保留本地改动与编辑态。 */
  async function save(): Promise<boolean> {
    if (!source || day.value === '') return false
    saving.value = true
    error.value = null
    try {
      zones.value = await source.replaceZones(day.value, toZoneInput(zones.value))
      dirty.value = false
      notice.value = '背景已保存'
      return true
    } catch (caught) {
      error.value = caught instanceof Error ? caught.message : String(caught)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 完成：有改动先保存，失败则留在编辑态。 */
  async function finishEdit(): Promise<boolean> {
    if (dirty.value) {
      const ok = await save()
      if (!ok) return false
    }
    editOpen.value = false
    selectedId.value = null
    return true
  }

  function cancelEdit(): void {
    editOpen.value = false
    zones.value = []
    dirty.value = false
    selectedId.value = null
    error.value = null
    notice.value = null
  }

  function setTab(next: BackgroundTab): void {
    tab.value = next
  }

  function selectZone(id: string | null): void {
    selectedId.value = id
  }

  function createZone(rect: ZoneRect): ZoneDto {
    localSeq += 1
    const zone: ZoneDto = {
      id: `local-zone-${localSeq}`,
      day: day.value,
      name: `分区 ${zones.value.length + 1}`,
      color: ZONE_COLORS[zones.value.length % ZONE_COLORS.length] ?? ZONE_COLORS[0],
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      zOrder: zones.value.length,
    }
    zones.value = [...zones.value, zone]
    selectedId.value = zone.id
    dirty.value = true
    return zone
  }

  function updateZone(id: string, patch: Partial<Pick<ZoneDto, 'name' | 'color' | 'x' | 'y' | 'w' | 'h'>>): void {
    const index = zones.value.findIndex((zone) => zone.id === id)
    if (index < 0) return
    const current = zones.value[index]
    if (!current) return
    const next: ZoneDto = {
      ...current,
      ...patch,
      x: patch.x ?? current.x,
      y: patch.y ?? current.y,
      w: patch.w ?? current.w,
      h: patch.h ?? current.h,
    }
    // 分区坐标/尺寸夹紧在板内；不涉及任何便签坐标。
    next.x = Math.min(Math.max(next.x, 0), 1 - 0.05)
    next.y = Math.min(Math.max(next.y, 0), 1 - 0.05)
    next.w = Math.min(Math.max(next.w, 0.05), 1 - next.x)
    next.h = Math.min(Math.max(next.h, 0.05), 1 - next.y)
    zones.value = zones.value.map((zone) => (zone.id === id ? next : zone))
    dirty.value = true
  }

  function removeZone(id: string): void {
    zones.value = zones.value.filter((zone) => zone.id !== id)
    zones.value = zones.value.map((zone, index) => ({ ...zone, zOrder: index }))
    if (selectedId.value === id) selectedId.value = null
    dirty.value = true
  }

  /** 层级：+1 前移（后绘制）、-1 后移；数组顺序即层序。 */
  function moveZone(id: string, direction: 1 | -1): void {
    const index = zones.value.findIndex((zone) => zone.id === id)
    const target = index + direction
    if (index < 0 || target < 0 || target >= zones.value.length) return
    const next = [...zones.value]
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(target, 0, moved)
    zones.value = next.map((zone, order) => ({ ...zone, zOrder: order }))
    dirty.value = true
  }

  function presetNameExists(name: string): boolean {
    const trimmed = name.trim()
    return presets.value.some((preset) => preset.name === trimmed)
  }

  async function savePreset(name: string): Promise<boolean> {
    if (!source) return false
    presetSaving.value = true
    presetError.value = null
    try {
      await source.savePreset(name, toZoneInput(zones.value))
      await loadPresets()
      notice.value = '已存为预设'
      return true
    } catch (caught) {
      presetError.value = caught instanceof Error ? caught.message : String(caught)
      return false
    } finally {
      presetSaving.value = false
    }
  }

  /** 应用到当前日：服务端只替换该日分区，便签位置不变。 */
  async function applyPreset(presetId: string): Promise<boolean> {
    if (!source || day.value === '') return false
    presetSaving.value = true
    presetError.value = null
    try {
      zones.value = await source.applyPreset(presetId, day.value)
      dirty.value = false
      selectedId.value = null
      notice.value = '预设已应用到当天'
      return true
    } catch (caught) {
      presetError.value = caught instanceof Error ? caught.message : String(caught)
      return false
    } finally {
      presetSaving.value = false
    }
  }

  async function removePreset(id: string): Promise<boolean> {
    if (!source) return false
    presetSaving.value = true
    presetError.value = null
    try {
      await source.removePreset(id)
      await loadPresets()
      notice.value = '预设已删除'
      return true
    } catch (caught) {
      presetError.value = caught instanceof Error ? caught.message : String(caught)
      return false
    } finally {
      presetSaving.value = false
    }
  }

  async function setDefaultPreset(presetId: string | null): Promise<boolean> {
    if (!source) return false
    presetSaving.value = true
    presetError.value = null
    try {
      await source.setDefaultPreset(presetId)
      defaultPresetId.value = presetId
      notice.value = '已设为新白板默认（只影响尚未建立的白板）'
      return true
    } catch (caught) {
      presetError.value = caught instanceof Error ? caught.message : String(caught)
      return false
    } finally {
      presetSaving.value = false
    }
  }

  return {
    editOpen,
    tab,
    day,
    zones,
    selectedId,
    selectedZone,
    dirty,
    loading,
    saving,
    error,
    notice,
    presets,
    presetsLoading,
    presetSaving,
    presetError,
    defaultPresetId,
    defaultPresetName,
    zoneInputs,
    setSource,
    openEdit,
    loadDisplay,
    loadForDay,
    loadPresets,
    save,
    finishEdit,
    cancelEdit,
    setTab,
    selectZone,
    createZone,
    updateZone,
    removeZone,
    moveZone,
    presetNameExists,
    savePreset,
    applyPreset,
    removePreset,
    setDefaultPreset,
  }
})
