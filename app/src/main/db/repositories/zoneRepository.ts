import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, ZoneDto, ZoneInput, ZonePresetDto } from '../../../shared/api'

/**
 * 分区与预设仓储（D1）：
 * - zone 行只属于某一天（`day`），整体替换由服务层在同一事务里「先删后插」；
 * - zone_preset 只存分区属性（ZoneInput[]），条目按 z_order 排序；
 * - 本层只做 SQL 与 snake_case 映射；校验/夹紧/事务在 services/zoneService / presetService。
 */

interface ZoneRow {
  readonly id: string
  readonly day: Day
  readonly name: string
  readonly color: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly z_order: number
}

const ZONE_COLUMNS = 'id, day, name, color, x, y, w, h, z_order'

function mapZoneRow(row: ZoneRow): ZoneDto {
  return {
    id: row.id,
    day: row.day,
    name: row.name,
    color: row.color,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    zOrder: row.z_order,
  }
}

/** 某日全部分区：按 `z_order, id` 升序（绘制顺序稳定）。 */
export function listZones(db: SqliteDatabase, day: Day): ZoneDto[] {
  const rows = db
    .prepare(`SELECT ${ZONE_COLUMNS} FROM zone WHERE day = ? ORDER BY z_order ASC, id ASC`)
    .all(day) as ZoneRow[]
  return rows.map(mapZoneRow)
}

/** 删除某日全部分区；返回条数。 */
export function deleteZonesForDay(db: SqliteDatabase, day: Day): number {
  return db.prepare('DELETE FROM zone WHERE day = ?').run(day).changes
}

/** 插入一块分区（id/day/zOrder 由调用方给定）。 */
export function insertZone(db: SqliteDatabase, zone: ZoneDto): void {
  db.prepare(
    `INSERT INTO zone (id, day, name, color, x, y, w, h, z_order)
     VALUES (@id, @day, @name, @color, @x, @y, @w, @h, @zOrder)`,
  ).run(zone)
}

/* --------------------------------- 预设 --------------------------------- */

interface PresetRow {
  readonly id: string
  readonly name: string
  readonly created_at: string
}

interface PresetZoneRow {
  readonly preset_id: string
  readonly z_order: number
  readonly name: string
  readonly color: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

function mapPresetZoneRow(row: PresetZoneRow): ZoneInput {
  return { name: row.name, color: row.color, x: row.x, y: row.y, w: row.w, h: row.h }
}

/** 全部预设：按 name 升序（同时刻按 createdAt, id 稳定）。 */
export function listPresets(db: SqliteDatabase): ZonePresetDto[] {
  const presets = db
    .prepare('SELECT id, name, created_at FROM zone_preset ORDER BY name ASC, created_at ASC, id ASC')
    .all() as PresetRow[]
  if (presets.length === 0) return []
  const zoneRows = db
    .prepare(
      `SELECT preset_id, z_order, name, color, x, y, w, h
       FROM zone_preset_zone ORDER BY preset_id ASC, z_order ASC`,
    )
    .all() as PresetZoneRow[]
  const zonesByPreset = new Map<string, ZoneInput[]>()
  for (const row of zoneRows) {
    const list = zonesByPreset.get(row.preset_id) ?? []
    list.push(mapPresetZoneRow(row))
    zonesByPreset.set(row.preset_id, list)
  }
  return presets.map((preset) => ({
    id: preset.id,
    name: preset.name,
    zones: zonesByPreset.get(preset.id) ?? [],
    createdAt: preset.created_at,
  }))
}

export function findPresetById(db: SqliteDatabase, presetId: string): ZonePresetDto | null {
  const preset = db
    .prepare('SELECT id, name, created_at FROM zone_preset WHERE id = ?')
    .get(presetId) as PresetRow | undefined
  if (preset === undefined) return null
  const zones = db
    .prepare(
      `SELECT preset_id, z_order, name, color, x, y, w, h
       FROM zone_preset_zone WHERE preset_id = ? ORDER BY z_order ASC`,
    )
    .all(presetId) as PresetZoneRow[]
  return {
    id: preset.id,
    name: preset.name,
    zones: zones.map(mapPresetZoneRow),
    createdAt: preset.created_at,
  }
}

/** 按 name 查预设（同名覆盖的查重点）；不存在返回 null。 */
export function findPresetByName(
  db: SqliteDatabase,
  name: string,
): { readonly id: string; readonly createdAt: string } | null {
  const row = db
    .prepare('SELECT id, created_at FROM zone_preset WHERE name = ?')
    .get(name) as { readonly id: string; readonly created_at: string } | undefined
  return row === undefined ? null : { id: row.id, createdAt: row.created_at }
}

export function insertPresetRow(
  db: SqliteDatabase,
  preset: { readonly id: string; readonly name: string; readonly createdAt: string },
): void {
  db.prepare('INSERT INTO zone_preset (id, name, created_at) VALUES (@id, @name, @createdAt)').run(
    preset,
  )
}

/** 替换某预设的全部分区条目（保留预设行本身与 id/createdAt）。 */
export function replacePresetZones(
  db: SqliteDatabase,
  presetId: string,
  zones: readonly ZoneInput[],
): void {
  db.prepare('DELETE FROM zone_preset_zone WHERE preset_id = ?').run(presetId)
  const insert = db.prepare(
    `INSERT INTO zone_preset_zone (preset_id, z_order, name, color, x, y, w, h)
     VALUES (@presetId, @zOrder, @name, @color, @x, @y, @w, @h)`,
  )
  zones.forEach((zone, index) => {
    insert.run({ presetId, zOrder: index, ...zone })
  })
}

/** 删除预设（zone_preset_zone 由外键 ON DELETE CASCADE 清理）。不存在返回 0。 */
export function deletePresetRow(db: SqliteDatabase, presetId: string): number {
  return db.prepare('DELETE FROM zone_preset WHERE id = ?').run(presetId).changes
}
