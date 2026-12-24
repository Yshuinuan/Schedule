/** 白板背景编辑状态：分区本地暂存、一次保存、预设应用。 */
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { fitDecor, fitBackgroundRect, type BackgroundRect } from '../lib/backgroundGeometry'

import type {
  Day,
  DecorEntryDto,
  DecorInput,
  PickedImageDto,
  ZoneDto,
  ZonePresetDto,
} from '../../shared/api'
import type { BackgroundDataSource } from '../data/BackgroundDataSource'
import { toZoneInput } from '../data/BackgroundDataSource'
import type { DecorDataSource } from '../data/DecorDataSource'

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

export type ZoneRect = BackgroundRect

export const useBackgroundStore = defineStore('background', () => {
  let source: BackgroundDataSource | null = null
  let decorSource: DecorDataSource | null = null
  const editOpen = ref(false)
  const tab = ref<BackgroundTab>('zone')
  const day = ref<Day>('')
  const today = ref<Day>('')
  const zones = ref<ZoneDto[]>([])
  const selectedId = ref<string | null>(null)
  const dirty = ref(false)
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)

  /* 装饰（D2）：跨日期共享；只有今天可编辑。 */
  const decorEntries = ref<DecorEntryDto[]>([])
  const decorSelectedId = ref<string | null>(null)
  const decorDirty = ref(false)
  const decorLoading = ref(false)
  const decorSaving = ref(false)
  const decorError = ref<string | null>(null)
  const decorNotice = ref<string | null>(null)
  let decorLocalSeq = 0

  const presets = ref<ZonePresetDto[]>([])
  const presetsLoading = ref(false)
  const presetSaving = ref(false)
  const presetError = ref<string | null>(null)
  const closeToTray = ref(false)
  const traySaving = ref(false)
  const trayError = ref('')
  async function setCloseToTray(enabled: boolean) {
    if (!source || traySaving.value) return
    traySaving.value = true
    trayError.value = ''
    try {
      await source.setCloseToTray(enabled)
      closeToTray.value = enabled
    } catch {
      trayError.value = '无法更改托盘设置，已保留原来的关闭方式。'
    } finally {
      traySaving.value = false
    }
  }
  const defaultPresetId = ref<string | null>(null)

  const selectedZone = computed(
    () => zones.value.find((zone) => zone.id === selectedId.value) ?? null,
  )
  const selectedDecor = computed(
    () => decorEntries.value.find((entry) => entry.decorId === decorSelectedId.value) ?? null,
  )
  const decorEditable = computed(
    () => today.value !== '' && day.value === today.value,
  )
  const zoneInputs = computed(() => toZoneInput(zones.value))
  const defaultPresetName = computed(() => {
    const found = presets.value.find((preset) => preset.id === defaultPresetId.value)
    return found?.name ?? null
  })

  function setSource(next: BackgroundDataSource): void {
    source = next
  }

  function setDecorSource(next: DecorDataSource): void {
    decorSource = next
  }

  function resetTransient(): void {
    error.value = null
    notice.value = null
    presetError.value = null
    decorError.value = null
    decorNotice.value = null
    selectedId.value = null
    decorSelectedId.value = null
  }

  async function loadPresets(): Promise<void> {
    if (!source) return
    presetsLoading.value = true
    presetError.value = null
    try {
      const [list, settings] = await Promise.all([source.presets(), source.settings()])
      presets.value = list
      defaultPresetId.value = settings.defaultPresetId
      closeToTray.value = settings.closeToTray ?? false
    } catch (caught) {
      presetError.value = caught instanceof Error ? caught.message : String(caught)
    } finally {
      presetsLoading.value = false
    }
  }

  // 编辑操作一直用新数组替换内容。保留最近一次读取或写入成功的数组，取消时立即复原。
  let savedZones: ZoneDto[] = []
  let savedDecor: DecorEntryDto[] = []
  let displayedDay: Day = ''
  let readVersion = 0

  async function readBackground(targetDay: Day): Promise<void> {
    if (!source) return
    const version = ++readVersion
    if (displayedDay !== targetDay) {
      displayedDay = targetDay
      savedZones = []
      savedDecor = []
    }
    zones.value = savedZones
    decorEntries.value = savedDecor
    loading.value = true
    decorLoading.value = true
    const [zoneResult, decorResult] = await Promise.allSettled([
      source.zones(targetDay),
      decorSource?.list(targetDay) ?? Promise.resolve([]),
    ])
    if (version !== readVersion) return
    loading.value = false
    decorLoading.value = false
    if (zoneResult.status === 'fulfilled') {
      savedZones = zoneResult.value
      zones.value = savedZones
    } else if (editOpen.value) {
      error.value = String(zoneResult.reason)
    }
    if (decorResult.status === 'fulfilled') {
      savedDecor = decorResult.value.filter(entry => entry.url.startsWith('asset://'))
      decorEntries.value = savedDecor
    } else if (editOpen.value) {
      decorError.value = String(decorResult.reason)
    }
  }

  async function openEdit(nextDay: Day, todayDay: Day = nextDay): Promise<void> {
    if (!source || saving.value) return
    today.value = todayDay
    editOpen.value = true
    await loadForDay(nextDay)
    if (editOpen.value) void loadPresets()
  }

  async function loadDisplay(targetDay: Day): Promise<void> {
    if (!editOpen.value) await readBackground(targetDay)
  }

  async function loadForDay(nextDay: Day): Promise<void> {
    resetTransient()
    day.value = nextDay
    dirty.value = false
    decorDirty.value = false
    await readBackground(nextDay)
  }

  async function save(): Promise<boolean> {
    if (!source || day.value === '' || loading.value || saving.value) return false
    saving.value = true
    error.value = null
    try {
      if (dirty.value) {
        savedZones = await source.replaceZones(day.value, toZoneInput(zones.value))
        zones.value = savedZones
        dirty.value = false
        notice.value = '分区已保存'
      }
      return !decorDirty.value || await saveDecor()
    } catch (caught) {
      error.value = caught instanceof Error ? caught.message : String(caught)
      return false
    } finally {
      saving.value = false
    }
  }

  async function finishEdit(): Promise<boolean> {
    if (saving.value || loading.value || presetSaving.value) return false
    if ((dirty.value || decorDirty.value) && !(await save())) return false
    editOpen.value = false
    selectedId.value = null
    decorSelectedId.value = null
    return true
  }

  function cancelEdit(): void {
    if (saving.value || decorSaving.value || presetSaving.value) return
    editOpen.value = false
    zones.value = savedZones
    decorEntries.value = savedDecor
    dirty.value = false
    decorDirty.value = false
    resetTransient()
  }

  /* ----------------------------- 装饰（D2） ----------------------------- */
  function selectDecor(decorId: string | null): void {
    decorSelectedId.value = decorId
  }

  function createDecor(picked: PickedImageDto, rect: { x: number; y: number; w: number; h: number }): DecorEntryDto {
    decorLocalSeq += 1
    const entry: DecorEntryDto = {
      decorId: `local-decor-${decorLocalSeq}`,
      assetId: picked.assetId,
      url: picked.url,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      zOrder: decorEntries.value.length,
    }
    decorEntries.value = [...decorEntries.value, entry]
    decorSelectedId.value = entry.decorId
    decorDirty.value = true
    decorNotice.value = '调整装饰会应用于今天及以后'
    return entry
  }

  function updateDecor(
    decorId: string,
    patch: Partial<Pick<DecorEntryDto, 'x' | 'y' | 'w' | 'h'>>,
  ): void {
    const index = decorEntries.value.findIndex((entry) => entry.decorId === decorId)
    if (index < 0) return
    const current = decorEntries.value[index]
    if (!current) return
    const next = { ...current, ...fitDecor(current, patch) }
    decorEntries.value = decorEntries.value.map((entry) =>
      entry.decorId === decorId ? next : entry,
    )
    decorDirty.value = true
  }

  function removeDecor(decorId: string): void {
    decorEntries.value = decorEntries.value.filter((entry) => entry.decorId !== decorId)
    decorEntries.value = decorEntries.value.map((entry, index) => ({ ...entry, zOrder: index }))
    if (decorSelectedId.value === decorId) decorSelectedId.value = null
    decorDirty.value = true
  }

  /** 层级：+1 上移一层（后绘制），-1 下移一层。 */
  function moveDecor(decorId: string, direction: 1 | -1): void {
    const index = decorEntries.value.findIndex((entry) => entry.decorId === decorId)
    const target = index + direction
    if (index < 0 || target < 0 || target >= decorEntries.value.length) return
    const next = [...decorEntries.value]
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(target, 0, moved)
    decorEntries.value = next.map((entry, order) => ({ ...entry, zOrder: order }))
    decorDirty.value = true
  }

  async function pickDecorImage(): Promise<PickedImageDto | null> {
    if (!decorSource || !decorEditable.value) return null
    decorError.value = null
    try {
      return await decorSource.pickImage()
    } catch (caught) {
      decorError.value = caught instanceof Error ? caught.message : String(caught)
      return null
    }
  }

  async function saveDecor(): Promise<boolean> {
    if (!decorSource || !decorEditable.value) return false
    decorSaving.value = true
    decorError.value = null
    try {
      const inputs: DecorInput[] = decorEntries.value.map((entry) => ({
        decorId: entry.decorId,
        assetId: entry.assetId,
        x: entry.x,
        y: entry.y,
        w: entry.w,
        h: entry.h,
      }))
      savedDecor = await decorSource.saveToday(inputs)
      decorEntries.value = savedDecor
      decorDirty.value = false
      decorNotice.value = '装饰已保存（今天及以后生效）'
      return true
    } catch (caught) {
      decorError.value = caught instanceof Error ? caught.message : String(caught)
      return false
    } finally {
      decorSaving.value = false
    }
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
    const next = { ...current, ...patch, ...fitBackgroundRect(current, patch) }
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

  /** 预设先预览，点击完成才替换当天的分区。 */
  function applyPreset(presetId: string): boolean {
    const preset = presets.value.find(row => row.id === presetId)
    if (!preset) {
      presetError.value = '预设不存在'
      return false
    }
    presetError.value = null
    zones.value = preset.zones.map((zone, zOrder) => ({
      ...zone, id: 'local-zone-' + ++localSeq, day: day.value, zOrder,
    }))
    dirty.value = true
    selectedId.value = null
    notice.value = '正在预览预设，点击“完成”后应用到当天'
    return true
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
    today,
    zones,
    decorEntries,
    decorSelectedId,
    selectedDecor,
    decorEditable,
    decorDirty,
    decorLoading,
    decorSaving,
    decorError,
    decorNotice,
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
    setDecorSource,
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
    selectDecor,
    createDecor,
    updateDecor,
    removeDecor,
    moveDecor,
    pickDecorImage,
    saveDecor,
    presetNameExists,
    savePreset,
    applyPreset,
    removePreset,
    setDefaultPreset,
    closeToTray, traySaving, trayError, setCloseToTray,
  }
})
