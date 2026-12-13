import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { AppSettingsDto } from '../../../shared/api'

/**
 * 应用设置仓储（D1 只有默认预设一项）。
 * 表结构：0010 创建 `app_settings(id=1)`；0013 用 ALTER 追加 `default_preset_id`
 * （**不回改 0010**）。单行 upsert，保持 id=1。
 */

export function loadAppSettings(db: SqliteDatabase): AppSettingsDto {
  const row = db
    .prepare('SELECT default_preset_id FROM app_settings WHERE id = 1')
    .get() as { readonly default_preset_id: string | null } | undefined
  return { defaultPresetId: row?.default_preset_id ?? null }
}

/** 只写 default_preset_id；null = 不指定默认预设。其它设置列保持不动。 */
export function saveDefaultPreset(db: SqliteDatabase, presetId: string | null): void {
  db.prepare(
    `INSERT INTO app_settings (id, default_preset_id) VALUES (1, @presetId)
     ON CONFLICT (id) DO UPDATE SET default_preset_id = excluded.default_preset_id`,
  ).run({ presetId })
}
