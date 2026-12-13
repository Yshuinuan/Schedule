import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError, ZoneInput } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import { createPresetService, type PresetService } from '../../../src/main/services/presetService'
import { createSettingsService, type SettingsService } from '../../../src/main/services/settingsService'
import { createZoneService, type ZoneService } from '../../../src/main/services/zoneService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  TEST_DAY_PREV,
  type TempDatabase,
} from '../helpers/database'

/**
 * D1：分区（按日）、预设（同名覆盖保留 id）、默认预设（只初始化尚未建立的白板）。
 * 三条硬断言：
 * - 用户手改分区后再 get 不被默认预设覆盖；
 * - applyToDay 只改该日；
 * - preset.save 同名覆盖后 id 不变。
 */

let temp: TempDatabase
let boards: BoardService
let items: ItemService
let zones: ZoneService
let presets: PresetService
let settings: SettingsService

beforeEach(async () => {
  temp = await createTempDatabase()
  boards = createBoardService({ db: temp.db, clock: temp.clock })
  items = createItemService({ db: temp.db, clock: temp.clock })
  zones = createZoneService({ db: temp.db, clock: temp.clock })
  presets = createPresetService({ db: temp.db, clock: temp.clock })
  settings = createSettingsService({ db: temp.db })
})

afterEach(() => {
  temp.cleanup()
})

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

function zone(name: string, color: string, x: number, y: number, w: number, h: number): ZoneInput {
  return { name, color, x, y, w, h }
}

function count(table: string): number {
  return (temp.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
}

describe('zone.replaceDay：整天整体替换', () => {
  it('整体替换：旧 id 全部作废、新 id、zOrder=index；坐标/尺寸夹紧在板内；空数组清空', () => {
    const first = zones.replaceDay({
      day: TEST_DAY,
      zones: [
        zone('工作', '#3366FF', 0.1, 0.1, 0.4, 0.5),
        zone('休息', 'orange', 0.6, 0.2, 0.6, 0.9),
      ],
    })
    expect(first.map((row) => row.zOrder)).toEqual([0, 1])
    expect(first[0]).toMatchObject({ name: '工作', color: '#3366FF', x: 0.1, y: 0.1, w: 0.4, h: 0.5 })
    // 第二块超出板面 → 先定位到剩余空间（与卡片 clampCardRect 同口径：x/y 挪回板内）。
    expect(first[1].x).toBeCloseTo(0.4, 6)
    expect(first[1].y).toBeCloseTo(0.1, 6)
    expect(first[1].w).toBeCloseTo(0.6, 6)
    expect(first[1].h).toBeCloseTo(0.9, 6)
    expect(first[1].x + first[1].w).toBeLessThanOrEqual(1 + 1e-9)
    expect(first[1].y + first[1].h).toBeLessThanOrEqual(1 + 1e-9)

    const second = zones.replaceDay({
      day: TEST_DAY,
      zones: [zone('只留一块', '#123456', 2, 2, 2, 2)],
    })
    expect(second).toHaveLength(1)
    expect(second[0]).toMatchObject({ x: 0, y: 0, w: 1, h: 1, zOrder: 0 })
    expect(first.map((row) => row.id)).not.toContain(second[0].id)
    expect(count('zone')).toBe(1)

    expect(zones.replaceDay({ day: TEST_DAY, zones: [] })).toEqual([])
    expect(zones.list({ day: TEST_DAY })).toEqual([])
    expect(count('zone')).toBe(0)
  })

  it('非法入参 → INVALID_INPUT 且不改变已有分区（校验先于事务）', () => {
    const kept = zones.replaceDay({ day: TEST_DAY, zones: [zone('保留', '#112233', 0.1, 0.1, 0.2, 0.2)] })
    for (const bad of [
      zone('', '#112233', 0.1, 0.1, 0.2, 0.2),
      zone('x'.repeat(51), '#112233', 0.1, 0.1, 0.2, 0.2),
      zone('坏颜色', 'not a color!', 0.1, 0.1, 0.2, 0.2),
      zone('零宽', '#112233', 0.1, 0.1, 0, 0.2),
      zone('零高', '#112233', 0.1, 0.1, 0.2, 0),
    ]) {
      expect(captureAppError(() => zones.replaceDay({ day: TEST_DAY, zones: [bad] })).code).toBe(
        'INVALID_INPUT',
      )
    }
    expect(zones.list({ day: TEST_DAY }).map((row) => row.id)).toEqual(kept.map((row) => row.id))
  })

  it('分区按日独立：替换某日不动其它日期', () => {
    const dayA = zones.replaceDay({ day: TEST_DAY, zones: [zone('A', '#111111', 0.1, 0.1, 0.2, 0.2)] })
    const dayB = zones.replaceDay({ day: TEST_DAY_NEXT, zones: [zone('B', '#222222', 0.1, 0.1, 0.3, 0.3)] })
    zones.replaceDay({ day: TEST_DAY, zones: [zone('A2', '#333333', 0.2, 0.2, 0.2, 0.2)] })
    expect(zones.list({ day: TEST_DAY_NEXT }).map((row) => row.id)).toEqual(dayB.map((row) => row.id))
    expect(dayA[0].id).not.toBe(zones.list({ day: TEST_DAY })[0].id)
  })
})

describe('preset.save / list / remove', () => {
  it('同名覆盖：保留 id 与 createdAt，只替换 zones（名称 trim 后比较）', () => {
    const first = presets.save({
      name: '  学习  ',
      zones: [zone('工作', '#3366FF', 0.1, 0.1, 0.4, 0.5), zone('休息', 'orange', 0.6, 0.2, 0.4, 0.8)],
    })
    expect(first.name).toBe('学习')
    expect(first.zones).toHaveLength(2)

    const second = presets.save({
      name: '学习',
      zones: [zone('只一块', '#123456', 0.2, 0.2, 0.5, 0.5)],
    })
    expect(second.id).toBe(first.id)
    expect(second.createdAt).toBe(first.createdAt)
    expect(second.zones).toHaveLength(1)
    expect(second.zones[0].name).toBe('只一块')
    expect(presets.list()).toHaveLength(1)
    expect(count('zone_preset')).toBe(1)
    expect(count('zone_preset_zone')).toBe(1)
  })

  it('list 按 name 升序；非法名称/颜色 → INVALID_INPUT', () => {
    presets.save({ name: '学习', zones: [zone('a', '#111111', 0, 0, 0.2, 0.2)] })
    presets.save({ name: '生活', zones: [zone('b', '#222222', 0, 0, 0.2, 0.2)] })
    presets.save({ name: '工作', zones: [zone('c', '#333333', 0, 0, 0.2, 0.2)] })
    expect(presets.list().map((preset) => preset.name)).toEqual(['学习', '工作', '生活'])

    expect(captureAppError(() => presets.save({ name: '   ', zones: [] })).code).toBe('INVALID_INPUT')
    expect(
      captureAppError(() => presets.save({ name: 'x'.repeat(51), zones: [] })).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        presets.save({ name: '坏', zones: [zone('坏颜色', 'javascript:1', 0, 0, 0.2, 0.2)] }),
      ).code,
    ).toBe('INVALID_INPUT')
  })

  it('remove：不存在幂等；删预设级联删条目；若是默认则同事务清默认', () => {
    presets.remove({ id: 'missing-preset' }) // 不抛错

    const preset = presets.save({
      name: '默认布局',
      zones: [zone('工作', '#3366FF', 0.1, 0.1, 0.4, 0.5)],
    })
    settings.setDefaultPreset({ presetId: preset.id })
    expect(settings.get()).toEqual({ defaultPresetId: preset.id })

    presets.remove({ id: preset.id })
    expect(settings.get()).toEqual({ defaultPresetId: null })
    expect(count('zone_preset')).toBe(0)
    expect(count('zone_preset_zone')).toBe(0)
  })
})

describe('preset.applyToDay：只替换该日', () => {
  it('复制成该日 zone（新 id）；其它日期不变；再次应用重新生成 id；null 清空该日', () => {
    const preset = presets.save({
      name: '标准布局',
      zones: [zone('工作', '#3366FF', 0.1, 0.1, 0.4, 0.5), zone('休息', 'orange', 0.6, 0.2, 0.3, 0.3)],
    })
    // 第一天先自建分区（模拟用户已有布局），第二天待应用。
    const dayOne = zones.replaceDay({
      day: TEST_DAY,
      zones: [zone('用户自建', '#999999', 0.2, 0.2, 0.3, 0.3)],
    })
    const applied = presets.applyToDay({ presetId: preset.id, day: TEST_DAY_NEXT })
    expect(applied.map((row) => row.name)).toEqual(['工作', '休息'])
    expect(applied.map((row) => row.zOrder)).toEqual([0, 1])

    // 硬断言：只改该日——第一天的分区（含 id）原样保留。
    expect(zones.list({ day: TEST_DAY }).map((row) => row.id)).toEqual(dayOne.map((row) => row.id))

    // 再次应用：该日全部重新生成 id。
    const again = presets.applyToDay({ presetId: preset.id, day: TEST_DAY_NEXT })
    expect(again.map((row) => row.id)).not.toEqual(applied.map((row) => row.id))
    expect(zones.list({ day: TEST_DAY }).map((row) => row.id)).toEqual(dayOne.map((row) => row.id))

    // null = 清空该日；第一天仍不变。
    expect(presets.applyToDay({ presetId: null, day: TEST_DAY_NEXT })).toEqual([])
    expect(zones.list({ day: TEST_DAY_NEXT })).toEqual([])
    expect(zones.list({ day: TEST_DAY }).map((row) => row.id)).toEqual(dayOne.map((row) => row.id))
  })

  it('预设不存在 → INVALID_INPUT，且该日分区回滚不变', () => {
    const applied = presets.applyToDay({
      presetId: presets.save({ name: '临时', zones: [zone('x', '#111111', 0, 0, 0.2, 0.2)] }).id,
      day: TEST_DAY,
    })
    const before = zones.list({ day: TEST_DAY }).map((row) => row.id)
    expect(captureAppError(() => presets.applyToDay({ presetId: 'missing', day: TEST_DAY })).code).toBe(
      'INVALID_INPUT',
    )
    expect(zones.list({ day: TEST_DAY }).map((row) => row.id)).toEqual(before)
    expect(applied.length).toBe(1)
  })
})

describe('settings 默认预设 + 首次建板', () => {
  it('默认预设只初始化尚未建立的白板；用户手改分区后再 get 不被覆盖（硬断言）', () => {
    const preset = presets.save({
      name: '默认布局',
      zones: [zone('工作', '#3366FF', 0.1, 0.1, 0.4, 0.5), zone('休息', 'orange', 0.6, 0.2, 0.3, 0.3)],
    })
    settings.setDefaultPreset({ presetId: preset.id })

    // 首次建板：复制默认预设（新 id、zOrder=0..n-1）。
    const firstSnapshot = boards.get(TEST_DAY)
    expect(firstSnapshot.cards).toEqual([])
    const initialZones = zones.list({ day: TEST_DAY })
    expect(initialZones.map((row) => row.name)).toEqual(['工作', '休息'])

    // 用户手改分区。
    const userZones = zones.replaceDay({
      day: TEST_DAY,
      zones: [zone('我的布局', '#ABCDEF', 0.25, 0.25, 0.5, 0.5)],
    })
    // 再 get：**已有板不重应用默认预设**（硬断言）。
    boards.get(TEST_DAY)
    boards.get(TEST_DAY)
    expect(zones.list({ day: TEST_DAY })).toEqual(userZones)
    expect(zones.list({ day: TEST_DAY }).map((row) => row.id)).not.toEqual(
      initialZones.map((row) => row.id),
    )
  })

  it('设置默认预设后：旧板不动、新板按默认复制', () => {
    // 旧板在设置默认前就已建立（无分区）。
    boards.get(TEST_DAY_PREV)
    expect(zones.list({ day: TEST_DAY_PREV })).toEqual([])

    const preset = presets.save({
      name: '默认布局',
      zones: [zone('工作', '#3366FF', 0.1, 0.1, 0.4, 0.5)],
    })
    settings.setDefaultPreset({ presetId: preset.id })

    // 旧板再 get：不回溯，保持无分区。
    boards.get(TEST_DAY_PREV)
    expect(zones.list({ day: TEST_DAY_PREV })).toEqual([])

    // 新板：按默认预设初始化。
    boards.get(TEST_DAY_NEXT)
    expect(zones.list({ day: TEST_DAY_NEXT }).map((row) => row.name)).toEqual(['工作'])

    // 已初始化的新板再次 get：不重复应用、id 不变。
    const ids = zones.list({ day: TEST_DAY_NEXT }).map((row) => row.id)
    boards.get(TEST_DAY_NEXT)
    expect(zones.list({ day: TEST_DAY_NEXT }).map((row) => row.id)).toEqual(ids)
  })

  it('settings.get/setDefaultPreset：初始 null；非法 id → INVALID_INPUT；null 清除', () => {
    expect(settings.get()).toEqual({ defaultPresetId: null })
    const preset = presets.save({ name: '默认', zones: [] })
    settings.setDefaultPreset({ presetId: preset.id })
    expect(settings.get()).toEqual({ defaultPresetId: preset.id })

    expect(
      captureAppError(() => settings.setDefaultPreset({ presetId: 'missing-preset' })).code,
    ).toBe('INVALID_INPUT')

    settings.setDefaultPreset({ presetId: null })
    expect(settings.get()).toEqual({ defaultPresetId: null })
    // 仅改 default_preset_id：0010 的计时设置列不受影响。
    expect(
      temp.db.prepare('SELECT focus_min, rest_min, sound_enabled, animation_enabled FROM app_settings WHERE id = 1').get(),
    ).toEqual({ focus_min: 25, rest_min: 5, sound_enabled: 1, animation_enabled: 1 })
  })

  it('默认预设被删除后，新板不再套用（settings 已清空）', () => {
    const preset = presets.save({ name: '默认', zones: [zone('工作', '#3366FF', 0.1, 0.1, 0.4, 0.5)] })
    settings.setDefaultPreset({ presetId: preset.id })
    presets.remove({ id: preset.id })
    expect(settings.get()).toEqual({ defaultPresetId: null })

    boards.get(TEST_DAY)
    expect(zones.list({ day: TEST_DAY })).toEqual([])
    // 卡片/事项不受影响（空板）。
    expect(items.listTray(TEST_DAY)).toEqual([])
  })
})
