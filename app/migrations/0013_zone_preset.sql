-- ============================================================================
-- 0013_zone_preset.sql · 验收修复 D1：分区、预设与默认预设（P1y）
--
-- zone            某日白板上的分区（相对画布 [0,1]）；按日独立，`day` 外键到 board。
-- zone_preset     分区预设（name 唯一）；只存分区属性，不含便签/装饰/日程。
-- zone_preset_zone 预设条目（preset_id + z_order 主键）；删预设级联删条目（不涉业务数据）。
-- app_settings    新增 default_preset_id（**ALTER，0001–0012 一律不动**；0010 已有该表）。
--                 default_preset_id 只决定「尚未建立的白板」初始化，不回溯历史板。
-- ============================================================================

CREATE TABLE IF NOT EXISTS zone (
  id      TEXT PRIMARY KEY NOT NULL,
  day     TEXT NOT NULL REFERENCES board (day),
  name    TEXT NOT NULL,
  color   TEXT NOT NULL,
  x       REAL NOT NULL,
  y       REAL NOT NULL,
  w       REAL NOT NULL,
  h       REAL NOT NULL,
  z_order INTEGER NOT NULL CHECK (z_order >= 0),

  CHECK (w > 0 AND h > 0),
  CHECK (x >= 0 AND y >= 0 AND x + w <= 1 AND y + h <= 1)
);

CREATE INDEX IF NOT EXISTS idx_zone_day_z_order ON zone (day, z_order);

CREATE TABLE IF NOT EXISTS zone_preset (
  id         TEXT PRIMARY KEY NOT NULL,
  name       TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS zone_preset_zone (
  preset_id TEXT NOT NULL REFERENCES zone_preset (id) ON DELETE CASCADE,
  z_order   INTEGER NOT NULL CHECK (z_order >= 0),
  name      TEXT NOT NULL,
  color     TEXT NOT NULL,
  x         REAL NOT NULL,
  y         REAL NOT NULL,
  w         REAL NOT NULL,
  h         REAL NOT NULL,

  PRIMARY KEY (preset_id, z_order),
  CHECK (w > 0 AND h > 0),
  CHECK (x >= 0 AND y >= 0 AND x + w <= 1 AND y + h <= 1)
);

ALTER TABLE app_settings ADD COLUMN default_preset_id TEXT REFERENCES zone_preset (id);
